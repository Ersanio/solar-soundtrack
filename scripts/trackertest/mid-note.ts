/** `trackertest`: a command written on a row inside a held note, the note split there into a head and a `^`, and a `$DD` after a tie piece starting there, held to the walk and to the cells. */

import "../localize";
import { tokenize } from "@amk/tokens";
import { commandHazards } from "@amk/tokens/command-hazards";
import { midNoteAt, midNoteBendEdit, midNoteEdit } from "../../web/src/app/editor/views/piano-roll/roll-mid-note";
import { check, section } from "../harness";
import { apply, build, played, strip } from "../pianorolltest/support";
import { expectColumn, expectEdit, type KeyExpectation } from "./support";

const VIBRATO = "$DE $00 $18 $20";
const BEND = "$DD $00 $18 $A4";

/** `command` written at `tick` on channel 0, as the palette writes it at the tracker's landing. */
function expectMidNote(name: string, source: string, tick: number, command: string, want: KeyExpectation): void {
	expectEdit(
		name,
		source,
		0,
		(bar, context, text) => {
			const landing = midNoteAt(bar, text, tick, context.targetAMKVersion);
			if (landing === null) {
				return null;
			}

			if (landing.refused !== null) {
				return { refused: landing.refused };
			}

			const written = midNoteEdit(text, landing, command);
			return written ? [written.edit] : null;
		},
		want,
	);
}

/**
 * The split alone, written with no command between its halves, compiles to the
 * bytes the note did: the compiler folds `^`s across whitespace into one length
 * (`parser.ts:2920-2961`), so only the spelling changes.
 */
function expectSameBytes(name: string, source: string, tick: number, want: string): void {
	const before = build(source);
	const bar = typeof before === "string" ? before : strip(source, before, 0);
	if (typeof before === "string" || typeof bar === "string") {
		check(`${name}: compiles to begin with`, false, typeof before === "string" ? before : (bar as string));
		return;
	}

	const landing = midNoteAt(bar, source, tick, before.result.stats?.targetAMKVersion ?? 4);
	const written = landing && midNoteEdit(source, landing, "");
	if (!written) {
		check(`${name}: splits`, false, JSON.stringify(landing));
		return;
	}

	const after = apply(source, [written.edit]);
	const rebuilt = build(after);
	const same =
		typeof rebuilt !== "string" &&
		rebuilt.result.data !== null &&
		before.result.data !== null &&
		rebuilt.result.data.join() === before.result.data.join();
	check(`${name}: spelled ${want}`, after.includes(want), JSON.stringify(after));
	check(`${name}: the same bytes`, same, JSON.stringify(after));
}

section("a command mid-note");

// The user's own example: vibrato from halfway through a note held two wholes.
expectMidNote("vibrato halfway through a held note", "#amk 2\n#0 o4 $DF c1^1 r1", 192, VIBRATO, {
	plays: ["0+384 $a4"],
	contains: `$DF c1 ${VIBRATO} ^1 r1`,
});

// The note is still one note, and the vibrato is drawn on the row it runs in.
expectColumn(
	"the command is on its own row, the note held across it",
	`#amk 2\n#0 o4 $DF c1 ${VIBRATO} ^1 r1`,
	0,
	["C-4", "|", "|", "|", `| $DE`],
	{ rowTicks: 48 },
);

// A half that no one length covers is tied from common lengths, never `=ticks`.
expectMidNote("after a volume fade", "#amk 4\n#0 o4 $DF v18,200 c1^1 r1", 12, "v100", {
	plays: ["0+384 $a4"],
	contains: "$DF v18,200 c16 v100 ^1^2.^8. r1",
});

expectMidNote("a remainder tied", "#amk 4\n#0 o4 c2 d4", 36, "v100", {
	plays: ["0+96 $a4", "96+48 $a6"],
	contains: "c8. v100 ^4^16 d4",
});

expectMidNote("a head tied", "#amk 4\n#0 o4 c1 d4", 60, "v100", {
	plays: ["0+192 $a4", "192+48 $a6"],
	contains: "c4^16 v100 ^2^8. d4",
});

