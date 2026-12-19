/** A bank taken apart into `.brr` files, the songs that name it, and the fix that lists its samples instead. */

import { tokenize } from "@amk/tokens";
import { compiler } from "@amk/compiler";
import { BANK_SLOT_COUNT, EMPTY_SAMPLE_NAME, bankSlotName } from "@amk/core/hardcoded-tables";
import { loopFrame, parseBrr, parseSampleBank, validateBrr, validateSampleBank } from "@amk/spc/brr";
import { brrFile, splitBank } from "../../web/src/app/editor/resample/bank-split";
import { applied } from "../../web/src/app/output/diagnostics-list/fixes/fix-diff";
import { fixesFor } from "../../web/src/app/output/diagnostics-list/fixes/fixes";
import { sourceLinkAt } from "../../web/src/app/editor/views/source-view/source-links";
import { bankLists } from "../../web/src/app/state/bank-lists";
import { quotedSamples } from "../../web/src/app/state/quoted-samples";
import { check, section } from "../harness";
import { STOCK, bank, brr, driver } from "./support";

const FILES = new Map([
	[0, brr(12, 3)],
	[5, brr(20, null, 3)],
	[63, brr(4, 0, 5)],
]);
const BYTES = bank(FILES);

section("Taken apart");
check(
	"the test's bank is one AddmusicK would read",
	validateSampleBank(BYTES) === null,
	validateSampleBank(BYTES) ?? "",
);
const split = splitBank("zelda.bnk", BYTES);
check(
	"a file for each sample",
	split.files.map((f) => f.name).join() === "zelda 00.brr,zelda 05.brr,zelda 3F.brr",
	split.files.map((f) => f.name).join(),
);
check(
	"every slot is accounted for",
	split.slots.length === BANK_SLOT_COUNT && split.slots[5] === "zelda 05.brr" && split.slots[1] === null,
);
for (const { name, bytes, slot } of split.files) {
	const was = FILES.get(slot)!;
	check(`${name} is a valid file`, validateBrr(bytes) === null);
	check(
		`${name} has the slot's bytes and loop`,
		bytes.length === was.length && bytes.every((byte, i) => byte === was[i]),
	);
	check(
		`${name} loops as the bank had it`,
		loopFrame(parseBrr("", bytes)) === loopFrame(parseSampleBank(BYTES, String)[slot]),
	);
}

const beside = splitBank("zelda.bnk", BYTES, (name) => name !== "zelda 05.brr");
check("a name that is taken is left alone", beside.slots[5] === "zelda 05 (2).brr", `${beside.slots[5]}`);
const wild = brrFile({ ...parseBrr("", FILES.get(5)!), loopOffset: 9999 });
wild[2 + 19 * 9] |= 2;
const outside = splitBank("wild.bnk", bank(new Map([[0, wild]])));
check(
	"a loop outside its sample loops whole",
	validateBrr(outside.files[0].bytes) === null && outside.files[0].bytes[0] === 0,
);

