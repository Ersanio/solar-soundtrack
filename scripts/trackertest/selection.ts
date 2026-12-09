/** `trackertest`: a selected range of rows — each key the roll's selection takes, copy, and paste — held to the walk of the text it wrote. */

import "../localize";
import { NOTE_MIN } from "@amk/core/hardcoded-tables";
import { compiler } from "@amk/compiler";
import { readLoops } from "@amk/tokens/commands/loops";
import { isWrap, wrapEdits, wrapVerdict } from "../../web/src/app/editor/command-palette/loop-wrap";
import { notesInRange, spanOfItems } from "../../web/src/app/editor/views/piano-roll/roll-selection";
import { type Clip, clipOfRange, pastedAt } from "../../web/src/app/editor/views/piano-roll/roll-clipboard";
import { songReading, takeEdits } from "../../web/src/app/editor/views/piano-roll/roll-write/take-edits";
import { type RangeOp, rangeEdit } from "../../web/src/app/editor/views/tracker/tracker-edit";
import { check, section } from "../harness";
import { ARAM, OPTIONS, build, strip } from "../pianorolltest/support";
import { tokenize } from "@amk/tokens";
import { type EditWriter, expectEdit, heard } from "./support";

const at = (octave: number, semitone: number): number => NOTE_MIN + (octave - 1) * 12 + semitone;
const hex = (octave: number, semitone: number): string => `$${at(octave, semitone).toString(16)}`;

const range =
	(from: number, end: number, op: RangeOp): EditWriter =>
	(bar, context) =>
		rangeEdit({ strip: bar, context, from, end, op });

/** What a song's channel plays, off the walk, for a reading the edit leaves alone. */
function playsNow(source: string, channel: number): string[] {
	const built = build(source);
	return typeof built === "string" ? [] : heard(built, channel);
}

section("a range's keys");

expectEdit(
	"Delete takes the range's notes away and leaves the rows silent",
	"#amk 2\n#0 o4 c4 d4 e4 f4",
	0,
	range(48, 144, { kind: "delete" }),
	{ plays: [`0+48 ${hex(4, 0)}`, `144+48 ${hex(4, 5)}`], playsFor: 192 },
);

{
	const source = "#amk 2\n#0 o4 c4 @21 c4 @0 o4 e4 g4";
	const drum = playsNow(source, 0)[1];
	expectEdit(
		"Ctrl+Up transposes the range's pitched notes and leaves a drum alone",
		source,
		0,
		range(0, 144, { kind: "transpose", keys: 1 }),
		{ plays: [`0+48 ${hex(4, 1)}`, drum, `96+48 ${hex(4, 5)}`, `144+48 ${hex(4, 7)}`], contains: "@21 c" },
	);
}

expectEdit(
	"Ctrl+Shift+Down moves the range an octave down, only inside it",
	"#amk 2\n#0 o4 c4 d4 e4 f4",
	0,
	range(48, 96, { kind: "transpose", keys: -12 }),
	{ plays: [`0+48 ${hex(4, 0)}`, `48+48 ${hex(3, 2)}`, `96+48 ${hex(4, 4)}`, `144+48 ${hex(4, 5)}`] },
);

expectEdit(
	"Alt+Q moves the range's notes onto the row, at their own lengths",
	"#amk 2\n#0 o4 r=5 c=43 d4 r2",
	0,
	range(0, 96, { kind: "quantize", snap: 12 }),
	{ plays: [`0+43 ${hex(4, 0)}`, `48+48 ${hex(4, 2)}`] },
);

expectEdit(
	"Alt+L runs each of the range's notes on to the next",
	"#amk 2\n#0 o4 c8 r8 d8 r8 e4",
	0,
	range(0, 96, { kind: "legato" }),
	{ plays: [`0+48 ${hex(4, 0)}`, `48+48 ${hex(4, 2)}`, `96+48 ${hex(4, 4)}`] },
);

expectEdit("Ctrl+J glues the range's notes into one", "#amk 2\n#0 o4 c8 c8 d4", 0, range(0, 48, { kind: "glue" }), {
	plays: [`0+48 ${hex(4, 0)}`, `48+48 ${hex(4, 2)}`],
});

expectEdit(
	"Ctrl+B writes a copy of the range a bar later",
	"#amk 2\n#0 o4 c4 d4 r2 r1",
	0,
	range(0, 96, { kind: "duplicate", ticks: 192 }),
	{
		plays: [`0+48 ${hex(4, 0)}`, `48+48 ${hex(4, 2)}`, `192+48 ${hex(4, 0)}`, `240+48 ${hex(4, 2)}`],
		playsFor: 384,
	},
);

expectEdit(
	"a range with no notes in it writes nothing",
	"#amk 2\n#0 o4 c4 r4 e4",
	0,
	range(48, 96, { kind: "delete" }),
	{ nothing: true },
);

