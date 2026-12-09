/** `trackertest`: what each cell of a channel shows — the note, its sustain, a note-off and the commands that take effect there. */

import "../localize";
import { NOTE_MIN } from "@amk/core/hardcoded-tables";
import {
	type TakeCell,
	type TakeRowNote,
	effectSlots,
	patternsOf,
	takeCells,
} from "../../web/src/app/editor/views/tracker/tracker-rows";
import { check, section } from "../harness";
import { expectColumn, read } from "./support";

section("notes");

expectColumn("a note names its key and octave, and sounds on", "#amk 2\n#0 o4 c4 r4 d+8 e8", 0, [
	"C-4",
	"|",
	"|",
	"|",
	"OFF",
	".",
	".",
	".",
	"D#4",
	"|",
	"E-4",
	"|",
	".",
]);

// A note that runs straight into the next has no note-off, and neither has the
// last note, which the song's end stops rather than a rest.
expectColumn("notes run into each other with no note-off", "#amk 2\n#0 o4 c8 d8 > e8", 0, [
	"C-4",
	"|",
	"D-4",
	"|",
	"E-5",
	"|",
	".",
]);

// A rest's row is a note-off whether or not the row is a whole rest long.
expectColumn("a short rest is a note-off too", "#amk 2\n#0 o4 c16 r16 d8", 0, ["C-4", "|", "OFF", ".", "D-4", "|"], {
	rowTicks: 6,
});

// Several notes start in one row: the first is named with how many more there
// are; a note that starts inside its row is marked.
expectColumn("notes crowded into one row", "#amk 2\n#0 o4 c32 d32 e8", 0, ["C-4+1", "E-4", "|"]);
expectColumn("a note starting inside its row", "#amk 2\n#0 r32 o4 c8 d8", 0, ["C-4>", "|", "D-4>", "|"]);

// A note reaching in from the pattern before sounds on from the first row.
expectColumn(
	"a note held across a pattern edge",
	"#amk 2\n#0 r2 o4 c1 r2",
	0,
	["|", "|", "|", "|", "|", "|", "|", "|", "OFF"],
	{ pattern: 1 },
);

// A channel the song does not use shows nothing.
expectColumn("an unused channel is empty", "#amk 2\n#0 o4 c4", 5, [".", ".", ".", "."]);

section("commands");

// Only what takes effect on a row: a command written once is in the cell it runs
// in, not in every cell it stays in force across.
expectColumn("commands where they take effect", "#amk 2\n#0 t40 v200 o4 c4 v150 d4", 0, [
	"C-4 t v",
	"|",
	"|",
	"|",
	"D-4 v",
]);

// A command written before a rest takes effect where the driver reads it, which
// is not where the next note starts.
expectColumn("a command before a rest", "#amk 2\n#0 o4 c4 v150 r4 d4", 0, [
	"C-4",
	"|",
	"|",
	"|",
	"OFF v",
	".",
	".",
	".",
	"D-4",
]);

// `q` emits no byte of its own and folds into the note after it, so it is read
// off the note: what is defined there that was not before.
expectColumn("q is read off the note it folds into", "#amk 2\n#0 @1 q7F o4 c8 d8 q5F e8", 0, [
	"C-4 @ q",
	"|",
	"D-4",
	"|",
	"E-4 q",
]);

// The text is the head as written: hex where hex was written, and the sub-command
// byte after `$F4`, which picks what it does.
expectColumn("commands as their written heads", "#amk 2\n#0 $ED $7F $E0 $F4 $02 o4 c4", 0, ["C-4 $ED $F4 $02"]);

// An instrument and a volume have no columns of their own: they are commands in
// the slots, in either spelling, and two of a kind on a row are both shown.
expectColumn("an instrument and a volume are commands", "#amk 2\n#0 @1 v80 o4 c4 @13 d4", 0, [
	"C-4 @ v",
	"|",
	"|",
	"|",
	"D-4 @",
]);
expectColumn("so are their hex spellings", "#amk 2\n#0 $DA $05 $E7 $80 o4 c4", 0, ["C-4 $DA $E7"]);
expectColumn("two of a kind on a row are both shown", "#amk 2\n#0 @1 @2 v80 v90 o4 c4", 0, ["C-4 @ @ v v"]);

