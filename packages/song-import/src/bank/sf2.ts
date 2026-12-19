/**
 * The SF2 reader (SoundFont 2.04), the format most downloaded banks come in.
 *
 * A preset lists instruments under key and velocity ranges, and an instrument lists samples the same
 * way, so each pair of zones that overlap is one region: the instrument's generators, with the
 * preset's added on. A channel here plays one sample a note, so of a preset's velocity layers the one
 * struck at {@link VELOCITY} is kept, and a stereo pair is mixed to one.
 */

import { BankError, type BankInstrument, type BankRegion, type BankSample, type SoundBank } from "./model";
import { type Chunk, Riff } from "./riff";

/** The velocity whose layer is kept. */
const VELOCITY = 100;
const DRUM_BANK = 128;

const GEN = {
	startOffset: 0,
	endOffset: 1,
	loopStartOffset: 2,
	loopEndOffset: 3,
	startCoarse: 4,
	endCoarse: 12,
	delay: 33,
	attack: 34,
	hold: 35,
	decay: 36,
	sustain: 37,
	release: 38,
	keyToDecay: 40,
	instrument: 41,
	keyRange: 43,
	velocityRange: 44,
	loopStartCoarse: 45,
	attenuation: 48,
	loopEndCoarse: 50,
	coarseTune: 51,
	fineTune: 52,
	sample: 53,
	sampleModes: 54,
	scaleTuning: 56,
	root: 58,
} as const;

/** The generators whose value is not 0 where no zone states one. */
const DEFAULTS: ReadonlyMap<number, number> = new Map([
	[GEN.delay, -12000],
	[GEN.attack, -12000],
	[GEN.hold, -12000],
	[GEN.decay, -12000],
	[GEN.release, -12000],
	[GEN.scaleTuning, 100],
	[GEN.root, -1],
]);

/** The range an envelope's decay runs over, in decibels. */
const DECAY_RANGE = 100;
/** What the EMU8000 made of an attenuation generator, which banks are voiced to and players follow (FluidSynth's `EMU_ATTENUATION_FACTOR`). */
const ATTENUATION = 0.4;

const TYPE_RIGHT = 2;
const TYPE_LEFT = 4;
const TYPE_VORBIS = 0x10;
const TYPE_ROM = 0x8000;

interface Range {
	low: number;
	high: number;
}

const FULL: Range = { low: 0, high: 127 };

interface Zone {
	gens: Map<number, number>;
	keys: Range;
	velocities: Range;
	/** The instrument or sample it plays; `null` for a list's global zone. */
	target: number | null;
}

interface Header {
	name: string;
	start: number;
	end: number;
	loopStart: number;
	loopEnd: number;
	hz: number;
	root: number;
	cents: number;
	link: number;
	type: number;
}

/** A region with what pairs it with its other side. */
interface Placed extends BankRegion {
	velocities: Range;
	header: number;
}

export function isSf2(bytes: Uint8Array): boolean {
	return new Riff(bytes).root("sfbk") !== null;
}

const timecents = (value: number): number => (value <= -12000 ? 0 : 2 ** (value / 1200));

function overlap(a: Range, b: Range): Range | null {
	const low = Math.max(a.low, b.low);
	const high = Math.min(a.high, b.high);
	return low <= high ? { low, high } : null;
}

/** The zones `first`..`last` of a bag list, each with the list's global zone beneath it. */
function zonesOf(riff: Riff, bags: Chunk, gens: Chunk, first: number, last: number, terminal: number): Zone[] {
	const { view } = riff;
	const zones: Zone[] = [];
	let global: Zone | null = null;
	for (let bag = first; bag < last && riff.holds(bags, bag * 4, 8); bag++) {
		const from = view.getUint16(bags.start + bag * 4, true);
		const to = view.getUint16(bags.start + (bag + 1) * 4, true);
		const zone: Zone = {
			gens: new Map(global?.gens),
			keys: global?.keys ?? FULL,
			velocities: global?.velocities ?? FULL,
			target: null,
		};
		for (let gen = from; gen < to && riff.holds(gens, gen * 4, 4); gen++) {
			const at = gens.start + gen * 4;
			const id = view.getUint16(at, true);
			const range = { low: riff.bytes[at + 2], high: riff.bytes[at + 3] };
			if (id === GEN.keyRange) {
				zone.keys = range;
			} else if (id === GEN.velocityRange) {
				zone.velocities = range;
			} else if (id === terminal) {
				zone.target = view.getUint16(at + 2, true);
			} else {
				zone.gens.set(id, view.getInt16(at + 2, true));
			}
		}

		if (zone.target !== null) {
			zones.push(zone);
		} else if (bag === first) {
			global = zone;
		}
	}

	return zones;
}

