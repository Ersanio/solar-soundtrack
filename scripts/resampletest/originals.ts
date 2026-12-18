/** What a sample is resampled from, and the file it makes. */

import { parseBrr, loopFrame, validateBrr } from "@amk/spc/brr";
import {
	type PcmOriginal,
	isRecordOf,
	plannedSize,
	resampled,
	sampledRate,
	sizeStops,
	stopAt,
} from "../../web/src/app/editor/resample/sample-original";
import { sampleFolders } from "../../web/src/app/editor/resample/sample-files";
import { brrFile } from "../../web/src/app/editor/resample/bank-split";
import { check, section } from "../harness";
import { brr, driver } from "./support";

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);

section("A .brr is its own original");
{
	const looped = { kind: "brr", bytes: brr(64, 16) } as const;
	const once = { kind: "brr", bytes: brr(40) } as const;
	check("100% of a looped file is its own bytes", same(resampled(looped, 1), looped.bytes));
	check("100% of a one-shot is its own bytes", same(resampled(once, 1), once.bytes));
	check("a factor that saves nothing is its own bytes", same(resampled(once, 0.999), once.bytes));
	check("and is said to be at 100%", plannedSize(once, 0.999).factor === 1);

	for (const [name, original] of [
		["looped", looped],
		["one-shot", once],
	] as const) {
		for (const factor of [0.75, 0.5, 0.25, 0.05]) {
			const bytes = resampled(original, factor);
			const planned = plannedSize(original, factor);
			const label = `${name} at ${factor}`;
			check(`${label} is a valid file`, validateBrr(bytes) === null, validateBrr(bytes) ?? "");
			check(
				`${label} is as long as it was planned`,
				bytes.length - 2 === planned.bytes,
				`${bytes.length - 2} ${planned.bytes}`,
			);
			check(`${label} is smaller`, bytes.length < original.bytes.length);
			check(`${label} keeps its loop`, (loopFrame(parseBrr("", bytes)) === null) === (original === once));
		}
	}
}

section("A module's sample");
{
	const pcm = new Int16Array(4000).map((_, i) => Math.round(12_000 * Math.sin(i / 10)));
	const original: PcmOriginal = { kind: "pcm", pcm, baseHz: 8287, loopStart: 1000, loopLength: 3000 };
	const full = resampled(original, 1);
	check("100% has every frame", (full.length - 2) / 9 >= 4000 / 16, `${full.length}`);
	check(
		"its rate follows the factor the loop left it at",
		Math.abs(sampledRate(original, 0.5) / 8287 - plannedSize(original, 0.5).factor) < 1e-9,
	);

	const long: PcmOriginal = { ...original, pcm: new Int16Array(200_000), loopStart: 0, loopLength: 0 };
	const top = sizeStops(long).at(-1)!;
	check("a long sample stops at the last block under 64 KB of BRR", top.bytes === 7281 * 9, `${top.bytes}`);
}

section("The sizes a slider stops at");
{
	const pcm = (length: number, loopStart = 0, loopLength = 0): PcmOriginal => ({
		kind: "pcm",
		pcm: new Int16Array(length),
		baseHz: 8287,
		loopStart,
		loopLength,
	});
	const stock = driver.samples.find((sample) => sample.sampleName === "11 SMW @17.brr")!;
	const sizes = sizeStops({ kind: "brr", bytes: brrFile(stock) }).map((stop) => stop.bytes);
	check("@17's are 1386, 1251, 1116 and on down", sizes.slice(-3).join() === "1116,1251,1386", sizes.join());

	for (const [name, original] of [
		["a one-shot", pcm(4001)],
		["a one-shot .brr", { kind: "brr", bytes: brr(40) }],
		["a looped .brr", { kind: "brr", bytes: brr(64, 16) }],
		["a long loop", pcm(4000, 1000, 3000)],
		["a loop of no whole block", pcm(700, 600, 100)],
		["a loop of one block", pcm(500, 484, 16)],
		["a loop shorter than a block", pcm(500, 488, 12)],
		["a loop of one frame", pcm(500, 499, 1)],
		["nothing but a loop", pcm(64, 0, 64)],
		["no frames at all", pcm(0)],
	] as const) {
		const stops = sizeStops(original);
		check(
			`${name}: each stop makes its size`,
			stops.every((stop) => plannedSize(original, stop.factor).bytes === stop.bytes),
		);
		check(
			`${name}: they rise, factor and size`,
			stops.every((stop, i) => i === 0 || (stop.bytes > stops[i - 1].bytes && stop.factor > stops[i - 1].factor)),
			stops.map((stop) => `${stop.factor.toFixed(3)}:${stop.bytes}`).join(" "),
		);
		// One that a smaller size sounds as good as is not worth a stop.
		const missed = Array.from({ length: 951 }, (_, i) => plannedSize(original, 0.05 + i / 1000)).filter(
			({ bytes, factor }) =>
				!stops.some(
					(stop) =>
						stop.bytes === bytes || (stop.bytes < bytes && plannedSize(original, stop.factor).factor >= factor - 1e-9),
				),
		);
		check(`${name}: no size is missed`, missed.length === 0, [...new Set(missed.map((size) => size.bytes))].join());
		check(
			`${name}: a stop stands on itself`,
			stops.every((stop) => stopAt(original, stops, stop.factor) === stop),
		);
	}
}

section("A record read back");
{
	const original = { kind: "brr", bytes: brr(64, 16) } as const;
	const bytes = resampled(original, 0.5);
	const record = { original, factor: 0.5, tunings: [{ written: 768, exact: 768.5 }] };
	check("is taken", isRecordOf(record, bytes));
	check("is refused beside another file's bytes", !isRecordOf(record, original.bytes));
	check("is refused without an original", !isRecordOf({ factor: 0.5, tunings: [] }, bytes));
	check("is refused at a factor no slider gives", !isRecordOf({ ...record, factor: 0 }, bytes));
	check("is refused with a tuning that is none", !isRecordOf({ ...record, tunings: [{}] }, bytes));
	check("is refused when it is nothing", !isRecordOf(null, bytes) && !isRecordOf("x", bytes));
}

section("Samples as files");
{
	const at = (rate: number) => ({ pcm: new Int16Array(32), rate });
	const files = sampleFolders([
		{ name: "lead.brr", bytes: brr(4), sample: at(4144), original: at(8287.14) },
		{ name: "kick.BRR", bytes: brr(2), sample: at(32000), original: at(32000) },
	]);
	check(
		"a folder to each form",
		files.map((f) => f.name).join() ===
			[
				"original wav/lead.wav",
				"original wav/kick.wav",
				"samples brr/lead.brr",
				"samples brr/kick.BRR",
				"samples wav/lead.wav",
				"samples wav/kick.wav",
			].join(),
		files.map((f) => f.name).join(),
	);
	const unread = sampleFolders([{ name: "torn.brr", bytes: new Uint8Array(5), sample: null, original: null }]);
	check("an unreadable one is its .brr alone", unread.map((f) => f.name).join() === "samples brr/torn.brr");
	const header = new DataView(files[0].bytes.buffer);
	check("a mono .wav", header.getUint16(22, true) === 1 && header.getUint32(40, true) === 64);
	check("at the rate it plays at, in whole hertz", header.getUint32(24, true) === 8287);
}
