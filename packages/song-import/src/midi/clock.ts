/** A MIDI file's ticks in seconds, as the song written from it plays them. */

import { type Performance, quarterTicks } from "./performance";

/** The fastest tempo `t` can state, in microseconds a quarter: a faster file plays no faster than this. */
const FASTEST = 60_000_000 / 622;

export interface Clock {
	/** Seconds from one file tick to another. */
	seconds: (from: number, to: number) => number;
	/** The file tick `seconds` after `from`, not a whole one. */
	after: (from: number, seconds: number) => number;
}

/** The file's clock. An SMPTE file is played at 120 BPM throughout. */
export function clockOf(performance: Performance): Clock {
	const quarter = quarterTicks(performance);
	const tempos = performance.division.kind === "smpte" ? [{ tick: 0, microsPerQuarter: 500_000 }] : performance.tempos;
	/** Each tempo's stretch of the file, and the seconds one of its ticks takes. */
	const stretches = tempos.map((tempo, i) => ({
		start: tempo.tick,
		end: tempos[i + 1]?.tick ?? Infinity,
		rate: (Math.max(tempo.microsPerQuarter, FASTEST) * 1e-6) / quarter,
	}));
	return {
		seconds: (from, to) =>
			stretches.reduce((sum, { start, end, rate }) => {
				const ticks = Math.min(to, end) - Math.max(from, start);
				return ticks <= 0 ? sum : sum + ticks * rate;
			}, 0),
		after: (from, seconds) => {
			let at = from;
			let left = seconds;
			for (const { end, rate } of stretches) {
				const ticks = end - at;
				if (ticks <= 0) {
					continue;
				}

				if (left <= ticks * rate) {
					return at + left / rate;
				}

				left -= ticks * rate;
				at = end;
			}

			return at;
		},
	};
}
