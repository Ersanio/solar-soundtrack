/**
 * The samples an SPC plays, read through its sample directory: each entry's BRR blocks to its end
 * block and its loop, byte for byte, matched against AddmusicK's stock sets where they are one.
 *
 * AddmusicK writes the directory and then the samples directly after it, so the directory's length
 * is where the first sample begins. A sample the song never plays is written as `EMPTY.brr`, no bytes
 * at all, so its entry points at whatever is written next and shares that address with every other
 * empty one (`buildSpc`'s `writtenAt`, AddmusicK's own `generateSPCs`). Matching a stock set, `#default`
 * or `#optimized`, therefore takes each of its slots as either the stock sample's bytes or such an
 * empty entry. In a list of the song's own an empty entry is named `EMPTY.brr`, the file AddmusicK ships.
 */

import type { TraceSample } from "@amk/core/dsp-trace";
import { EMPTY_SAMPLE_NAME } from "@amk/core/hardcoded-tables";
import { hex2 } from "@amk/core/hex";
import { wordAt } from "./signatures";

/** A stock set of samples, as the driver bundle has it, in slot order. */
export interface StockSampleSet {
	/** `default` or `optimized`, the name `#samples` writes as `#default` or `#optimized`. */
	group: string;
	samples: readonly { name: string; data: Uint8Array; loopOffset: number }[];
}

export type SpcSampleKind = "stock" | "empty" | "custom";

export interface SpcSample {
	/** The directory entry. */
	srcn: number;
	start: number;
	loop: number;
	/** The BRR blocks from `start` to the end block. */
	data: Uint8Array;
	/** `loop - start`. */
	loopOffset: number;
	kind: SpcSampleKind;
	/** The name `#samples` writes it as: the stock name, or the file a custom sample is saved under. */
	name: string;
	/** The earlier entry with the same start and loop, or `-1`. */
	sameAs: number;
}

export interface SpcSamples {
	directory: number;
	/** The stock set the first slots are, or `null`. */
	group: string | null;
	/** How many slots that set takes. */
	groupLength: number;
	samples: SpcSample[];
	/** What the custom ones are named from, and the set a sample is held to for a stock name. */
	stem: string;
	stock: StockSampleSet | null;
}

/** The most directory entries read. */
const DIRECTORY_LIMIT = 0x100;
/** The longest sample followed before it is taken to have no end block. */
const SAMPLE_LIMIT = 0x10000;

/** A sample's blocks from `start` to and including its end block, wrapping round ARAM. */
export function brrBlocks(aram: Uint8Array, start: number): Uint8Array {
	let length = 0;
	while (length < SAMPLE_LIMIT) {
		const header = aram[(start + length) & 0xffff];
		length += 9;
		if (header & 1) {
			break;
		}
	}

	const out = new Uint8Array(length);
	for (let i = 0; i < length; i++) {
		out[i] = aram[(start + i) & 0xffff];
	}

	return out;
}

export function sameData(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) {
		return false;
	}

	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) {
			return false;
		}
	}

	return true;
}

/**
 * How many entries the directory at `directory` holds: up to the lowest sample any entry so far
 * points at, which AddmusicK writes straight after it. Entries pointing below the directory or into it
 * stop the count, since a sample cannot sit there.
 */
export function directoryLength(aram: Uint8Array, directory: number): number {
	let lowest = 0x10000;
	let count = 0;
	while (count < DIRECTORY_LIMIT && directory + count * 4 < lowest) {
		const start = wordAt(aram, directory + count * 4);
		if (start >= directory && start < directory + (count + 1) * 4) {
			break;
		}

		if (start > directory) {
			lowest = Math.min(lowest, start);
		}

		count++;
	}

	return count;
}

