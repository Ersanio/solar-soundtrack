/** `miditest`: the sound banks its sections import on, and the options that put a song on one. */

import { readSoundBank, type SoundBank } from "@amk/import/bank";
import type { BankOptions } from "@amk/import/midi";
import { type TestBank, type TestInstrument, burst, dls, tone } from "./bank-files";

/** Samples at three pitches, in and out of tune, and two drums. */
const WAVES = [
	tone("LOW", 168, 2, 22_050),
	tone("MID", 84, 3, 22_050),
	tone("HIGH", 37, 7, 24_000),
	burst("KICK", 900, 22_050),
	burst("CRASH", 4000, 22_050),
];

/** Key ranges that meet, the middle one a third of a semitone flat and 6 dB down. */
const REGIONS = [
	{ low: 0, high: 54, wave: 0, root: 48 },
	{ low: 55, high: 71, wave: 1, root: 60, cents: 33, gain: -6 },
	{ low: 72, high: 127, wave: 2, root: 75, cents: -12 },
];

const ENVELOPES = [
	undefined,
	{ attack: 0, fall: 9, sustain: 96, release: 15 },
	{ attack: 0.1, fall: 30, sustain: 6, release: 60 },
	{ attack: 0.5, fall: 60, sustain: 0 },
];

/** Every GM program, and a kit that plays each key, as one that a song may ask anything of. */
export const GM_SOUNDS: TestBank = {
	name: "Test GM",
	copyright: "Nobody",
	waves: WAVES,
	instruments: [
		...Array.from({ length: 128 }, (_, program): TestInstrument => ({
			name: `Sound ${program + 1}`,
			program,
			envelope: ENVELOPES[program % 4],
			regions: REGIONS,
		})),
		{
			name: "Standard",
			drums: true,
			program: 0,
			regions: Array.from({ length: 128 }, (_, key) => ({
				low: key,
				high: key,
				wave: key < 42 ? 3 : 4,
				root: 45,
				gain: -3,
			})),
		},
	],
};

export const GM_BANK: SoundBank = readSoundBank(dls(GM_SOUNDS));

/** Every sample of `bank` at one factor. */
export const allAt = (bank: SoundBank, factor: number): Map<number, number> =>
	new Map(bank.samples.map((_, index) => [index, factor]));

/** `bank` with nothing chosen by the porter, or as `options` says. */
export function onBank(bank: SoundBank, options: Partial<BankOptions> = {}): BankOptions {
	return {
		bank,
		programs: new Map(),
		stockDrums: new Set(),
		ranges: 1,
		factors: new Map(),
		sampleName: (index) => `Bank ${index} ${bank.samples[index].name}.brr`,
		optimized: false,
		...options,
	};
}
