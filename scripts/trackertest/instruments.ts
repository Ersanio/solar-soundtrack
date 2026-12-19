/** `trackertest`: the instruments list, the instrument in force on a row, and a note typed with an instrument. */

import "../localize";
import { NOTE_MIN } from "@amk/core/hardcoded-tables";
import { tokenize } from "@amk/tokens";
import {
	instrumentAt,
	instrumentList,
	noteAtRow,
	sampleTitle,
	writableInstrument,
} from "../../web/src/app/editor/views/tracker/tracker-instruments";
import { check, section } from "../harness";
import { expectKey, read } from "./support";

const at = (octave: number, semitone: number): number => NOTE_MIN + (octave - 1) * 12 + semitone;

section("the list");

const DEFINED = [
	"#amk 2",
	"#instruments",
	"{",
	'  "drums/kick.brr" $8F $E0 $00 $03 $00',
	'  "snare.BRR" $8F $E0 $00 $03 $00',
	'  "other/kick.brr" $8F $E0 $00 $03 $00',
	'  "drums/kick.brr" $8F $E0 $00 $07 $00',
	"  @3 $8F $E0 $00 $03 $00",
	"  n1F $8F $E0 $00 $03 $00",
	"}",
	"#0 @0 c4",
].join("\n");

const rows = instrumentList({
	played: new Set([9, 0, 21, 19]),
	definitions: tokenize(DEFINED).instruments,
	sampleName: (srcn) => (srcn === 3 ? "03 SMW @3.brr" : null),
});
const numbers = rows.map((row) => row.number);
const stock = [...Array.from({ length: 19 }, (_, n) => n), 21, 22, 23, 24, 25, 26, 27, 28, 29];
check(
	"every stock instrument and drum is listed, used or not",
	stock.every((n) => numbers.includes(n)),
	numbers.join(),
);
check("@20 is not, and @19 only where a note plays it", !numbers.includes(20) && numbers.includes(19));
check(
	"in number order",
	numbers.every((n, index) => index === 0 || numbers[index - 1] < n),
	numbers.join(),
);

const shown = rows
	.filter((row) => [0, 4, 9, 21, 29].includes(row.number) || row.custom !== null)
	.map((row) => `${row.label} ${row.name}`);
check(
	"stock instruments by their names, customs by their samples, duplicates numbered from (2)",
	shown.join(" | ") ===
		[
			"@0 Flute",
			"@4 Cello",
			"@9 Piano",
			"@21 Bass Drum",
			"@29 Power Set",
			"@30 kick",
			"@31 snare",
			"@32 kick (2)",
			"@33 kick (3)",
			"@34 03 SMW @3",
			"@35 noise at clock $1F",
		].join(" | "),
	shown.join(" | "),
);
check(
	"an unused custom instrument is listed, and carries its entry",
	rows.find((row) => row.number === 31)?.custom?.sample.form === "file",
);
check("a stock instrument carries no entry", rows[0].custom === null);
check("a sample's folders and .brr are not its name", sampleTitle("a\\b/c.BRR") === "c");

check("@19 and @20 have no @ to write", !writableInstrument(19) && !writableInstrument(20));
check("stock, drum and custom ones do", [0, 18, 21, 29, 30, 45].every(writableInstrument));

section("in force on a row");

const song = read("#amk 2\n#0 @3 c4 r4 @5 r4 d4 @7 e4");
if (typeof song === "string") {
	check("the song compiles", false, song);
} else {
	const notes = song.notes[0];
	const effects = song.effects[0];
	check("a note starting on the row", instrumentAt(notes, effects, 0, 12) === 3);
	check("a rest after it keeps it", instrumentAt(notes, effects, 48, 60) === 3);
	check("an @ written in a rest takes over from it", instrumentAt(notes, effects, 96, 108) === 5);
	check("a note on the row plays its own", instrumentAt(notes, effects, 192, 204) === 7);
	const volume = read("#amk 2\n#0 @3 o4 c4 r4 v10 r4 c4");
	check(
		"a v in a rest does not",
		typeof volume !== "string" && instrumentAt(volume.notes[0], volume.effects[0], 96, 108) === 3,
	);
	check("a channel that has played nothing has none", instrumentAt(song.notes[1], song.effects[1], 0, 12) === null);
	check("the note held across a row is the row's", noteAtRow(notes, 24, 36)?.tick === 0);
	check("nothing on a rest row", noteAtRow(notes, 48, 60) === null);
}

section("a note typed with an instrument");

expectKey(
	"a note with another instrument writes its @, which the notes after keep",
	"#amk 2\n#0 @0 o4 c4 r4 e4",
	0,
	{ tick: 48 },
	{ kind: "note", written: at(4, 2), instrument: 5 },
	{ contains: "@5", instruments: [0, 5, 5] },
);

expectKey(
	"over a note starting on the row, the note is written again on the instrument",
	"#amk 2\n#0 @0 o4 c4 d4 e4",
	0,
	{ tick: 48 },
	{ kind: "note", written: at(4, 2), instrument: 9 },
	{ contains: "@9", instruments: [0, 9, 9] },
);

expectKey(
	"a custom instrument is written as its own number",
	"#amk 2\n#instruments\n{\n  @0 $8F $E0 $00 $03 $00\n}\n#0 @0 o4 c4 r4 e4",
	0,
	{ tick: 48 },
	{ kind: "note", written: at(4, 2), instrument: 30 },
	{ contains: "@30", instruments: [0, 30, 30] },
);

expectKey(
	"a drum is its own note",
	"#amk 2\n#0 @0 o4 c4 r4 e4",
	0,
	{ tick: 48 },
	{ kind: "note", written: at(4, 2), instrument: 21 },
	{ contains: "@21 c", instruments: [0, 21, 21] },
);

expectKey(
	"no instrument writes no @",
	"#amk 2\n#0 @0 o4 c4 r4 e4",
	0,
	{ tick: 48 },
	{ kind: "note", written: at(4, 2), instrument: null },
	{ instruments: [0, 0, 0] },
);
