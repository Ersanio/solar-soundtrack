/** The samples of picked banks and tracker modules: what is listed, named and left out as a duplicate, and what a bank's slots go to. */

import { compiler } from "@amk/compiler";
import { EMPTY_SAMPLE_NAME, bankSlotName } from "@amk/core/hardcoded-tables";
import { decodeBrr, parseBrr, validateBrr } from "@amk/spc/brr";
import { buildSpc } from "@amk/spc/export";
import { brrFile } from "../../web/src/app/editor/resample/bank-split";
import { originalPcm, plannedSize, resampled } from "../../web/src/app/editor/resample/sample-original";
import {
	type HeldSample,
	type SampleSource,
	readSources,
	sameSample,
	withoutRepeats,
} from "../../web/src/app/editor/resample/sample-sources";
import { check, section } from "../harness";
import { C2, modBytes, pattern, period, pluck, square } from "../modtest/support";
import { STOCK, bank, brr, driver, song, wav } from "./support";

const names = (source: SampleSource): string => source.samples.map((each) => each.name).join();

const LOOPED = brr(12, 3);
const ONCE = brr(20, null, 3);
const ZELDA = {
	name: "zelda.bnk",
	bytes: bank(
		new Map([
			[0, LOOPED],
			[5, ONCE],
			[63, brr(4, 0, 5)],
		]),
	),
};

/** Two orders, each a song of its own since the first jumps back to itself, and a slot that copies another. */
const MODULE = modBytes({
	samples: [
		{ name: "lead", pcm: square(32, 4), loopStart: 32, loopLength: 64 },
		{ name: "", pcm: pluck(400) },
		{ name: "lead again", pcm: square(32, 4), loopStart: 32, loopLength: 64 },
	],
	orders: [0, 1],
	patterns: [
		pattern([
			[0, 0, { period: C2, sample: 1 }],
			[4, 0, { period: period(14), sample: 3 }],
			[63, 1, { effect: 0xb, param: 0 }],
		]),
		pattern([
			[0, 0, { period: C2, sample: 1 }],
			[8, 0, { period: C2, sample: 2 }],
			[63, 1, { effect: 0xb, param: 1 }],
		]),
	],
});

section("A bank's samples");
{
	const [source] = readSources([ZELDA], []);
	check(
		"a row for each slot that holds one",
		names(source) === "zelda 00.brr,zelda 05.brr,zelda 3F.brr",
		names(source),
	);
	check("numbered as the bank counts them", source.samples.map((each) => each.number).join() === "00,05,3F");
	check(
		"with no notes to count",
		source.samples.every((each) => each.notes === null),
	);
	check(
		"at 100%, its bytes untouched",
		source.samples.every(
			({ original, factor }) =>
				factor === 1 && original.kind === "brr" && resampled(original, factor) === original.bytes,
		),
	);
	check("its slots are accounted for", source.slots?.[5] === source.samples[1] && source.slots[1] === null);
}

section("A module's samples");
{
	const [source] = readSources([{ name: "song.mod", bytes: MODULE }], []);
	check("a row for each sample, a copy left out", names(source) === "song 01.brr,song 02.brr", names(source));
	const [lead, pluckRow] = source.samples;
	check("called what the module calls it", lead.label === "lead" && pluckRow.label === "");
	check("naming its copy", lead.repeats.join() === "3", lead.repeats.join());
	check(
		"its notes counted over every song",
		lead.notes === 3 && pluckRow.notes === 1,
		`${lead.notes},${pluckRow.notes}`,
	);
	check("no slots, not being a bank", source.slots === null && source.format === "MOD");
	for (const { name, original, factor } of source.samples) {
		const file = resampled(original, factor);
		check(
			`${name} makes the file its size says`,
			validateBrr(file) === null && file.length - 2 === plannedSize(original, factor).bytes,
		);
	}

	const heard = originalPcm(lead.original);
	check(
		"a loop's original stops where the loop does",
		heard.pcm.length === 96 && heard.loopFrame === 32,
		`${heard.pcm.length},${heard.loopFrame}`,
	);
}