expectSameBytes("a split of a long note", "#amk 4\n#0 o4 c1^1 r1", 12, "c16  ^1^2.^8.");
expectSameBytes("a split with a tied head", "#amk 4\n#0 o4 c1 d4", 60, "c4^16  ^2^8.");
expectSameBytes("a split under #amk 1", "#amk 1\n#0 o4 c2 d4", 36, "c8.  ^4^16");

expectMidNote("a half note split into two quarters", "#amk 2\n#0 o4 c2 d4", 48, "v100", {
	plays: ["0+96 $a4", "96+48 $a6"],
	contains: "c4 v100 ^4 d4",
});

// A length the `l` gave is spelled out, since the head no longer has the `l`'s length.
expectMidNote("a note of the l's length", "#amk 2\n#0 o4 l8 c d", 12, "v100", {
	plays: ["0+24 $a4", "24+24 $a6"],
	contains: "c16 v100 ^16 d",
});

expectMidNote("a dotted note split off its dot", "#amk 2\n#0 o4 c4. d8", 48, "y5", {
	plays: ["0+72 $a4", "72+24 $a6"],
	contains: "c4 y5 ^8 d8",
});

// Between two segments already, the command goes in front of the `^` and
// nothing is split.
expectMidNote("on the boundary of two segments", "#amk 2\n#0 o4 c2 v200 ^2", 96, "v100", {
	plays: ["0+192 $a4"],
	contains: "c2 v200 v100 ^2",
});

// Inside a later segment the head is that segment's `^`.
expectMidNote("inside a later segment", "#amk 2\n#0 o4 c2 v200 ^2", 144, "v100", {
	plays: ["0+192 $a4"],
	contains: "c2 v200 ^4 v100 ^4",
});

// A body is one text: the command is in every pass.
expectMidNote("in a loop body, in every pass", "#amk 2\n#0 o4 [c2]2", 144, "v100", {
	plays: ["0+96 $a4", "96+96 $a4"],
	contains: "[c4 v100 ^4]2",
});

// A `$DD` has to follow its note's last frame: a cut inside that frame cuts
// it short at the same start, with the `$DD` after it and the command after
// that, and is refused only where too little is left for the bend.
expectMidNote("inside the frame a bend follows", "#amk 2\n#0 o4 c2 $DD $00 $18 $a7 ^2", 48, "v100", {
	contains: "c4 $DD $00 $18 $a7 v100 ^4 ^2",
});
expectMidNote("not with too little of that frame left", "#amk 2\n#0 o4 c2 $DD $00 $18 $a7 ^2", 1, "v100", {
	refused: true,
});

expectMidNote("after the bend's tie", "#amk 2\n#0 o4 c2 $DD $00 $18 $a7 ^2", 144, "v100", {
	contains: "c2 $DD $00 $18 $a7 ^4 v100 ^4",
});

expectMidNote("a note starting on the row is no landing", "#amk 2\n#0 o4 c4 d4", 48, "v100", { nothing: true });
expectMidNote("a rest is no landing", "#amk 2\n#0 o4 c4 r4 d4", 60, "v100", { nothing: true });

// The landing names the text it was planned on, which the palette checks.
{
	const source = "#amk 2\n#0 o4 c2";
	const built = build(source);
	const bar = typeof built === "string" ? built : strip(source, built, 0);
	const landing = typeof bar === "string" ? null : midNoteAt(bar, source, 48, 2);
	check("the landing carries its source", landing?.source === source, JSON.stringify(landing));
}

section("a bend mid-note");

/**
 * The palette's `$DD` written at `tick` on channel 0: compiled clean, no slide
 * the hazards say cannot arm or is cut off, and the walk's slide found in the
 * frame that starts `afterTicks` into the note.
 */
