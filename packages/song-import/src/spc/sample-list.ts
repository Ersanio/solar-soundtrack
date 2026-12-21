/**
 * The samples an SPC holds, for a porter to pick from: its directory with the empty entries, the repeats and what is no
 * sample left out.
 *
 * Nothing says where a directory ends. An engine fills the entries it uses from the front, and past them lie filler and
 * whatever else is in ARAM, which reads as samples with something wrong with them more often than not. So one with a fault
 * is passed over, and two on end are the directory's end.
 */

import { readSpcFile } from "./file";
import { recogniseSpc } from "./recognise";
import { type SpcSample, type StockSampleSet, endsSooner, readSamples, sameData } from "./samples";

/** Page 0 is the engine's variables and page 1 its stack. */
const LOWEST_SAMPLE = 0x200;
/** Faulty entries on end that are past the directory. */
const PAST_THE_END = 2;
const BLOCK = 9;

export interface SpcListedSample {
	/** The directory entry. */
	srcn: number;
	data: Uint8Array;
	loopOffset: number;
}

/** Whether the loop is a place in the sample a block starts at, or for one that plays once its end. */
function loopFits(sample: SpcSample): boolean {
	const { data, loopOffset } = sample;
	return loopOffset % BLOCK === 0 && (loopOffset < data.length || (loopOffset === data.length && !looped(sample)));
}

/** Whether an entry holds what memory is cleared to, so an engine left it unused. */
function unused({ start, loop }: SpcSample): boolean {
	return start === loop && (start === 0 || start === 0xffff);
}

/** Whether a sample's end block sends it to its loop. */
function looped({ data }: SpcSample): boolean {
	return (data[data.length - BLOCK] & 2) !== 0;
}

/** Whether the blocks from `at` on hold nothing but zeros after their headers. */
function silentFrom(data: Uint8Array, at: number): boolean {
	return data.subarray(at).every((byte, i) => i % BLOCK === 0 || byte === 0);
}

/** Whether two samples share bytes, but not blocks: one of them is the inside of the other read as something else. */
function clash(a: SpcSample, b: SpcSample): boolean {
	return (
		a.start < b.start + b.data.length && b.start < a.start + a.data.length && Math.abs(a.start - b.start) % BLOCK !== 0
	);
}

/**
 * The samples of the SPC in `bytes`, in directory order. One that AddmusicK's copy in `stock` differs from only by the
 * silence it ends on is given as that copy. Throws `SpcError` where the file is no SPC.
 */
export function listSamples(bytes: Uint8Array, stock: StockSampleSet | null): SpcListedSample[] {
	const { aram, dsp } = readSpcFile(bytes);
	const addmusick = recogniseSpc(aram).engine === "addmusick";
	const { samples } = readSamples(aram, dsp[0x5d], stock ? [stock] : [], "", addmusick);
	const listed: SpcSample[] = [];
	let faults = 0;
	let faulted = false;
	for (const sample of samples) {
		const { start, data, sameAs, kind } = sample;
		if (sameAs >= 0 || kind === "empty" || unused(sample)) {
			continue;
		}

		const fits = loopFits(sample);
		// What a sample that plays once has for a loop is never used, so some tools leave anything there.
		const sound =
			start >= LOWEST_SAMPLE && start + data.length <= aram.length && (fits || (!looped(sample) && !faulted));
		if (!sound) {
			faulted = true;
			if (++faults === PAST_THE_END) {
				break;
			}

			continue;
		}

		faults = 0;
		if (silentFrom(data, 0) || listed.some((other) => clash(other, sample))) {
			continue;
		}

		const loopOffset = fits && sample.loopOffset < data.length ? sample.loopOffset : 0;
		const copy = stock?.samples.find(
			(member) =>
				(member.loopOffset === loopOffset && sameData(member.data, data)) ||
				(!looped(sample) && endsSooner(member.data, data) && silentFrom(data, member.data.length)),
		);
		listed.push({ ...sample, data: copy?.data ?? data, loopOffset: copy?.loopOffset ?? loopOffset });
	}

	return listed.map(({ srcn, data, loopOffset }) => ({ srcn, data, loopOffset }));
}