/** A sample whose frames are `make`'s, made when they are first read. */
function lazySample(sample: Omit<BankSample, "pcm">, make: () => Int16Array): BankSample {
	let made: Int16Array | null = null;
	return {
		...sample,
		get pcm() {
			return (made ??= make());
		},
	};
}

/** Reads an SF2. Throws {@link BankError} for one that holds nothing this can play. */
export function readSf2(bytes: Uint8Array): SoundBank {
	const riff = new Riff(bytes);
	const root = riff.root("sfbk");
	if (!root) {
		throw new BankError("not-bank");
	}

	const { view } = riff;
	const smpl = riff.child(riff.child(root, "sdta"), "smpl");
	const pdta = riff.child(root, "pdta");
	const [phdr, pbag, pgen, inst, ibag, igen, shdr] = ["phdr", "pbag", "pgen", "inst", "ibag", "igen", "shdr"].map(
		(id) => riff.child(pdta, id),
	);
	if (!smpl || !phdr || !pbag || !pgen || !inst || !ibag || !igen || !shdr) {
		throw new BankError("empty");
	}

	const total = Math.floor((smpl.end - smpl.start) / 2);
	const headers: Header[] = [];
	for (let at = shdr.start; at + 46 * 2 <= shdr.end; at += 46) {
		const pitch = riff.bytes[at + 40];
		headers.push({
			name: riff.text(at, at + 20) ?? `sample ${headers.length + 1}`,
			start: view.getUint32(at + 20, true),
			end: view.getUint32(at + 24, true),
			loopStart: view.getUint32(at + 28, true),
			loopEnd: view.getUint32(at + 32, true),
			hz: view.getUint32(at + 36, true),
			root: pitch <= 127 ? pitch : 60,
			cents: view.getInt8(at + 41),
			link: view.getUint16(at + 42, true),
			type: view.getUint16(at + 44, true),
		});
	}

	const samples: BankSample[] = [];
	const bySample = new Map<string, number>();
	const add = (key: string, make: () => BankSample): number => {
		let at = bySample.get(key);
		if (at === undefined) {
			at = samples.length;
			bySample.set(key, at);
			samples.push(make());
		}

		return at;
	};

	let compressed = 0;
	const regionOf = (preset: Zone, zone: Zone): Placed | null => {
		const keys = overlap(preset.keys, zone.keys);
		const velocities = overlap(preset.velocities, zone.velocities);
		const index = zone.target ?? -1;
		const header = headers[index] as Header | undefined;
		if (!keys || !velocities || !header || header.type & TYPE_ROM) {
			return null;
		}

		if (header.type & TYPE_VORBIS) {
			compressed++;
			return null;
		}

		const own = (id: number): number => zone.gens.get(id) ?? DEFAULTS.get(id) ?? 0;
		const gen = (id: number): number => own(id) + (preset.gens.get(id) ?? 0);
		const start = header.start + own(GEN.startOffset) + own(GEN.startCoarse) * 32768;
		const end = Math.min(total, header.end + own(GEN.endOffset) + own(GEN.endCoarse) * 32768);
		const loopStart = header.loopStart + own(GEN.loopStartOffset) + own(GEN.loopStartCoarse) * 32768;
		const loopEnd = header.loopEnd + own(GEN.loopEndOffset) + own(GEN.loopEndCoarse) * 32768;
		if (start < 0 || end <= start || header.hz === 0) {
			return null;
		}

		const loops = (own(GEN.sampleModes) & 1) === 1 && loopStart >= start && loopEnd > loopStart && loopEnd <= end;
		const loop = { loopStart: loops ? loopStart - start : 0, loopLength: loops ? loopEnd - loopStart : 0 };
		const sample = add([index, start, end, loop.loopStart, loop.loopLength].join(":"), () =>
			lazySample({ name: header.name, hz: header.hz, ...loop }, () => riff.frames(smpl.start + start * 2, end - start)),
		);
		const decay = timecents(gen(GEN.decay));
		const release = timecents(gen(GEN.release));
		const stated = own(GEN.root);
		return {
			...keys,
			velocities,
			header: index,
			sample,
			root: stated >= 0 && stated <= 127 ? stated : header.root,
			cents: header.cents + gen(GEN.fineTune) + gen(GEN.coarseTune) * 100,
			keyScale: gen(GEN.scaleTuning) / 100,
			gain: Math.min(0, (-gen(GEN.attenuation) / 10) * ATTENUATION),
			envelope: {
				attack: timecents(gen(GEN.delay)) + timecents(gen(GEN.attack)),
				hold: timecents(gen(GEN.hold)),
				fall: decay > 0 ? DECAY_RANGE / decay : Infinity,
				fallPerKey: -gen(GEN.keyToDecay) / 1200,
				sustain: Math.min(DECAY_RANGE, Math.max(0, gen(GEN.sustain) / 10)),
				release: release > 0 ? DECAY_RANGE / release : Infinity,
			},
		};
	};

	/** The two sides of a stereo pair as one region: mixed where their frames line up, otherwise the left alone. */
	const mixed = (left: Placed, right: Placed): Placed => {
		const a = samples[left.sample];
		const b = samples[right.sample];
		const size = (header: Header): number => header.end - header.start;
		const alike =
			a.hz === b.hz &&
			a.loopStart === b.loopStart &&
			a.loopLength === b.loopLength &&
			size(headers[left.header]) === size(headers[right.header]);
		if (!alike) {
			return left;
		}

		const { name, hz, loopStart, loopLength } = a;
		const sample = add(`${left.sample}+${right.sample}`, () =>
			lazySample({ name, hz, loopStart, loopLength }, () =>
				a.pcm.map((value, i) => Math.round((value + (b.pcm[i] ?? 0)) / 2)),
			),
		);
		return { ...left, sample };
	};

	/** One sample a note: the layer struck at {@link VELOCITY}, and one region for each stereo pair. */
	const flattened = (placed: readonly Placed[]): BankRegion[] => {
		const struck = placed.filter((r) => r.velocities.low <= VELOCITY && r.velocities.high >= VELOCITY);
		const layer = struck.length > 0 ? struck : placed;
		const taken = new Set<Placed>();
		const out: BankRegion[] = [];
		for (const region of layer) {
			if (taken.has(region)) {
				continue;
			}

			const { type, link } = headers[region.header];
			const side = type & (TYPE_LEFT | TYPE_RIGHT);
			const other =
				side === 0
					? undefined
					: layer.find(
							(r) =>
								r !== region && !taken.has(r) && r.header === link && r.low === region.low && r.high === region.high,
						);
			if (other) {
				taken.add(other);
			}

			const one = other ? (side & TYPE_LEFT ? mixed(region, other) : mixed(other, region)) : region;
			const { low, high, sample, cents, keyScale, gain, envelope } = one;
			out.push({ low, high, sample, root: one.root, cents, keyScale, gain, envelope });
		}

		return out;
	};

	const instrumentZones = new Map<number, Zone[]>();
	const zonesIn = (index: number): Zone[] => {
		let zones = instrumentZones.get(index);
		if (!zones) {
			const at = inst.start + index * 22;
			zones =
				at + 44 <= inst.end
					? zonesOf(riff, ibag, igen, view.getUint16(at + 20, true), view.getUint16(at + 42, true), GEN.sample)
					: [];
			instrumentZones.set(index, zones);
		}

		return zones;
	};

	const instruments: BankInstrument[] = [];
	for (let at = phdr.start; at + 38 * 2 <= phdr.end; at += 38) {
		const program = view.getUint16(at + 20, true) & 0x7f;
		const bank = view.getUint16(at + 22, true);
		const bags = [view.getUint16(at + 24, true), view.getUint16(at + 38 + 24, true)];
		const regions = flattened(
			zonesOf(riff, pbag, pgen, bags[0], bags[1], GEN.instrument).flatMap((preset) =>
				zonesIn(preset.target ?? -1).flatMap((zone) => regionOf(preset, zone) ?? []),
			),
		);
		if (regions.length > 0) {
			const drums = bank === DRUM_BANK;
			const name = riff.text(at, at + 20) ?? `program ${program + 1}`;
			instruments.push({ name, drums, bank: drums ? 0 : bank & 0x7f, program, regions });
		}
	}

	if (instruments.length === 0) {
		throw new BankError(compressed > 0 ? "compressed" : "empty");
	}

	// A preset list is in no order the format promises; the porter picks from it by program.
	instruments.sort((a, b) => Number(a.drums) - Number(b.drums) || a.bank - b.bank || a.program - b.program);
	const info = riff.child(root, "INFO");
	return {
		name: riff.textOf(riff.child(info, "INAM")),
		copyright: riff.textOf(riff.child(info, "ICOP")),
		samples,
		instruments,
	};
}
