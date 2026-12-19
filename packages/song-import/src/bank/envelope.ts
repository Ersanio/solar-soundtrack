/**
 * A bank's volume envelope as the DSP's ADSR bytes.
 *
 * The DSP falls to one of eight levels at one of eight rates and goes on from there at one of 32, so
 * no rule turns a decay time and a sustain level into the three fields well: every combination is
 * held to the bank's curve over as long as the song holds a note on it and the nearest kept. The
 * key-off is the DSP's own fast release, so the bank's is not used.
 */

import { CLOCKS, ENVELOPE_MAX, type Envelope, attackSeconds, encodeAdsr } from "@amk/spc/adsr";
import type { BankEnvelope } from "./model";

const DSP_HZ = 32_000;
/** The instants the curves are compared at. */
const INSTANTS = 40;
/** The shortest stretch compared, in seconds: less says too little about where the fall is going. */
const SHORTEST = 1;
/** Levels are compared as loudness, near this power of them, so a quiet tail counts for what is heard of it. */
const LOUDNESS = 0.6;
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

/** The bank's loudness from the end of the attack, at each of `times`. */
function wantedLoudness(envelope: BankEnvelope, key: number, times: readonly number[]): number[] {
	const fall = envelope.fall / 2 ** (envelope.fallPerKey * (key - 60));
	return times.map((t) => {
		const since = t - envelope.hold;
		const down = since <= 0 || envelope.sustain === 0 ? 0 : Math.min(envelope.sustain, fall * since);
		return 10 ** ((-down / 20) * LOUDNESS);
	});
}

function nearestAttack(seconds: number): number {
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
export function adsrFor(envelope: BankEnvelope, key: number, seconds: number): { adsr1: number; adsr2: number } {
	// Closer together at the start, where an envelope moves the most.
	const times = Array.from({ length: INSTANTS }, (_, i) => Math.max(seconds, SHORTEST) * ((i + 1) / INSTANTS) ** 2);
	const wanted = wantedLoudness(envelope, key, times);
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

	return encodeAdsr({ adsrEnabled: true, attack: nearestAttack(envelope.attack), ...best });
}
