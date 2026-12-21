/**
 * The rhythm of a traced song: the tick every key-on was written on, and the tempo those ticks go by at.
 *
 * An engine does not play its own ticks evenly. It strikes a note up to a pass of its main loop late, it
 * drops whole ticks where it is pressed for time, as SMW's and AddmusicK's do, and a song changes tempo,
 * so no one grid holds a song's key-ons for long. They are followed instead, as a listener follows a beat:
 * a path through the key-ons gives each a tick, and pays for a tick music seldom starts a note on, for a
 * key-on that comes off the beat it has been keeping, and for a change of tempo. A dropped tick costs its
 * one slip, where counting it would put every note after it on an odd tick.
 *
 * The same costs choose the tempo: of a tick and its halves and thirds, which hold the key-ons alike, the
 * one that puts them on sixteenths and eighths, at a tempo a song would have. Each stretch is written at
 * the nearest `t`, so an import runs up to half a step of tempo faster or slower and its lengths are the song's.
 */

import type { TraceNote, TracePace } from "@amk/core/dsp-trace";
import { type TraceBeat, findBeat } from "./trace-beat";
import { type TraceGrid, UNITS, gridOf, isStraight, isTriplet, otherUnits } from "./trace-grid";

/** Frames a tick lasts at `t`: `t + 1 = 16384 / frames`, 500 timer counts a second (`TEMPO_TICK_SECONDS`). */
export function tickFrames(tempo: number): number {
	return 16384 / (tempo + 1);
}

/** A stretch of the song at one tempo. */
export interface TempoStretch {
	/** The tick it starts on. */
	tick: number;
	/** `t`, the nearest to the song's own ticks. */
	tempo: number;
	/** The frames those last. */
	frames: number;
}

export interface TraceTempo {
	/** The stretches in order, the first from tick 0; never empty. Two in a row can have the same `t`. */
	stretches: TempoStretch[];
	/** Every key-on the rhythm was read from and its tick, in order: a tick in between is told from the two round it. */
	beats: { frame: number; tick: number }[];
	/**
	 * The even grid a song was put on, with how late on it each key-on was struck, by its frame, and its `bpm` where it is
	 * a beat's.
	 */
	grid?: Pick<TraceGrid, "frames" | "unit"> & {
		bpm: number | null;
		late: ReadonlyMap<number, number>;
	};
}

/**
 * The tempo range tried, and how far apart in proportion. The driver plays at most one tick a pass
 * of its main loop and drops the rest, so a busy song written much faster plays slow and unevenly.
 */
const LOWEST_TEMPO = 15;
const FASTEST = 80;
const STEP = 0.01;
/** And in a song that strikes more notes a second than this over all its voices, which leaves it less time. */
const FASTEST_BUSY = 70;
const BUSY = 28;
/** And in one that moves this many envelopes a second inside its notes, or volumes, each on ties of its own. */
const FASTEST_MOVING = 40;
const MOVING = 10;
const FASTEST_FADING = 50;
const FADING = 60;
/** And in one that lets this many notes a second go by remote code. */
const FASTEST_RELEASED = 50;
const RELEASED = 10;

/**
 * The tempo most songs are near, and the ticks between a voice's notes in the mean, with what a key-on costs
 * for each octave a tempo is from them. The gap says more: songs are written at t18 and at t70, and their
 * notes are an eighth or a sixteenth apart in nearly all.
 */
const USUAL_TEMPO = 40;
const TEMPO_COST = 0.02;
const USUAL_GAP = 17;
const GAP_COST = 0.15;
/** The longest gap counted, in frames: a voice that rests longer than that is waiting its turn. */
const LONGEST_GAP = 96000;
/** The gaps either side of a key-on that its own mean is taken over. */
const NEAR_BY = 48;

/** What a key-on costs by the tick it falls on, over a quarter note: how seldom music starts a note there. */
const PLACE_COST: readonly number[] = Array.from({ length: 48 }, (_, tick) => {
	if (tick % 24 === 0) {
		return 0;
	}

	const costs: readonly [number, number][] = [
		[12, 0.03],
		[6, 0.18],
		[8, 0.25],
		[3, 0.4],
		[4, 0.4],
		[2, 0.7],
	];
	return costs.find(([every]) => tick % every === 0)?.[1] ?? 1;
});

/** What a tempo costs each key-on where no voice comes round a quarter, a half or a whole note later at it. */
const METRE_COST = 0.4;
/** The share of the notes that has to come round for the tempo to be a fair reading of the song. */
const ENOUGH_ROUND = 0.3;
/** And the share that has to at some tempo, for a song to have a metre to tell: a jingle comes round at none. */
const HAS_METRE = 0.6;
const METRE_NOTES = 64;
const COMES_ROUND: readonly number[] = [48, 96, 192];
/** How far off that a key-on may come and still be round again, in frames: 13 ms. */
const ROUND_SLACK = 420;

/**
 * What a slip off the beat by {@link SLIP} frames costs, less than that by its square and more in proportion.
 * It is measured in time: an engine is as late whatever length the tick is taken to be.
 */
