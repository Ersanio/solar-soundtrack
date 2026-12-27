/**
 * A module played from one of its orders to where it comes round: the walk every format shares.
 *
 * A format's player knows its rows: what one does to the channels, how long it lasts and where the song
 * goes after it. This keeps the clock, notes the tick each row was first played on, and ends the song at
 * the first row it comes back to outside a pattern loop, which is where the song loops.
 */

import type { Ignored, Segment, TrackerPlay } from "./model";
import type { Voice } from "./voice";

/** About an hour at 125 BPM: a song still running here is taken to never end. */
const TICK_LIMIT = 180_000;

/** More rows than any format's pattern holds. */
const ROWS_LIMIT = 1024;

/** The tick being played, and how long ticks and rows last. */
export class SongClock {
	tick = 0;
	readonly tempos: { tick: number; bpm: number }[] = [];
	private beats = 0;

	constructor(
		/** Ticks a row. */
		public speed: number,
		bpm: number,
	) {
		this.bpm = bpm;
	}

	get bpm(): number {
		return this.beats;
	}

	set bpm(bpm: number) {
		if (bpm !== this.beats) {
			this.beats = bpm;
			this.tempos.push({ tick: this.tick, bpm });
		}
	}

	/** A tick is 2500/BPM ms. */
	get ticksPerSecond(): number {
		return this.beats * 0.4;
	}
}

export interface Place {
	order: number;
	row: number;
}

/** Where a row leaves the song. */
export interface Onward {
	to: Place;
	/** The order was jumped to, so it is entered afresh even where it is the one being played. */
	jumped: boolean;
}

/** A song as its format's player plays it. */
export interface Performance {
	readonly clock: SongClock;
	readonly voices: readonly Voice[];
	readonly ignored: Ignored;
	/** The order played where the song comes to `order`, past any markers; `null` where the song ends there. */
	settle(order: number): number | null;
	/** The order a song that runs off its end goes on from. */
	readonly home: number | null;
	/** Whether a pattern loop is repeating rows. */
	repeating(): boolean;
	/** Plays every tick of a row; `null` where the song stops for good. */
	play(at: Place): Onward | null;
}

export function perform(song: Performance, start: number): TrackerPlay {
	const { clock } = song;
	const segments: Segment[] = [];
	const rowStarts: number[] = [];
	const firstPlayed = new Map<number, number>();
	const keyOf = (order: number, row: number): number => order * ROWS_LIMIT + row;
	const ended = (loopTick: number, tooLong = false): TrackerPlay => ({
		ticks: clock.tick,
		loopTick,
		tempos: clock.tempos,
		segments,
		rowStarts,
		channels: song.voices.map((v) => v.ticks),
		ignored: song.ignored,
		tooLong,
	});

	let next: Onward = { to: { order: start, row: 0 }, jumped: true };
	for (;;) {
		const { row } = next.to;
		const order = song.settle(next.to.order);
		if (order === null) {
			return ended((song.home === null ? undefined : firstPlayed.get(keyOf(song.home, 0))) ?? 0);
		}

		const key = keyOf(order, row);
		const before = firstPlayed.get(key);
		if (before !== undefined && !song.repeating()) {
			return ended(before);
		}

		if (clock.tick >= TICK_LIMIT) {
			return ended(0, true);
		}

		if (before === undefined) {
			firstPlayed.set(key, clock.tick);
		}

		if (next.jumped || order !== segments[segments.length - 1].order) {
			segments.push({ tick: clock.tick, order, row });
		}

		rowStarts.push(clock.tick);
		const onward = song.play({ order, row });
		if (onward === null) {
			return ended(0);
		}

		next = onward;
	}
}
