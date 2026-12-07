/** `walktest`: the key-off read-ahead stepping by the driver's own length table, an `$E5` depth that sends it round one byte forever, held to the running driver, and `SST0536`; and one it reads as the next event, `SST0539`. */

import "../localize";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emptySample } from "@amk/spc/brr";
import { createTickPhase, sawTick, seedTickPhase, TICK_POLL_HZ } from "@amk/spc/driver-state";
import { buildSpc } from "@amk/spc/export";
import { READ_AHEAD_LENGTHS } from "@amk/spc/song-walk";
import { instantiate, SPC_SAMPLE_RATE } from "@amk/spc/wasm-host";
import { readAheadHangs, readAheadMisreads } from "../../web/src/app/state/read-ahead-hang";
import { SPC_ASSETS, check, section } from "../harness";
import { ARAM, BY_NAME, build, driver } from "./support";

// ---------------------------------------------------------------------------
section("the read-ahead steps by the driver's own CommandLengthTable");
// ---------------------------------------------------------------------------
{
	// The dispatcher reads lengths at `$12DC + x` for `x` from `$DA` (`main.asm:2665`), so the table
	// opens at `$13B6`; the image's first byte loads at `programPos`.
	const TABLE = 0x13b6 - driver.manifest.programPos;
	const image = [...driver.programData.subarray(TABLE, TABLE + READ_AHEAD_LENGTHS.length)];
	check(
		"$DA to $FF, byte for byte",
		image.join() === READ_AHEAD_LENGTHS.join(),
		`${image.join()} != ${READ_AHEAD_LENGTHS.join()}`,
	);
	check(
		"$E5 is 3 of its 4 bytes, and $FF is 0",
		READ_AHEAD_LENGTHS[0xe5 - 0xda] === 3 && READ_AHEAD_LENGTHS[0x25] === 0,
	);
}

// ---------------------------------------------------------------------------
section("an $E5 depth the read-ahead lands on a $FF through hangs the driver");
// ---------------------------------------------------------------------------
{
	const found = (body: string) => {
		const source = `#amk 2\n#0 @0 o4 ${body}\n`;
		const { result, timeline } = build(source);
		return { source, timeline, found: readAheadHangs(timeline, { result, aramAddress: ARAM }) };
	};

	const hangs = (body: string): string => {
		const { source, found: all } = found(body);
		return all.map((d) => `${d.severity} ${d.code}@${source.slice(d.span.start, d.span.end)}`).join(" ");
	};

	const direct = found("a8 a8 $E5 $00 $12 $FF a8");
	check(
		"a depth of $FF, on the $E5, one frame's read-ahead",
		hangs("a8 a8 $E5 $00 $12 $FF a8") === "severe SST0536@$E5 $00 $12 $FF" &&
			direct.timeline.readAheadHangs.length === 1 &&
			direct.found[0].message.startsWith("This tremolo's depth of $FF freezes the song"),
		hangs("a8 a8 $E5 $00 $12 $FF a8"),
	);
	check(
		"a depth read as $E7 steps onto v255's $FF, and is named",
		hangs("a8 $E5 $00 $12 $E7 v255 a8") === "severe SST0536@$E5 $00 $12 $E7" &&
			found("a8 $E5 $00 $12 $E7 v255 a8").found[0].message.startsWith("This tremolo's depth of $E7 freezes the song"),
		hangs("a8 $E5 $00 $12 $E7 v255 a8"),
	);
	check("whatever the rate", hangs("a8 $E5 $00 $00 $FF a8") === "severe SST0536@$E5 $00 $00 $FF");
	check("a [ ]2 is one finding", hangs("[a8 $E5 $00 $12 $FF]2 a8") === "severe SST0536@$E5 $00 $12 $FF");

	check("not $FE, a one-byte command the read-ahead steps back into line over", hangs("a8 $E5 $00 $12 $FE a8") === "");
	check("nor a depth below $80, which it skips as a length", hangs("a8 $E5 $00 $12 $7F v255 a8") === "");
	check("nor a $E7 depth with no $FF where it lands", hangs("a8 $E5 $00 $12 $E7 v200 a8") === "");
	check("nor a $FF argument the read-ahead steps over in line", hangs("a8 v255 a8 w255 a8") === "");
	check("nor an $E5 with no note or rest before it", hangs("$E5 $00 $12 $FF a8 a8") === "");
	check(
		"nor one past a call, under the hot patch that sends the read-ahead into it",
		hangs("$FA $7F $01 a8 [a8]2 $E5 $00 $12 $FF a8") === "" &&
			hangs("a8 [a8]2 $E5 $00 $12 $FF a8") === "severe SST0536@$E5 $00 $12 $FF",
	);
}