section("copy and paste");

/** The clip of a channel's rows, as Ctrl+C takes it. */
function copied(source: string, channel: number, from: number, end: number): Clip | null {
	const built = build(source);
	const bar = typeof built === "string" ? built : strip(source, built, channel);
	return typeof bar === "string" ? null : clipOfRange(bar, from, end);
}

const show = (clip: Clip | null): string =>
	clip === null
		? "null"
		: `${clip.ticks}: ${clip.notes.map((note) => `${note.offset}+${note.ticks} $${note.written.toString(16)}${note.drum === null ? "" : ` @${note.drum}`}`).join(" ")}`;

{
	const clip = copied("#amk 2\n#0 o4 c2 d4 e4", 0, 0, 48);
	check("a note is copied cut at the range's end", show(clip) === `48: 0+48 ${hex(4, 0)}`, show(clip));
}

{
	const clip = copied("#amk 2\n#0 o4 c4 d4 e4 f4", 0, 72, 144);
	check("a note starting before the range is not copied", show(clip) === `72: 24+48 ${hex(4, 4)}`, show(clip));
}

{
	const clip = copied("#amk 2\n#0 o4 [c4 d4]2", 0, 96, 192);
	check(
		"a loop's later pass is copied as it is heard",
		show(clip) === `96: 0+48 ${hex(4, 0)} 48+48 ${hex(4, 2)}`,
		show(clip),
	);
}

{
	const clip = copied("#amk 2\n#0 o4 c4 d4 e4 f4", 0, 192, 240);
	check("rows with no notes copy nothing", clip === null, show(clip));
}

const read = (text: string) =>
	songReading(text, compiler.compile({ source: text, aramAddress: ARAM, options: OPTIONS }), ARAM);

const paste =
	(clip: Clip | null, channel: number, tick: number): EditWriter =>
	(_bar, _context, source) => {
		if (clip === null) {
			return null;
		}

		const outcome = takeEdits(source, [{ channel, notes: pastedAt(clip, tick) }], "overwrite", read);
		return "refused" in outcome ? outcome : outcome.edit ? [outcome.edit] : null;
	};

{
	const source = "#amk 2\n#0 o4 c4 @21 c4 r2 r1";
	const clip = copied(source, 0, 0, 96);
	check("a drum is copied with its instrument", clip?.notes[1]?.drum === 21, show(clip));
	const drum = playsNow(source, 0)[1];
	expectEdit("a paste writes the rows over the cursor's, a drum as its own @", source, 0, paste(clip, 0, 192), {
		plays: [`0+48 ${hex(4, 0)}`, drum, `192+48 ${hex(4, 0)}`, drum.replace(/^48\+/, "240+")],
		contains: "@21 c",
		playsFor: 384,
	});
}

{
	const source = "#amk 2\n#0 o4 c4 d4 e4 f4\n#1 o4 r1";
	const clip = copied(source, 0, 0, 96);
	expectEdit("a paste onto another channel writes over its rest", source, 1, paste(clip, 1, 48), {
		plays: [`48+48 ${hex(4, 0)}`, `96+48 ${hex(4, 2)}`],
	});
}

{
	const source = "#amk 2\n#0 o4 c4 d4 [e4]2";
	const clip = copied(source, 0, 0, 96);
	const outcome = clip ? takeEdits(source, [{ channel: 0, notes: pastedAt(clip, 48) }], "overwrite", read) : null;
	check(
		"a pasted note landing on a loop is left out and counted",
		outcome !== null && !("refused" in outcome) && outcome.dropped === 1,
		JSON.stringify(outcome),
	);
}

section("a range wrapped in a loop");

/** Ctrl+L: the range's notes as the run the loop buttons wrap. */
const wrap =
	(from: number, end: number): EditWriter =>
	(bar, _context, source) => {
		const index = tokenize(source);
		const verdict = wrapVerdict({
			source,
			index,
			reading: readLoops(source, index),
			run: spanOfItems(bar, notesInRange(bar, from, end - 1)),
			want: "loop",
		});
		return isWrap(verdict) ? wrapEdits(verdict) : verdict;
	};

expectEdit("Ctrl+L wraps the range's rows in a loop played twice", "#amk 2\n#0 o4 c4 d4 e4 f4", 0, wrap(48, 144), {
	plays: [
		`0+48 ${hex(4, 0)}`,
		`48+48 ${hex(4, 2)}`,
		`96+48 ${hex(4, 4)}`,
		`144+48 ${hex(4, 2)}`,
		`192+48 ${hex(4, 4)}`,
		`240+48 ${hex(4, 5)}`,
	],
	contains: "[ d4 e4 ]2",
});

expectEdit("a range cutting through a loop is refused", "#amk 2\n#0 o4 c4 [d4 e4]2 f4", 0, wrap(0, 96), {
	refused: true,
});
