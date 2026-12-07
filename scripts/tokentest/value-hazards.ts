/** `tokentest`: value hazards, the commands whose values compile clean and then do nothing or break the song (`SST0601`, `SST0610`-`SST0614`, `SST0634`, `SST0701`, `SST0704`), `$FA $7F`'s presets among them. */

import "../localize";
import { tokenize } from "@amk/tokens";
import { commandHazards } from "@amk/tokens/command-hazards";
import { check, section } from "../harness";

const codesIn = (source: string): string =>
	commandHazards(tokenize(source))
		.map((d) => d.code)
		.join();

/** The one finding `body` raises on channel 0 under `target`, with its text, or what it raised instead. */
function only(body: string, target = "#amk 4") {
	const source = `${target}\n#0 ${body}\n`;
	const found = commandHazards(tokenize(source));
	return {
		found: found.length === 1 ? found[0] : null,
		text: found.length === 1 ? source.slice(found[0].span.start, found[0].span.end) : "",
		said: JSON.stringify(found),
	};
}

section("a vibrato or a tremolo of rate 0 is SST0610");
{
	// The phase is reset at each key-on (`main.asm:453-458`) and a rate of 0 never moves it off 0,
	// where the pitch offset and the volume dip are both nothing.
	const vibrato = only("$DE $00 $00 $40 o4 c4");
	check(
		"$DE is a warning on the whole command",
		vibrato.found?.code === "SST0610" &&
			vibrato.found.severity === "warning" &&
			vibrato.text === "$DE $00 $00 $40" &&
			vibrato.found.message.startsWith("This vibrato's rate is 0"),
		vibrato.said,
	);
	const tremolo = only("$E5 $00 $00 $40 o4 c4");
	check(
		"$E5 says tremolo",
		tremolo.found?.code === "SST0610" && tremolo.found.message.startsWith("This tremolo's rate is 0"),
		tremolo.said,
	);
	// `p` with two arguments is rate and depth; with three, delay, rate and depth (`parser.ts:parseVibrato`).
	check("p with two arguments reads the first as the rate", codesIn("#amk 4\n#0 p0,64 o4 c4\n") === "SST0610");
	check("p with three reads the second", codesIn("#amk 4\n#0 p24,0,64 o4 c4\n") === "SST0610");
	check("and not the first", codesIn("#amk 4\n#0 p0,24,64 o4 c4\n") === "");
	check("a depth of 0 is off, and says nothing", codesIn("#amk 4\n#0 $DE $00 $00 $00 o4 c4\n") === "");
	check("#am4's $E5 tremolo is tremolo", codesIn("#am4\n#0 $E5 $00 $00 $40 o4 c4\n") === "SST0610");
	check("and its sample load is not", codesIn("#am4\n#0 $E5 $81 $10 o4 c4\n") === "");
	check("a depth not yet written says nothing", codesIn("#amk 4\n#0 $DE $00 $00\n") === "");
}

section("a fade over 0 ticks is SST0611");
{
	// Each fade counter is tested before it is stepped and branches past its block on a 0
	// (`main.asm:2461`, `:2472`, `:2490`, `:2785`, `:2817`), so the target is never set.
	for (const body of [
		"t0,200",
		"$E3 $00 $C8",
		"v0,200",
		"$E8 $00 $C8",
		"w0,200",
		"$E1 $00 $C8",
		"$DC $00 $0A",
		"$F2 $00 $10 $10",
	]) {
		const fade = only(`${body} o4 c4`);
		check(
			`${body} is a warning on the whole command`,
			fade.found?.code === "SST0611" && fade.found.severity === "warning" && fade.text === body,
			fade.said,
		);
	}

	// `$EA`'s 0 is no fade-in (`main.asm:3302`), and `$DD` counts a 0 down past zero.
	check("$EA $00 is not one", codesIn("#amk 4\n#0 $DE $00 $10 $40 $EA $00 o4 c4\n") === "");
	check("nor is a $DD's", codesIn("#amk 4\n#0 o4 c4 $DD $00 $00 $A4 d4\n") === "");
	check("nor a duration of 1", codesIn("#amk 4\n#0 v1,200 o4 c4\n") === "");
	// Below `#amk 3` the comma is not read, so there is no fade (AMK0100).
	check("nor a comma below #amk 3", codesIn("#amk 2\n#0 v0,200 o4 c4\n") === "");
}

