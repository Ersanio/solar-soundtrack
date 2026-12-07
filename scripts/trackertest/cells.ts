/** `trackertest`: what each cell of a channel shows — the note, its sustain, a note-off, the instrument and volume columns and the commands that take effect there. */

import "../localize";
import { effectSlots } from "../../web/src/app/editor/views/tracker/tracker-rows";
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
	"C-4 .. C8 t",
	"|",
	"|",
	"|",
	"D-4 .. 96",
]);

// A command written before a rest takes effect where the driver reads it, which
// is not where the next note starts.
expectColumn("a command before a rest", "#amk 2\n#0 o4 c4 v150 r4 d4", 0, [
	"C-4",
	"|",
	"|",
	"|",
	"OFF .. 96",
	".",
	".",
	".",
	"D-4",
]);

// `q` emits no byte of its own and folds into the note after it, so it is read
// off the note: what is defined there that was not before.
expectColumn("q is read off the note it folds into", "#amk 2\n#0 @1 q7F o4 c8 d8 q5F e8", 0, [
	"C-4 01 .. q",
	"|",
	"D-4",
	"|",
	"E-4 .. .. q",
]);

// The text is the head as written: hex where hex was written, and the sub-command
// byte after `$F4`, which picks what it does.
expectColumn("commands as their written heads", "#amk 2\n#0 $ED $7F $E0 $F4 $02 o4 c4", 0, ["C-4 .. .. $ED $F4 $02"]);

section("columns");

// Furnace's instrument and volume columns: the value in hex, and the `$DA` and
// `$E7` spellings with the letters.
expectColumn("an instrument in hex", "#amk 2\n#0 @1 o4 c4 @13 d4", 0, ["C-4 01", "|", "|", "|", "D-4 0D"]);
expectColumn("the hex spellings take the columns", "#amk 2\n#0 $DA $05 $E7 $80 o4 c4", 0, ["C-4 05 80"]);

// A fade is not the volume the row sets, and neither is the global volume. The
// comma form fades from `#amk 3` on; before, it is a plain volume.
expectColumn("a volume fade stays a command", "#amk 4\n#0 v200,48 o4 c4", 0, ["C-4 .. .. v"]);
expectColumn("the comma form before #amk 3 is the volume", "#amk 2\n#0 v200,48 o4 c4", 0, ["C-4 .. C8"]);
expectColumn("a global volume stays a command", "#amk 2\n#0 w200 v100 o4 c4", 0, ["C-4 .. 64 w"]);

// Two of a kind on one row: the last is what is in force after it and takes the
// column; the first stays a command, so nothing written is hidden.
expectColumn("the last of a kind on a row takes the column", "#amk 2\n#0 @1 @2 v80 v90 o4 c4", 0, ["C-4 02 5A @ v"]);

section("slots");

const busy = read("#amk 2\n#0 t40 v200 y10 o4 c4 d4\n#1 o4 c4 v100 d4\n#2 t30 w200 y5 v80 q7F $ED $7F $E0 o4 c4");
if (typeof busy === "string") {
	check("the slot song compiles", false, busy);
} else {
	const slots = effectSlots(busy.effects, busy.grid);
	check("a channel's slots are its busiest row, less its instrument and volume", slots[0] === 2, String(slots));
	check("a channel whose only commands are volumes has one slot", slots[1] === 1, String(slots));
	check("no channel has more than four slots", slots[2] === 4, String(slots));
	check("a channel with no commands still has one slot", slots[3] === 1, String(slots));
}
