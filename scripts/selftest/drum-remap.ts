/** `selftest`: which notes the `@21`-`@29` drum remap folds into. */

import "../localize";
import { SST } from "@amk/core/messages/sst";
import { check, section } from "../harness";
import { compile, expectBytes } from "./support";

section("which notes the drum remap folds into");
{
	// `instrument[channel]` is written by `@` alone (Music.cpp:908), copied into
	// the loop block by `[` and never copied back (Music.cpp:1239), and cleared
	// by the first pitched note it folds unless the channel is #6 or #7 under
	// #amk (Music.cpp:2178-2183). `tokentest` mirrors every song here on the
	// source side; these are the bytes it mirrors.
	const PREFIX = [0xfa, 0x04, 0x00, 0xfa, 0x06, 0x01];
	const body = (source: string) => compile(source).data!.slice(22);

	expectBytes("on #0 the first note is the drum and the second is not", body("#amk 4\n#0 @21 c8 d8\n"), [
		...PREFIX,
		0x18,
		0x7f,
		0xd0,
		0xa6,
		0x00,
	]);
	expectBytes("on #6 both are", body("#amk 4\n#6 @21 c8 d8\n"), [...PREFIX, 0x18, 0x7f, 0xd0, 0xd0, 0x00]);
	// #am4's own prefix is `$FA $7F $04`; the notes are what is being pinned.
	expectBytes(
		"under #am4 #6 clears like any other channel",
		body("#am4\n#6 @21 c8 d8\n").slice(6),
		[0x18, 0x7f, 0xd0, 0xa6, 0x00],
	);
	expectBytes("a rest is not folded and clears nothing", body("#amk 4\n#0 @21 r8 c8\n"), [
		...PREFIX,
		0x18,
		0x7f,
		0xc7,
		0xd0,
		0x00,
	]);

	// The `[ ]` copy: `E9 <ptr> 02` is the call, and the loop block follows the channel.
	expectBytes("a drum @ inside a [ ] does not survive the ]", body("#amk 4\n#0 [ @21 c8 ]2 d8\n"), [
		...PREFIX,
		0xe9,
		0x24,
		0x3e,
		0x02,
		0x18,
		0x7f,
		0xa6,
		0x00,
		0x18,
		0x7f,
		0xd0,
		0x00,
	]);
	expectBytes("and a body's @0 does not reach past it either", body("#amk 4\n#0 @21 [ @0 c8 ]2 d8\n"), [
		...PREFIX,
		0xe9,
		0x24,
		0x3e,
		0x02,
		0x18,
		0x7f,
		0xd0,
		0x00,
		0xda,
		0x00,
		0x18,
		0x7f,
		0xa4,
		0x00,
	]);
	expectBytes(
		"so a body's first note clears the copy and the note after is still a drum",
		body("#amk 4\n#0 @21 [ c8 ]2 d8\n"),
		[...PREFIX, 0xe9, 0x24, 0x3e, 0x02, 0x18, 0x7f, 0xd0, 0x00, 0x18, 0x7f, 0xd0, 0x00],
	);
	expectBytes("where a [[ ]] body's @0 is the channel's own", body("#amk 4\n#0 @21 [[ @0 c8 ]]2 d8\n"), [
		...PREFIX,
		0xe6,
		0x00,
		0xda,
		0x00,
		0x18,
		0x7f,
		0xa4,
		0xe6,
		0x01,
		0x18,
		0x7f,
		0xa6,
		0x00,
	]);
	expectBytes("and a [[ ]] inside a [ ] works on the copy", body("#amk 4\n#0 [ c8 [[ @21 d8 ]]2 e8 ]2 f8\n"), [
		...PREFIX,
		0xe9,
		0x24,
		0x3e,
		0x02,
		0x18,
		0x7f,
		0xa9,
		0x00,
		0x18,
		0x7f,
		0xa4,
		0xe6,
		0x00,
		0x18,
		0x7f,
		0xd0,
		0xe6,
		0x01,
		0x18,
		0x7f,
		0xa8,
		0x00,
	]);

	// A raw `$DA` emits and leaves `instrument[channel]` alone.
	expectBytes("a $DA between two notes on #6 leaves the second a drum", body("#amk 4\n#6 @21 c8 $DA $00 d8\n"), [
		...PREFIX,
		0x18,
		0x7f,
		0xd0,
		0xda,
		0x00,
		0xd0,
		0x00,
	]);
	expectBytes("and on #0 the first note has already cleared it", body("#amk 4\n#0 @21 c8 $DA $00 d8\n"), [
		...PREFIX,
		0x18,
		0x7f,
		0xd0,
		0xda,
		0x00,
		0xa6,
		0x00,
	]);
}

section("a drum a loop's end loses or revives is SST0542");
{
	// The bytes above, held to the instrument as the loop left it: the first note after a `]` that
	// disagrees with it about the drum is SST0542, a warning on the note's letter, and once only.
	const findings = (source: string) => {
		const found = compile(source).diagnostics.filter((d) => d.code === "SST0542");
		return {
			found,
			at: found.map((d) => d.span.start),
			said: found.map((d) => `${d.span.start} ${d.message}`).join("; "),
		};
	};

	const lost = "#amk 4\n#6 @0 o4 [@21 a8 a8]2 a8 a8\n";
	const lostFound = findings(lost);
	check(
		"on #6 an @21 inside the loop is lost after it",
		lostFound.found.length === 1 &&
			lostFound.found[0].severity === "warning" &&
			lostFound.at[0] === lost.indexOf("]2 a8") + 3 &&
			lostFound.found[0].span.end === lostFound.at[0] + 1 &&
			lostFound.found[0].message === SST["0542.lost"](21),
		lostFound.said,
	);

	const usedUp = "#amk 4\n#0 o4 @21 [a8 a8]2 a8 a8\n";
	const usedUpFound = findings(usedUp);
	check(
		"on #0 a drum the loop used up is revived after it",
		usedUpFound.found.length === 1 &&
			usedUpFound.at[0] === usedUp.indexOf("]2 a8") + 3 &&
			usedUpFound.found[0].message === SST["0542.revived"](21),
		usedUpFound.said,
	);

	const replaced = "#amk 4\n#6 o4 @21 [@0 a8]2 a8\n";
	const replacedFound = findings(replaced);
	check(
		"and on #6 one the loop replaced",
		replacedFound.found.length === 1 &&
			replacedFound.at[0] === replaced.indexOf("]2 a8") + 3 &&
			replacedFound.found[0].message === SST["0542.revived"](21),
		replacedFound.said,
	);

	// The next loop copies the stale instrument in (Music.cpp:1239), so its first note is the one.
	const nested = "#amk 4\n#6 @0 o4 [@21 a8]2 [a8]2 a8\n";
	const nestedFound = findings(nested);
	check(
		"a note in the next loop is the first after it",
		nestedFound.found.length === 1 && nestedFound.at[0] === nested.indexOf("[a8") + 1,
		nestedFound.said,
	);

	check(
		"not across a [[ ]], which writes the channel's own",
		findings("#amk 4\n#0 o4 @21 [[a8 a8]]2 a8 a8\n").found.length === 0,
	);
	check(
		"nor where the @ is written again after the loop",
		findings("#amk 4\n#6 @0 o4 [@21 a8]2 @21 a8\n").found.length === 0,
	);
	check("nor where both agree the note is pitched", findings("#amk 4\n#0 @0 o4 [@21 a8]2 a8\n").found.length === 0);
	check(
		"nor where the loop changed only a pitched instrument",
		findings("#amk 4\n#0 @0 o4 [@1 a8]2 a8\n").found.length === 0,
	);
}