const SLIP_COST = 1.4;
const SLIP = 320;
/** The slip a gap may have for nothing, by its length: a tempo between two of those tried. */
const FREE_SLIP = 0.006;
/** How far a key-on a little off the beat moves it: an engine's lateness is not a new beat. */
const FOLLOW = 0.25;
/** What a change of tempo costs. */
const CHANGE_COST = 10;
/** The most a tempo changes by at once: twice as fast is the same music written in notes twice as long. */
const MOST_CHANGE = 1.8;

/**
 * The ticks either way a change of tempo may move the beat by, and what each costs: one that is a fade, or a
 * pause, leaves the beat somewhere between two of its places.
 */
const REGAIN = 6;
const REGAIN_COST = 0.2;

/** The places kept for each tempo at each key-on. */
const PLACES = 5;
/** The ticks tried for a key-on before and after the one it is heard on: dropped ticks make it late. */
const EARLIER = 2;
const LATER = 1;

/** The delays, in frames, a voice may double another at, how evenly, in how many of its notes, and the fewest that show it. */
const DOUBLE_LEAST = 180;
const DOUBLE_MOST = 1280;
const DOUBLE_SLACK = 200;
const DOUBLE_SHARE = 0.6;
const DOUBLE_NOTES = 16;

/** The stretches of the song the tempo is first looked for in, and the key-ons in each. */
const WINDOWS = 16;
const WINDOW_KEY_ONS = 128;
/** The tempo each stretch and the whole song put forward. */
const FROM_WINDOW = 3;
const FROM_SONG = 10;

/** What a tempo costs each key-on, whatever tick it is on, where a voice's notes are `gap` frames apart in the mean. */
function tempoCost(frames: number, gap: number): number {
	return (
		TEMPO_COST * Math.abs(Math.log2(16384 / frames / (USUAL_TEMPO + 1))) +
		GAP_COST * Math.abs(Math.log2(gap / frames / USUAL_GAP))
	);
}

/**
 * What each of `tempos` costs a key-on by its metre: the share of the notes whose voice does not strike their sample
 * again a quarter, a half or a whole note later, whichever comes round most. Straight eighths and swung ones a
 * third slower fit the ticks alike, and only the beat they come round on tells the two apart.
 */
function metreCosts(notes: readonly TraceNote[], tempos: readonly number[]): number[] {
	const struck = new Map<string, number[]>();
	for (const { voice, sample, frame } of notes) {
		const id = `${voice}:${sample}`;
		struck.set(id, [...(struck.get(id) ?? []), frame]);
	}

	const last = notes[notes.length - 1].frame;
	const again = (lag: number): number => {
		let round = 0;
		let all = 0;
		for (const frames of struck.values()) {
			let at = 0;
			for (const frame of frames) {
				if (frame + lag > last) {
					break;
				}

				while (at < frames.length && frames[at] < frame + lag - ROUND_SLACK) {
					at++;
				}

				all++;
				round += frames[at] <= frame + lag + ROUND_SLACK ? 1 : 0;
			}
		}

		return round / Math.max(1, all, notes.length / 2);
	};
	const shares = tempos.map((frames) => Math.max(...COMES_ROUND.map((ticks) => again(ticks * frames))));
	const told = notes.length >= METRE_NOTES && Math.max(...shares) >= HAS_METRE;
	return shares.map((share) => (told ? METRE_COST * Math.max(0, 1 - share / ENOUGH_ROUND) : 0));
}

/**
 * The mean gap between a voice's notes round each of `onsets`, in frames, long and short ones counted in
 * proportion. It is told from the notes near by, so where a song changes tempo it changes as much.
 */
function voiceGaps(notes: readonly TraceNote[], onsets: readonly number[]): Float64Array {
	const last = new Map<number, number>();
	const gaps: { frame: number; gap: number }[] = [];
	for (const { voice, frame } of notes) {
		const gap = frame - (last.get(voice) ?? frame);
		if (gap > 0 && gap <= LONGEST_GAP) {
			gaps.push({ frame, gap: Math.log2(gap) });
		}

		last.set(voice, frame);
	}

	const sums = [0];
	gaps.forEach(({ gap }, i) => sums.push(sums[i] + gap));
	let at = 0;
	return Float64Array.from(onsets, (onset) => {
		while (at < gaps.length && gaps[at].frame < onset) {
			at++;
		}

		const from = Math.max(0, Math.min(at, gaps.length - NEAR_BY) - NEAR_BY);
		const to = Math.min(gaps.length, from + 2 * NEAR_BY);
		return to > from ? 2 ** ((sums[to] - sums[from]) / (to - from)) : USUAL_GAP * tickFrames(USUAL_TEMPO);
	});
}

/** How far the key-ons of a stretch may stray from an even tempo before it is two, in ticks and in frames. */
const BENT = 1.5;
const BENT_FRAMES = 640;
/** The shortest stretch a tempo is told from, in ticks. */
const SHORTEST_STRETCH = 48;

/**
 * Where the tempo changes from `start` to `end`, as the beats it does so on: a stretch whose key-ons bow away from an
 * even tempo is cut where they are furthest from it, so a song that slows down a little at a time does so in steps.
 */