section("a $F4 or $FA with no handler is SST0601");
{
	// `Commands.asm:556-570`: ten entries, `$04`'s is `$0000`, and `asl` drops the high bit.
	const empty = only("$F4 $04 o4 c4");
	check(
		"$F4 $04 is severe on the whole command",
		empty.found?.code === "SST0601" &&
			empty.found.severity === "severe" &&
			empty.text === "$F4 $04" &&
			empty.found.message.startsWith("$F4 $04 has no handler"),
		empty.said,
	);
	check("$F4 $84 reads the same slot", codesIn("#amk 4\n#0 $F4 $84 o4 c4\n") === "SST0601");
	const past = only("$F4 $0A o4 c4");
	check(
		"$F4 $0A is past the table, which ends at $09",
		past.found?.code === "SST0601" && past.found.message.includes("which ends at $09"),
		past.said,
	);
	check("$F4 $85 is $05", codesIn("#amk 4\n#0 $F4 $85 o4 c4\n") === "");
	check("$F4 $09 is in the table", codesIn("#amk 4\n#0 $F4 $09 o4 c4\n") === "");

	// `Commands.asm:667-679` and `:1068-1075`: seven entries, `$05`'s is `$0000`.
	check("$FA $07 is past the table", codesIn("#amk 4\n#0 $FA $07 $00 o4 c4\n") === "SST0601");
	check("$FA $7F is a hot patch", codesIn("#amk 4\n#0 $FA $7F $00 o4 c4\n") === "");
	check("and $FA $FE", codesIn("#amk 4\n#0 $FA $FE $01 o4 c4\n") === "");

	// `HotPatchPresetVCMD` drops the high bit, its branch to user presets is commented out, and the
	// table holds eight (`Commands.asm:684-700`, `:1044-1064`).
	const pastPresets = only("$FA $7F $08 o4 c4");
	check(
		"$FA $7F $08 is severe, past the eight presets",
		pastPresets.found?.code === "SST0601" &&
			pastPresets.found.severity === "severe" &&
			pastPresets.text === "$FA $7F $08" &&
			pastPresets.found.message.startsWith("$FA $7F $08 is past the end of the driver's eight hot patch presets"),
		pastPresets.said,
	);
	check("$FA $7F $88 is past them too", codesIn("#amk 4\n#0 $FA $7F $88 o4 c4\n") === "SST0601");
	const user = only("$FA $7F $81 o4 c4");
	check(
		"$FA $7F $81 runs the built-in $01",
		user.found?.code === "SST0601" && user.found.message.startsWith("$FA $7F $81 runs the built-in preset $01"),
		user.said,
	);
	check("$FA $7F $07 is the last preset", codesIn("#amk 4\n#0 $FA $7F $07 o4 c4\n") === "");
	check("and #amm refuses $FA", codesIn("#amm\n#0 $FA $7F $08 o4 c4\n") === "");
	check("$FA $05 under #am4 reaches the empty slot", codesIn("#am4\n#0 $FA $05 $00 o4 c4\n") === "SST0601");
	// `#amk 1` rewrites it as remote code, `#amk 2` and up refuse it (AMK0157), and `#amm` refuses `$FA`.
	for (const target of ["#amk 1", "#amk 2", "#amk 4"]) {
		check(`and not under ${target}`, codesIn(`${target}\n#0 $FA $05 $00 o4 c4\n`) === "");
	}

	check("nothing of $FA under #amm", codesIn("#amm\n#0 $FA $07 $00 o4 c4\n") === "");
}

section("a pan past the driver's table is SST0613");
{
	// `main.asm:3486`: `PanValues` has 21 entries, indexed by the low five bits unchecked.
	const pan = only("$DB $15 o4 c4");
	check(
		"$DB $15 is severe",
		pan.found?.code === "SST0613" && pan.found.severity === "severe" && pan.found.message.includes("pan of $15"),
		pan.said,
	);
	check("the surround bits are not the pan", codesIn("#amk 4\n#0 $DB $D4 o4 c4\n") === "");
	check("nor is bit 5", codesIn("#amk 4\n#0 $DB $35 o4 c4\n") === "SST0613");
	check("a pan fade's target past $14", codesIn("#amk 4\n#0 $DC $10 $15 o4 c4\n") === "SST0613");
	check("and not $14", codesIn("#amk 4\n#0 $DC $10 $14 o4 c4\n") === "");
	check("y20 is the last pan", codesIn("#amk 4\n#0 y20 o4 c4\n") === "");
}

