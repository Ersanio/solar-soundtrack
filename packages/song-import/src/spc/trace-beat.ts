/**
 * The beat of a traced song: the one tempo a listener would tap to it, whatever the engine's timing.
 *
 * An engine strikes a note up to 25 ms off the beat, and a tempo judged by how near its ticks the notes fall
 * (`trace-tempo.ts`) is then the one with the most ticks to be near. Here a tempo is judged as music: by how near the
 * sixteenths, thirty-seconds and triplets of its beat the notes fall beside how near notes at random would, by whether each
 * sound comes round a beat, two and four later, and by how long its notes then are. A song on no one beat has none.
 */

import type { TraceGrid } from "./trace-grid";

/** A key-on to tell the beat by: when it is, and which sample of which voice. */
interface Strike {
	frame: number;
	voice: number;
	sample: number;
}

/** A song to find the beat of. */
export interface BeatSong {
	/** The frames anything is struck on, in order, and what is struck on them. */
	onsets: readonly number[];
	strikes: readonly Strike[];
	/** The frames between a voice's notes in the mean. */
	gap: number;
	/** The fastest `t` the driver keeps up with the song at. */
	fastest: number;
}

/** The ticks of a beat, and the frames of a minute. */
const BEAT = 48;
const MINUTE = 32000 * 60;
/** The tempos tried, and how far apart in proportion, first and round the best. */
const SLOWEST = 60;
const FASTEST = 190;
const STEP = 0.005;
const FINE = 0.0005;

/** What a place costs by its ticks past a sixteenth: on it, a thirty-second, a triplet, and the halves of those two. */
const PLACES: readonly number[] = [0, 9, 9, 0.6, 0.3, 9, 0.1, 9, 0.3, 0.6, 9, 9];
/** What a key-on {@link NEAR} frames, 25 ms, off its place costs, less than that by its square; past it, it is on none. */
const NEAR = 800;
const OFF_COST = 1.5;
const NONE = 2.2;
/** How much of a key-on's lateness moves the beat. */
const FOLLOW = 0.12;
/** The ticks into a sixteenth the first key-on is tried at. */
const PHASES: readonly number[] = [0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5];

/** The least a key-on `ticks` past a sixteenth costs, `frames` a tick, and the place it is then on; `null` for none. */
function placeAt(ticks: number, frames: number): { place: number | null; cost: number } {
	const nearest = Math.round(ticks);
	const reach = Math.min(3, Math.ceil(NEAR / frames));
	let place: number | null = null;
	let cost = NONE;
	for (let each = nearest - reach; each <= nearest + reach; each++) {
		const off = ((ticks - each) * frames) / NEAR;
		const costs = PLACES[((each % 12) + 12) % 12] + OFF_COST * off * off;
		if (Math.abs(off) <= 1 && costs < cost) {
			cost = costs;
			place = each;
		}
	}

	return { place, cost };
}

/** What key-ons at random cost in the mean, `frames` a tick. */
function chanceAt(frames: number): number {
	let sum = 0;
	for (let eighth = 0; eighth < 96; eighth++) {
		sum += placeAt(eighth / 8, frames).cost;
	}

	return sum / 96;
}

interface Placed {
	cost: number;
	/** The ticks into a sixteenth the first key-on was tried at. */
	phase: number;
	/** Each key-on's tick, and how many frames it is off it; `null` off where it is on no place of the beat. */
	ticks: number[];
	off: (number | null)[];
}

/** The key-ons put on a beat of `frames` a tick, the first `phase` ticks into a sixteenth. */
function placedOn(onsets: readonly number[], frames: number, phase: number): Placed {
	const ticks: number[] = [];
	const off: (number | null)[] = [];
	let cost = 0;
	// The sixteenth the places are counted from, moved by what the key-ons are late.
	let at = onsets[0] - phase * frames;
	let sixteenth = 0;
	for (const onset of onsets) {
		const past = Math.floor((onset - at) / (12 * frames));
		at += past * 12 * frames;
		sixteenth += past * 12;
		const into = (onset - at) / frames;
		const { place, cost: costs } = placeAt(into, frames);
		cost += costs;
		ticks.push(sixteenth + (place ?? Math.round(into)));
		const late = place === null ? null : (into - place) * frames;
		off.push(late);
		at += (late ?? 0) * FOLLOW;
	}

	return { cost: cost / onsets.length, phase, ticks, off };
}