function bendsOf(beats: TraceTempo["beats"], start: number, end: number): number[] {
	const [first, last] = [beats[start], beats[end]];
	const span = last.tick - first.tick;
	const frames = (last.frame - first.frame) / Math.max(1, span);
	let furthest = -1;
	let most = Math.max(BENT * frames, BENT_FRAMES);
	for (let i = start + 1; i < end; i++) {
		const { tick, frame } = beats[i];
		const off = Math.abs(frame - first.frame - (tick - first.tick) * frames);
		if (off > most && tick - first.tick >= SHORTEST_STRETCH && last.tick - tick >= SHORTEST_STRETCH) {
			furthest = i;
			most = off;
		}
	}

	return furthest < 0 ? [end] : [...bendsOf(beats, start, furthest), ...bendsOf(beats, furthest, end)];
}

/** How far the tempos of a run of stretches may lie apart, in proportion, and be one that wavers: 3% either way. */
const WAVERS = 0.06;

/** The stretches with one `t` for each run whose tempo only wavers, the mean of it, as a song is written. */
function steadied(stretches: readonly TempoStretch[], end: number): TempoStretch[] {
	const steady: TempoStretch[] = [];
	for (let start = 0; start < stretches.length;) {
		let [low, high] = [Infinity, 0];
		let [ticks, frames] = [0, 0];
		let next = start;
		for (; next < stretches.length; next++) {
			const stretch = stretches[next];
			low = Math.min(low, stretch.frames);
			high = Math.max(high, stretch.frames);
			if (high > low * (1 + WAVERS)) {
				break;
			}

			const lasts = (stretches[next + 1]?.tick ?? end) - stretch.tick;
			ticks += lasts;
			frames += lasts * stretch.frames;
		}

		const tempo = Math.max(1, Math.round((16384 * ticks) / Math.max(1, frames) - 1));
		steady.push(
			...stretches.slice(start, next).map((stretch) => ({ ...stretch, tempo: ticks > 0 ? tempo : stretch.tempo })),
		);
		start = next;
	}

	return steady;
}

/** How far off the even tempo of its stretch a key-on may be written, in frames and in ticks: 12.5 ms. */
const STRAYS_FRAMES = 400;
const STRAYS = 1.25;
/** How far off the key-ons before it, in frames, where a tick is long: 16 ms, all the comparison lets a note be. */
const STRAYS_MOST = 512;
/** How much of a key-on's lateness the ones after it are expected to share, as the comparison follows it. */
const STRAYS_FOLLOW = 0.25;

/** The key-ons of a stretch, those too far off its tempo to be on the beat put on the tick they are struck on. */
export function strayed(beats: TraceTempo["beats"], frames: number): TraceTempo["beats"] {
	const [first] = beats;
	let late = 0;
	return beats.map(({ frame, tick }) => {
		const played = first.tick + (frame - first.frame) / frames;
		if (Math.abs(played - tick) > Math.max(STRAYS, STRAYS_FRAMES / frames)) {
			return { frame, tick: Math.round(played) };
		}

		// A passage that is late together is on its own beat; one note of it that is not is heard.
		const off = played - tick - late;
		const moved = Math.abs(off) * frames > STRAYS_MOST ? Math.round(off) : 0;
		late += (off - moved) * STRAYS_FOLLOW;
		return { frame, tick: tick + moved };
	});
}

/** The ticks a key-on one off them is put on, sixteenths, and how far that may take it from where it was struck: 8 ms. */
const SETTLE_ON = 12;
const SETTLE_FRAMES = 260;

/** Puts each beat a tick off a sixteenth on it, where that is as near to where it was struck and no other beat is there. */
function settle(beats: TraceTempo["beats"], stretches: readonly TempoStretch[]): void {
	let at = 0;
	let first = beats[0];
	beats.forEach((beat, i) => {
		while (at + 1 < stretches.length && stretches[at + 1].tick <= beat.tick) {
			at++;
			first = beat;
		}

		const { frames } = stretches[at];
		const nearest = Math.round(beat.tick / SETTLE_ON) * SETTLE_ON;
		const played = first.tick + (beat.frame - first.frame) / frames;
		if (
			Math.abs(nearest - beat.tick) === 1 &&
			Math.abs(played - nearest) * frames <= SETTLE_FRAMES &&
			(beats[i - 1]?.tick ?? -1) < nearest &&
			(beats[i + 1]?.tick ?? Infinity) > nearest
		) {
			beat.tick = nearest;
		}
	});
}

/** How far each voice is behind the one it doubles, and the notes of that one; `null` for a voice that doubles none. */
type Delays = readonly ({ frames: number; leader: readonly number[] } | null)[];

/** The one of `frames`, in order, nearest `frame`. */
function nearestOf(frames: readonly number[], frame: number): number {
	let low = 0;
	let high = frames.length - 1;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (frames[middle] < frame) {
			low = middle + 1;
		} else {
			high = middle;
		}
	}

	return low > 0 && frame - frames[low - 1] < frames[low] - frame ? frames[low - 1] : frames[low];
}

/**
 * The voices that double another a moment later, as a delay written by hand does. Such a voice is on no beat of
 * its own, and one a tick or two late sounds like the beat itself where the engine has just dropped a tick.
 */
