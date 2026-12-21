/** `spcimporttest`: an SPC's sample directory read and named — `#default` and `#optimized` recognised slot by slot, empty slots, a custom BRR byte for byte under the file's name, and entries that share a sample. */

import { writeDecodedSpc } from "@amk/import/spc";
import { listSamples } from "@amk/import/spc/sample-list";
import { sampleFileName } from "@amk/import/spc/samples";
import { emptySample } from "@amk/spc/brr";
import { check, section } from "../harness";
import { STOCK, build, driver, read, samplesOf, squareBrr } from "./support";

const GROUP = driver.manifest.sampleGroups["default"] ?? [];
const OPTIMIZED = driver.manifest.sampleGroups["optimized"] ?? [];

section("samples: #default");
{
	const built = build("#amk 4\n#samples\n{\n#default\n}\n#0 @0 o4 c4 @1 d4\n");
	const { samples } = read(built.spc);
	check("the directory is DIR's page", samples.directory === built.spc[0x1015d] << 8);
	check("the group is default", samples.group === "default", String(samples.group));
	check("it takes the group's slots", samples.groupLength === GROUP.length, `${samples.groupLength}`);
	check(
		"each slot is named as the group names it",
		GROUP.every((name, srcn) => samples.samples[srcn]?.name === name),
		samples.samples.map((s) => s.name).join(", "),
	);
	check("the samples played are stock", samples.samples[0].kind === "stock" && samples.samples[1].kind === "stock");
	const empty = samples.samples.filter((s) => s.kind === "empty");
	const listed = built.result.sampleList ?? [];
	const unused = samplesOf(built.result).filter((s) => s.data.length === 0).length;
	check(
		"a slot written empty is empty, still under its stock name",
		empty.length === unused && empty.every((s) => s.data.length > 0 && GROUP.includes(s.name)),
		`${empty.length} empty of ${listed.length}, ${unused} written empty`,
	);
	check(
		"a stock slot's bytes are the driver's",
		samples.samples[0].data.length === driver.samples[0].data.length &&
			samples.samples[0].data.every((b, i) => b === driver.samples[0].data[i]),
	);
}

section("samples: #optimized");
{
	const built = build("#amk 4\n#samples\n{\n#optimized\n}\n#0 @0 o4 c4 @1 d4\n");
	const { samples } = read(built.spc);
	check("the group is optimized", samples.group === "optimized", String(samples.group));
	check(
		"named as the optimized group names them",
		samples.groupLength === OPTIMIZED.length && OPTIMIZED.every((name, srcn) => samples.samples[srcn].name === name),
	);
	check("the samples played are stock", samples.samples[0].kind === "stock" && samples.samples[1].kind === "stock");
}

section("samples: a custom BRR");
const custom = squareBrr("custom.brr", 5, 0x5);
const text =
	'#amk 4\n#samples\n{\n#default\n"custom.brr"\n}\n#instruments\n{\n"custom.brr" $FF $E0 $B8 $04 $00\n}\n#0 @30 o4 c4\n';
{
	const built = build(text, [custom]);
	const { samples } = read(built.spc, "My #Song;");
	const srcn = GROUP.length;
	const sample = samples.samples[srcn];
	check("it follows the group", samples.samples.length === srcn + 1, `${samples.samples.length}`);
	check("it is custom", sample?.kind === "custom", sample?.kind);
	check(
		"its bytes are the file's, byte for byte",
		sample?.data.length === custom.data.length && sample.data.every((b, i) => b === custom.data[i]),
	);
	check("its loop is the file's", sample?.loopOffset === custom.loopOffset && sample.loop - sample.start === 0);
	check(
		"named from the file's stem and its entry, with what #samples cannot hold taken out",
		sample?.name === `My Song ${srcn.toString(16).toUpperCase().padStart(2, "0")}.brr` &&
			sample.name === sampleFileName("My #Song;", srcn),
		sample?.name,
	);
	check("no entry shares it", sample?.sameAs === -1);
}

section("samples: shared entries");
{
	// The custom sample's own object listed again: `buildSpc` points the second entry at the first's bytes.
	const plain = build(text, [custom]);
	const list = samplesOf(plain.result, [custom]);
	const own = list[list.length - 1];
	const stockCopy = { ...driver.samples[3], data: driver.samples[3].data.slice() };
	const built = build(text, [custom], [...list, own, stockCopy]);
	const { samples } = read(built.spc, "shared");
	const first = GROUP.length;
	const second = samples.samples[first + 1];
	check("the directory holds both", samples.samples.length === first + 3, `${samples.samples.length}`);
	check("the second shares the first", second?.sameAs === first, `${second?.sameAs}`);
	check("and takes its name", second?.name === samples.samples[first].name, second?.name);
	const copy = samples.samples[first + 2];
	check(
		"a later entry equal to a #default sample is that sample, by its stock name",
		copy?.kind === "stock" && copy.name === GROUP[3],
		`${copy?.kind} ${copy?.name}`,
	);
}

