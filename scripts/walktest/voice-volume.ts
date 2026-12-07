/** `walktest`: the voice volume the note inspector says a note plays at, held to the running driver's `VxVOL`, and a note whose volume works out to 0 (`SST0812`). */

import "../localize";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildSpc } from "@amk/spc/export";
import { TICK_POLL_HZ } from "@amk/spc/driver-state";
import { emptySample } from "@amk/spc/brr";
import { instantiate, SPC_SAMPLE_RATE } from "@amk/spc/wasm-host";
import { audibleVolume, sideVolumes } from "@amk/spc/volume";
import { silentNotes } from "../../web/src/app/state/silent-notes";
import { SPC_ASSETS, check, section } from "../harness";
import { build, BY_NAME, driver } from "./support";

// ---------------------------------------------------------------------------
section("the note inspector's volume is the driver's VxVOL");
// ---------------------------------------------------------------------------
{
	// Each note under a different volume, velocity, master volume, pan, surround and `$FA $03`,
	// read from voice 0's `VxVOL` pair at the last poll it is keyed on. `$FA $03 $FF` on a loud
	// note carries past `$FF` in `L_1036`'s eight bits (`main.asm:2858-2864`), and the surround
	// bits negate a side (`main.asm:2866-2874`). At the default velocity and master volume, `v43` squares
	// to nothing and `v44` is the quietest volume heard.
	const PLAYING_VOICES = 0x0382;
	const notes = [
		"v43 y10 q7F c4",
		"v44 q7F c4",
		"v255 y10 q7F c4",
		"v200 q7F c4",
		"v120 q75 c4",
		"v255 q72 c4",
		"y0 v220 q7F c4",
		"y20 c4",
		"y3 q7C c4",
		"y15 v180 q78 c4",
		"y10,1,0 v255 q7F c4",
		"y10,0,1 c4",
		"y10,1,1 c4",
		"y10 $FA $03 $40 c4",
		"$FA $03 $FF c4",
		"$FA $03 $00 w150 c4",
		"w255 v100 c4",
		"w40 v255 c4",
	];
	const { result, timeline } = build(`#amk 2\n#0 t200 @0 o4 ${notes.join(" r8 ")} r8\n`);

	const emu = instantiate(new WebAssembly.Module(readFileSync(join(SPC_ASSETS, "player", "spc.wasm"))));
	const samples = (result.sampleList ?? []).map((name) => BY_NAME.get(name) ?? emptySample(name));
	emu.loadSpc(
		buildSpc({
			songData: result.data ?? new Uint8Array(0),
			driver,
			samples,
			echoBufferSize: result.stats?.echoBufferSize,
			date: new Date(2026, 6, 28),
		}).spc,
	);

	const signed = (byte: number): number => (byte > 0x7f ? byte - 0x100 : byte);
	const read: { left: number; right: number }[] = [];
	let on = false;
	let last = { left: 0, right: 0 };
	const limit = 60 * TICK_POLL_HZ * 8;
	for (let poll = 0; poll < limit && read.length < timeline.notes.length; poll++) {
		emu.renderView(SPC_SAMPLE_RATE / TICK_POLL_HZ / 8);
		const now = (emu.aram()[PLAYING_VOICES] & 1) !== 0;
		if (!now && on) {
			read.push(last);
		}

		on = now;
		const dsp = emu.dspRegisters();
		last = { left: signed(dsp[0x00]), right: signed(dsp[0x01]) };
	}

	check(
		"every note keyed on and off once",
		read.length === timeline.notes.length,
		`${read.length} of ${timeline.notes.length}`,
	);
	const differ = timeline.notes
		.map((note, at) => {
			const said = sideVolumes(note);
			const heard = read[at];
			return said !== null && said.left === heard?.left && said.right === heard.right
				? null
				: `${notes[at]}: ${said?.left},${said?.right} != ${heard?.left},${heard?.right}`;
		})
		.filter((line) => line !== null);
	check("each side of each note is the VxVOL the driver writes", differ.length === 0, differ.join("; "));
	check(
		"v43 plays at 0 on both sides, and v44 at 1",
		read[0]?.left === 0 && read[0].right === 0 && read[1]?.left === 1 && read[1].right === 1,
		JSON.stringify(read.slice(0, 2)),
	);
	// The importers raise a quiet note to this; q7F's velocity is 252 at the default master volume.
	check(
		"the quietest volume heard at that velocity and master volume is v44",
		audibleVolume(252, 0, 0xc0, 10) === 44 && audibleVolume(252, 44, 0xc0, 10) === 44,
	);
	check("and nothing is heard under a master volume of 0", audibleVolume(252, 0, 0, 10) === null);
	check(
		"and the song reaches an inverted side and a wrapped multiplier",
		read.some((heard) => heard.left < 0) && read.some((heard) => heard.right < 0),
	);
}

// ---------------------------------------------------------------------------
section("a note whose volume works out to 0 is SST0812");
// ---------------------------------------------------------------------------
{
	const silent = (body: string): string => {
		const source = `#amk 2\n${body}\n`;
		const { result, timeline } = build(source);
		return silentNotes(timeline, result.noteMap ?? [])
			.map((d) => `${d.code}@${source.slice(d.span.start, d.span.end)}`)
			.join(" ");
	};

	check("v0, on the note", silent("#0 @0 v0 o4 c4") === "SST0812@c4");
	check(
		"a volume that squares to nothing, as v43 does above",
		silent("#0 @0 v43 o4 c4") === "SST0812@c4" && silent("#0 @0 v44 o4 c4") === "",
	);
	check("a master volume of 0", silent("#0 @0 w0 o4 c4") === "SST0812@c4");
	check("a quiet velocity under a quiet volume", silent("#0 @0 v40 q70 o4 c4") === "SST0812@c4");
	check("a drum", silent("#0 v0 @21 c4") === "SST0812@c4");
	check("surround does not make 0 any louder", silent("#0 @0 v0 y10,1,1 o4 c4") === "SST0812@c4");
	check("a note in a [ ]2 is one finding", silent("#0 @0 v0 o4 [c4]2") === "SST0812@c4");
	check("one pass heard is enough to raise nothing", silent("#0 @0 o4 [c4 v0]2") === "");
	check("a volume raised inside the note's tie raises nothing", silent("#0 @0 v0 o4 c4 v200 ^4") === "");
	check("a fade sets the volume, and the walk holds only where it heads", silent("#0 @0 $E8 $30 $00 o4 c4 c4") === "");
	check(
		"the master volume raised by another channel while the note sounds, or on its key-on tick",
		silent("#0 @0 w0 o4 c1 #1 r8 w200 r2") === "" && silent("#0 @0 w0 o4 c1 #1 w200 r2") === "",
	);
	check("a pan past the table is SST0613's", silent("#0 @0 v0 $DB $15 o4 c4") === "");
	check(
		"under remote code, which the walk does not follow",
		silent("(!1)[$ED $7F $E0]\n#0 @0 (!1, -1) v0 o4 c4") === "",
	);
}
