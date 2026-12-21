/**
 * Values that move over a song, read a tick at a time, as the fewest sets and straight fades that stay
 * near them: a note's volume and pan and the song's echo volume, each of which AddmusicK's driver sets at
 * once or fades by an even step a tick. And a DSP register's value at any frame of a trace.
 */

import type { DspTrace } from "@amk/core/dsp-trace";

/** A move to a value, or to one for each side, over `ticks`, or at once where that is 0. */
export interface Move {
	at: number;
	ticks: number;
	to: number[];
}

/** The longest fade a command holds. */
const LONGEST_FADE = 0xff;
/** The shortest worth writing: two ticks are as well set. */
const SHORTEST_FADE = 3;
/** How far past a fade that does not fit a longer one is still tried, for a value that wobbles on its way. */
const LOOK_ON = 8;
/** The share of what is allowed that a value has to have moved for its fade to have begun. */
const BEGUN = 1 / 3;

/**
 * The moves that take `series`, a list of values a tick for each side, from their first values along
 * the rest, no value further from the written one than `allowed` of it.
 */
export function fitMoves(series: readonly (readonly number[])[], allowed: (value: number) => number): Move[] {
	const length = series[0].length;
	const valuesAt = (tick: number): number[] => series.map((values) => values[tick]);
	const near = (tick: number, written: readonly number[], share = 1): boolean =>
		series.every((values, i) => Math.abs(values[tick] - written[i]) <= allowed(values[tick]) * share);
	const moves: Move[] = [];
	let held = valuesAt(0);
	let from = 0;
	for (;;) {
		let next = from + 1;
		while (next < length && near(next, held)) {
			next++;
		}

		if (next >= length) {
			return moves;
		}

		// A fade begins where the value last stood still, which is before it is off by more than is allowed.
		let start = next - 1;
		while (start > from && !near(start, held, BEGUN)) {
			start--;
		}

		let end = -1;
		for (let to = start + SHORTEST_FADE; to < length && to - start <= LONGEST_FADE; to++) {
			if (to > Math.max(end, next) + LOOK_ON) {
				break;
			}

			const target = valuesAt(to);
			let fits = to >= next;
			for (let tick = start + 1; fits && tick <= to; tick++) {
				const share = (tick - start) / (to - start);
				fits = near(
					tick,
					held.map((value, i) => value + (target[i] - value) * share),
				);
			}

			end = fits ? to : end;
		}

		const at = end < 0 ? next : start;
		held = valuesAt(end < 0 ? next : end);
		moves.push({ at, ticks: end < 0 ? 0 : end - start, to: held });
		from = end < 0 ? next : end;
	}
}

/** A register's value at any frame of a trace. */
export function registerAt(trace: DspTrace, register: number, signed: boolean): (frame: number) => number {
	const points = [
		{ frame: -Infinity, value: trace.registers[register] },
		...trace.changes.filter((change) => change.register === register),
	].map(({ frame, value }) => ({ frame, value: signed && value >= 0x80 ? value - 0x100 : value }));
	return (frame) => {
		let low = 0;
		let high = points.length - 1;
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (points[middle].frame <= frame) {
				low = middle;
			} else {
				high = middle - 1;
			}
		}

		return points[low].value;
	};
}