section("Duplicates in the pick");
{
	const twice = bank(
		new Map([
			[2, LOOPED],
			[9, LOOPED],
			[10, ONCE],
		]),
	);
	const [first, second] = readSources([ZELDA, { name: "again.bnk", bytes: twice }], []);
	check("a file that repeats another lists nothing", second.samples.length === 0 && second.refusal === null);
	check(
		"the first names them all",
		first.samples[0].repeats.join() === "again.bnk 02,again.bnk 09",
		first.samples[0].repeats.join(),
	);
	check("and their slots go to it", second.slots?.[2] === first.samples[0] && second.slots[9] === first.samples[0]);

	const [alone] = readSources([{ name: "again.bnk", bytes: twice }], []);
	check("a slot that repeats one of the same file", alone.samples[0].repeats.join() === "09");

	const modules = readSources(
		[
			{ name: "a.mod", bytes: MODULE },
			{ name: "b.mod", bytes: MODULE },
		],
		[],
	);
	check(
		"a module's, its copies named too",
		modules[1].samples.length === 0 && modules[0].samples[0].repeats.join() === "3,b.mod 1,b.mod 3",
		modules[0].samples[0].repeats.join(),
	);

	const other = brr(12, 4);
	other.set(LOOPED.subarray(2), 2);
	check(
		"the same blocks looped from elsewhere are another sample",
		!sameSample({ kind: "brr", bytes: LOOPED }, { kind: "brr", bytes: other }),
	);
	const header = Uint8Array.from(ONCE);
	header[0] = 9;
	check(
		"a loop point nothing plays is no difference",
		sameSample({ kind: "brr", bytes: ONCE }, { kind: "brr", bytes: header }),
	);
}

section("Names");
{
	const sounds = modBytes({
		samples: [{ name: "x", pcm: pluck(300, 20) }],
		orders: [0],
		patterns: [pattern([[0, 0, { period: C2, sample: 1 }]])],
	});
	const [, second] = readSources(
		[
			{ name: "song.mod", bytes: MODULE },
			{ name: "song.m15.mod", bytes: sounds },
			{ name: "song.it", bytes: sounds },
		],
		[],
	);
	check("a name of its own is kept", names(second) === "song.m15 01.brr", names(second));
	const clash = readSources(
		[
			{ name: "song.mod", bytes: MODULE },
			{ name: "song.xm", bytes: sounds },
		],
		[],
	);
	check("one that is taken gets the next", names(clash[1]) === "song 01 (2).brr", names(clash[1]));
}

section("What the library holds");
{
	const stock = driver.samples.map((sample): HeldSample => ({
		name: sample.sampleName,
		original: { kind: "brr", bytes: brrFile(sample) },
		factor: 1,
		source: "stock",
	}));
	const held = brrFile(driver.samples[3]);
	const [source] = readSources(
		[
			{
				name: "smw.bnk",
				bytes: bank(
					new Map([
						[0, held],
						[1, ONCE],
					]),
				),
			},
		],
		stock,
	);
	check("a bundled sample is known", source.samples[0].held === STOCK[3], `${source.samples[0].held}`);
	check("a new one is not", source.samples[1].held === null);

	const kept = (name: string, factor: number): HeldSample => ({
		name,
		original: { kind: "brr", bytes: LOOPED },
		factor,
		source: "user",
	});
	const at = (library: HeldSample[]) => readSources([ZELDA], library)[0].samples[0];
	check("under another name, at 100%", at([kept("kick.brr", 1)]).held === "kick.brr");
	check("not one resampled since, which a slot would play out of tune", at([kept("kick.brr", 0.5)]).held === null);
	const same = at([kept("kick.brr", 1), kept("zelda 00.brr", 0.5)]);
	check("but its own file, at the factor it stands at", same.held === "zelda 00.brr" && same.factor === 0.5);
}