/** A name a `#samples` block can hold: no `#`, `;`, `"`, and no folder separators. */
export function sampleFileName(stem: string, srcn: number): string {
	const clean = stem.replace(/[#;"/\\]/g, "").trim() || "sample";
	return `${clean} ${hex2(srcn)}.brr`;
}

/**
 * Whether an AddmusicK entry is an `EMPTY.brr`, which has no bytes and so points at whatever comes next:
 * a sample with a loop of its own, or, after the last one, memory that runs off the end of ARAM. One it
 * cannot tell from a sample is taken for one, which costs its bytes and changes nothing heard. `ESA` is no
 * help: an SPC saved before it was ever played does not have the song's yet.
 */
function isEmpty(sample: SpcSample, samples: readonly SpcSample[]): boolean {
	return (
		sample.loopOffset === 0 &&
		(samples.some((other) => other.start === sample.start && other.loop !== sample.loop) ||
			sample.start + sample.data.length > 0x10000)
	);
}

/**
 * Reads the directory and names every entry: stock where a set matches, custom from `stem` otherwise.
 * Only an AddmusicK song's (`addmusick`) has empty ones; another engine's may share or overrun as they like.
 */
export function readSamples(
	aram: Uint8Array,
	directoryPage: number,
	stock: readonly StockSampleSet[],
	stem: string,
	addmusick = false,
): SpcSamples {
	const directory = directoryPage << 8;
	const count = directoryLength(aram, directory);
	const samples: SpcSample[] = [];
	for (let srcn = 0; srcn < count; srcn++) {
		const start = wordAt(aram, directory + srcn * 4);
		const loop = wordAt(aram, directory + srcn * 4 + 2);
		const sameAs = samples.findIndex((sample) => sample.start === start && sample.loop === loop);
		samples.push({
			srcn,
			start,
			loop,
			data: brrBlocks(aram, start),
			loopOffset: (loop - start) & 0xffff,
			kind: "custom",
			name: sampleFileName(stem, srcn),
			sameAs,
		});
	}

	if (addmusick) {
		for (const sample of samples.filter((each) => isEmpty(each, samples))) {
			sample.kind = "empty";
			sample.name = EMPTY_SAMPLE_NAME;
		}
	}

	// An entry another one shares, with no loop of its own, can be an empty one.
	const shared = (sample: SpcSample): boolean =>
		sample.kind === "empty" ||
		(sample.loopOffset === 0 && samples.some((other) => other !== sample && other.start === sample.start));

	let group: string | null = null;
	let best = 0;
	for (const set of stock) {
		if (set.samples.length > samples.length) {
			continue;
		}

		let exact = 0;
		const fits = set.samples.every((member, srcn) => {
			const sample = samples[srcn];
			if (sample.loopOffset === member.loopOffset && sameData(sample.data, member.data)) {
				exact++;
				return true;
			}

			return shared(sample);
		});

		if (fits && exact > best) {
			best = exact;
			group = set.group;
		}
	}

	const chosen = stock.find((set) => set.group === group);
	if (chosen) {
		chosen.samples.forEach((member, srcn) => {
			const sample = samples[srcn];
			const exact = sample.loopOffset === member.loopOffset && sameData(sample.data, member.data);
			sample.kind = exact ? "stock" : "empty";
			sample.name = member.name;
		});
	}

	// A later entry equal to a stock sample is that sample, under its stock name. Only `#default`'s:
	// a name listed on its own resolves to the default copy, and `#optimized` shares its names.
	const defaults = stock.find((set) => set.group === "default") ?? null;
	for (const sample of samples.slice(chosen?.samples.length ?? 0)) {
		if (sample.kind === "empty") {
			continue;
		}

		const member = defaults?.samples.find(
			(each) => each.loopOffset === sample.loopOffset && sameData(each.data, sample.data),
		);
		if (member) {
			sample.kind = "stock";
			sample.name = member.name;
		} else if (sample.sameAs >= (chosen?.samples.length ?? 0)) {
			sample.name = samples[sample.sameAs].name;
		}
	}

	return { directory, group, groupLength: chosen?.samples.length ?? 0, samples, stem, stock: defaults };
}

/**
 * Whether a sample a trace heard is the one a stock set holds. AddmusicK's copies of SMW's one-shots leave out the
 * silent blocks they end on, so a copy that ends sooner is the same sample where only silence is missing.
 */
export function sameSample(member: StockSampleSet["samples"][number], heard: TraceSample): boolean {
	const { data, loopOffset } = member;
	if (data.length === heard.data.length) {
		return loopOffset === ((heard.loop - heard.start) & 0xffff) && sameData(data, heard.data);
	}

	return (
		heard.loopFrame === null &&
		endsSooner(data, heard.data) &&
		heard.pcm.subarray((data.length / 9) * 16).every((value) => value === 0)
	);
}

/** Whether `data`, which plays once, is the first blocks of `whole`. */
export function endsSooner(data: Uint8Array, whole: Uint8Array): boolean {
	const last = data.length - 9;
	return (
		data.length < whole.length &&
		(data[last] & 3) === 1 &&
		data.every((byte, i) => (i === last ? (byte & 0xfc) === (whole[i] & 0xfc) : byte === whole[i]))
	);
}

/**
 * The samples with those `heard` added that the directory does not hold as the file has it, and the entry of
 * each by its hash. An engine may load its directory as it plays, so an SPC saved early, or between two
 * instruments, points at something else.
 */
export function withHeard(
	read: SpcSamples,
	heard: readonly TraceSample[],
): { samples: SpcSamples; entries: Map<number, number> } {
	const samples = [...read.samples];
	const entries = new Map<number, number>();
	for (const each of heard) {
		const { hash, start, loop, data } = each;
		const loopOffset = (loop - start) & 0xffff;
		let srcn = samples.findIndex(
			(sample) => sample.kind !== "empty" && sample.loopOffset === loopOffset && sameData(sample.data, data),
		);
		if (srcn < 0 || samples[srcn].kind === "custom") {
			const stock = read.stock?.samples.find((member) => sameSample(member, each));
			srcn = srcn < 0 ? samples.length : srcn;
			samples[srcn] = {
				srcn,
				start,
				loop,
				data: stock?.data ?? data,
				loopOffset,
				kind: stock ? "stock" : "custom",
				name: stock?.name ?? samples[srcn]?.name ?? sampleFileName(read.stem, srcn),
				sameAs: -1,
			};
		}

		entries.set(hash, srcn);
	}

	return { samples: { ...read, samples }, entries };
}

/** The samples as a song listing `set` can play them: a stock one the set holds another copy of is the song's own. */
export function besideSet(read: SpcSamples, set: StockSampleSet): SpcSamples {
	const samples = read.samples.map((sample): SpcSample => {
		const { kind, data, loopOffset, srcn, name } = sample;
		const other =
			kind === "stock" &&
			set.samples.some((member) => member.name === name) &&
			!set.samples.some((member) => member.loopOffset === loopOffset && sameData(member.data, data));
		return other ? { ...sample, kind: "custom", name: sampleFileName(read.stem, srcn) } : sample;
	});
	return { ...read, samples };
}