/** The best of the {@link PHASES} at `frames` a tick. */
function placed(onsets: readonly number[], frames: number): Placed {
	return PHASES.map((phase) => placedOn(onsets, frames, phase)).reduce((best, each) =>
		each.cost < best.cost ? each : best,
	);
}

/** The bins the gaps between a sound's strikes are counted in, 4 ms, those a gap may be off by, and the longest gap. */
const BIN = 128;
const ROUND = 5;
const LONGEST = 9 * 32000;
/** The most times as many strikes as at any lag that coming round is worth. */
const MOST_ROUND = 3;

/** How many more of the strikes come round after a lag than after any, by the lag in frames. */
function roundOf(strikes: readonly Strike[]): (lag: number) => number {
	const bins = Math.ceil(LONGEST / BIN);
	const gaps = new Float64Array(bins + ROUND + 1);
	const sounds = new Map<string, number[]>();
	for (const { voice, sample, frame } of strikes) {
		const sound = `${voice}:${sample}`;
		const list = sounds.get(sound);
		if (list) {
			list.push(frame);
		} else {
			sounds.set(sound, [frame]);
		}
	}

	for (const frames of sounds.values()) {
		frames.forEach((frame, i) => {
			for (let j = i + 1; j < frames.length && frames[j] - frame < LONGEST; j++) {
				gaps[Math.round((frames[j] - frame) / BIN)]++;
			}
		});
	}

	const span = Math.max(1, strikes[strikes.length - 1].frame - strikes[0].frame);
	const share = (bin: number): number => {
		let sum = 0;
		for (let each = Math.max(0, bin - ROUND); each <= bin + ROUND; each++) {
			sum += gaps[each] ?? 0;
		}

		return sum / Math.max(0.2, 1 - (bin * BIN) / span);
	};
	let any = 0;
	const from = 100;
	for (let bin = from; bin < bins; bin++) {
		any += share(bin) / (bins - from);
	}

	return (lag) => {
		const bin = Math.round(lag / BIN);
		// One lag off by a hundredth is another bin where it is long.
		const reach = Math.ceil(bin / 100);
		let most = 0;
		for (let each = bin - reach; each <= bin + reach && each < bins; each++) {
			most = Math.max(most, share(each));
		}

		return bin - reach >= bins ? 1 : Math.min(MOST_ROUND, most / Math.max(1e-9, any));
	};
}

/** What tells one tempo from another. */
interface BeatMarks {
	/** What the key-ons cost on its places, and what key-ons at random would. */
	cost: number;
	chance: number;
	/** How seldom music starts a note where they fall in the beat. */
	places: number;
	/** How the sounds come round after half a beat, one, two and four. */
	round: readonly number[];
	/** The octaves the mean gap between a voice's notes is from the usual. */
	gap: number;
	/** The octaves the tempo is from the usual. */
	tempo: number;
}

/** The beats a sound may come round after, and what each is worth. */
const LAGS: readonly number[] = [0.5, 1, 2, 4];
const ROUND_WORTH: readonly number[] = [0.09, 0.48, 0.56, 0.26];
/** What the rest is worth, told from songs whose tempo is known, played evenly and as unevenly as Capcom's driver does. */
const RATIO_COST = 0.22;
const LIFT_COST = 0.12;
const PLACE_WORTH = 5;
const GAP_COST = 0.27;
const TEMPO_COST = 0.15;
/** What a tempo costs as the beat of a song, the least the likeliest. */
function beatCost({ cost, chance, places, round, gap, tempo }: BeatMarks): number {
	return (
		(RATIO_COST * cost) / chance +
		LIFT_COST * (cost - chance) +
		PLACE_WORTH * places +
		GAP_COST * gap +
		TEMPO_COST * tempo * tempo -
		round.reduce((sum, times, i) => sum + ROUND_WORTH[i] * times, 0)
	);
}

