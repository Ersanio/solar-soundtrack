/**
 * How long a bank's sound is heard when nothing ends it: its sample's own level over time, under the
 * envelope the song writes for it, until that has fallen away.
 *
 * A one-shot ends with its frames, or sooner where it was recorded dying away; a looped one rings for as
 * long as its envelope lets it. What the sound is called says nothing of either, so it is measured.
 */

import { attackSeconds, decodeAdsr } from "@amk/spc/adsr";
import { adsrFor, levelAfter } from "./envelope";
import type { BankEnvelope, BankSample } from "./model";

/** The stretch one level is measured over, in seconds. */
const WINDOW = 0.01;
/** How far under its loudest a sound is taken to have gone: 40 dB. */
const FLOOR = 0.01;

/**
 * The seconds `sample` is heard for at `hz` frames a second under `envelope`, at most `most`. `key` is the
 * key struck, which an envelope may fall faster on.
 */
export function heardSeconds(
	sample: BankSample,
	hz: number,
	envelope: BankEnvelope,
	key: number,
	most: number,
): number {
	const { pcm, loopStart, loopLength } = sample;
	const { adsr1, adsr2 } = adsrFor(envelope, key, most);
	const adsr = decodeAdsr(adsr1, adsr2);
	const attack = attackSeconds(adsr.attack);
	const frames = Math.max(1, Math.round(hz * WINDOW));
	const end = loopLength > 0 ? Math.min(pcm.length, loopStart + loopLength) : pcm.length;

	let at = 0;
	let loudest = 0;
	const levels: number[] = [];
	for (let time = 0; time < most; time += WINDOW) {
		let power = 0;
		for (let i = 0; i < frames; i++, at++) {
			if (at >= end && loopLength > 0) {
				at = loopStart;
			}

			power += at < end ? pcm[at] ** 2 : 0;
		}

		// The envelope where the window opens, its loudest once the attack is over.
		const envelopeLevel = time < attack ? Math.min(1, (time + WINDOW) / attack) : levelAfter(adsr, time - attack);
		const level = envelopeLevel * Math.sqrt(power / frames);
		levels.push(level);
		loudest = Math.max(loudest, level);
	}

	const last = levels.reduce((latest, level, i) => (level > loudest * FLOOR ? i : latest), -1);
	return Math.min(most, (last + 1) * WINDOW);
}
