/** `tokentest`: remote code hazards, a call or a raw `$FC` of no type and a call whose body holds nothing (`SST0530`), and one that runs a label loop's body (`SST0540`). */

import "../localize";
import { tokenize } from "@amk/tokens";
import { remoteHazards } from "@amk/tokens/remote-hazards";
import { check, section } from "../harness";

/** What `channel` raises below a `(!1)` body holding `body`, with each finding's text. */
function found(body: string, channel: string, target = "#amk 2") {
	const source = `${target}\n(!1)[${body}]\n#0 @0 ${channel} o4 c4\n`;
	const all = remoteHazards(source, tokenize(source));
	return {
		all,
		texts: all.map((d) => source.slice(d.span.start, d.span.end)),
		said: JSON.stringify(all),
	};
}

section("a remote call of no type is SST0530");
{
	// `cmdFC` stores any other type in the normal slot, and nothing tests for it (`Commands.asm:1260-1269`).
	const nine = found(" v200 ", "(!1, 9)");
	check(
		"(!1, 9) is a warning on the call",
		nine.all.length === 1 &&
			nine.all[0].code === "SST0530" &&
			nine.all[0].severity === "warning" &&
			nine.texts[0] === "(!1, 9)" &&
			nine.all[0].message.startsWith("There is no remote code type 9"),
		nine.said,
	);
	check("type 3 is an event", found(" v200 ", "(!1, 3)").all.length === 0);
	check("type 1 with its wait is", found(" v200 ", "(!1, 1, 8)").all.length === 0);
	// By the byte, which is what `cmdFC` compares.
	check("-1 is", found(" v200 ", "(!1, -1)").all.length === 0);
	check("and so is 255, the same byte", found(" v200 ", "(!1, 255)").all.length === 0);

	const raw = found(" v200 ", "$FC $00 $00 $09 $00");
	check("a raw $FC of type $09", raw.texts.join() === "$FC $00 $00 $09 $00", raw.said);
	check("and not of $04", found(" v200 ", "$FC $00 $00 $04 $00").all.length === 0);
	// `#amk 1`'s `$FC` is remote gain, two arguments and no type.
	check("nor #amk 1's remote gain", found(" v200 ", "$FC $10 $08", "#amk 1").all.length === 0);
}

section("a call whose body holds nothing is SST0530");
{
	const empty = found(" ", "(!1, 3)");
	check(
		"an empty body",
		empty.all.length === 1 &&
			empty.texts[0] === "(!1, 3)" &&
			empty.all[0].message === "(!1) has nothing in it, so this call runs nothing.",
		empty.said,
	);
	check("a body of a comment is empty too", found(" ; nothing\n", "(!1, 3)").all.length === 1);
	// Types 0, 7 and 8 discard the address (`Commands.asm:1247-1258`).
	check("a type that runs no code is not", found(" ", "(!1, 0)").all.length === 0);
	check("a body with a command is not", found(" v200 ", "(!1, 3)").all.length === 0);
	// A call with no body is SST0509's, which the parser raises.
	check(
		"nor a call with no body",
		remoteHazards("#amk 2\n#0 @0 (!2, 3) o4 c4\n", tokenize("#amk 2\n#0 @0 (!2, 3) o4 c4\n")).length === 0,
	);
}

section("a call into a label loop's slot is SST0540");
{
	// A label loop files its body at its label plus one (Music.cpp:1156), in the array a remote call
	// reads (:1119-1120), so (!1) with no body of its own runs (0)'s notes.
	const source = "#amk 2\n#0 @0 o4 (0)[c8 d8] (!1, -1) c4\n";
	const all = remoteHazards(source, tokenize(source));
	const call = source.indexOf("(!1, -1)");
	check(
		"(!1, -1) after (0)[c8 d8] is severe on the call",
		all.length === 1 &&
			all[0].code === "SST0540" &&
			all[0].severity === "severe" &&
			all[0].span.start === call &&
			all[0].span.end === call + "(!1, -1)".length &&
			all[0].message.startsWith("No remote code (!1) is defined, but label loop (0) is stored in the same slot"),
		JSON.stringify(all),
	);
	const codes = (text: string): string =>
		remoteHazards(text, tokenize(text))
			.map((d) => d.code)
			.join();
	check("(!2) after (1)[ ] too", codes("#amk 2\n#0 @0 o4 (1)[c8] (!2, 3) c4\n") === "SST0540");
	check("not (!1) after (1)[ ], a slot away", codes("#amk 2\n#0 @0 o4 (1)[c8] (!1, 3) c4\n") === "");
	// Types 0, 7 and 8 discard the address (`Commands.asm:1247-1258`).
	check("nor a type that runs no code", codes("#amk 2\n#0 @0 o4 (0)[c8 d8] (!1, 0) c4\n") === "");
	// The pointer is read when the call is parsed, so a loop below it is SST0509's.
	check("nor a call above the loop", codes("#amk 2\n#0 @0 o4 (!1, -1) c4 (0)[c8 d8]\n") === "");
	check("nor a call to a real remote body", found(" v200 ", "(!1, -1)").all.length === 0);
}
