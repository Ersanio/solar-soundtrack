/** `tokentest`: remote code hazards, a call or a raw `$FC` of no type and a call whose body holds nothing (`SST0530`). */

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