function delaysOf(notes: readonly TraceNote[]): Delays {
	const struck = Array.from({ length: 8 }, (_, voice) =>
		notes.filter((note) => note.voice === voice).map((note) => note.frame),
	);
	return struck.map((own, voice) => {
		let found: Delays[number] = null;
		if (own.length < DOUBLE_NOTES) {
			return found;
		}

		struck.forEach((leader, other) => {
			if (other === voice || leader.length < own.length * DOUBLE_SHARE) {
				return;
			}

			const delays = own
				.map((frame) => frame - nearestOf(leader, frame - DOUBLE_MOST / 2))
				.filter((delay) => delay >= DOUBLE_LEAST && delay <= DOUBLE_MOST)
				.sort((a, b) => a - b);
			const frames = delays[delays.length >> 1];
			const alike = delays.filter((delay) => Math.abs(delay - frames) <= DOUBLE_SLACK).length;
			// The voice furthest ahead: one that doubles a double is behind the same leader.
			if (alike >= own.length * DOUBLE_SHARE && frames > (found?.frames ?? 0)) {
				found = { frames, leader };
			}
		});
		return found;
	});
}

/** The frame a note is on the beat at, and how far behind that it is struck: a double's is its leader's. */
function beatOf(note: TraceNote, behind: Delays): { frame: number; late: number } {
	const delay = behind[note.voice];
	const at = note.frame - (delay?.frames ?? 0);
	if (!delay || Math.abs(nearestOf(delay.leader, note.frame) - note.frame) < DOUBLE_LEAST / 2) {
		return { frame: note.frame, late: 0 };
	}

	const nearest = nearestOf(delay.leader, at);
	return { frame: Math.abs(nearest - at) <= DOUBLE_SLACK ? nearest : at, late: delay.frames };
}

/** What a slip of `slip` ticks costs after a gap of `gap`, a tick lasting `frames`. */
function slipCost(slip: number, gap: number, frames: number): number {
	const off = (Math.max(0, Math.abs(slip) - FREE_SLIP * gap) * frames) / SLIP;
	return SLIP_COST * (off < 1 ? off * off : off);
}

/**
 * The path through `onsets` that costs least, at any of `tempos` (frames a tick) and changing between them for
 * `change`, a voice's notes being `gaps` frames apart round each in the mean and `metre` what each tempo costs a
 * key-on besides.
 */
function follow(
	onsets: readonly number[],
	tempos: readonly number[],
	gaps: Float64Array,
	metre: readonly number[],
	change: number,
): { ticks: number[]; tempo: number[]; costs: number[] } {
	const count = tempos.length;
	const width = count * PLACES;
	const keep = Number.isFinite(change);
	const cells = keep ? width * onsets.length : width;
	const ticks = new Int32Array(cells);
	const from = new Int32Array(cells);
	let cost = new Float64Array(width).fill(Infinity);
	let beat = new Float64Array(width);
	let nextCost = new Float64Array(width);
	let nextBeat = new Float64Array(width);
	let nextTicks = new Int32Array(width);
	let held = new Int32Array(width);
	for (let tempo = 0; tempo < count; tempo++) {
		cost[tempo * PLACES] = 0;
	}

	for (let i = 1; i < onsets.length; i++) {
		nextCost.fill(Infinity);
		let cheapest = 0;
		for (let state = 1; state < width; state++) {
			cheapest = cost[state] < cost[cheapest] ? state : cheapest;
		}

		for (let tempo = 0; tempo < count; tempo++) {
			const gap = (onsets[i] - onsets[i - 1]) / tempos[tempo];
			const own = tempoCost(tempos[tempo], gaps[i]) + metre[tempo];
			const first = tempo * PLACES;
			const consider = (state: number, before: number, off: number, earlier = EARLIER, later = LATER): void => {
				const at = held[state] + off + gap;
				const centre = Math.round(at - off);
				for (let tick = Math.max(held[state], centre - earlier); tick <= centre + later; tick++) {
					const slip = at - tick - off;
					const slipped = later === LATER ? slipCost(slip, gap, tempos[tempo]) : REGAIN_COST * Math.abs(slip);
					const total = before + own + slipped + PLACE_COST[tick % 48];
					// The place this tick has already, or the dearest one there is.
					let place = first;
					for (let each = first; each < first + PLACES; each++) {
						if (nextCost[each] < Infinity && nextTicks[each] === tick) {
							place = each;
							break;
						}

						place = nextCost[each] > nextCost[place] ? each : place;
					}

					if (total < nextCost[place]) {
						nextCost[place] = total;
						nextTicks[place] = tick;
						nextBeat[place] = Math.abs(slip) < 0.5 ? off + FOLLOW * slip : off + slip;
						if (keep) {
							from[i * width + place] = state;
						}
					}
				}
			};
			for (let state = first; state < first + PLACES; state++) {
				if (cost[state] < Infinity) {
					consider(state, cost[state], beat[state]);
				}
			}

			const ratio = tempos[tempo] / tempos[Math.floor(cheapest / PLACES)];
			if (keep && ratio !== 1 && ratio < MOST_CHANGE && ratio > 1 / MOST_CHANGE) {
				consider(cheapest, cost[cheapest] + change, 0, REGAIN, REGAIN);
			}
		}

		[cost, nextCost] = [nextCost, cost];
		[beat, nextBeat] = [nextBeat, beat];
		[held, nextTicks] = [nextTicks, held];
		if (keep) {
			ticks.set(held, i * width);
		}
	}

	const costs = tempos.map((_, tempo) => Math.min(...cost.subarray(tempo * PLACES, (tempo + 1) * PLACES)));
	const least = Math.min(...costs);
	const path: number[] = [];
	const played: number[] = [];
	if (keep) {
		let state = cost.indexOf(least);
		for (let i = onsets.length - 1; i >= 0; i--) {
			path.unshift(ticks[i * width + state]);
			played.unshift(Math.floor(state / PLACES));
			state = from[i * width + state];
		}
	}

	return { ticks: path, tempo: played, costs };
}