function expectBend(
	name: string,
	source: string,
	tick: number,
	want: { contains: string; afterTicks: number } | { refused: true },
): void {
	const before = build(source);
	const bar = typeof before === "string" ? before : strip(source, before, 0);
	if (typeof before === "string" || typeof bar === "string") {
		check(`${name}: compiles to begin with`, false, typeof before === "string" ? before : (bar as string));
		return;
	}

	const landing = midNoteAt(bar, source, tick, before.result.stats?.targetAMKVersion ?? 4)?.bend ?? null;
	if ("refused" in want) {
		check(`${name}: refused`, landing !== null && landing.refused !== null, JSON.stringify(landing));
		return;
	}

	const written = landing?.refused === null ? midNoteBendEdit(source, landing, BEND) : null;
	if (!written) {
		check(`${name}: has a place`, false, JSON.stringify(landing));
		return;
	}

	const after = apply(source, [written.edit]);
	check(`${name}: written ${want.contains}`, after.includes(want.contains), JSON.stringify(after));
	check(`${name}: the command starts at at`, after.startsWith(BEND, written.at), JSON.stringify(after));
	const hazards = commandHazards(tokenize(after)).filter((d) => d.code === "SST0602" || d.code === "SST0620");
	check(`${name}: arms and runs whole`, hazards.length === 0, hazards.map((d) => d.message).join("; "));
	const rebuilt = build(after);
	const slide =
		typeof rebuilt === "string" ? null : (rebuilt.timeline.notes.find((note) => note.bend !== null)?.bend ?? null);
	check(
		`${name}: slides from ${want.afterTicks} ticks in`,
		slide?.afterTicks === want.afterTicks,
		JSON.stringify(slide),
	);
}

expectBend("a bend halfway through a half note", "#amk 2\n#0 o4 c2 r2", 48, {
	contains: `c4 ^4 ${BEND} r2`,
	afterTicks: 48,
});

// More than a frame left: the piece is the longest common length within one,
// and the rest is tied after the `$DD`.
expectBend("a bend with more than a frame left", "#amk 4\n#0 o4 c1 r1", 60, {
	contains: `c4^16 ^2 ${BEND} ^8. r1`,
	afterTicks: 60,
});

expectBend("a bend in a long note's first row", "#amk 4\n#0 o4 c1^1 r1", 12, {
	contains: `c16 ^2 ${BEND} ^`,
	afterTicks: 12,
});

expectBend("a bend on the boundary of two segments", "#amk 2\n#0 o4 c2 v200 ^2 r2", 96, {
	contains: `c2 v200 ^2 ${BEND} r2`,
	afterTicks: 96,
});

// The read-ahead looks for a `$DD` only once the slide before has finished.
expectBend("not while a slide before is still running", "#amk 2\n#0 o4 c4 $DD $00 $C0 $A7 ^1 r1", 96, {
	refused: true,
});

{
	const source = "#amk 2\n#0 o4 c4 $DD $00 $06 $A7 ^1 r1";
	const built = build(source);
	const bar = typeof built === "string" ? built : strip(source, built, 0);
	const landing = typeof bar === "string" ? null : (midNoteAt(bar, source, 96, 2)?.bend ?? null);
	const written = landing?.refused === null ? midNoteBendEdit(source, landing, BEND) : null;
	const after = written ? apply(source, [written.edit]) : source;
	const hazards = commandHazards(tokenize(after)).filter((d) => d.code === "SST0602");
	check("a second bend once the first has finished", written !== null && hazards.length === 0, JSON.stringify(after));
}

section("bends chained in one note");

/**
 * Each of `steps` written in turn on channel 0 — a `$DD` through the bend place,
 * anything else through the plain one — then the result read back: the slides
 * start on `slides`, nothing the hazards refuse, and the channel plays what it did.
 */
