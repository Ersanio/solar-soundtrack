/**
 * The DLS reader (Downloadable Sounds, levels 1 and 2), the format of the banks Windows and macOS ship.
 *
 * An instrument is a list of key ranges, each linked through the pool table (`ptbl`) to a wave. A
 * region's own `wsmp` (root key, fine tune, gain, loop) replaces its wave's, and a region's own
 * articulation replaces its instrument's. Of the articulation only the volume envelope's constant
 * connections are read, and the key's on the decay: the LFOs, the filter and the pan are left out.
 */

import {
	type BankEnvelope,
	BankError,
	type BankInstrument,
	type BankRegion,
	type BankSample,
	FLAT_ENVELOPE,
	type SoundBank,
} from "./model";
import { type Chunk, Riff } from "./riff";

const DRUM_BANK = 0x8000_0000;
const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

/** Connection sources and destinations (`dls1.h`, `dls2.h`). */
const SRC_NONE = 0;
const SRC_KEYNUMBER = 3;
const DST_ATTACK = 0x206;
const DST_DECAY = 0x207;
const DST_RELEASE = 0x209;
const DST_SUSTAIN = 0x20a;
const DST_HOLD = 0x20c;

/** The range an envelope's decay runs over, in decibels. */
const DECAY_RANGE = 96;
/** Gain is in 16.16 tenths of a decibel. */
const GAIN_UNITS = 655_360;

interface WaveSample {
	root: number;
	cents: number;
	gain: number;
	loopStart: number;
	loopLength: number;
}

interface Wave {
	name: string | null;
	pcm: Int16Array;
	hz: number;
	sample: WaveSample | null;
}

const UNSTATED: WaveSample = { root: 60, cents: 0, gain: 0, loopStart: 0, loopLength: 0 };

export function isDls(bytes: Uint8Array): boolean {
	return new Riff(bytes).root("DLS ") !== null;
}

/** A 16.16 time in timecents as seconds; `0x80000000` is none. */
function seconds(scale: number): number {
	return scale === -0x8000_0000 ? 0 : 2 ** (scale / (1200 * 65_536));
}

function waveSample(riff: Riff, chunk: Chunk | undefined): WaveSample | null {
	if (!riff.holds(chunk, 0, 20)) {
		return null;
	}

	const { view } = riff;
	const at = chunk.start;
	const loop = at + view.getUint32(at, true);
	const loops = view.getUint32(at + 16, true) > 0 && loop + 16 <= chunk.end;
	return {
		root: view.getUint16(at + 4, true),
		cents: view.getInt16(at + 6, true),
		gain: view.getInt32(at + 8, true) / GAIN_UNITS,
		loopStart: loops ? view.getUint32(loop + 8, true) : 0,
		loopLength: loops ? view.getUint32(loop + 12, true) : 0,
	};
}

/** A wave's frames mixed to mono, or `null` where it is compressed. */
function readWave(riff: Riff, chunk: Chunk): Wave | null {
	const format = riff.child(chunk, "fmt ");
	const data = riff.child(chunk, "data");
	if (!riff.holds(format, 0, 16) || !data) {
		return null;
	}

	const { view } = riff;
	const tag = view.getUint16(format.start, true);
	const channels = Math.max(1, view.getUint16(format.start + 2, true));
	const bits = view.getUint16(format.start + 14, true);
	if ((tag !== WAVE_FORMAT_PCM && tag !== WAVE_FORMAT_EXTENSIBLE) || (bits !== 8 && bits !== 16)) {
		return null;
	}

	const width = bits / 8;
	const count = Math.floor((data.end - data.start) / (width * channels));
	let pcm: Int16Array;
	if (width === 2 && channels === 1) {
		pcm = riff.frames(data.start, count);
	} else {
		pcm = new Int16Array(count);
		for (let i = 0; i < count; i++) {
			let sum = 0;
			for (let c = 0; c < channels; c++) {
				const at = data.start + (i * channels + c) * width;
				sum += width === 2 ? view.getInt16(at, true) : (riff.bytes[at] - 128) * 256;
			}

			pcm[i] = Math.round(sum / channels);
		}
	}

	return {
		name: riff.textOf(riff.child(riff.child(chunk, "INFO"), "INAM")),
		pcm,
		hz: view.getUint32(format.start + 4, true),
		sample: waveSample(riff, riff.child(chunk, "wsmp")),
	};
}

/** The volume envelope of an articulation list, or `null` where there is none. */
function envelopeOf(riff: Riff, of: Chunk): BankEnvelope | null {
	const lists = riff.children(of).filter((chunk) => chunk.id === "lart" || chunk.id === "lar2");
	const blocks = lists.flatMap((list) =>
		riff.children(list).filter((chunk) => chunk.id === "art1" || chunk.id === "art2"),
	);
	if (blocks.length === 0) {
		return null;
	}

	const { view } = riff;
	let attack = 0;
	let hold = 0;
	let decay = 0;
	let perKey = 0;
	let level = 1;
	let release = 0;
	for (const block of blocks.filter((chunk) => riff.holds(chunk, 0, 8))) {
		const first = block.start + view.getUint32(block.start, true);
		const count = view.getUint32(block.start + 4, true);
		for (let i = 0; i < count && first + (i + 1) * 12 <= block.end; i++) {
			const at = first + i * 12;
			const source = view.getUint16(at, true);
			const control = view.getUint16(at + 2, true);
			const destination = view.getUint16(at + 4, true);
			const scale = view.getInt32(at + 8, true);
			if (control !== SRC_NONE) {
				continue;
			}

			if (source === SRC_KEYNUMBER && destination === DST_DECAY) {
				perKey = scale / (1200 * 65_536 * 128);
			} else if (source === SRC_NONE) {
				switch (destination) {
					case DST_ATTACK:
						attack = seconds(scale);
						break;
					case DST_HOLD:
						hold = seconds(scale);
						break;
					case DST_DECAY:
						decay = seconds(scale);
						break;
					case DST_RELEASE:
						release = seconds(scale);
						break;
					case DST_SUSTAIN:
						level = Math.min(1, Math.max(0, scale / 65_536 / 1000));
						break;
				}
			}
		}
	}

	// The connection scales from key 0, the model from key 60.
	const at60 = decay * 2 ** (perKey * 60);
	return {
		attack,
		hold,
		fall: at60 > 0 ? DECAY_RANGE / at60 : Infinity,
		fallPerKey: perKey,
		sustain: DECAY_RANGE * (1 - level),
		release: release > 0 ? DECAY_RANGE / release : Infinity,
	};
}