section("y's surround argument of 2 is SST0701");
{
	// `parser.ts:1763-1782`: a 2 on the left is shifted off the byte, and on the right it sets bit 7.
	const left = only("y10,2,0 o4 c4");
	check(
		"on the left",
		left.found?.code === "SST0701" &&
			left.found.severity === "warning" &&
			left.text === "y10,2,0" &&
			left.found.message.startsWith("y's left surround argument is 2"),
		left.said,
	);
	const right = only("y10,0,2 o4 c4");
	check(
		"on the right",
		right.found?.code === "SST0701" && right.found.message.startsWith("y's right surround argument is 2"),
		right.said,
	);
	check("on both, one each", codesIn("#amk 4\n#0 y10,2,2 o4 c4\n") === "SST0701,SST0701");
	check("1 and 1 say nothing", codesIn("#amk 4\n#0 y10,1,1 o4 c4\n") === "");
}

section("an echo delay past $0F is SST0634");
{
	// `main.asm:2606` keeps four bits; `parser.ts:3267-3270` reserves by the byte as written.
	const delay = only("$F1 $10 $40 $01 o4 c4");
	check(
		"a warning that names what plays and what is reserved",
		delay.found?.code === "SST0634" &&
			delay.found.severity === "warning" &&
			delay.found.message.includes("plays a delay of $00") &&
			delay.found.message.includes("32 KiB"),
		delay.said,
	);
	check("$0F is the last", codesIn("#amk 4\n#0 $F1 $0F $40 $01 o4 c4\n") === "");
}

section("a noise clock or pitch multiplier of 0 is SST0612");
{
	// `ModifyNoise` keeps five bits (`main.asm:2554-2555`).
	const noise = only("$F8 $00 o4 c4");
	check(
		"$F8 $00 is severe",
		noise.found?.code === "SST0612" &&
			noise.found.severity === "severe" &&
			noise.found.message.startsWith("A noise clock of 0"),
		noise.said,
	);
	check("$F8 $20 is clock 0 too", codesIn("#amk 4\n#0 $F8 $20 o4 c4\n") === "SST0612");
	check("n00 is", codesIn("#amk 4\n#0 n00 o4 c4\n") === "SST0612");
	check("n1F is not", codesIn("#amk 4\n#0 n1F o4 c4\n") === "");

	const multiplier = only("$F3 $00 $00 o4 c4");
	check(
		"$F3 with a multiplier of 0",
		multiplier.found?.code === "SST0612" && multiplier.found.message.startsWith("This $F3's pitch multiplier is 0"),
		multiplier.said,
	);
	check("and not of 1", codesIn("#amk 4\n#0 $F3 $00 $01 o4 c4\n") === "");
	check("#am4's $E5 sample load", codesIn("#am4\n#0 $E5 $81 $00 o4 c4\n") === "SST0612");

	const block = (entry: string): string => `#amk 4\n#instruments\n{\n\t${entry}\n}\n#0 @30 o4 c4\n`;
	const tuned = block('"a.brr" $8F $E0 $00 $00 $00');
	const tuning = commandHazards(tokenize(tuned));
	check(
		"an entry tuned $00 $00, on the two bytes",
		tuning.length === 1 &&
			tuning[0].code === "SST0612" &&
			tuned.slice(tuning[0].span.start, tuning[0].span.end) === "$00 $00" &&
			tuning[0].message.startsWith("@30's tuning is $00 $00"),
		JSON.stringify(tuning),
	);
	check("and @n's copy", codesIn(block("@0 $8F $E0 $00 $00 $00")) === "SST0612");
	check("and not $00 $01", codesIn(block("@0 $8F $E0 $00 $00 $01")) === "");
	check(
		"an entry of noise at clock 0",
		codesIn(block("n00 $8F $E0 $00 $03 $00")) === "SST0612",
		codesIn(block("n00 $8F $E0 $00 $03 $00")),
	);
	// Noise has no pitch, so its tuning bytes are never read.
	check("and not noise tuned $00 $00", codesIn(block("n1F $8F $E0 $00 $00 $00")) === "");
}