section("A song that names the bank");
{
	const banks = new Map([["zelda.bnk", split.slots]]);
	const compile = (source: string) =>
		compiler.compile({
			source,
			aramAddress: driver.manifest.localPos,
			options: {
				sampleNames: [...STOCK, ...split.files.map((f) => f.name), EMPTY_SAMPLE_NAME, "zelda.bnk"],
				sampleGroups: driver.manifest.sampleGroups,
				importantSamples: driver.manifest.importantSamples,
				optimizeSampleUsage: true,
			},
		});
	for (const [name, list] of [
		["on a line of its own", `#samples\n{\n\t#default\n\t"zelda.bnk" ; the lot\n}`],
		["on one line", `#samples { #default "zelda.bnk" }`],
		["against the brace", `#samples {#default "zelda.bnk"}`],
	]) {
		const slot = (n: number) => bankSlotName("zelda.bnk", n);
		const text = `#amk 4\n${list}\n#instruments\n{\n\t"${slot(5)}" $FF $E0 $7F $02 $00\n}\n#0 o4 @30 c4 ("${slot(0)}", $03) d4\n`;
		const before = compile(text);
		check(`${name}: compiles`, before.ok, before.diagnostics.map((d) => d.message).join());
		const index = tokenize(text);
		const found = bankLists(text, index, banks);
		check(
			`${name}: is warned about once`,
			found.length === 1 && text.slice(found[0].span.start, found[0].span.end) === '"zelda.bnk"',
		);
		const [fix] = fixesFor(found[0], {
			live: { text, index },
			compiled: null,
			sampleNames: [],
			sampleGroups: {},
			banks,
		});
		const fixed = applied(text, fix?.edits ?? []);
		const after = compile(fixed);
		check(`${name}: the fixed song compiles`, after.ok, `${after.diagnostics.map((d) => d.message).join()}\n${fixed}`);
		check(
			`${name}: to the same bytes`,
			after.data !== null &&
				before.data!.length === after.data.length &&
				before.data!.every((byte, i) => byte === after.data![i]),
		);
		const names = before.sampleList!.map((each) => {
			const at = split.slots.findIndex((_, n) => slot(n) === each);
			return at < 0 ? each : (split.slots[at] ?? EMPTY_SAMPLE_NAME);
		});
		check(
			`${name}: on the same samples`,
			names.join() === after.sampleList!.join(),
			`${names.join()}\n${after.sampleList!.join()}`,
		);
		check(
			`${name}: and names no bank`,
			!fixed.includes(".bnk") && bankLists(fixed, tokenize(fixed), banks).length === 0,
		);
	}

	const elsewhere = `#amk 4\n#spc { #title "zelda.bnk" }\n#0 c4\n`;
	check("a title of the same name is no list", bankLists(elsewhere, tokenize(elsewhere), banks).length === 0);
}

section("The sample names a song writes");
{
	const named = (text: string) =>
		quotedSamples(text, tokenize(text))
			.map(({ name, block }) => `${block} ${name}`)
			.join();
	for (const [name, text, expected] of [
		[
			"a list on lines of its own",
			`#samples\n{\n\t#default\n\t"a.brr" ; "no.brr"\n\t"b c.brr"\n}`,
			"#samples a.brr,#samples b c.brr",
		],
		["a list on one line", `#samples { #default "a.brr" }`, "#samples a.brr"],
		["a list against the brace", `#SAMPLES {#optimized "a.brr"}`, "#samples a.brr"],
		[
			"the instruments",
			`#instruments\n{\n\t@0 $FF $E0 $00 $02 $00\n\t"a.brr" $FF $E0 $00 $02 $00\n}`,
			"#instruments a.brr",
		],
		[
			"both, with a title between",
			`#samples { "a.brr" }\n#spc { #title "t.brr" }\n#instruments { "b.brr" $FF $E0 $00 $02 $00 }`,
			"#samples a.brr,#instruments b.brr",
		],
		["nothing in the music", `#samples { "a.brr" }\n#0 ("b.brr", $03) c4`, "#samples a.brr"],
	]) {
		check(`${name}`, named(text) === expected, named(text));
	}

	// What Ctrl+click goes to, for the character at each place.
	const text = `#amk 4\n#samples { #default "a.brr" "gone.brr" }\n#instruments { "a.brr" $FF $E0 $00 $02 $00 }\n#0 @30@0 c4\n`;
	const index = tokenize(text);
	const at = (offset: number) => {
		const link = sourceLinkAt(text, index, offset, (name) => (name === "a.brr" ? "row.brr" : null));
		return (
			link &&
			`${link.kind} ${link.kind === "sample" ? link.sample : text.slice(link.entry.start, link.entry.start + 7)}`
		);
	};

	const first = text.indexOf(`"a.brr"`);
	const last = text.lastIndexOf(`"a.brr"`);
	check(
		"a listed name is its row",
		at(first) === "sample row.brr" && at(first + 6) === "sample row.brr",
		`${at(first)}`,
	);
	check("up to its closing quote", at(first + 7) === null && at(first - 1) === null);
	check("an instrument's name is its row", at(last + 3) === "sample row.brr", `${at(last + 3)}`);
	check("a name the library lacks is no link", at(text.indexOf("gone")) === null);
	check("nor is a group", at(text.indexOf("#default") + 2) === null);
	check(
		"a custom instrument is its entry",
		at(text.indexOf("@30") + 1) === `instrument "a.brr"`,
		`${at(text.indexOf("@30") + 1)}`,
	);
	check("a stock one is no link", at(text.indexOf("@0")) === null);
}
