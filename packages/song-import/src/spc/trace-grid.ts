/**
 * The even spacing a traced song's key-ons were written on: the sixteenths or the triplets its engine meant and
 * played a few milliseconds early and late.
 *
 * The rhythm `trace-tempo.ts` follows is the one played, so an engine that plays sixteenths 148 and 125 ms apart is
 * written as 13 ticks and 11. A song nearly all of whose key-ons lie on one even spacing is written on that instead,
 * where the porter asks for it. The spacing is the song's own and never a sixteenth taken for granted: triplets put
 * on sixteenths are another song. One that no spacing fits has none.
 */

/** A spacing the key-ons of a song lie on. */
export interface TraceGrid {
	/** Frames from one place of it to the next. */
	frames: number;
	/** The ticks those are written as. */
	unit: number;
	/** The tick of each key-on: its place's, or for one off the grid as far from the last on it as it was struck. */
	ticks: number[];
	/** How many frames from its place each key-on was struck, 0 for one off the grid. */
	off: number[];
}

/** The spacings tried, in frames, and how far apart in proportion: from 56 ms, a thirty-second at a fast tempo. */
const FINEST = 1800;
const COARSEST = 12000;
const STEP = 0.0012;
/** How far off its place a key-on may be struck, in frames, 25 ms, and as a share of a fine spacing, which any key-on is near. */
const NEAR = 800;
const NEAR_SHARE = 0.22;
/** The share of the key-ons that has to be on the grid, and the fewest that show one. */
const FITS = 0.985;
const FEWEST = 24;
/** What a spacing twice as coarse is worth beside how closely the key-ons keep to it. */
const COARSE = 0.1;
/** How much of a key-on's lateness moves the places after it: a tempo wavers. */
const FOLLOW = 0.15;
/** The ticks a place may be worth: thirty-seconds and sixteenths to eighths, and triplets of them. */
export const UNITS: readonly number[] = [3, 4, 6, 8, 12, 16, 24];
/** A sixteenth's: what the finest notes of most songs are. */
const SIXTEENTH = 12;
/** The shortest tick, in frames, `t50`'s, a place's worth is told anew at: the driver drops notes of a busy song past it. */
const SHORTEST_OTHER = 321;

/** The places after which straight music comes round and music in threes does not, and the other way about. */
const TWOS: readonly number[] = [8, 16, 32];
const THREES: readonly number[] = [6, 12, 24];
/** How many more of the notes have to come round after twos, as a share, for places read as triplets to be straight. */
const STRAIGHT = 0.1;

/** Each key-on's place on a spacing of `frames`, and how far off it is; `null` off where it is not near one. */
function placesOn(onsets: readonly number[], frames: number): { place: number; off: number | null }[] {
	const near = Math.min(NEAR, frames * NEAR_SHARE);
	let at = onsets[0];
	let place = 0;
	return onsets.map((onset) => {
		const by = Math.round((onset - at) / frames);
		const off = onset - at - by * frames;
		place += by;
		at += by * frames + off * FOLLOW;
		return { place, off: Math.abs(off) <= near ? off : null };
	});
}

/** What a grid's places may be worth instead, the likeliest first: its triplets are straight notes at another tempo, or the other way round. */
export function otherUnits({ unit, frames }: Pick<TraceGrid, "unit" | "frames">): number[] {
	const from = (ticks: number, other: number): number => Math.abs(Math.log2(ticks / other));
	return UNITS.filter((ticks) => ticks !== unit && from(ticks, unit) < 1 && frames / ticks >= SHORTEST_OTHER).sort(
		(a, b) => from(a, SIXTEENTH) - from(b, SIXTEENTH),
	);
}

/** Whether a place worth `unit` ticks is a triplet's. */
export function isTriplet(unit: number): boolean {
	return unit % 3 !== 0;
}

/**
 * Whether a song comes round in twos: `struck` holds the places each of its sounds is struck on. In threes it may be
 * a waltz as well as triplets, so that alone tells nothing.
 */
export function isStraight(struck: readonly ReadonlySet<number>[]): boolean {
	const last = Math.max(0, ...struck.flatMap((places) => [...places]));
	const round = (after: readonly number[]): number => {
		const shares = after.map((lag) => {
			let all = 0;
			let again = 0;
			for (const places of struck) {
				for (const place of places) {
					all += place + lag <= last ? 1 : 0;
					again += places.has(place + lag) ? 1 : 0;
				}
			}

			return again / Math.max(1, all);
		});
		return shares.reduce((sum, share) => sum + share, 0) / shares.length;
	};
	return round(TWOS) - round(THREES) > STRAIGHT;
}

/**
 * The grid `onsets`, in order, lie on, `null` for a song on none. A place of it is worth whichever of `units` leaves
 * a tick nearest `usual` frames.
 */
export function gridOf(onsets: readonly number[], usual: number, units = UNITS): TraceGrid | null {
	if (onsets.length < FEWEST) {
		return null;
	}

	let frames = 0;
	let best = -Infinity;
	for (let tried = FINEST; tried < COARSEST; tried *= 1 + STEP) {
		const near = Math.min(NEAR, tried * NEAR_SHARE);
		let on = 0;
		let strays = 0;
		for (const { off } of placesOn(onsets, tried)) {
			on += off === null ? 0 : 1;
			strays += off === null ? 1 : (off / near) ** 2;
		}

		const worth = COARSE * Math.log2(tried / FINEST) - strays / onsets.length;
		if (on >= FITS * onsets.length && worth > best) {
			best = worth;
			frames = tried;
		}
	}

	if (frames === 0) {
		return null;
	}

	const away = (ticks: number): number => Math.abs(Math.log2(frames / ticks / usual));
	const unit = units.reduce((nearest, ticks) => (away(ticks) < away(nearest) ? ticks : nearest));
	const places = placesOn(onsets, frames);
	let last = { frame: onsets[0], tick: 0 };
	const ticks = places.map(({ place, off }, i) => {
		if (off === null) {
			return last.tick + Math.round(((onsets[i] - last.frame) * unit) / frames);
		}

		last = { frame: onsets[i], tick: place * unit };
		return last.tick;
	});
	return { frames, unit, ticks, off: places.map(({ off }) => off ?? 0) };
}