/** The fastest `t` the driver keeps up with a song at, by how much it has to do a second. */
function fastestFor(onsets: readonly number[], notes: readonly TraceNote[], released: number): number {
	const seconds = Math.max(1, (onsets[onsets.length - 1] - onsets[0]) / 32000);
	const moreThan = (each: (note: TraceNote) => number, second: number): boolean =>
		notes.reduce((sum, note) => sum + each(note), 0) > second * seconds;
	return Math.min(
		FASTEST,
		moreThan((note) => note.envelopes.length, MOVING) ? FASTEST_MOVING : FASTEST,
		released > RELEASED * seconds ? FASTEST_RELEASED : FASTEST,
		moreThan((note) => note.volumes.length, FADING) ? FASTEST_FADING : FASTEST,
		moreThan(() => 1, BUSY) ? FASTEST_BUSY : FASTEST,
	);
}

/** The tempos worth following the whole song at, and what each costs by its metre: those each part of it, and all of it, goes best at. */
function temposOf(
	onsets: readonly number[],
	notes: readonly TraceNote[],
	gaps: Float64Array,
	released: number,
	metred: boolean,
): { tempos: number[]; metre: number[] } {
	const fastest = fastestFor(onsets, notes, released);
	const tempos: number[] = [];
	for (let frames = tickFrames(fastest); frames <= tickFrames(LOWEST_TEMPO); frames *= 1 + STEP) {
		tempos.push(frames);
	}

	const metre = metred ? metreCosts(notes, tempos) : tempos.map(() => 0);
	const chosen = new Map<number, number>();
	const totals = tempos.map(() => 0);
	const windows = Math.min(WINDOWS, Math.ceil(onsets.length / WINDOW_KEY_ONS));
	const choose = (costs: readonly number[], most: number): void => {
		// Neighbours go alike: the best of each run of them stands for it.
		const best = costs
			.map((cost, i) => ({ cost, i }))
			.filter(({ cost, i }) => cost <= (costs[i - 1] ?? Infinity) && cost <= (costs[i + 1] ?? Infinity))
			.sort((a, b) => a.cost - b.cost);
		best.slice(0, most).forEach(({ i }) => chosen.set(tempos[i], metre[i]));
	};
	for (let window = 0; window < windows; window++) {
		const at = windows === 1 ? 0 : Math.round(((onsets.length - WINDOW_KEY_ONS) * window) / (windows - 1));
		const { costs } = follow(
			onsets.slice(at, at + WINDOW_KEY_ONS),
			tempos,
			gaps.subarray(at, at + WINDOW_KEY_ONS),
			metre,
			Infinity,
		);
		costs.forEach((cost, i) => (totals[i] += cost));
		choose(costs, FROM_WINDOW);
	}

	choose(totals, FROM_SONG);
	return { tempos: [...chosen.keys()], metre: [...chosen.values()] };
}

/** How far a loop may be off a whole number of quarter notes, in ticks. */
const LOOP_OFF = 3;

/** Whether a loop is a whole number of quarter notes long in a reading of the song. */
function wholeBeats(tempo: TraceTempo, { start, length }: { start: number; length: number }): boolean {
	const over = (tickOf(tempo, start + length) - tickOf(tempo, start)) % 48;
	return Math.min(over, 48 - over) <= LOOP_OFF;
}

/**
 * A song's rhythm once its loop is known, in frames: `tempo`, unless the loop comes out a broken number of beats long
 * in it and would not without the metre, which was then heard wrong.
 */
export function withLoop(
	tempo: TraceTempo,
	loop: { start: number; length: number },
	notes: readonly TraceNote[],
	released: number,
	even = false,
): TraceTempo {
	if (wholeBeats(tempo, loop)) {
		return tempo;
	}

	for (const unit of tempo.grid ? otherUnits(tempo.grid) : []) {
		const other = fitTempo(notes, released, true, even, [unit]);
		if (other.grid && wholeBeats(other, loop)) {
			return other;
		}
	}

	const plain = fitTempo(notes, released, false, even);
	return wholeBeats(plain, loop) ? plain : tempo;
}

/**
 * The rhythm the key-ons of `notes` keep, `released` of them let go by remote code, by the metre they come round at or
 * not. `even` puts a song that has a grid (`gridOf`) on it, a place of which is worth one of `units`, rather than each
 * key-on on the tick it is struck on; a beat `found` already is the grid.
 */
