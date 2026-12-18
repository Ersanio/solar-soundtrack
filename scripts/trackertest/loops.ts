/** `trackertest`: every pass a channel plays of a loop, joined to the text that wrote it, and the pattern matrix's cells. */

import "../localize";
import { readLoops } from "@amk/tokens/commands/loops";
import { type LoopPass, loopPasses, matrixOf, shortTag } from "../../web/src/app/editor/views/tracker/tracker-loops";
import { notesByChannel, patternsOf } from "../../web/src/app/editor/views/tracker/tracker-rows";
import { check, section } from "../harness";
import { type Built, build, playable } from "../pianorolltest/support";

function passesOf(source: string, built: Built): LoopPass[][] {
	return loopPasses({
		loops: built.timeline.loops,
		reading: readLoops(source, built.index),
		noteMap: built.result.noteMap ?? [],
		commandMap: built.result.commandMap ?? [],
		ticks: playable(built),
	});
}

/** A pass as `tag tick+ticks pass/count depth kind`, and the text it names. */
function describe(source: string, pass: LoopPass): string {
	const text = pass.text ? source.slice(pass.text.start, pass.text.end) : "?";
	const caret = pass.caret ? source.slice(pass.caret.start, pass.caret.end) : "?";
	return `${pass.tag} ${pass.tick}+${pass.ticks} ${pass.pass + 1}/${pass.count} d${pass.depth} ${pass.kind} «${text}» ^${caret}`;
}

function expectPasses(name: string, source: string, channel: number, want: readonly string[]): void {
	const built = build(source);
	if (typeof built === "string") {
		check(`${name}: compiles`, false, built);
		return;
	}

	const got = passesOf(source, built)[channel].map((pass) => describe(source, pass));
	check(
		name,
		got.join("\n") === want.join("\n"),
		`want\n          ${want.join("\n          ")}\n        got\n          ${got.join("\n          ")}`,
	);
}

section("passes");

expectPasses("a loop played where it is written", "#amk 2\n#0 o4 [c8 d8]2 e4", 0, [
	"[ ] 0+48 1/2 d0 declaration «[c8 d8]2» ^c8",
	"[ ] 48+48 2/2 d0 declaration «[c8 d8]2» ^c8",
]);

// The recall is drawn as its own passes, each naming the `(1)3` that plays them,
// which is what the loop inspector needs to tell it from the declaration.
expectPasses("a labelled loop and its recall", "#amk 2\n#0 o4 (1)[c8 d8]2 e4 (1)3", 0, [
	"(1) 0+48 1/2 d0 declaration «(1)[c8 d8]2» ^c8",
	"(1) 48+48 2/2 d0 declaration «(1)[c8 d8]2» ^c8",
	"(1) 144+48 1/3 d0 recall «(1)3» ^c8",
	"(1) 192+48 2/3 d0 recall «(1)3» ^c8",
	"(1) 240+48 3/3 d0 recall «(1)3» ^c8",
]);

expectPasses("a star recalls the last loop", "#amk 2\n#0 o4 [c8 d8]2 e4 *2", 0, [
	"[ ] 0+48 1/2 d0 declaration «[c8 d8]2» ^c8",
	"[ ] 48+48 2/2 d0 declaration «[c8 d8]2» ^c8",
	"* 144+48 1/2 d0 recall «*2» ^c8",
	"* 192+48 2/2 d0 recall «*2» ^c8",
]);

expectPasses("a superloop", "#amk 2\n#0 o4 [[c8 d8]]2 e4", 0, [
	"[[ ]] 0+48 1/2 d0 sub «[[c8 d8]]2» ^c8",
	"[[ ]] 48+48 2/2 d0 sub «[[c8 d8]]2» ^c8",
]);

// A loop inside a superloop plays inside each of its passes, one lane in.
expectPasses("a loop inside a superloop", "#amk 2\n#0 o4 [[ [c16 d16]2 e8 ]]2", 0, [
	"[[ ]] 0+72 1/2 d0 sub «[[ [c16 d16]2 e8 ]]2» ^c16",
	"[ ] 0+24 1/2 d1 declaration «[c16 d16]2» ^c16",
	"[ ] 24+24 2/2 d1 declaration «[c16 d16]2» ^c16",
	"[[ ]] 72+72 2/2 d0 sub «[[ [c16 d16]2 e8 ]]2» ^c16",
	"[ ] 72+24 1/2 d1 declaration «[c16 d16]2» ^c16",
	"[ ] 96+24 2/2 d1 declaration «[c16 d16]2» ^c16",
]);

// A pass past the end of the song's one pass is not drawn, and one running over
// it is cut there.
expectPasses("passes cut at the song's end", "#amk 2\n#0 o4 [c4 d4]4\n#1 o4 c1 c4", 0, [
	"[ ] 0+96 1/4 d0 declaration «[c4 d4]4» ^c4",
	"[ ] 96+96 2/4 d0 declaration «[c4 d4]4» ^c4",
	"[ ] 192+48 3/4 d0 declaration «[c4 d4]4» ^c4",
]);

section("tags");

function expectTags(name: string, source: string, want: string): void {
	const built = build(source);
	const got = typeof built === "string" ? built : passesOf(source, built)[0].map(shortTag).join(" ");
	check(name, got === want, `want ${want}, got ${got}`);
}

expectTags("a loop, and a star calling it", "#amk 2\n#0 o4 [c8 d8]2 e4 *2", "[ [ * *");
expectTags("a labelled loop is told from a call to it", "#amk 2\n#0 o4 (22)[c8 d8]2 e4 (22)2", "(22)[ (22)[ (22) (22)");
expectTags("a superloop", "#amk 2\n#0 o4 [[c8 d8]]2 e4", "[[ [[");

section("matrix");

{
	const source = "#amk 2\n#0 o4 c1 / (1)[c4 d4]2\n#1 o4 c1 / r1\n#2 o4 r1 / r1";
	const built = build(source);
	if (typeof built === "string") {
		check("the matrix song compiles", false, built);
	} else {
		const grid = patternsOf(playable(built), built.timeline.loopTick, 12, 16);
		const matrix = matrixOf(grid, passesOf(source, built), notesByChannel(built.timeline.notes));
		const cell = (pattern: number, channel: number): string => {
			const at = matrix[pattern]?.[channel];
			return at ? `${at.loop?.tag ?? "-"}${at.notes ? "•" : ""}` : "?";
		};

		check("the matrix has a row per pattern", matrix.length === grid.patterns.length, String(matrix.length));
		check("the loop point opens the second pattern", grid.loopPattern === 1, String(grid.loopPattern));
		check("a pattern of notes and no loop", cell(0, 0) === "-•", cell(0, 0));
		check("a pattern a loop plays in", cell(1, 0) === "(1)•", cell(1, 0));
		check("a pattern of rests", cell(1, 1) === "-", cell(1, 1));
		check("a channel of silence", cell(0, 2) === "-", cell(0, 2));
	}
}
