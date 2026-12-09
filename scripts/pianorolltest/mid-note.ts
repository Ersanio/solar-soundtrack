/** `pianorolltest`: a command written at the command lane's marker, the note or rest held across it split there, held to the walk: the channel plays what it did and the command runs on the marked tick. */

import { midNoteAt, midNoteEdit } from "../../web/src/app/editor/views/piano-roll/roll-mid-note";
import { check, section } from "../harness";
import { apply, build, played, strip } from "./support";

section("a command at the lane's marker");

/** `command` written at the marker on `tick` of channel 0, as the palette writes it there. */
function expectMarked(
	name: string,
	source: string,
	tick: number,
	command: string,
	want: { contains: string; runsAt?: number } | { nothing: true } | { bendRefused: true },
): void {
	const before = build(source);
	const bar = typeof before === "string" ? before : strip(source, before, 0);
	if (typeof before === "string" || typeof bar === "string") {
		check(`${name}: compiles to begin with`, false, typeof before === "string" ? before : (bar as string));
		return;
	}

	const landing = midNoteAt(bar, source, tick, before.result.stats?.targetAMKVersion ?? 4, { rests: true });
	if ("nothing" in want) {
		check(`${name}: no landing`, landing === null, JSON.stringify(landing));
		return;
	}

	if ("bendRefused" in want) {
		check(`${name}: a bend is refused`, landing?.bend?.refused != null, JSON.stringify(landing));
		return;
	}

	const written = landing?.refused === null ? midNoteEdit(source, landing, command) : null;
	if (!written) {
		check(`${name}: has a place`, false, JSON.stringify(landing));
		return;
	}

	const after = apply(source, [written.edit]);
	check(`${name}: written ${want.contains}`, after.includes(want.contains), JSON.stringify(after));
	const rebuilt = build(after);
	if (typeof rebuilt === "string") {
		check(`${name}: compiles`, false, rebuilt);
		return;
	}

	const was = played(before, 0).join(" ");
	const now = played(rebuilt, 0).join(" ");
	check(`${name}: the channel plays what it did`, was === now, `${was} -> ${now}`);
	if (want.runsAt !== undefined) {
		const ticks = rebuilt.timeline.commands.filter((each) => each.channel === 0).map((each) => each.tick);
		check(`${name}: the command runs at ${want.runsAt}`, ticks.includes(want.runsAt), JSON.stringify(ticks));
	}
}

expectMarked("inside a held note", "#amk 4\n#0 o4 c2 r2", 48, "v100", { contains: "c4 v100 ^4 r2", runsAt: 48 });

// The lane can mark a rest, which the tracker's cursor cannot: the rest goes on as a rest.
expectMarked("inside a rest", "#amk 4\n#0 o4 c4 r2 d4", 96, "v100", { contains: "c4 r4 v100 r4 d4", runsAt: 96 });
expectMarked("on a rest's own tick", "#amk 4\n#0 o4 c4 r4 d4", 48, "v100", { contains: "c4 v100 r4 d4", runsAt: 48 });
expectMarked("a bend in a rest", "#amk 4\n#0 o4 c4 r2 d4", 96, "", { bendRefused: true });

// A note's own head is the palette's aim at that note.
expectMarked("on a note's own tick", "#amk 4\n#0 o4 c4 d4", 48, "v100", { nothing: true });

// A body is one text: the marker in its second pass writes into every pass.
expectMarked("in a loop body", "#amk 4\n#0 o4 [c2]2", 144, "v100", { contains: "[c4 v100 ^4]2" });
