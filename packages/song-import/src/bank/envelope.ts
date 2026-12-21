/**
 * A bank's volume envelope as the DSP's ADSR bytes.
 *
 * The DSP falls to one of eight levels at one of eight rates and goes on from there at one of 32, so
 * no rule turns a decay time and a sustain level into the three fields well: every combination is
 * held to the bank's curve over as long as the song holds a note on it and the nearest kept. The
 * DSP's key-off is a fixed fast release, so a bank's slower one is the writer's to make ({@link tailOf}).
 */

import { CLOCKS, ENVELOPE_MAX, type Envelope, attackSeconds, encodeAdsr } from "@amk/spc/adsr";
import type { BankEnvelope } from "./model";

const DSP_HZ = 32_000;
/** The instants the curves are compared at. */
const INSTANTS = 40;
/** The shortest stretch compared, in seconds: less says too little about where the fall is going. */
const SHORTEST = 1;
/** Levels are compared as loudness, near this power of them, so a quiet tail counts for what is heard of it. */
export const LOUDNESS = 0.6;
const SUSTAIN_FOREVER = 0;

/**
 * The level a fall has after each step, from full to silence. A step takes off 1 and then a 256th,
 * so the fall is nearly exponential while it is loud and a straight line to silence once it is quiet.
 */
const LEVELS: readonly number[] = (() => {
	const levels: number[] = [];
	for (let level = ENVELOPE_MAX; level > 0; level -= level >> 8) {
		levels.push(level / ENVELOPE_MAX);
		level--;
	}

	return [...levels, 0];
})();

/** {@link LEVELS} as loudness. */
const FALL: readonly number[] = LEVELS.map((level) => level ** LOUDNESS);

/** The step at which a fall first stands at or under sustain level `sustain`, where the second rate takes over. */
const stepsTo = (sustain: number): number =>
	FALL.findIndex((heard) => heard < (((sustain + 1) * 256) / ENVELOPE_MAX) ** LOUDNESS);

/** Steps a second at a rate index. */
const stepRate = (rate: number): number => (CLOCKS[rate] === 0 ? 0 : DSP_HZ / CLOCKS[rate]);

/** The level an envelope has fallen to, of 1, `seconds` after its attack. */
export function levelAfter({ decay, sustain, release }: Envelope, seconds: number): number {
	const steps = stepsTo(sustain);
	const first = stepRate(decay * 2 + 16);
	const reached = steps / first;
	const step = seconds < reached ? first * seconds : steps + stepRate(release) * (seconds - reached);
	return LEVELS[Math.min(LEVELS.length - 1, Math.floor(step))];
}

/** An envelope up to the key-off, which is all the DSP's bytes can say of it. */
type Held = Omit<BankEnvelope, "release">;

/** Decibels a second the envelope falls at on MIDI key `key`. */
const fallOn = ({ fall, fallPerKey }: Held, key: number): number => fall / 2 ** (fallPerKey * (key - 60));

/** A note's end as a bank plays it. */
export interface Tail {
	/** How long it is still heard once let go. */
	seconds: number;
	/** Decibels a second the release takes off over what the note, held on, would lose by itself. */
	extra: number;
}

/** Decibels under its loudest a note is taken to be gone at. */
const GONE = 40;
/** The shortest tail worth writing, in seconds: a shorter one is near enough the DSP's own key-off. */
const SHORTEST_TAIL = 0.25;

/** How a note on MIDI key `key` let go after `held` seconds dies away, or `null` where it stops about at once. */
export function tailOf(envelope: BankEnvelope, key: number, held: number): Tail | null {
	const fall = fallOn(envelope, key);
	const since = Math.max(0, held - envelope.attack - envelope.hold);
	const down = envelope.sustain === 0 || since === 0 ? 0 : Math.min(envelope.sustain, fall * since);
	const seconds = (GONE - down) / envelope.release;
	if (seconds < SHORTEST_TAIL) {
		return null;
	}

	return { seconds, extra: Math.max(0, envelope.release - (down < envelope.sustain ? fall : 0)) };
}

/** The bank's loudness from the end of the attack, at each of `times`. */
function wantedLoudness(envelope: Held, key: number, times: readonly number[]): number[] {
	const fall = fallOn(envelope, key);
	return times.map((t) => {
		const since = t - envelope.hold;
		const down = since <= 0 || envelope.sustain === 0 ? 0 : Math.min(envelope.sustain, fall * since);
		return 10 ** ((-down / 20) * LOUDNESS);
	});
}

/** The attack rate nearest a rise of `seconds`. */
export function nearestAttack(seconds: number): number {
	let best = 15;
	let distance = Infinity;
	for (let attack = 15; attack >= 0; attack--) {
		const d = Math.abs(Math.log(attackSeconds(attack) / Math.max(seconds, attackSeconds(15))));
		if (d < distance) {
			best = attack;
			distance = d;
		}
	}

	return best;
}

/**
 * The ADSR bytes nearest `envelope` on notes at MIDI key `key` held for up to `seconds`. A fall a little
 * fast is inaudible on a short note and silence on a long one, so the longest is what is fitted.
 */
export function adsrFor(envelope: Held, key: number, seconds: number): { adsr1: number; adsr2: number } {
	// Closer together at the start, where an envelope moves the most.
	const times = Array.from({ length: INSTANTS }, (_, i) => Math.max(seconds, SHORTEST) * ((i + 1) / INSTANTS) ** 2);
	const fall = fitFall(times, wantedLoudness(envelope, key, times));
	return encodeAdsr({ adsrEnabled: true, attack: nearestAttack(envelope.attack), ...fall });
}

/** The decay, sustain and release whose fall is nearest the loudness `wanted` at each of `times`, in seconds. */
export function fitFall(
	times: readonly number[],
	wanted: readonly number[],
): Pick<Envelope, "decay" | "sustain" | "release"> {
	let best = { decay: 7, sustain: 7, release: SUSTAIN_FOREVER };
	let least = Infinity;
	for (let sustain = 7; sustain >= 0; sustain--) {
		const steps = stepsTo(sustain);
		// At the top level there is nothing to fall to, so the decay is never heard.
		for (let decay = 7; decay >= (sustain === 7 ? 7 : 0); decay--) {
			const first = stepRate(decay * 2 + 16);
			const reached = steps / first;
			for (let release = 0; release < 32; release++) {
				const second = stepRate(release);
				let error = 0;
				for (let i = 0; i < times.length && error < least; i++) {
					const t = times[i];
					const step = t < reached ? first * t : steps + second * (t - reached);
					error += (FALL[Math.min(FALL.length - 1, Math.floor(step))] - wanted[i]) ** 2;
				}

				if (error < least) {
					least = error;
					best = { decay, sustain, release };
				}
			}
		}
	}

	return best;
}