section("samples: empty slots in a list of the song's own");
{
	const empty = emptySample("EMPTY.brr");
	const names = [GROUP[0], "EMPTY.brr", GROUP[1], "EMPTY.brr", "EMPTY.brr"];
	// Each a sample of its own, so each points at where the next would go, as AddmusicK 1.0.9 writes them.
	const written = names.map((name) => driver.samples.find((each) => each.sampleName === name) ?? { ...empty });
	const listed = `#amk 4\n#samples\n{\n${names.map((name) => `"${name}"`).join("\n")}\n}\n`;
	const built = build(
		`${listed}#instruments\n{\n"${GROUP[1]}" $FF $E0 $B8 $04 $00\n}\n#0 @0 o4 c4 @30 d4\n`,
		[empty],
		written,
	);
	const imported = read(built.spc, "own");
	const { samples } = imported.samples;
	check("no stock set fits it", imported.samples.group === null, String(imported.samples.group));
	check(
		"a slot sharing the next sample's start, and those after the last sample, are empty",
		samples.map((sample) => sample.kind).join() === "stock,empty,stock,empty,empty",
		samples.map((sample) => `${sample.kind} ${sample.data.length}`).join(),
	);
	check(
		"and named EMPTY.brr",
		samples.every((sample) => (sample.kind === "empty") === (sample.name === "EMPTY.brr")),
		samples.map((sample) => sample.name).join(),
	);
	const again = build(writeDecodedSpc(imported).text, [empty]);
	check(
		"the decoded song compiles to the same bytes with no sample beside the stock ones",
		again.data.length === built.data.length && again.data.every((byte, i) => byte === built.data[i]),
	);
}

section("samples: no stock set");
{
	const built = build(text, [custom]);
	const own = built.spc.slice();
	// The first slot's bytes changed: the group no longer fits.
	const at = 0x100 + (own[0x100 + (own[0x1015d] << 8)] | (own[0x101 + (own[0x1015d] << 8)] << 8)) + 1;
	own[at] ^= 0xff;
	const { samples } = read(own, "broken");
	check("a changed first slot leaves no group", samples.group === null && samples.groupLength === 0);
	check(
		"so its first slot is custom",
		samples.samples[0].kind === "custom" && samples.samples[0].name === "broken 00.brr",
	);
}

section("samples: the list a porter picks from");
{
	const stock = STOCK.find((set) => set.group === "default")!;
	const listed = listSamples(build("#amk 4\n#samples\n{\n#default\n}\n#0 @0 o4 c4 @1 d4\n").spc, stock);
	check(
		"an AddmusicK song's are the ones it was built with",
		listed.length >= 2 &&
			listed.every(({ srcn, data }) => stock.samples[srcn].data.every((byte, i) => byte === data[i])),
		`${listed.length}`,
	);

	/** An SPC on no known engine, its directory at `$3000` holding `entries` and one `sample` of two blocks at each place told. */
	const holding = (
		entries: readonly (readonly [number, number])[],
		at: readonly { start: number; end: number }[],
	): Uint8Array => {
		const spc = build("#amk 4\n#0 r4\n").spc.slice();
		const aram = spc.subarray(0x100, 0x10100);
		// End blocks everywhere, so what is no sample is short.
		aram.fill(0x01);
		entries.forEach(([start, loop], i) => aram.set([start & 0xff, start >> 8, loop & 0xff, loop >> 8], 0x3000 + i * 4));
		for (const { start, end } of at) {
			aram.set([0xb0, 0x77, 0x77, 0x77, 0x77, 0x99, 0x99, 0x99, start >> 8], start);
			aram.set([0xb0 | end, 0x77, 0x77, 0x77, 0x77, 0x99, 0x99, 0x99, 0x99], start + 9);
		}

		spc[0x10100 + 0x5d] = 0x30;
		return spc;
	};

	const LOOPS = 3;
	const ONCE = 1;
	const slots = (entries: readonly (readonly [number, number])[]): string =>
		listSamples(
			holding(entries, [
				{ start: 0x4000, end: LOOPS },
				{ start: 0x5000, end: ONCE },
				{ start: 0x6000, end: LOOPS },
			]),
			null,
		)
			.map(({ srcn, loopOffset }) => `${srcn}@${loopOffset}`)
			.join();
	const [first, once, last] = [[0x4000, 0x4009] as const, [0x5000, 0x5012] as const, [0x6000, 0x6000] as const];
	const bad = [0x4000, 0x4005] as const;
	check("one that loops, one that plays once with its loop at its end", slots([first, once]) === "0@9,1@0");
	check("a repeated entry is listed once", slots([first, first, last]) === "0@9,2@0", slots([first, first, last]));
	check("one whose loop is inside a block is passed over", slots([first, bad, last]) === "0@9,2@0");
	check("two on end are the directory's end", slots([first, bad, [0x6000, 0x6004], last]) === "0@9");
	const filler = [
		[0xffff, 0xffff],
		[0, 0],
	] as const;
	check("entries memory was cleared to are not", slots([first, ...filler, bad, last]) === "0@9,4@0");
	check("nor one read from the middle of another's block", slots([first, [0x4001, 0x4001], last]) === "0@9,2@0");
	const zeros = holding([[0x4000, 0x4000]], []);
	zeros.fill(0, 0x4100, 0x4112);
	zeros[0x4109] = 3;
	check("silence is no sample", listSamples(zeros, null).length === 0);
	const stopped = holding([first], [{ start: 0x4000, end: LOOPS }]);
	stopped[0x25] = stopped[0x26] = 0;
	check("a file with nothing running still gives its samples", listSamples(stopped, null).length === 1);

	const original = stock.samples.find(({ data }) => (data[data.length - 9] & 3) === 1)!;
	const longer = holding([[0x7000, 0x7000]], []);
	longer.set(original.data, 0x7100);
	longer[0x7100 + original.data.length - 9] &= 0xfc;
	longer.set([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0], 0x7100 + original.data.length);
	const [copy] = listSamples(longer, stock);
	check("SMW's own, silence on its end, is AddmusicK's copy", copy?.data === original.data, original.name);
}