function expectChain(
	name: string,
	source: string,
	steps: readonly (readonly [number, string])[],
	want: { contains: string; slides: readonly number[]; runsAt?: number } | { refusedAt: number },
): void {
	let text = source;
	for (const [tick, command] of steps) {
		const built = build(text);
		const bar = typeof built === "string" ? built : strip(text, built, 0);
		if (typeof built === "string" || typeof bar === "string") {
			check(`${name}: compiles before ${tick}`, false, typeof built === "string" ? built : (bar as string));
			return;
		}

		const landing = midNoteAt(bar, text, tick, built.result.stats?.targetAMKVersion ?? 4);
		const bend = command.startsWith("$DD");
		const refused = !landing ? "no place" : bend ? (landing.bend ? landing.bend.refused : "no place") : landing.refused;
		if ("refusedAt" in want && want.refusedAt === tick) {
			check(`${name}: refused at ${tick}`, refused !== null, JSON.stringify(landing));
			return;
		}

		const written =
			refused !== null || !landing
				? null
				: bend && landing.bend
					? midNoteBendEdit(text, landing.bend, command)
					: midNoteEdit(text, landing, command);
		if (!written) {
			check(`${name}: has a place at ${tick}`, false, `${refused} in ${JSON.stringify(text)}`);
			return;
		}

		text = apply(text, [written.edit]);
	}

	if ("refusedAt" in want) {
		check(`${name}: refused at ${want.refusedAt}`, false, JSON.stringify(text));
		return;
	}

	check(`${name}: written ${want.contains}`, text.includes(want.contains), JSON.stringify(text));
	const hazards = commandHazards(tokenize(text)).filter((d) => d.code === "SST0602" || d.code === "SST0620");
	check(`${name}: every slide arms and runs whole`, hazards.length === 0, hazards.map((d) => d.message).join("; "));
	const was = build(source);
	const rebuilt = build(text);
	if (typeof was === "string" || typeof rebuilt === "string") {
		check(`${name}: compiles`, false, typeof rebuilt === "string" ? rebuilt : "");
		return;
	}

	const ticks = (vcmd: number): number[] =>
		rebuilt.timeline.commands.filter((each) => each.channel === 0 && each.vcmd === vcmd).map((each) => each.tick);
	check(
		`${name}: slides start on ${want.slides.join(", ")}`,
		ticks(0xdd).join() === want.slides.join(),
		JSON.stringify(ticks(0xdd)),
	);
	if (want.runsAt !== undefined) {
		check(`${name}: the volume runs at ${want.runsAt}`, ticks(0xe7).includes(want.runsAt), JSON.stringify(ticks(0xe7)));
	}

	const notes = (built: typeof rebuilt): string => played(built, 0).join(" ");
	check(`${name}: the channel plays what it did`, notes(was) === notes(rebuilt), `${notes(was)} -> ${notes(rebuilt)}`);
}

const SHORT = "$DD $00 $0C $A4";

// A later bend inside an earlier one's tie piece cuts the piece short at the
// same start, so the first slide does not move.
expectChain(
	"three bends, then one between",
	"#amk 4\n#0 o4 c1 r1",
	[
		[48, SHORT],
		[96, SHORT],
		[144, SHORT],
		[120, SHORT],
	],
	{
		contains: `c4 ^4 ${SHORT} ^8 ${SHORT} ^8 ${SHORT} ^4 ${SHORT} r1`,
		slides: [48, 96, 120, 144],
	},
);

expectChain("a volume inside a bend's tie piece", "#amk 4\n#0 o4 c4 ^2 $DD $00 $0C $A4 ^4 r1", [[120, "v100"]], {
	contains: "c4 ^4. $DD $00 $0C $A4 v100 ^8 ^4 r1",
	slides: [48],
	runsAt: 120,
});

// A note of `$80` ticks or more is cut into `$60`-tick frames, and its `$DD` rides the last.
expectChain("in front of a long note's frame", "#amk 4\n#0 o4 c1 $DD $00 $0C $A4 r1", [[48, "v100"]], {
	contains: "c4 v100 ^4 ^2 $DD $00 $0C $A4 r1",
	slides: [96],
	runsAt: 48,
});
expectChain("a bend in front of a long note's frame", "#amk 4\n#0 o4 c1 $DD $00 $0C $A4 r1", [[48, SHORT]], {
	contains: `c4 ^4 ${SHORT} ^2 $DD $00 $0C $A4 r1`,
	slides: [48, 96],
});

// `c4^8` is two segments, and its `$DD` rides the `^8`, which the cut stays in front of.
expectChain("in front of the tie a $DD rides", "#amk 4\n#0 o4 c4^8 $DD $00 $0C $A4 r1", [[24, "v100"]], {
	contains: "c8 v100 ^8 ^8 $DD $00 $0C $A4 r1",
	slides: [48],
	runsAt: 24,
});

expectChain("a bend once the note's own has finished", "#amk 2\n#0 o4 c2 $DD $00 $18 $a7 ^2", [[48, BEND]], {
	contains: `c4 $DD $00 $18 $a7 ^4 ${BEND} ^2`,
	slides: [0, 48],
});

// A slide still running there would hold the new one off until it finishes.
expectChain("not while a slow bend is still sliding", "#amk 4\n#0 o4 c4 ^2 $DD $00 $60 $A4 ^4 r1", [[96, SHORT]], {
	refusedAt: 96,
});
