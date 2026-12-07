/** `trackertest`: each key the tracker writes, held to the walk of the text it wrote. */

import "../localize";
import { NOTE_MIN } from "@amk/core/hardcoded-tables";
import { section } from "../harness";
import { expectKey } from "./support";

/** The written byte of a note in octave `octave`, `semitone` up from its C. */
const at = (octave: number, semitone: number): number => NOTE_MIN + (octave - 1) * 12 + semitone;
const hex = (octave: number, semitone: number): string => `$${at(octave, semitone).toString(16)}`;

section("a note typed");

// A note typed into an empty channel opens it, and lasts to the end of the song,
// since nothing comes after it.
expectKey(
	"a note into a channel the song does not use",
	"#amk 2\n#0 o4 c4 d4 e4 f4",
	5,
	{ tick: 0 },
	{ kind: "note", written: at(4, 0) },
	{ plays: [`0+192 ${hex(4, 0)}`], contains: "#5", playsFor: 192 },
);

expectKey(
	"a note into a rest lasts to the next note",
	"#amk 2\n#0 o4 c4 r4 e4",
	0,
	{ tick: 48 },
	{ kind: "note", written: at(4, 2) },
	{ plays: [`0+48 ${hex(4, 0)}`, `48+48 ${hex(4, 2)}`, `96+48 ${hex(4, 4)}`] },
);

// Typed over a note that starts on the row, the note keeps its length and is
// only given the new pitch.
expectKey(
	"a note typed over a note retunes it",
	"#amk 2\n#0 o4 c4 d2 e4",
	0,
	{ tick: 48 },
	{ kind: "note", written: at(4, 7) },
	{ plays: [`0+48 ${hex(4, 0)}`, `48+96 ${hex(4, 7)}`, `144+48 ${hex(4, 4)}`] },
);

// Typed into the middle of a held note, the new note cuts it and lasts to where
// it would have ended.
expectKey(
	"a note typed into a held note cuts it",
	"#amk 2\n#0 o4 c2 d4",
	0,
	{ tick: 48 },
	{ kind: "note", written: at(4, 4) },
	{ plays: [`0+48 ${hex(4, 0)}`, `48+48 ${hex(4, 4)}`, `96+48 ${hex(4, 2)}`] },
);

// A row past the song's end has nothing to last until, so the note is one row.
expectKey(
	"a note typed past the end is one row",
	"#amk 2\n#0 o4 c4 d4",
	0,
	{ tick: 96 },
	{ kind: "note", written: at(4, 4) },
	{ plays: [`0+48 ${hex(4, 0)}`, `48+48 ${hex(4, 2)}`, `96+12 ${hex(4, 4)}`], playsFor: 108 },
);

// A body is one text however many passes play it: a note typed in the third
// pass is in every pass.
expectKey(
	"a note typed into a recall pass is in every pass",
	"#amk 2\n#0 o4 (1)[c8 r8]2 (1)2",
	0,
	{ tick: 120 },
	{ kind: "note", written: at(4, 4) },
	{
		plays: [0, 48, 96, 144].flatMap((tick) => [`${tick}+24 ${hex(4, 0)}`, `${tick + 24}+24 ${hex(4, 4)}`]),
	},
);

section("a note-off");

expectKey(
	"a note-off in a held note ends it there",
	"#amk 2\n#0 o4 c2 d4",
	0,
	{ tick: 48 },
	{ kind: "off" },
	{ plays: [`0+48 ${hex(4, 0)}`, `96+48 ${hex(4, 2)}`] },
);

expectKey(
	"a note-off on a note's row takes the note away",
	"#amk 2\n#0 o4 c4 d4 e4",
	0,
	{ tick: 48 },
	{ kind: "off" },
	{ plays: [`0+48 ${hex(4, 0)}`, `96+48 ${hex(4, 4)}`] },
);

expectKey(
	"a note-off in silence does nothing",
	"#amk 2\n#0 o4 c4 r4 e4",
	0,
	{ tick: 60 },
	{ kind: "off" },
	{ nothing: true },
);

section("a cell cleared");

// Clearing a note that the one before runs straight into lets that one ring on
// over it, as a tracker does with a note and no note-off.
expectKey(
	"a cleared note lets the note before ring on",
	"#amk 2\n#0 o4 c4 d4 e4",
	0,
	{ tick: 48 },
	{ kind: "clear" },
	{ plays: [`0+96 ${hex(4, 0)}`, `96+48 ${hex(4, 4)}`] },
);

expectKey(
	"a cleared note after a rest is taken away",
	"#amk 2\n#0 o4 c4 r4 d4 e4",
	0,
	{ tick: 96 },
	{ kind: "clear" },
	{ plays: [`0+48 ${hex(4, 0)}`, `144+48 ${hex(4, 4)}`] },
);

expectKey(
	"a cleared note-off lets the note before ring to the next",
	"#amk 2\n#0 o4 c4 r4 e4",
	0,
	{ tick: 48 },
	{ kind: "clear" },
	{ plays: [`0+96 ${hex(4, 0)}`, `96+48 ${hex(4, 4)}`] },
);

expectKey(
	"a cleared empty cell does nothing",
	"#amk 2\n#0 o4 c4 r4 e4",
	0,
	{ tick: 60 },
	{ kind: "clear" },
	{ nothing: true },
);

section("a note transposed");

expectKey(
	"a semitone up",
	"#amk 2\n#0 o4 c4 d4",
	0,
	{ tick: 48 },
	{ kind: "transpose", keys: 1 },
	{ plays: [`0+48 ${hex(4, 0)}`, `48+48 ${hex(4, 3)}`] },
);

expectKey(
	"an octave down",
	"#amk 2\n#0 o4 c4 d4",
	0,
	{ tick: 48 },
	{ kind: "transpose", keys: -12 },
	{ plays: [`0+48 ${hex(4, 0)}`, `48+48 ${hex(3, 2)}`] },
);

// The held note is the one moved when none starts on the row.
expectKey(
	"a held note is transposed from any of its rows",
	"#amk 2\n#0 o4 c2 d4",
	0,
	{ tick: 60 },
	{ kind: "transpose", keys: 12 },
	{ plays: [`0+96 ${hex(5, 0)}`, `96+48 ${hex(4, 2)}`] },
);

expectKey(
	"nothing to transpose in silence",
	"#amk 2\n#0 o4 c4 r4",
	0,
	{ tick: 60 },
	{ kind: "transpose", keys: 1 },
	{ nothing: true },
);

section("other channels");

expectKey(
	"a note typed on one channel leaves the others alone",
	"#amk 2\n#0 o4 c4 d4 e4 f4\n#1 o3 c2 g2\n#3 o5 c1",
	1,
	{ tick: 48 },
	{ kind: "note", written: at(4, 0) },
	{ plays: [`0+48 ${hex(3, 0)}`, `48+48 ${hex(4, 0)}`, `96+96 ${hex(3, 7)}`] },
);