section("An SPC's samples");
{
	const spc = buildSpc({
		songData: song("#amk 4\n#0 @0 o4 c4\n").result.data!,
		driver,
		samples: [parseBrr("", LOOPED), ...driver.samples.slice(1, 3), parseBrr("", ONCE)],
	}).spc;
	const stock = driver.samples.map((sample): HeldSample => ({
		name: sample.sampleName,
		original: { kind: "brr", bytes: brrFile(sample) },
		factor: 1,
		source: "stock",
	}));
	const [source, again] = readSources(
		[
			{ name: "town.spc", bytes: spc },
			{ name: "cave.SPC", bytes: spc },
		],
		stock,
	);
	check(
		"named from the file and its directory entry",
		names(source) === "town 00.brr,town 01.brr,town 02.brr,town 03.brr" && source.samples[3].number === "03",
		`${names(source)} ${source.refusal}`,
	);
	check("SMW's own are known", source.samples.map((each) => each.held).join() === `,${STOCK[1]},${STOCK[2]},`);
	check(
		"the bytes are the file's",
		source.samples.every(
			({ original }, i) => i === 1 || i === 2 || sameSample(original, { kind: "brr", bytes: i ? ONCE : LOOPED }),
		),
	);
	check(
		"another SPC of the same samples repeats them",
		again.samples.length === 0 && source.samples[0].repeats.join() === "cave.SPC 00",
	);
	const [none] = readSources([{ name: "no.spc", bytes: new Uint8Array(0x10200) }], []);
	check("one that is no SPC says so", none.samples.length === 0 && Boolean(none.refusal));
}

section("Files that give none");
{
	const [empty, damaged, quoted] = readSources(
		[
			{ name: "blank.bnk", bytes: bank(new Map()) },
			{ name: "short.bnk", bytes: new Uint8Array(100) },
			{ name: 'a"b.bnk', bytes: ZELDA.bytes },
		],
		[],
	);
	for (const source of [empty, damaged, quoted]) {
		check(`${source.file} says why`, source.samples.length === 0 && Boolean(source.refusal));
	}

	const [junk, silent] = readSources(
		[
			{ name: "junk.xm", bytes: new Uint8Array(2000) },
			{ name: "silent.mod", bytes: modBytes({ samples: [], orders: [0], patterns: [pattern([])] }) },
		],
		[],
	);
	check("a module that cannot be read says why", Boolean(junk.refusal));
	check("a module with no samples says so", silent.refusal === empty.refusal, `${silent.refusal}`);
}

section("A song that names a bank with a sample twice");
{
	const twice = bank(
		new Map([
			[2, LOOPED],
			[9, LOOPED],
			[10, ONCE],
		]),
	);
	const [source] = readSources([{ name: "two.bnk", bytes: twice }], []);
	const slot = (n: number) => bankSlotName("two.bnk", n);
	const text = `#amk 4\n#samples { #default "two.bnk" }\n#instruments\n{\n\t"${slot(9)}" $FF $E0 $7F $02 $00\n}\n#0 o4 @30 c4\n`;
	const result = compiler.compile({
		source: text,
		aramAddress: driver.manifest.localPos,
		options: {
			sampleNames: [...STOCK, EMPTY_SAMPLE_NAME, "two.bnk"],
			sampleGroups: driver.manifest.sampleGroups,
			importantSamples: driver.manifest.importantSamples,
			optimizeSampleUsage: true,
		},
	});
	check("compiles", result.ok, result.diagnostics.map((each) => each.message).join());
	check("its slot is asked for by its own name", (result.stats?.usedSampleNames ?? []).includes(slot(9)));
	const sample = source.slots?.[9];
	const file = sample?.original.kind === "brr" ? sample.original.bytes : new Uint8Array(2);
	check(
		"and goes to the one file, which sounds as the slot does",
		sample?.name === "two 02.brr" && decodeBrr(parseBrr("", file)).join() === decodeBrr(parseBrr("", LOOPED)).join(),
	);
}

