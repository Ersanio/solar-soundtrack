/** `selftest`: songs AddmusicK compiles without a word that the driver then plays wrong or not at all (`SST0702`, `SST0605`, `SST0703`, `SST0710`, `SST0711`, `SST0714`, `SST0720`), and the `#am4` `$DA` it crashes on (`SST0732`). */

import "../localize";
import { EMPTY_SAMPLE_NAME } from "@amk/core/hardcoded-tables";
import { SST } from "@amk/core/messages/sst";
import type { Severity } from "@amk/core/types";
import { check, section } from "../harness";
import { compile, LIBRARY, STOCK } from "./support";

/**
 * That `source` compiles and raises `code` once, at `severity`, spanning exactly `spanned` — its
 * `nth` occurrence in the source, counting from 0 — and returns the message for a closer look.
 */
function expectFinding(
	name: string,
	source: string,
	code: string,
	severity: Severity,
	spanned: string,
	nth = 0,
	options?: Record<string, unknown>,
): string {
	const result = compile(source, 0x3e00, options);
	const found = result.diagnostics.filter((d) => d.code === code);
	let at = source.indexOf(spanned);
	for (let i = 0; i < nth; i++) {
		at = source.indexOf(spanned, at + 1);
	}

	check(
		name,
		result.ok &&
			found.length === 1 &&
			found[0].severity === severity &&
			found[0].span.start === at &&
			found[0].span.end === at + spanned.length,
		result.diagnostics
			.map((d) => `${d.severity} ${d.code} ${JSON.stringify(source.slice(d.span.start, d.span.end))}`)
			.join("; ") || "nothing",
	);
	return found[0]?.message ?? "";
}

/** That `source` compiles without raising `code`. */
function expectNone(name: string, source: string, code: string, options?: Record<string, unknown>): void {
	const result = compile(source, 0x3e00, options);
	check(
		name,
		result.ok && !result.diagnostics.some((d) => d.code === code),
		result.diagnostics.map((d) => `${d.severity} ${d.code}`).join("; ") || "nothing",
	);
}

section("a subloop count AddmusicK writes wrong is SST0702");
{
	// Music.cpp:1287-1288 writes the count less one into a byte, with no bound and no test for 0;
	// `cmdE6` takes a counter of $FF for a first pass every time round (Commands.asm:376-381).
	const zero = expectFinding("]]0 never ends", "#amk 4\n#0 o4 [[c8 d8]]0 e2\n", "SST0702", "severe", "]]0");
	check("and says so", zero === SST["0702.endless"](), zero);
	expectFinding("nor does ]]256", "#amk 4\n#0 o4 [[c8 d8]]256 e2\n", "SST0702", "severe", "]]256");
	expectFinding("nor a raw $E6 $FF", "#amk 4\n#0 o4 $E6 $00 c8 $E6 $FF e2\n", "SST0702", "severe", "$E6 $FF");
	const restarts = expectFinding(
		"]]257 writes $E6 $00, a subloop start",
		"#amk 4\n#0 o4 [[c8 d8]]257 e2\n",
		"SST0702",
		"severe",
		"]]257",
	);
	check("and says it plays once", restarts === SST["0702.restarts"](257), restarts);
	const wraps = expectFinding("]]300 wraps", "#amk 4\n#0 o4 [[c8 d8]]300 e2\n", "SST0702", "severe", "]]300");
	check("to 44 passes", wraps === SST["0702.wraps"](300, 44), wraps);
	expectNone("]]255 is the most that plays", "#amk 4\n#0 o4 [[c8 d8]]255 e2\n", "SST0702");
	expectNone("and $E6 $FE its raw form", "#amk 4\n#0 o4 $E6 $00 c8 $E6 $FE e2\n", "SST0702");
}

section("a tempo the driver stores as 0 is SST0605");
{
	// `cmdE2` and `cmdE3` add one to the byte (Commands.asm:320, :330), and $FF wraps.
	const tempo = expectFinding("t255", "#amk 4\n#0 t255 o4 c4\n", "SST0605", "severe", "t255");
	check("is a tempo", tempo === SST["0605.tempo"](), tempo);
	expectFinding("and $E2 $FF", "#amk 4\n#0 $E2 $FF o4 c4\n", "SST0605", "severe", "$E2 $FF");
	const fade = expectFinding("t60,255", "#amk 4\n#0 t60,255 o4 c4\n", "SST0605", "severe", "t60,255");
	check("is a fade", fade === SST["0605.fade"](), fade);
	expectFinding("and $E3 $30 $FF", "#amk 4\n#0 o4 c4 $E3 $30 $FF c1\n", "SST0605", "severe", "$E3 $30 $FF");
	expectNone("t254 runs", "#amk 4\n#0 t254 o4 c4\n", "SST0605");
	expectNone("a fade over 255 ticks is not one", "#amk 4\n#0 o4 c4 $E3 $FF $30 c1\n", "SST0605");
	// The byte as written: under #amk 4 #halvetempo halves it first.
	expectNone("#halvetempo's t255 is written $7F", "#amk 4\n#halvetempo\n#0 t255 o4 c4\n", "SST0605");
}

