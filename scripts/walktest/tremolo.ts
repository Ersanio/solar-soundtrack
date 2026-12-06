/** `walktest`: the tremolo and volume multiplier a note sounds under, and how long the tremolo moves before the key-off. */

import "../localize";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildSpc } from "@amk/spc/export";
import { TICK_POLL_HZ } from "@amk/spc/driver-state";
import { emptySample } from "@amk/spc/brr";
import type { Tremolo } from "@amk/spc/song-walk";
import { instantiate, SPC_SAMPLE_RATE } from "@amk/spc/wasm-host";
import { SPC_ASSETS, check, section } from "../harness";
import { build, BY_NAME, driver } from "./support";

const spell = (tremolo: Tremolo | null): string =>
	tremolo === null ? "none" : `${tremolo.delay},${tremolo.rate},${tremolo.depth}`;

// ---------------------------------------------------------------------------
section("a note carries the $E5 and $FA $03 in force");
// ---------------------------------------------------------------------------
{
	const { timeline } = build(
		"#amk 4\n#0 o4 c4 $E5 $18 $0C $40 c4 $FD c4 $E5 $10 $10 $00 c4 $E5 $90 $10 $FF c4 $FA $03 $80 c4 $FA $03 $00 c4\n",
	);
	const held = timeline.notes.map((note) => spell(note.state.tremolo));
	check("none before the first $E5", held[0] === "none", held[0]);
	check("$E5's delay, rate and depth", held[1] === "24,12,64", held[1]);
	check("$FD leaves none", held[2] === "none", held[2]);
	check("and so does a $E5 of depth 0, which the driver skips", held[3] === "none", held[3]);
	check("a delay with the high bit is still a tremolo", held[4] === "144,16,255", held[4]);

	const multiplier = timeline.notes.map((note) => note.state.volumeMultiplier);
	check("the volume multiplier is 0 from the start", multiplier[0] === 0, `${multiplier[0]}`);
	check("$FA $03 sets it", multiplier[5] === 0x80, `${multiplier[5]}`);
	check("and $FA $03 $00 puts it back", multiplier[6] === 0, `${multiplier[6]}`);
	check("$FA $03 leaves the tune alone", timeline.notes[5].state.tune === 0, `${timeline.notes[5].state.tune}`);
}

// ---------------------------------------------------------------------------
section("tremoloTicks follows the delay and the rate");
// ---------------------------------------------------------------------------
{
	const ticks = (body: string): number => build(`#amk 4\n#0 o4 ${body}\n`).timeline.notes[0].tremoloTicks;
	const after = ticks("$E5 $00 $10 $40 q7F c4");
	check("with no delay, every tick the note sounds", after === 46, `${after}`);
	const delayed = ticks("$E5 $10 $10 $40 q7F c4");
	check("a delay takes its ticks off the front", delayed === 30, `${delayed}`);
	const outlasted = ticks("$E5 $30 $10 $40 q7F c4");
	check("none where the delay outlasts the note", outlasted === 0, `${outlasted}`);
	const still = ticks("$E5 $00 $00 $40 q7F c4");
	check("none at a rate of 0", still === 0, `${still}`);
	const none = ticks("q7F c4");
	check("none without a tremolo", none === 0, `${none}`);
}

// ---------------------------------------------------------------------------
section("the driver steps a tremolo as often as the walk says");
// ---------------------------------------------------------------------------
{
	// At a rate of 1 the phase, `$0360+x`, counts the tremolo's steps, and a key-on is the only
	// thing that zeroes it (`main.asm:453-458`). It steps on after the key-off too, since `L_0FEB`
	// never looks at `!PlayingVoices` (`main.asm:2792-2812`), so it is read at the last poll the
	// voice is still keyed on. The lengths are `vibrato.ts`'s: the `$60`-tick pieces' first ticks
	// fetch, and step the tremolo where they step no vibrato.
	const PLAYING_VOICES = 0x0382;
	const PHASE = 0x0360;
	const lengths = [2, 3, 4, 6, 8, 12, 24, 48, 96, 127, 128, 144, 192, 193, 200];
	const spread = lengths.map((n) => `c=${n} r8`).join(" ");
	const runs = [
		["$00", "$01", "q7F"],
		["$01", "$01", "q7F"],
		["$05", "$01", "q7F"],
		["$1E", "$01", "q7F"],
		["$01", "$01", "q3F"],
		["$00", "$00", "q7F"],
	];
	const body = runs.map(([delay, rate, q]) => `$E5 ${delay} ${rate} $40 ${q} ${spread}`).join(" ");
	const { result, timeline } = build(`#amk 4\n#0 t200 v200 @0 o4 ${body} r8\n`);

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

	// Polled well inside a tick, so the last poll before the key-off falls after the tick before it.
	const POLLS_PER_TICK_POLL = 8;
	const stepped: number[] = [];
	let on = false;
	let phase = 0;
	const limit = 150 * TICK_POLL_HZ * POLLS_PER_TICK_POLL;
	for (let poll = 0; poll < limit && stepped.length < timeline.notes.length; poll++) {
		emu.renderView(SPC_SAMPLE_RATE / TICK_POLL_HZ / POLLS_PER_TICK_POLL);
		const aram = emu.aram();
		const now = (aram[PLAYING_VOICES] & 1) !== 0;
		if (!now && on) {
			stepped.push(phase);
		}

		on = now;
		phase = aram[PHASE];
	}

	const walked = timeline.notes.map((note) => note.tremoloTicks);
	check("every note keyed on and off once", stepped.length === walked.length, `${stepped.length} of ${walked.length}`);
	check("the walk has the tremolo moving on most of them", walked.filter((n) => n > 0).length > walked.length / 2);
	check(
		"and on a tied note's every tick, which the vibrato's count does not reach",
		timeline.notes.some(
			(note) => note.state.tremolo?.delay === 0 && note.tremoloTicks === note.gateTicks && note.ticks > 96,
		),
	);
	const differ = walked
		.map((steps, at) => {
			const note = timeline.notes[at];
			return stepped[at] === steps
				? null
				: `#${at} ${note.ticks}t gate ${note.gateTicks} delay ${note.state.tremolo?.delay}: ${stepped[at]}!=${steps}`;
		})
		.filter((line) => line !== null);
	check("each steps as often as the walk's tremoloTicks", differ.length === 0, differ.slice(0, 8).join(", "));
}