section("Recordings");
{
	const wave = (frames: number, seed = 1) =>
		Int16Array.from({ length: frames }, (_, i) => Math.round(8000 * Math.sin((i * seed) / 9)));
	const A = wave(5000);
	const kick = { name: "kick.wav", bytes: wav(A) };
	const pad = { name: "pad.wav", bytes: wav(wave(3000, 2), { rate: 32000, loop: [1000, 2999] }) };
	const user = (name: string, original: HeldSample["original"], factor = 1): HeldSample => ({
		name,
		original,
		factor,
		source: "user",
	});
	const looped = (each: { original: HeldSample["original"] } | null): number =>
		each?.original?.kind === "pcm" ? each.original.loopLength : -1;

	const sources = readSources(
		[kick, ZELDA, { name: "adpcm.wav", bytes: wav(A, { format: 2 }) }, pad, { name: "copy.wav", bytes: kick.bytes }],
		[],
	);
	check(
		"one heading for all, then each that cannot be read, then the rest",
		sources.map((each) => each.file).join() === ",adpcm.wav,zelda.bnk",
		sources.map((each) => each.file).join(),
	);
	const [all, refused] = sources;
	check("named after their files", names(all) === "kick.brr,pad.brr", names(all));
	check("one that cannot be read says why", Boolean(refused.refusal) && refused.samples.length === 0);
	const [once, loop] = all.samples;
	check("a repeat is named by its file", once.repeats.join() === "copy.wav", once.repeats.join());
	check("at no more than 32 kHz", Math.abs(once.factor - 32000 / 44100) < 1e-9 && loop.factor === 1);
	check(
		"played once where no loop is saved, and the other way from end to end",
		looped(once) === 0 && looped(once.other) === 5000,
	);
	check("looped where one is, and the other way once", looped(loop) === 2000 && looped(loop.other) === 0);
	check(
		"nothing else has two versions",
		sources[2].samples.every((each) => each.other === null),
	);
	for (const each of [once, once.other!, loop, loop.other!]) {
		const file = resampled(each.original, each.factor);
		check(
			`a recording with a loop of ${looped(each)} makes the file its size says`,
			validateBrr(file) === null && file.length - 2 === plannedSize(each.original, each.factor).bytes,
		);
	}

	const again = readSources(
		[kick, pad],
		[user("kick.brr", once.other!.original, 0.5), user("drone.brr", loop.original)],
	)[0].samples;
	check(
		"one the library loops starts looped, at its factor there",
		again[0].held === "kick.brr" &&
			looped(again[0]) === 5000 &&
			again[0].factor === 0.5 &&
			again[0].other?.held === null,
	);
	check(
		"one it holds under another name is known by it",
		again[1].held === "drone.brr" && again[1].other?.held === null,
	);
	const edited = readSources([{ name: "kick.wav", bytes: wav(wave(4000)) }], [user("kick.brr", once.original, 0.4)]);
	check(
		"an edited one keeps the factor, and is new",
		edited[0].samples[0].factor === 0.4 && edited[0].samples[0].held === null,
	);
	const converted = readSources([kick], [user("kick.brr", { kind: "brr", bytes: ONCE })]);
	check("over a .brr it starts as it would", Math.abs(converted[0].samples[0].factor - 32000 / 44100) < 1e-9);

	const stock = readSources(
		[{ name: STOCK[0].replace(/brr$/, "wav"), bytes: kick.bytes }],
		[{ name: STOCK[0], original: { kind: "brr", bytes: ONCE }, factor: 1, source: "override" }],
	);
	check("never under a bundled name", names(stock[0]) === STOCK[0].replace(/\.brr$/, " (2).brr"), names(stock[0]));
	const odd = readSources(
		[
			{ name: '#;".wav', bytes: kick.bytes },
			{ name: "kick.brr.wav", bytes: pad.bytes },
		],
		[],
	);
	check("a name MML could not hold is not written", names(odd[0]) === "Sample.brr,kick.brr.brr", names(odd[0]));

	const long = (frames: number) => readSources([{ name: "long.wav", bytes: wav(new Int16Array(frames)) }], [])[0];
	const fits = long(600_000).samples[0];
	check(
		"a long one starts at the largest that fits",
		fits.factor < 0.2 &&
			plannedSize(fits.original, fits.factor).bytes <= 0xffff &&
			plannedSize(fits.original, fits.factor).bytes > 65_000,
	);
	check("one too long at any size is refused", Boolean(long(2_400_000).refusal) && long(2_300_000).refusal === null);
}

section("Several .brr files at once");
{
	const files = [
		{ name: "a.brr", bytes: LOOPED },
		{ name: "b.brr", bytes: Uint8Array.from(LOOPED) },
		{ name: "c.brr", bytes: ONCE },
		{ name: "bad.brr", bytes: new Uint8Array(5) },
		{ name: "bad2.brr", bytes: new Uint8Array(5) },
	];
	const { kept, repeats } = withoutRepeats(files, () => false);
	check(
		"a repeat is left out, and named",
		repeats.length === 1 && repeats[0].name === "b.brr" && repeats[0].of === "a.brr",
	);
	check("unusable files are kept to be shown", kept.map((each) => each.name).join() === "a.brr,c.brr,bad.brr,bad2.brr");
	const all = withoutRepeats(files, (name) => name === "b.brr");
	check("one something goes by the name of is kept", all.repeats.length === 0 && all.kept.length === 5);
}