section("a raw $DA past either instrument table is SST0614");
{
	// `$DA` reads the driver's table below 30 and the song's from 30, unchecked (`Commands.asm:102-122`).
	const past = only("$DA $14 o4 c4");
	check(
		"$DA $14 is severe, past the driver's table",
		past.found?.code === "SST0614" &&
			past.found.severity === "severe" &&
			past.text === "$DA $14" &&
			past.found.message.startsWith("$DA $14 reads past the end of the driver's 20-entry instrument table"),
		past.said,
	);
	check("$DA $1D is too", codesIn("#amk 4\n#0 $DA $1D o4 c4\n") === "SST0614");
	check("$DA $13 is the driver's own last entry", codesIn("#amk 4\n#0 $DA $13 o4 c4\n") === "");

	// From $80 the byte less $CF indexes the nine drums (`Commands.asm:31-37`).
	const drums = only("$DA $90 o4 c4");
	check(
		"$DA $90 is severe, outside the drum table",
		drums.found?.code === "SST0614" &&
			drums.found.severity === "severe" &&
			drums.text === "$DA $90" &&
			drums.found.message.startsWith("$DA $90 is outside the driver's drum table, which holds $CF to $D7"),
		drums.said,
	);
	check("$DA $D8 is past it", codesIn("#amk 4\n#0 $DA $D8 o4 c4\n") === "SST0614");
	check("$DA $CF is its first drum", codesIn("#amk 4\n#0 $DA $CF o4 c4\n") === "");
	check("and $DA $D7 its last", codesIn("#amk 4\n#0 $DA $D7 o4 c4\n") === "");

	const none = only("$DA $1E o4 c4");
	check(
		"$DA $1E with no #instruments",
		none.found?.code === "SST0614" &&
			none.found.message.startsWith("$DA $1E selects custom instrument @30, but this song defines none"),
		none.said,
	);

	const block = (music: string): string => `#amk 4\n#instruments\n{\n\t"a.brr" $8F $E0 $00 $03 $00\n}\n#0 ${music}\n`;
	check("$DA $1E with one defined is not", codesIn(block("$DA $1E o4 c4")) === "");
	const over = commandHazards(tokenize(block("$DA $1F o4 c4")));
	check(
		"$DA $1F with one defined is",
		over.length === 1 && over[0].message.includes("defines them only up to @30"),
		JSON.stringify(over),
	);
	// From $80 the byte is the percussion table (`Commands.asm:110-113`), and $80 lies before its drums.
	const drumTable = only("$DA $80 o4 c4");
	check(
		"$DA $80 is the drum table, not a custom instrument",
		drumTable.found?.code === "SST0614" && drumTable.found.message.includes("outside the driver's drum table"),
		drumTable.said,
	);
	// `#am4` numbers custom instruments from $13 (`parser.ts:3287`).
	check("#am4's $DA $13 is @30", only("$DA $13 o4 c4", "#am4").found?.message.includes("@30") === true);
	check("#am4's $DA $12 is not", codesIn("#am4\n#0 $DA $12 o4 c4\n") === "");
	check("an @ past the song's instruments is AMK0092's, not this", codesIn("#amk 4\n#0 @35 o4 c4\n") === "");
}

section("an @19 or @20 is SST0704");
{
	const nineteen = only("@19 o4 c4");
	check(
		"@19 is a warning on the command",
		nineteen.found?.code === "SST0704" &&
			nineteen.found.severity === "warning" &&
			nineteen.text === "@19" &&
			nineteen.found.message.startsWith("@19 writes nothing"),
		nineteen.said,
	);
	check("@20 is too", codesIn("#amk 4\n#0 @20 o4 c4\n") === "SST0704");
	check("@18 is an instrument", codesIn("#amk 4\n#0 @18 o4 c4\n") === "");
	check("@21 is a drum", codesIn("#amk 4\n#0 @21 o4 c4\n") === "");
	// The direct form is remapped to a custom instrument (`parser.ts:1994-1999`).
	check("@@19 is not", codesIn("#amk 4\n#instruments\n{\n\t@0 $8F $E0 $00 $03 $00\n}\n#0 @@19 o4 c4\n") === "");
}