section("a sample only a raw $DA plays is SST0720, and dropped");
{
	// Music.cpp:888-890 counts the sample an @ selects and nothing counts a raw $DA's, so :3083-3085
	// swaps it for EMPTY.brr unless it is important. SRCN $0D is @14's (`instrToSample`), and
	// LIBRARY marks nothing important.
	const options = LIBRARY;
	const srcn0D = (source: string, extra: Record<string, unknown> = {}) =>
		compile(source, 0x3e00, { ...options, ...extra }).sampleList?.[0x0d];
	const alone = "#amk 4\n#0 o4 $DA $0E c2\n";
	const at = expectFinding("$DA $0E alone", alone, "SST0720", "severe", "$DA $0E", 0, options);
	check("says to write @14", at === SST["0720.at"]("$0E", 14), at);
	check("and its sample is replaced with EMPTY.brr", srcn0D(alone) === EMPTY_SAMPLE_NAME, `${srcn0D(alone)}`);

	const written = "#amk 4\n#0 o4 @14 c2 $DA $0E c2\n";
	expectNone("not where @14 is written too", written, "SST0720", options);
	check("which keeps it", srcn0D(written) === STOCK[0x0d], `${srcn0D(written)}`);
	const locked = { importantSamples: [STOCK[0x0d]] };
	expectNone("nor where it is marked important", alone, "SST0720", { ...options, ...locked });
	check("which keeps it too", srcn0D(alone, locked) === STOCK[0x0d], `${srcn0D(alone, locked)}`);
	expectNone("nor with optimisation off", alone, "SST0720", { ...options, optimizeSampleUsage: false });

	// #am4's :1982 indexes the custom table at (i - 30) * 5, below $13 a negative subscript, so the
	// stock instrument's sample is not counted there either, once a custom instrument is defined;
	// before one is, that read crashes AddmusicK, and the next section pins SST0732.
	const am4 = "#am4\n#instruments { @0 $8F $E0 $00 $03 $00 }\n#0 o4 $DA $0E c2\n";
	expectFinding("nor does #am4 count it", am4, "SST0720", "severe", "$DA $0E", 0, options);
	check("and drops it the same", srcn0D(am4) === EMPTY_SAMPLE_NAME, `${srcn0D(am4)}`);
	// At $13 and up it marks the byte five times the custom index in, a stride one short of the
	// table's six: @0's record is $00 $8F $E0 $00 $03 $05, so $DA $14 marks $05, a tuning byte.
	const custom = (n: string) =>
		`#am4\n#samples { #default }\n#instruments { @0 $8F $E0 $00 $03 $05 @1 $8F $E0 $00 $03 $00 }\n#0 o4 $DA ${n} c2\n`;
	const stride = compile(custom("$14"), 0x3e00, options).sampleList ?? [];
	check("#am4's $DA $14 keeps the sample its stride lands on", stride[5] === STOCK[5], `${stride[5]}`);
	const first = compile(custom("$13"), 0x3e00, options).sampleList ?? [];
	check("and $DA $13 lands on @0's own sample, so $05 goes", first[5] === EMPTY_SAMPLE_NAME, `${first[5]}`);

	// A file that is a group member takes the group's `!` however it was listed (globals.cpp:503-514).
	const members = `#amk 4\n#samples { ${Array.from({ length: 14 }, (_, i) => `"${STOCK[i]}"`).join(" ")} }\n#0 o4 $DA $0E c2\n`;
	expectFinding(
		"a group member written out in #samples is still dropped",
		members,
		"SST0720",
		"severe",
		"$DA $0E",
		0,
		options,
	);
	check("and replaced", srcn0D(members) === EMPTY_SAMPLE_NAME, `${srcn0D(members)}`);
	// Anything else written out is important (Music.cpp:2726), so AddmusicK keeps it and so does this.
	const kick = '#amk 4\n#samples { "kick.brr" }\n#0 o4 $DA $00 c2\n';
	expectNone("but a sample of no group is kept", kick, "SST0720", options);
	const kept = compile(kick, 0x3e00, options).sampleList ?? [];
	check("as AddmusicK keeps it", kept[0] === "kick.brr", `${kept[0]}`);

	// An @ is the way out only on #amk: under #amm one below 19 also clears `h` (Music.cpp:913-917).
	const amm = expectFinding("#amm", "#amm\n#0 o4 $DA $0E c2\n", "SST0720", "severe", "$DA $0E", 0, options);
	check("says to keep it instead", amm === SST["0720.marked"]("$0E", 14), amm);
	const nineteen = expectFinding("$DA $13", "#amk 4\n#0 o4 $DA $13 c2\n", "SST0720", "severe", "$DA $13", 0, options);
	check("says so too, since @19 writes no $DA", nineteen === SST["0720.marked"]("$13", 19), nineteen);
}

