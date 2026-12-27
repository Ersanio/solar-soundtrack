/**
 * What a sound bank's reader hands the MIDI writer, in units no one format owns: samples as PCM, and
 * instruments as key ranges, each a sample with its root key, its gain and its volume envelope.
 */

export type BankErrorCode = "not-bank" | "compressed" | "empty";

/** Why a sound bank could not be read. */
export class BankError extends Error {
	constructor(readonly code: BankErrorCode) {
		super(code);
		this.name = "BankError";
	}
}

/** A sample under one loop: a wave that regions loop differently is a sample for each. */
export interface BankSample {
	name: string;
	/** 16-bit mono. Made when first read where it is mixed from two, so a large bank costs nothing unplayed. */
	readonly pcm: Int16Array;
	/** Frames a second at the pitch it was recorded at. */
	hz: number;
	/** In frames; `loopLength` 0 means the sample plays once. */
	loopStart: number;
	loopLength: number;
}

/** A volume envelope: a linear attack, a hold, and a fall at an even number of decibels a second. */
export interface BankEnvelope {
	/** Seconds to full level. */
	attack: number;
	/** Seconds at full level before the fall. */
	hold: number;
	/** Decibels a second the level falls at on key 60; `Infinity` for at once. */
	fall: number;
	/** How many times over the fall's time doubles for each key above 60; below 0 where high notes die sooner. */
	fallPerKey: number;
	/** Decibels under full the fall stops at. */
	sustain: number;
	/** Decibels a second the level falls at once the key is let go; `Infinity` for at once. */
	release: number;
}

export interface BankRegion {
	/** The MIDI keys it plays, both inclusive. */
	low: number;
	high: number;
	/** Into {@link SoundBank.samples}. */
	sample: number;
	/** The key the sample sounds at its recorded pitch on. */
	root: number;
	/** Added to every key's pitch. */
	cents: number;
	/** Semitones the pitch moves a key: 1, or 0 where every key plays one pitch, as a drum's may. */
	keyScale: number;
	/** Decibels, at most 0. */
	gain: number;
	envelope: BankEnvelope;
}

export interface BankInstrument {
	name: string;
	drums: boolean;
	/** The bank select MSB (CC0) that picks it; 0 is GM's own set. */
	bank: number;
	/** 0-127; a kit's number where `drums`. */
	program: number;
	regions: BankRegion[];
}

export interface SoundBank {
	name: string | null;
	copyright: string | null;
	samples: BankSample[];
	instruments: BankInstrument[];
}

/** What a search of `bank` found, by what was asked: a song asks the same few hundred things of each of its notes. */
function remembered<T>(found: WeakMap<SoundBank, Map<string, T>>, bank: SoundBank, asked: string, search: () => T): T {
	let known = found.get(bank);
	if (!known) {
		known = new Map();
		found.set(bank, known);
	}

	if (!known.has(asked)) {
		known.set(asked, search());
	}

	return known.get(asked)!;
}

const foundRegions = new WeakMap<SoundBank, Map<string, { region: BankRegion; kit: string } | null>>();
const foundInstruments = new WeakMap<SoundBank, Map<string, number | null>>();

/** The region a kit's hit plays and that kit's name: program `program`'s, or kit 0's where that one leaves the key out. */
export function kitRegion(bank: SoundBank, program: number, key: number): { region: BankRegion; kit: string } | null {
	return remembered(foundRegions, bank, `${program}:${key}`, () => searchKits(bank, program, key));
}

function searchKits(bank: SoundBank, program: number, key: number): { region: BankRegion; kit: string } | null {
	for (const index of [findInstrument(bank, program, 0, true), findInstrument(bank, 0, 0, true)]) {
		const instrument = index === null ? null : bank.instruments[index];
		const region = instrument?.regions.find((r) => r.low <= key && r.high >= key);
		if (instrument && region) {
			return { region, kit: instrument.name };
		}
	}

	return null;
}

/** Frames a second a region's sample plays at, `semitones` over its recorded pitch. */
export function regionHz(bank: SoundBank, region: BankRegion, semitones: number): number {
	return bank.samples[region.sample].hz * 2 ** ((semitones + region.cents / 100) / 12);
}

/** An envelope that sounds at full level until the key-off. */
export const FLAT_ENVELOPE: BankEnvelope = {
	attack: 0,
	hold: 0,
	fall: Infinity,
	fallPerKey: 0,
	sustain: 0,
	release: Infinity,
};

/**
 * The instrument a program plays, as an index into `bank.instruments`: the variation asked for, then
 * GM's own, then any bank's. A kit's number is tried the same way and then kit 0. `null` where the
 * bank has none.
 */
export function findInstrument(bank: SoundBank, program: number, variation: number, drums: boolean): number | null {
	return remembered(foundInstruments, bank, `${program}:${variation}:${drums}`, () =>
		searchInstruments(bank, program, variation, drums),
	);
}

function searchInstruments(bank: SoundBank, program: number, variation: number, drums: boolean): number | null {
	const find = (wanted: (instrument: BankInstrument) => boolean): number | null => {
		const index = bank.instruments.findIndex((i) => i.drums === drums && wanted(i));
		return index < 0 ? null : index;
	};

	if (drums) {
		return find((i) => i.program === program) ?? find((i) => i.program === 0) ?? find(() => true);
	}

	return (
		find((i) => i.program === program && i.bank === variation) ??
		find((i) => i.program === program && i.bank === 0) ??
		find((i) => i.program === program)
	);
}