/** What the key-ons cost by the tick of a beat each is on, the least over where the beat may start. */
function placeCost(ticks: readonly number[], costs: readonly number[]): number {
	const counts = new Float64Array(BEAT);
	for (const tick of ticks) {
		counts[tick % BEAT]++;
	}

	let least = Infinity;
	for (let start = 0; start < BEAT; start += 12) {
		let sum = 0;
		counts.forEach((count, tick) => (sum += count * costs[(tick + start) % BEAT]));
		least = Math.min(least, sum / ticks.length);
	}

	return least;
}

/** The key-ons the tempos are told apart by: enough for a minute of most songs. */
const TOLD_BY = 600;
/** The ticks between a voice's notes in the mean, and the tempo most songs are near. */
const USUAL_GAP = 17;
const USUAL_BPM = 110;
/** The quarter notes a minute each step of `t` is, 48 ticks a quarter. */
const BPM_EACH = 2.4414;
/** The share of the key-ons that has to be on a place of the beat, and the fewest that show one. */
const FITS = 0.985;
const FEWEST = 12;
/** The most the key-ons may cost on the beat, as a share of what key-ons at random would. */
const BY_CHANCE = 0.5;

/** A song's beat, as a grid of sixteenths with its other places between them. */
export interface TraceBeat extends TraceGrid {
	bpm: number;
}

/** The quarter notes a minute of the fastest `t` the driver keeps up with a song at. */
function fastestBeat(fastest: number): number {
	return (fastest + 1) * BPM_EACH;
}

/** Keeps each voice's notes a tick apart: a run quicker than any place of the beat is played as quick as it was. */
function apart(strikes: readonly Strike[], onsets: readonly number[], frames: number, ticks: number[]): void {
	const at = new Map(onsets.map((frame, i) => [frame, i]));
	const last = new Map<number, number>();
	for (const { voice, frame } of strikes) {
		const i = at.get(frame)!;
		const before = last.get(voice);
		last.set(voice, i);
		if (before !== undefined && before !== i && ticks[i] <= ticks[before]) {
			ticks[i] = ticks[before] + Math.max(1, Math.round((frame - onsets[before]) / frames));
		}
	}
}

/** The beat a song was played to, or `null` where it keeps to no one beat; `costs` are what a note on each tick of one costs. */
export function findBeat({ onsets, strikes, gap, fastest }: BeatSong, costs: readonly number[]): TraceBeat | null {
	if (onsets.length < FEWEST) {
		return null;
	}

	const round = roundOf(strikes);
	const some = onsets.slice(0, TOLD_BY);
	const limit = fastestBeat(fastest);
	const to = Math.min(FASTEST, limit);
	let found = 0;
	let least = Infinity;
	for (let tried = Math.min(SLOWEST, limit / 2); tried <= to; tried *= 1 + STEP) {
		const frames = MINUTE / tried / BEAT;
		const { cost, ticks } = placed(some, frames);
		const costing = beatCost({
			cost,
			chance: chanceAt(frames),
			places: placeCost(ticks, costs),
			round: LAGS.map((beats) => round(beats * BEAT * frames)),
			gap: Math.abs(Math.log2(gap / frames / USUAL_GAP)),
			tempo: Math.log2(tried / USUAL_BPM),
		});
		if (costing < least) {
			least = costing;
			found = tried;
		}
	}

	// Where in the beat the song starts is told already, so all its key-ons are put on it from there alone.
	const { phase } = placed(some, MINUTE / found / BEAT);
	let best: Placed | null = null;
	let exact = found;
	for (let tried = found * (1 - STEP); tried <= found * (1 + STEP); tried *= 1 + FINE) {
		const each = placedOn(onsets, MINUTE / tried / BEAT, phase);
		if (!best || each.cost < best.cost) {
			best = each;
			exact = tried;
		}
	}

	const on = best?.off.filter((off) => off !== null).length ?? 0;
	if (!best || on < FITS * onsets.length || best.cost > BY_CHANCE * chanceAt(MINUTE / exact / BEAT)) {
		return null;
	}

	const { ticks, off } = best;
	apart(strikes, onsets, MINUTE / exact / BEAT, ticks);
	return {
		bpm: exact,
		frames: (12 * MINUTE) / exact / BEAT,
		unit: 12,
		ticks: ticks.map((tick) => tick - ticks[0]),
		off: off.map((late) => late ?? 0),
	};
}