export function fitTempo(
	notes: readonly TraceNote[],
	released = 0,
	metred = true,
	even = false,
	units = UNITS,
	found: TraceBeat | null = null,
): TraceTempo {
	const behind = delaysOf(notes);
	const onsets = [...new Set(notes.map((note) => beatOf(note, behind).frame))].sort((a, b) => a - b);
	if (onsets.length < 3) {
		const frames = tickFrames(60);
		return {
			stretches: [{ tick: 0, tempo: 60, frames }],
			beats: onsets.map((frame) => ({ frame, tick: Math.round((frame - onsets[0]) / frames) })),
		};
	}

	const last = onsets.length - 1;
	const followed = (): { ticks: number[]; tempo: number[]; grid: TraceGrid | null } => {
		const { ticks, tempo } = followOnce(onsets, notes, released, metred);
		const usual = (onsets[last] - onsets[0]) / Math.max(1, ticks[last] - ticks[0]);
		const grid = even ? evenGrid(onsets, usual, units, notes, behind) : null;
		return grid ? { ticks: grid.ticks, tempo: ticks.map(() => 0), grid } : { ticks, tempo, grid };
	};
	const { ticks, tempo, grid } = found ? { ticks: found.ticks, tempo: onsets.map(() => 0), grid: found } : followed();

	// A grid's tempo is that of its places: a key-on struck late on one is no slower music.
	const beats = onsets.map((frame, i) => ({ frame: frame - (grid?.off[i] ?? 0), tick: ticks[i] }));
	const stretches: TempoStretch[] = [];
	const struck: TraceTempo["beats"] = [];
	for (let start = 0; start < beats.length - 1;) {
		// A tempo is that of the gap in front of a key-on, so a stretch starts on the one before.
		let end = start + 1;
		while (end + 1 < beats.length && tempo[end + 1] === tempo[start + 1]) {
			end++;
		}

		for (const until of bendsOf(beats, start, end)) {
			const span = beats[until].tick - beats[start].tick;
			if (span > 0 || stretches.length === 0) {
				const frames = span > 0 ? (beats[until].frame - beats[start].frame) / span : tickFrames(60);
				stretches.push({ tick: beats[start].tick, tempo: Math.max(1, Math.round(16384 / frames - 1)), frames });
				const stretch = beats.slice(start, until);
				struck.push(...(grid ? stretch : strayed(stretch, frames)));
			}

			start = until;
		}
	}

	if (grid) {
		const [slowest, fastest] = [Math.max, Math.min].map((most) => most(...stretches.map(({ frames }) => frames)));
		if (slowest > fastest * (1 + WAVERS)) {
			// A beat the song does not keep to is no use, and the caller has it as it was followed.
			return found ? { stretches, beats } : fitTempo(notes, released, metred);
		}

		struck.forEach((beat, i) => (beat.frame = onsets[i]));
		beats[last].frame = onsets[last];
	}

	const kept = [...struck, ...beats.slice(-1)];
	kept.forEach((beat, i) => (beat.tick = Math.max(beat.tick, kept[i - 1]?.tick ?? 0)));
	if (!grid) {
		settle(kept, stretches);
	}

	const steady = steadied(stretches, kept[kept.length - 1].tick);
	const fitted = { stretches: steady, beats: withDelays({ stretches: steady, beats: kept }, notes, behind) };
	if (!grid) {
		return fitted;
	}

	const off = new Map(onsets.map((frame, i) => [frame, grid.off[i]]));
	const late = new Map(notes.map((note) => [note.frame, off.get(beatOf(note, behind).frame) ?? 0]));
	return { ...fitted, grid: { frames: grid.frames, unit: grid.unit, bpm: found?.bpm ?? null, late } };
}

/** What `followOnce` heard, by the notes. */
const FOLLOWED = new WeakMap<readonly TraceNote[], Map<string, { ticks: number[]; tempo: number[] }>>();

/** The key-ons of `notes` followed over the whole song, the slowest part of a plan, once however many ways they are then written. */
function followOnce(
	onsets: readonly number[],
	notes: readonly TraceNote[],
	released: number,
	metred: boolean,
): { ticks: number[]; tempo: number[] } {
	const known = FOLLOWED.get(notes) ?? new Map<string, { ticks: number[]; tempo: number[] }>();
	FOLLOWED.set(notes, known);
	const key = `${released}:${metred}`;
	let heard = known.get(key);
	if (!heard) {
		const gaps = voiceGaps(notes, onsets);
		const { tempos, metre } = temposOf(onsets, notes, gaps, released, metred);
		heard = follow(onsets, tempos, gaps, metre, CHANGE_COST);
		known.set(key, heard);
	}

	return { ticks: [...heard.ticks], tempo: [...heard.tempo] };
}

