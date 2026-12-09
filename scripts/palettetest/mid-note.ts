/** `palettetest`: which buttons the palette offers between a held note and its `^`, and that each one offered leaves the note one note. */

import "../localize";
import { OFFERED, resolveEntry } from "../../web/src/app/editor/command-palette/catalog";
import { midNoteEffect } from "../../web/src/app/editor/command-palette/mid-note";
import { check, section } from "../harness";
import { build } from "../pianorolltest/support";
import { DIALECTS } from "./support";

section("mid-note");

const amk4 = DIALECTS[2];
const resolved = OFFERED.map((entry) => resolveEntry(entry, amk4.target, { beforeChannels: false }));
const effect = (key: string) => {
	const entry = resolved.find((each) => each.key === key);
	return entry ? midNoteEffect(entry) : "missing";
};

// Spot checks against the driver: the voice hears these at the tie, the next
// note hears these, and these key the note off or crash.
for (const [key, want] of [
	["text:p", "now"],
	["hex:223", "now"], // $DF vibrato off
	["text:v", "now"],
	["text:y", "now"],
	["text:q", "now"],
	["hex:237:adsr", "now"],
	["text:@", "next-note"],
	["text:o", "next-note"],
	["text:h", "next-note"],
	["hex:236", "next-note"], // $EC pitch envelope
	["hex:221", "bend"], // $DD
	["hex:244", "now"], // $F4 $01, legato
	["text:[", "breaks"],
	["text:(n)", "breaks"],
] as const) {
	check(`${key} mid-note is ${want}`, effect(key) === want, effect(key));
}

// Every button offered mid-note compiles there and the note plays on as one.
for (const entry of resolved.filter((each) => midNoteEffect(each) === "now")) {
	const song = `${amk4.marker}\n#0 o4 c2 ${entry.text} ^2 r2\n`;
	const built = build(song);
	if (typeof built === "string") {
		check(`${entry.key} compiles mid-note`, false, built);
		continue;
	}

	const notes = built.timeline.notes.filter((note) => note.channel === 0);
	check(
		`${entry.key} leaves the note one note`,
		notes.length === 1 && notes[0].tick === 0 && notes[0].ticks === 192,
		notes.map((note) => `${note.tick}+${note.ticks}`).join(" "),
	);
}