// ---------------------------------------------------------------------------
section("an $E5 depth the read-ahead reads as the next event is SST0539");
// ---------------------------------------------------------------------------
{
	// It steps $E5 as three bytes (`READ_AHEAD_LENGTHS`), so the depth is the event it tests for a tie.
	const misreads = (body: string) => {
		const source = `#amk 2
#0 @0 o4 ${body}
`;
		const { result, timeline } = build(source);
		const all = readAheadMisreads(timeline, { result, aramAddress: ARAM });
		return {
			timeline,
			all,
			said: all.map((d) => `${d.severity} ${d.code}@${source.slice(d.span.start, d.span.end)}`).join(" "),
		};
	};

	const tie = misreads("a8 $E5 $00 $12 $90 ^8 a8");
	check(
		"a depth of $90 before a tie is read as a note, and cuts off the tie",
		tie.said === "warning SST0539@$E5 $00 $12 $90" &&
			tie.timeline.readAheadMisreads.length === 1 &&
			!tie.timeline.readAheadMisreads[0].holds &&
			tie.all[0].message.startsWith("This tremolo's depth of $90 cuts off the tie after it"),
		tie.said,
	);
	const hold = misreads("a8 $E5 $00 $12 $C6 r8 a8");
	check(
		"a depth of $C6 before a rest is read as a tie, and holds the note through it",
		hold.said === "warning SST0539@$E5 $00 $12 $C6" && hold.timeline.readAheadMisreads[0]?.holds === true,
		hold.said,
	);
	check("a [ ]2 is one finding", misreads("[a8 $E5 $00 $12 $90 ^8]2 a8").said === "warning SST0539@$E5 $00 $12 $90");

	check("not a depth below $80, which it skips as a length", misreads("a8 $E5 $00 $12 $10 ^8 a8").all.length === 0);
	check("nor one read as a note before a note", misreads("a8 $E5 $00 $12 $90 a8 a8").all.length === 0);
	check("nor an $E5 after a rest, which nothing keys off", misreads("r8 $E5 $00 $12 $90 ^8 a8").all.length === 0);
	check(
		"nor a depth of $FF, which is SST0536's",
		misreads("a8 $E5 $00 $12 $FF ^8 a8").all.length === 0 &&
			misreads("a8 $E5 $00 $12 $FF ^8 a8").timeline.readAheadHangs.length === 1,
	);
	check(
		"nor one past a call, under the hot patch that sends the read-ahead into it",
		misreads("$FA $7F $01 a8 [a8]2 $E5 $00 $12 $90 ^8 a8").all.length === 0 &&
			misreads("a8 [a8]2 $E5 $00 $12 $90 ^8 a8").all.length === 1,
	);
}

// ---------------------------------------------------------------------------
section("the running driver stops ticking where the walk says it hangs");
// ---------------------------------------------------------------------------
{
	const emu = instantiate(new WebAssembly.Module(readFileSync(join(SPC_ASSETS, "player", "spc.wasm"))));

	/** Ticks the driver plays in `seconds`, and in the last of them. */
	const ticksPlayed = (body: string, seconds: number): { all: number; last: number } => {
		const { result } = build(`#amk 2\n#0 @0 o4 ${body}\n`);
		const samples = (result.sampleList ?? []).map((name) => BY_NAME.get(name) ?? emptySample(name));
		emu.loadSpc(
			buildSpc({
				songData: result.data ?? new Uint8Array(0),
				driver,
				samples,
				echoBufferSize: result.stats?.echoBufferSize,
				date: new Date(2026, 11, 7),
			}).spc,
		);

		const tick = createTickPhase();
		seedTickPhase(tick, emu.aram());
		let all = 0;
		let last = 0;
		const polls = seconds * TICK_POLL_HZ;
		for (let poll = 0; poll < polls; poll++) {
			emu.renderView(SPC_SAMPLE_RATE / TICK_POLL_HZ);
			const seen = sawTick(tick, emu.aram());
			all += seen;
			if (poll >= polls - TICK_POLL_HZ) {
				last += seen;
			}
		}

		return { all, last };
	};

	const hung = ticksPlayed("a8 a8 a8 a8 a8 $E5 $00 $12 $FF a8 a8 a8", 4);
	const fixed = ticksPlayed("a8 a8 a8 a8 a8 $E5 $00 $12 $FE a8 a8 a8", 4);
	check(
		"a depth of $FF stops it at the fifth note's key-off and it never ticks again",
		hung.all > 4 * 24 && hung.all < 6 * 24 && hung.last === 0,
		JSON.stringify(hung),
	);
	check("$FE plays on", fixed.all > 8 * 24 && fixed.last > 0, JSON.stringify(fixed));
	const landed = ticksPlayed("a8 $E5 $00 $12 $E7 v255 a8 a8", 4);
	check("and so does a depth that lands on v255's $FF", landed.last === 0, JSON.stringify(landed));
}