/** The grid of a song's key-ons, on triplets only where its notes do not come round as straight ones do. */
function evenGrid(
	onsets: readonly number[],
	usual: number,
	units: readonly number[],
	notes: readonly TraceNote[],
	behind: Delays,
): TraceGrid | null {
	const grid = gridOf(onsets, usual, units);
	if (!grid || !isTriplet(grid.unit) || units !== UNITS) {
		return grid;
	}

	const places = new Map(onsets.map((frame, i) => [frame, grid.ticks[i] / grid.unit]));
	const struck = new Map<string, Set<number>>();
	for (const note of notes) {
		const place = places.get(beatOf(note, behind).frame) ?? 0;
		const id = `${note.voice}:${note.sample}`;
		struck.set(id, (struck.get(id) ?? new Set()).add(place));
	}

	const unit = isStraight([...struck.values()]) ? otherUnits(grid).find((ticks) => !isTriplet(ticks)) : undefined;
	return unit === undefined ? grid : gridOf(onsets, usual, [unit]);
}

/** The share of the lengths between a voice's notes that are no plain ones: thirty-seconds, triplets or longer. */
function oddLengths(tempo: TraceTempo, notes: readonly TraceNote[]): number {
	const ticks = new Map(tempo.beats.map(({ frame, tick }) => [frame, tick]));
	const last = new Map<number, number>();
	let odd = 0;
	let all = 0;
	for (const { voice, frame } of notes) {
		const tick = ticks.get(frame) ?? 0;
		const length = tick - (last.get(voice) ?? tick);
		last.set(voice, tick);
		all += length > 0 ? 1 : 0;
		odd += length % 6 !== 0 && length % 8 !== 0 ? 1 : 0;
	}

	return odd / Math.max(1, all);
}

/** How much less plain the lengths may be on the beat than on the song's own even grid, as a share of them. */
const PLAINER = 0.01;

/**
 * A song's rhythm on the beat a listener would tap to it (`findBeat`), or `tempo` where it keeps to none or is on an even
 * grid whose lengths are plainer.
 */
export function onBeat(tempo: TraceTempo, notes: readonly TraceNote[], released: number): TraceTempo {
	const behind = delaysOf(notes);
	const strikes = notes.map((note) => ({ voice: note.voice, sample: note.sample, frame: beatOf(note, behind).frame }));
	const onsets = [...new Set(strikes.map(({ frame }) => frame))].sort((a, b) => a - b);
	const last = new Map<number, number>();
	const gaps: number[] = [];
	for (const { voice, frame } of notes) {
		const gap = frame - (last.get(voice) ?? frame);
		if (gap > 0 && gap <= LONGEST_GAP) {
			gaps.push(Math.log2(gap));
		}

		last.set(voice, frame);
	}

	const song = {
		onsets,
		strikes,
		gap: 2 ** (gaps.reduce((sum, each) => sum + each, 0) / Math.max(1, gaps.length)),
		fastest: fastestFor(onsets, notes, released),
	};
	const beat = findBeat(song, PLACE_COST);
	const own = beat && fitTempo(notes, released, true, true, UNITS, beat);
	return own?.grid?.bpm && (!tempo.grid || oddLengths(own, notes) <= oddLengths(tempo, notes) + PLAINER) ? own : tempo;
}

/** Two gaps of a voice in a row that were written as one length are no further apart than this, and last this long, in frames. */
const ALIKE = 1.39;
const SHORTEST_ALIKE = 2000;
const LONGEST_ALIKE = 20000;

/** How unlike the gaps a voice was to play alike come out as they are written, in ms: by the ticks alone, not the frames they were struck at. */
function unevenness(tempo: TraceTempo, notes: readonly TraceNote[]): number {
	const ticks = new Map(tempo.beats.map(({ frame, tick }) => [frame, tick]));
	const starts = new Map<TempoStretch, number>();
	let begins = 0;
	tempo.stretches.forEach((stretch, i) => {
		starts.set(stretch, begins);
		begins += ((tempo.stretches[i + 1]?.tick ?? stretch.tick) - stretch.tick) * stretch.frames;
	});
	const playedAt = (tick: number): number => {
		const stretch = stretchAt(tempo, tick);
		return starts.get(stretch)! + (tick - stretch.tick) * stretch.frames;
	};
	const last = new Map<number, { at: number; gap: number }>();
	let off = 0;
	let all = 0;
	for (const { voice, frame } of notes) {
		const at = playedAt(ticks.get(frame) ?? 0);
		const before = last.get(voice);
		const gap = before ? at - before.at : 0;
		if (before && Math.max(gap / before.gap, before.gap / gap) < ALIKE && gap > SHORTEST_ALIKE && gap < LONGEST_ALIKE) {
			off += Math.abs(gap - before.gap);
			all++;
		}

		last.set(voice, { at, gap });
	}

	return off / Math.max(1, all) / 32;
}

/**
 * How much evener in ms, or plainer as a share of its lengths, a song has to come out for its notes to be moved unasked,
 * and how much less even it may be for the plainer lengths. Told from 225 songs written both ways and measured.
 */
const EVENER = 1;
const MUCH_PLAINER = 0.1;
const LESS_EVEN = 0.5;

/**
 * Whether a song is better written `even` than as it was `followed`: a driver that already plays evenly has nothing to
 * gain from its notes being moved, and each moved is a little less like the SPC.
 */
export function worthEvening(even: TraceTempo, followed: TraceTempo, notes: readonly TraceNote[]): boolean {
	const evener = unevenness(followed, notes) - unevenness(even, notes);
	const plainer = oddLengths(followed, notes) - oddLengths(even, notes);
	return evener >= EVENER || (plainer >= MUCH_PLAINER && evener > -LESS_EVEN);
}

