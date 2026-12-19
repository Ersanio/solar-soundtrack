/**
 * Fitting a bank's samples into the ARAM a song leaves: each cut to what the song hears of it, and
 * the room shared so that a long sample gives up more than a short one.
 *
 * A bank holds cymbals seconds long beside tones of a few hundred frames. Under one factor the long
 * ones set it for all, so a factor falls with the square root of a sample's length instead.
 */

import { LOWEST_FACTOR, type ResampleSource, type SampleShape, plannedFrames } from "../tracker/samples";
import type { BankSample } from "./model";

/** A sample as far as the song plays it: `frames` of it without its loop, or all of it where that is `null`. */
export function heardSample(sample: BankSample, frames: number | null): ResampleSource & { hz: number } {
	const { hz, loopStart, loopLength, pcm } = sample;
	return frames === null
		? { hz, loopStart, loopLength, pcm }
		: { hz, loopStart: 0, loopLength: 0, pcm: pcm.subarray(0, frames) };
}

/**
 * How many of a sample's frames a song that plays at most `wanted` of them needs: `null` for the
 * whole, where it plays past the loop's start, or to the end of one that has none.
 */
export function heardFrames(sample: BankSample, wanted: number): number | null {
	const end = sample.loopLength > 0 ? sample.loopStart : sample.pcm.length;
	return wanted < end ? Math.max(1, Math.ceil(wanted)) : null;
}

/** The frames that take up room: none past the loop's end are kept. */
const lengthOf = (sample: SampleShape): number =>
	sample.loopLength > 0 ? sample.loopStart + sample.loopLength : sample.pcm.length;

/**
 * A factor at most 1 for each of `samples`, the largest that fit `room` bytes between them, each
 * measured by `bytes` (the encoder's size for so many frames). Where nothing fits, every one is at
 * {@link LOWEST_FACTOR}.
 */
export function shareRoom(
	samples: readonly SampleShape[],
	room: number,
	bytes: (frames: number, loops: boolean) => number,
): number[] {
	const at = (reach: number): number[] =>
		samples.map((sample) => {
			const factor = Math.sqrt(reach / Math.max(1, lengthOf(sample)));
			return Math.min(1, Math.max(LOWEST_FACTOR, Math.floor(factor * 1000) / 1000));
		});
	const size = (factors: readonly number[]): number =>
		samples.reduce((sum, sample, i) => {
			const plan = plannedFrames(sample, factors[i]);
			return sum + (plan.frames > 0 ? bytes(plan.frames, plan.loops) : 0);
		}, 0);
	let low = 0;
	let high = samples.reduce((longest, sample) => Math.max(longest, lengthOf(sample)), 1);
	if (size(at(high)) <= room) {
		return at(high);
	}

	// A loop's rounding makes the size step rather than slide, so it is bisected.
	for (let i = 0; i < 24; i++) {
		const mid = (low + high) / 2;
		if (size(at(mid)) <= room) {
			low = mid;
		} else {
			high = mid;
		}
	}

	return at(low);
}