/** Reads a DLS. Throws {@link BankError} for one that holds nothing this can play. */
export function readDls(bytes: Uint8Array): SoundBank {
	const riff = new Riff(bytes);
	const root = riff.root("DLS ");
	if (!root) {
		throw new BankError("not-bank");
	}

	const { view } = riff;
	const top = new Map(riff.children(root).map((chunk) => [chunk.id, chunk]));
	const pool = top.get("wvpl");
	const listed = pool ? riff.children(pool).filter((chunk) => chunk.id === "wave") : [];
	// A cue is the wave's offset in the pool, its `LIST` header included.
	const byOffset = new Map(listed.map((chunk) => [chunk.start - 12 - (pool?.start ?? 0), chunk]));
	const table = top.get("ptbl");
	const cues: (Chunk | undefined)[] = [];
	if (riff.holds(table, 0, 8)) {
		const first = table.start + view.getUint32(table.start, true);
		const count = view.getUint32(table.start + 4, true);
		for (let i = 0; i < count && first + (i + 1) * 4 <= table.end; i++) {
			cues.push(byOffset.get(view.getUint32(first + i * 4, true)));
		}
	} else {
		cues.push(...listed);
	}

	const waves = new Map<number, Wave | null>();
	const waveAt = (index: number): Wave | null => {
		let wave = waves.get(index);
		if (wave === undefined) {
			const chunk = cues[index];
			wave = chunk ? readWave(riff, chunk) : null;
			waves.set(index, wave);
		}

		return wave;
	};

	const samples: BankSample[] = [];
	const bySample = new Map<string, number>();
	const sampleOf = (index: number, wave: Wave, stated: WaveSample): number => {
		const length = wave.pcm.length;
		const fits = stated.loopLength > 0 && stated.loopStart + stated.loopLength <= length;
		const loopStart = fits ? stated.loopStart : 0;
		const loopLength = fits ? stated.loopLength : 0;
		const key = `${index}:${loopStart}:${loopLength}`;
		let at = bySample.get(key);
		if (at === undefined) {
			at = samples.length;
			bySample.set(key, at);
			samples.push({ name: wave.name ?? `wave ${index}`, pcm: wave.pcm, hz: wave.hz, loopStart, loopLength });
		}

		return at;
	};

	let unreadable = 0;
	const regionsOf = (instrument: Chunk): BankRegion[] => {
		const shared = envelopeOf(riff, instrument);
		const list = riff.child(instrument, "lrgn");
		const regions: BankRegion[] = [];
		for (const region of list ? riff.children(list) : []) {
			const header = riff.child(region, "rgnh");
			const link = riff.child(region, "wlnk");
			if (!riff.holds(header, 0, 4) || !riff.holds(link, 0, 12)) {
				continue;
			}

			const index = view.getUint32(link.start + 8, true);
			const wave = waveAt(index);
			if (!wave || wave.pcm.length === 0 || wave.hz === 0) {
				unreadable++;
				continue;
			}

			const stated = waveSample(riff, riff.child(region, "wsmp")) ?? wave.sample ?? UNSTATED;
			const low = view.getUint16(header.start, true);
			regions.push({
				low,
				high: Math.max(low, Math.min(127, view.getUint16(header.start + 2, true))),
				sample: sampleOf(index, wave, stated),
				root: stated.root,
				cents: stated.cents,
				keyScale: 1,
				gain: Math.min(0, stated.gain),
				envelope: envelopeOf(riff, region) ?? shared ?? FLAT_ENVELOPE,
			});
		}

		return regions;
	};

	const instruments: BankInstrument[] = [];
	const list = top.get("lins");
	for (const chunk of list ? riff.children(list) : []) {
		const header = riff.child(chunk, "insh");
		if (!riff.holds(header, 0, 12)) {
			continue;
		}

		const regions = regionsOf(chunk);
		if (regions.length === 0) {
			continue;
		}

		const bank = view.getUint32(header.start + 4, true);
		const program = view.getUint32(header.start + 8, true) & 0x7f;
		const drums = bank >= DRUM_BANK;
		instruments.push({
			name: riff.textOf(riff.child(riff.child(chunk, "INFO"), "INAM")) ?? `program ${program + 1}`,
			drums,
			bank: (bank >> 8) & 0x7f,
			program,
			regions,
		});
	}

	if (instruments.length === 0) {
		throw new BankError(unreadable > 0 ? "compressed" : "empty");
	}

	const info = top.get("INFO");
	return {
		name: riff.textOf(riff.child(info, "INAM")),
		copyright: riff.textOf(riff.child(info, "ICOP")),
		samples,
		instruments,
	};
}