/** The beats of the notes as they are struck, a voice that doubles another as many ticks behind it all through. */
function withDelays(tempo: TraceTempo, notes: readonly TraceNote[], behind: Delays): TraceTempo["beats"] {
	const ticks = new Map(tempo.beats.map(({ frame, tick }) => [frame, tick]));
	const played = new Map<number, number>();
	for (const note of notes) {
		const { frame, late } = beatOf(note, behind);
		const tick = ticks.get(frame) ?? 0;
		played.set(
			note.frame,
			Math.max(played.get(note.frame) ?? 0, tick + Math.round(late / stretchAt(tempo, tick).frames)),
		);
	}

	const beats = [...played].map(([frame, tick]) => ({ frame, tick })).sort((a, b) => a.frame - b.frame);
	beats.forEach((beat, i) => (beat.tick = Math.max(beat.tick, beats[i - 1]?.tick ?? 0)));
	return beats;
}

/** The last beat at or before `value` of a beat, or the first. */
function beatBefore(beats: TraceTempo["beats"], value: number, of: "frame" | "tick"): number {
	let low = 0;
	let high = beats.length - 1;
	while (low < high) {
		const middle = (low + high + 1) >> 1;
		if (beats[middle][of] <= value) {
			low = middle;
		} else {
			high = middle - 1;
		}
	}

	return low;
}

/** The stretch a tick is in. */
export function stretchAt({ stretches }: TraceTempo, tick: number): TempoStretch {
	return stretches.filter((stretch) => stretch.tick <= tick).at(-1) ?? stretches[0];
}

/** Where a frame falls in ticks, counted from the key-on before it. */
export function tickOf(tempo: TraceTempo, frame: number): number {
	const { beats } = tempo;
	if (beats.length === 0) {
		return 0;
	}

	const at = beatBefore(beats, frame, "frame");
	const beat = beats[at];
	const tick = beat.tick + Math.round((frame - beat.frame) / stretchAt(tempo, beat.tick).frames);
	return Math.max(0, frame > beat.frame ? Math.min(tick, beats[at + 1]?.tick ?? Infinity) : tick);
}

/** The frame a tick starts at. */
export function frameOf(tempo: TraceTempo, tick: number): number {
	const { beats } = tempo;
	const at = beatBefore(beats, tick, "tick");
	const beat = beats[at] ?? { frame: 0, tick: 0 };
	const next = beats[at + 1];
	const frame = beat.frame + (tick - beat.tick) * stretchAt(tempo, beat.tick).frames;
	return next ? Math.min(frame, next.frame) : frame;
}

/**
 * How the song's time runs at the `t` it is written at beside the original's, for the comparison. A loop is written
 * once, so every pass after the first runs as the first does, whatever the tempo was heard to do in it, and lasts the
 * `ticks` it is written. On an even grid it runs by the grid's places, not by the key-ons that happen to be on them.
 */
export function paceOf(tempo: TraceTempo, loop: { start: number; length: number; ticks?: number } | null): TracePace[] {
	const { stretches, beats } = tempo;
	const last = beats.at(-1);
	if (!last) {
		return [];
	}

	const placeOf = (frame: number): number => frame - (tempo.grid?.late.get(frame) ?? 0);
	const starts = stretches.map((stretch) => placeOf(frameOf(tempo, stretch.tick)));
	const played: number[] = [];
	stretches.forEach((stretch, i) => {
		const before = stretches[i - 1];
		played.push(before ? played[i - 1] + (stretch.tick - before.tick) * tickFrames(before.tempo) : 0);
	});
	const at = (tick: number): number => {
		const i = stretches.indexOf(stretchAt(tempo, tick));
		return played[i] + (tick - stretches[i].tick) * tickFrames(stretches[i].tempo);
	};
	const between = (from: number, to: number, late = to - placeOf(to)): TracePace[] => [
		{ original: placeOf(from), imported: at(tickOf(tempo, from)) },
		...starts
			.map((original, i) => ({ original, imported: played[i] }))
			.filter(({ original }) => original > from && original < to),
		{ original: to - late, imported: at(tickOf(tempo, to)) },
	];
	const first = beats[0].frame;
	const end = loop ? loop.start + loop.length : last.frame;
	if (!loop || end >= last.frame) {
		return between(first, last.frame);
	}

	const pace = loop.start > first ? between(first, loop.start) : [];
	const pass = between(loop.start, end, loop.start - placeOf(loop.start));
	const heard = tickOf(tempo, end) - tickOf(tempo, loop.start);
	const over = ((loop.ticks ?? heard) - heard) * tickFrames(stretchAt(tempo, tickOf(tempo, end)).tempo);
	pass[pass.length - 1].imported += over;
	const length = pass[pass.length - 1].imported - pass[0].imported;
	for (let k = 0; loop.start + k * loop.length < last.frame; k++) {
		pace.push(
			...pass.map(({ original, imported }) => ({
				original: original + k * loop.length,
				imported: imported + k * length,
			})),
		);
	}

	return pace;
}