section("a raw $DA AddmusicK crashes on is SST0732");
{
	// Music.cpp:1981-1982 reads `instrumentData` for every #am4 $DA while optimisation is on, and an
	// empty vector has no storage behind it: AddmusicK 1.0.11 crashes on each song below, and
	// compiles every one under -u.
	function crashes(name: string, source: string, spanned: string): string {
		const result = compile(source, 0x3e00, LIBRARY);
		const found = result.diagnostics.filter((d) => d.code === "SST0732");
		// The last occurrence, so a replacement's use site rather than its definition.
		const at = source.lastIndexOf(spanned);
		check(
			name,
			!result.ok &&
				found.length === 1 &&
				found[0].severity === "error" &&
				found[0].span.start === at &&
				found[0].span.end === at + spanned.length,
			result.diagnostics
				.map((d) => `${d.severity} ${d.code} ${JSON.stringify(source.slice(d.span.start, d.span.end))}`)
				.join("; ") || "nothing",
		);
		check(`${name}, and SST0720 says nothing of it`, !result.diagnostics.some((d) => d.code === "SST0720"));
		return found[0]?.message ?? "";
	}

	const INSTRUMENTS = "#instruments { @0 $8F $E0 $00 $03 $00 }\n";
	const message = crashes("$DA $0E with no custom instrument", "#am4\n#0 o4 @0 $DA $0E c2\n", "$DA $0E");
	check("says so", message === SST["0732"]("$0E"), message);
	crashes("and $DA $13, the first custom number", "#am4\n#0 o4 @0 $DA $13 c2\n", "$DA $13");
	crashes("under an empty #instruments", "#am4\n#instruments { }\n#0 o4 @0 $DA $0E c2\n", "$DA $0E");
	crashes("with the instruments defined below it", `#am4\n#0 o4 @0 $DA $0E c2\n${INSTRUMENTS}`, "$DA $0E");
	crashes("through a replacement, at its use", '#am4\n"X=$DA $0E"\n#0 o4 @0 X c2\n', "X");
	expectNone("not with one defined above it", `#am4\n${INSTRUMENTS}#0 o4 @0 $DA $0E c2\n`, "SST0732", LIBRARY);
	expectNone("nor with optimisation off", "#am4\n#0 o4 @0 $DA $0E c2\n", "SST0732", {
		...LIBRARY,
		optimizeSampleUsage: false,
	});
	expectNone("nor outside #am4", "#amk 4\n#0 o4 @0 $DA $0E c2\n", "SST0732", LIBRARY);
}

section("a * with no loop before it is SST0711");
{
	// Music.cpp:1316-1341 has no test for an earlier loop, and `$E9 FF FF` calls the byte before the
	// loop area.
	expectFinding("a bare *", "#amk 4\n#0 o4 c4 * c4\n", "SST0711", "warning", "*");
	expectFinding("and one with a count", "#amk 4\n#0 o4 c4 *3 c4\n", "SST0711", "warning", "*3");
	expectNone("not after a loop", "#amk 4\n#0 o4 [c4] * c4\n", "SST0711");
	expectNone("nor after one on another channel", "#amk 4\n#0 o4 [c4]\n#1 o4 c4 * c4\n", "SST0711");
}

section("a hex command open at the end of the song is SST0714");
{
	// Music.cpp:431 tests only when a next character arrives, and the channel's $00 is appended after.
	const open = expectFinding("a trailing $E7", "#amk 4\n#0 o4 c4 $E7\n", "SST0714", "severe", "$E7");
	check("names the command", open === SST["0714"]("$E7"), open);
	expectFinding("one argument short is too", "#amk 4\n#0 o4 c4 $DE $10 $20\n", "SST0714", "severe", "$DE");
	expectNone("a whole one is not", "#amk 4\n#0 o4 c4 $E7 $10\n", "SST0714");
}

section("#halvetempo below #amk 4 is SST0703");
{
	// Music.cpp:3664 divides nothing below #amk 4, and :3686 multiplies the rates anyway.
	const halve = expectFinding(
		"#halvetempo under #amk 2",
		"#amk 2\n#halvetempo\n#0 t60 o4 $DE $08 $10 $40 c4\n",
		"SST0703",
		"warning",
		"#halvetempo",
	);
	check("names it", halve === SST["0703"]("#halvetempo"), halve);
	const divide = compile("#amk 2\n#option dividetempo 2\n#0 t60 o4 c4\n").diagnostics.find((d) => d.code === "SST0703");
	check(
		"and #option dividetempo 2",
		divide?.severity === "warning" && divide.message === SST["0703"]("#option dividetempo"),
		divide?.message ?? "nothing",
	);
	expectNone("not under #amk 4", "#amk 4\n#halvetempo\n#0 t60 o4 c4\n", "SST0703");
	expectNone(
		"nor #option dividetempo 1, which divides nothing",
		"#amk 2\n#option dividetempo 1\n#0 t60 o4 c4\n",
		"SST0703",
	);
}