section("slots");

const busy = read("#amk 2\n#0 t40 v200 y10 o4 c4 d4\n#1 o4 c4 v100 d4\n#2 t30 w200 y5 v80 q7F $ED $7F $E0 o4 c4");
if (typeof busy === "string") {
	check("the slot song compiles", false, busy);
} else {
	const slots = effectSlots(busy.effects, busy.grid);
	check("a channel's slots are its busiest row", slots[0] === 3, String(slots));
	check("a channel whose busiest row has one command has one slot", slots[1] === 1, String(slots));
	check("no channel has more than four slots", slots[2] === 4, String(slots));
	check("a channel with no commands still has one slot", slots[3] === 1, String(slots));
}

section("take");

// A take being recorded is drawn as the song's notes are: its name where it
// starts, a sustain down the rows it sounds across, `OFF` only into silence,
// and nothing past a note still held, which has no end yet. `!` marks a note on
// a loop, which will not be written.
const takeGrid = patternsOf(192, null, 12, 16);
const O4_C = NOTE_MIN + 36;

function takeColumn(
	notes: readonly Omit<TakeRowNote, "held" | "blocked">[],
	options: { held?: boolean; blocked?: boolean; pattern?: number; channel?: number } = {},
): string[] {
	const channel = options.channel ?? 0;
	const byChannel: TakeRowNote[][] = Array.from({ length: 8 }, () => []);
	byChannel[0] = notes.map((note, at) => ({
		...note,
		held: options.held === true && at === notes.length - 1,
		blocked: options.blocked === true,
	}));
	const cells = takeCells(takeGrid, options.pattern ?? 0, byChannel)[channel];
	return cells.map((cell: TakeCell | null) => {
		if (cell === null) {
			return ".";
		}

		const name = cell.name ?? (cell.off ? "OFF" : cell.sustain ? "|" : ".");
		return `${name}${cell.blocked ? "!" : ""}`;
	});
}

function expectTake(name: string, got: readonly string[], want: readonly string[]): void {
	const shown = got.slice(0, want.length);
	check(
		name,
		shown.join(" | ") === want.join(" | "),
		`want ${want.join(" | ")}
        got  ${shown.join(" | ")}`,
	);
}

expectTake(
	"a take's note names its key, sounds on and ends into silence",
	takeColumn([
		{ startTick: 0, ticks: 24, written: O4_C },
		{ startTick: 48, ticks: 12, written: O4_C + 3 },
	]),
	["C-4", "|", "OFF", ".", "D#4", "OFF", "."],
);
expectTake(
	"a take's notes running into each other have no note-off",
	takeColumn([
		{ startTick: 0, ticks: 12, written: O4_C },
		{ startTick: 12, ticks: 12, written: O4_C + 14 },
	]),
	["C-4", "D-5", "OFF", "."],
);
expectTake(
	"a key still held has no note-off",
	takeColumn([{ startTick: 0, ticks: 30, written: O4_C }], { held: true }),
	["C-4", "|", "|", "."],
);
expectTake(
	"a take's note is drawn on both sides of a pattern edge",
	takeColumn([{ startTick: 180, ticks: 24, written: O4_C }]).slice(15),
	["C-4"],
);
expectTake(
	"and sounds on into the next pattern",
	takeColumn([{ startTick: 180, ticks: 24, written: O4_C }], { pattern: 1 }),
	["|", "OFF", "."],
);
expectTake(
	"a take's note on a loop is marked",
	takeColumn([{ startTick: 0, ticks: 12, written: O4_C }], { blocked: true }),
	["C-4!", "OFF", "."],
);
expectTake(
	"a take puts nothing on a channel it is not on",
	takeColumn([{ startTick: 0, ticks: 24, written: O4_C }], { channel: 3 }),
	[".", ".", "."],
);
