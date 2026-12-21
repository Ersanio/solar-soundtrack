/**
 * The envelopes of a traced song brought within what a song has room for: each note whose engine wrote its
 * envelope as it sounded given the one ADSR nearest the level it was heard at, and envelopes that are
 * nearly alike made one.
 */

import type { TraceNote } from "@amk/core/dsp-trace";
import { type Envelope, encodeAdsr } from "@amk/spc/adsr";
import { LOUDNESS, fitFall, levelAfter, nearestAttack } from "../bank/envelope";

/** A level this low, in `VxENVX`'s steps of 127, is silence. */
const SILENT = 1;
/** The share of its peak a note has risen to when its attack is over. */
const RISEN = 0.9;
/** The instants a note's fall is fitted at, over at least 50 ms. */
const INSTANTS = 24;
const SHORTEST = 1600;
/** The steps a level is told apart by, for two notes to share one fit. */
const STEPS = 12;
/** The instants two envelopes are held to each other at, in seconds. */
const HEARD_AT = [0.01, 0.02, 0.04, 0.07, 0.1, 0.15, 0.2, 0.3, 0.45, 0.7, 1, 1.5, 2.5];
/** The mean square of their loudness's difference under which two are one. */
const ALIKE = 0.0008;

/** A note cut where it fell silent for good: an engine may leave a voice keyed on for the rest of the song. */
export function untilSilent(note: TraceNote): TraceNote {
	const last = note.levels.reduce((at, level, i) => (level.value > SILENT ? i : at), -1);
	const silent = note.levels[last + 1];
	return last < 0 || !silent || silent.frame >= note.end ? note : { ...note, end: silent.frame, keyedOff: true };
}

interface Fitted {
	adsr1: number;
	adsr2: number;
	envelope: Envelope;
}

/** The ADSR nearest the level a note was heard at, `known` holding the fits already made. */
function envelopeFor(note: TraceNote, known: Map<string, Fitted>): Fitted {
	const peak = Math.max(1, note.peak);
	const top = note.levels.find((level) => level.value >= peak * RISEN)?.frame ?? note.frame;
	const span = Math.max(SHORTEST, note.end - top);
	const attack = nearestAttack((top - note.frame) / 32000);
	// Lengths a quarter apart are fitted alike, so one drum is one envelope however late its next hit is.
	const length = Math.round(4 * Math.log2(span));
	const times = Array.from({ length: INSTANTS }, (_, i) => 2 ** (length / 4) * ((i + 1) / INSTANTS) ** 1.5);
	let point = 0;
	const levels = times.map((time) => {
		while (point + 1 < note.levels.length && note.levels[point + 1].frame <= top + time) {
			point++;
		}

		return Math.round((STEPS * (note.levels[point]?.value ?? peak)) / peak);
	});
	const id = `${attack}:${length}:${levels.join()}`;
	let fitted = known.get(id);
	if (!fitted) {
		const fall = fitFall(
			times.map((time) => time / 32000),
			levels.map((level) => (level / STEPS) ** LOUDNESS),
		);
		const envelope = { adsrEnabled: true, attack, ...fall };
		fitted = { ...encodeAdsr(envelope), envelope };
		known.set(id, fitted);
	}

	return fitted;
}

/**
 * `notes` with no envelope that moves: each that had one is played on the ADSR nearest what was heard, at
 * the volume that takes its peak to where it was. At most `most` envelopes are fitted over all the samples.
 * With `every`, one that stood still is fitted as well, for a song struck on more of those than it can have.
 */
export function fitEnvelopes(notes: readonly TraceNote[], most: number, every = false): Map<TraceNote, TraceNote> {
	const known = new Map<string, Fitted>();
	const bySound = new Map<string, { sample: string; fitted: Fitted; notes: TraceNote[] }>();
	const out = new Map<TraceNote, TraceNote>();
	for (const note of notes) {
		if (note.envelopes.length === 0 && !every) {
			out.set(note, note);
			continue;
		}

		const fitted = envelopeFor(note, known);
		const sample = note.noise ? "n" : `${note.sample}`;
		const id = `${sample}:${fitted.adsr1}:${fitted.adsr2}`;
		const sound = bySound.get(id) ?? { sample, fitted, notes: [] };
		sound.notes.push(note);
		bySound.set(id, sound);
	}

	for (const { fitted, notes: played } of fewer([...bySound.values()], most)) {
		for (const note of played) {
			const share = note.peak / 0x7f;
			const scaled = <T extends { left: number; right: number }>(at: T): T => ({
				...at,
				left: at.left * share,
				right: at.right * share,
			});
			out.set(note, {
				...scaled(note),
				adsr1: fitted.adsr1,
				adsr2: fitted.adsr2,
				gain: 0,
				volumes: note.volumes.map(scaled),
				envelopes: [],
			});
		}
	}

	return out;
}

/** The sounds with those nearly alike made one, and then the least missed until there are `most` at most. */
function fewer<T extends { sample: string; fitted: Fitted; notes: TraceNote[] }>(sounds: T[], most: number): T[] {
	const curves = new Map(
		sounds.map((sound) => [sound, HEARD_AT.map((time) => levelAfter(sound.fitted.envelope, time) ** LOUDNESS)]),
	);
	const left = [...sounds].sort((a, b) => b.notes.length - a.notes.length);
	for (;;) {
		let best: { into: T; from: T; cost: number; off: number } | null = null;
		left.forEach((into, i) => {
			for (const from of left.slice(i + 1)) {
				if (from.sample !== into.sample) {
					continue;
				}

				const other = curves.get(from)!;
				const attack = (into.fitted.envelope.attack - from.fitted.envelope.attack) / 15;
				const off =
					curves.get(into)!.reduce((sum, level, k) => sum + (level - other[k]) ** 2, 0) / HEARD_AT.length + attack ** 2;
				const cost = off <= ALIKE ? 0 : off * Math.min(into.notes.length, from.notes.length);
				if (best === null || cost < best.cost) {
					best = { into, from, cost, off };
				}
			}
		});
		const merge = best as { into: T; from: T; cost: number } | null;
		if (!merge || (merge.cost > 0 && left.length <= most)) {
			return left;
		}

		const [into, from] =
			merge.into.notes.length >= merge.from.notes.length ? [merge.into, merge.from] : [merge.from, merge.into];
		into.notes.push(...from.notes);
		left.splice(left.indexOf(from), 1);
	}
}
