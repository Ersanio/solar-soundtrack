/** `miditest`: one small sound bank described once and written as a DLS and as an SF2, so the two readers are held to each other and no real bank's samples are in the repository. */

/** A wave of a bank: a looped tone, or a burst that plays once. */
export interface TestWave {
	name: string;
	pcm: Int16Array;
	hz: number;
	loop: { start: number; length: number } | null;
	/** An SF2's other side of a stereo pair, by wave, and which side this is. */
	pair?: { other: number; side: "left" | "right" };
}

export interface TestRegion {
	low: number;
	high: number;
	wave: number;
	root: number;
	cents?: number;
	/** In decibels, at most 0. */
	gain?: number;
	/** SF2 only. */
	velocities?: [number, number];
}

export interface TestEnvelope {
	attack: number;
	/** Decibels a second. */
	fall: number;
	/** Decibels under full. */
	sustain: number;
	/** Decibels a second once let go; at once where left out. */
	release?: number;
}

export interface TestInstrument {
	name: string;
	drums?: boolean;
	bank?: number;
	program: number;
	envelope?: TestEnvelope;
	regions: TestRegion[];
}

export interface TestBank {
	name: string;
	copyright: string;
	waves: TestWave[];
	instruments: TestInstrument[];
}

/** A tone with one harmonic, whose loop is `periods` whole periods, `period` frames each, after a lead-in of as many. */
export function tone(name: string, period: number, periods: number, hz: number): TestWave {
	const length = period * periods;
	const pcm = Int16Array.from({ length: length * 2 }, (_, i) => {
		const phase = (2 * Math.PI * i) / period;
		return Math.round(9000 * Math.sin(phase) + 3000 * Math.sin(2 * phase));
	});
	return { name, pcm, hz, loop: { start: length, length } };
}

/** A decaying burst that plays once. */
export function burst(name: string, frames: number, hz: number): TestWave {
	const pcm = Int16Array.from({ length: frames }, (_, i) =>
		Math.round(12_000 * Math.sin(i * i * 0.0007) * (1 - i / frames)),
	);
	return { name, pcm, hz, loop: null };
}

const u16 = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff];
const u32 = (value: number): number[] => [...u16(value & 0xffff), ...u16((value >>> 16) & 0xffff)];
const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const asciiz = (text: string, size: number): number[] => {
	const bytes = ascii(text).slice(0, size - 1);
	return [...bytes, ...new Array<number>(size - bytes.length).fill(0)];
};

const frames = (pcm: Int16Array): number[] => [...pcm].flatMap((value) => u16(value & 0xffff));

function chunk(id: string, body: readonly number[]): number[] {
	return [...ascii(id), ...u32(body.length), ...body, ...(body.length % 2 ? [0] : [])];
}

const list = (type: string, ...parts: readonly number[][]): number[] =>
	chunk("LIST", [...ascii(type), ...parts.flat()]);
const riff = (type: string, ...parts: readonly number[][]): Uint8Array =>
	new Uint8Array(chunk("RIFF", [...ascii(type), ...parts.flat()]));
const info = (bank: TestBank): number[] =>
	list("INFO", chunk("INAM", asciiz(bank.name, bank.name.length + 1)), chunk("ICOP", asciiz(bank.copyright, 40)));

/** The bank as a DLS. `tag` is the waves' format: 1 for PCM. */
export function dls(bank: TestBank, tag = 1): Uint8Array {
	const time = (seconds: number): number =>
		seconds <= 0 ? 0x8000_0000 : Math.round(1200 * 65_536 * Math.log2(seconds)) >>> 0;
	const connection = (source: number, destination: number, scale: number): number[] => [
		...u16(source),
		...u16(0),
		...u16(destination),
		...u16(0),
		...u32(scale),
	];
	const waves = bank.waves.map((wave) =>
		list(
			"wave",
			chunk("fmt ", [...u16(tag), ...u16(1), ...u32(wave.hz), ...u32(wave.hz * 2), ...u16(2), ...u16(16)]),
			chunk("data", frames(wave.pcm)),
			list("INFO", chunk("INAM", asciiz(wave.name, wave.name.length + 1))),
		),
	);
	const cues: number[] = [];
	waves.reduce((at, wave) => {
		cues.push(at);
		return at + wave.length;
	}, 0);
	const instruments = bank.instruments.map((instrument) => {
		const regions = instrument.regions.map((region) => {
			const loop = bank.waves[region.wave].loop;
			return list(
				"rgn ",
				chunk("rgnh", [...u16(region.low), ...u16(region.high), ...u16(0), ...u16(127), ...u16(0), ...u16(0)]),
				chunk("wsmp", [
					...u32(20),
					...u16(region.root),
					...u16((region.cents ?? 0) & 0xffff),
					...u32(Math.round((region.gain ?? 0) * 655_360) >>> 0),
					...u32(0),
					...u32(loop ? 1 : 0),
					...(loop ? [...u32(16), ...u32(0), ...u32(loop.start), ...u32(loop.length)] : []),
				]),
				chunk("wlnk", [...u16(0), ...u16(0), ...u32(1), ...u32(region.wave)]),
			);
		});
		const e = instrument.envelope;
		const articulation = e
			? [
					list(
						"lart",
						chunk("art1", [
							...u32(8),
							...u32(e.release ? 4 : 3),
							...(e.release ? connection(0, 0x209, time(96 / e.release)) : []),
							...connection(0, 0x206, time(e.attack)),
							...connection(0, 0x207, time(96 / e.fall)),
							...connection(0, 0x20a, Math.round((1 - e.sustain / 96) * 1000 * 65_536)),
						]),
					),
				]
			: [];
		const select = ((instrument.bank ?? 0) << 8) | 0;
		return list(
			"ins ",
			chunk("insh", [
				...u32(regions.length),
				...u32(instrument.drums ? (select | 0x8000_0000) >>> 0 : select),
				...u32(instrument.program),
			]),
			list("lrgn", ...regions),
			...articulation,
			list("INFO", chunk("INAM", asciiz(instrument.name, instrument.name.length + 1))),
		);
	});
	return riff(
		"DLS ",
		chunk("colh", u32(instruments.length)),
		list("lins", ...instruments),
		chunk("ptbl", [...u32(8), ...u32(cues.length), ...cues.flatMap(u32)]),
		list("wvpl", ...waves),
		info(bank),
	);
}

/** The bank as an SF2, each preset on an instrument of its own. `vorbis` marks its samples compressed, as an SF3's are. */
export function sf2(bank: TestBank, vorbis = false): Uint8Array {
	const time = (seconds: number): number => (seconds <= 0 ? -12_000 : Math.round(1200 * Math.log2(seconds)));
	const gen = (id: number, value: number): number[] => [...u16(id), ...u16(value & 0xffff)];
	const range = (id: number, low: number, high: number): number[] => [...u16(id), low, high];
	const starts: number[] = [];
	const smpl: number[] = [];
	for (const wave of bank.waves) {
		starts.push(smpl.length / 2);
		// The format asks for 46 silent frames after each sample.
		smpl.push(...frames(wave.pcm), ...new Array<number>(92).fill(0));
	}

	const igen: number[] = [];
	const ibag: number[] = [];
	const inst: number[] = [];
	const pgen: number[] = [];
	const pbag: number[] = [];
	const phdr: number[] = [];
	const bagOf = (gens: number[]): number[] => [...u16(gens.length / 4), ...u16(0)];
	bank.instruments.forEach((instrument, i) => {
		inst.push(...asciiz(instrument.name, 20), ...u16(ibag.length / 4));
		const e = instrument.envelope;
		if (e) {
			// The envelope in a global zone, which every zone after it takes up.
			ibag.push(...bagOf(igen));
			igen.push(...gen(34, time(e.attack)), ...gen(36, time(100 / e.fall)), ...gen(37, Math.round(e.sustain * 10)));
			igen.push(...(e.release ? gen(38, time(100 / e.release)) : []));
		}

		for (const region of instrument.regions) {
			ibag.push(...bagOf(igen));
			igen.push(...range(43, region.low, region.high));
			if (region.velocities) {
				igen.push(...range(44, ...region.velocities));
			}

			igen.push(
				...gen(48, Math.round((region.gain ?? 0) * -25)),
				...gen(52, region.cents ?? 0),
				...gen(54, bank.waves[region.wave].loop ? 1 : 0),
				...gen(58, region.root),
				...gen(53, region.wave),
			);
		}

		phdr.push(
			...asciiz(instrument.name, 20),
			...u16(instrument.program),
			...u16(instrument.drums ? 128 : (instrument.bank ?? 0)),
			...u16(pbag.length / 4),
			...new Array<number>(12).fill(0),
		);
		pbag.push(...bagOf(pgen));
		pgen.push(...gen(41, i));
	});
	// Each list ends on a record that only says where the one before it stops.
	inst.push(...asciiz("EOI", 20), ...u16(ibag.length / 4));
	ibag.push(...bagOf(igen));
	phdr.push(...asciiz("EOP", 20), ...u16(0), ...u16(0), ...u16(pbag.length / 4), ...new Array<number>(12).fill(0));
	pbag.push(...bagOf(pgen));
	const shdr = bank.waves.flatMap((wave, i) => {
		const start = starts[i];
		const loop = wave.loop ?? { start: 0, length: 0 };
		return [
			...asciiz(wave.name, 20),
			...u32(start),
			...u32(start + wave.pcm.length),
			...u32(start + loop.start),
			...u32(start + loop.start + loop.length),
			...u32(wave.hz),
			60,
			0,
			...u16(wave.pair?.other ?? 0),
			...u16((wave.pair ? (wave.pair.side === "left" ? 4 : 2) : 1) | (vorbis ? 0x10 : 0)),
		];
	});
	return riff(
		"sfbk",
		info(bank),
		list("sdta", chunk("smpl", smpl)),
		list(
			"pdta",
			chunk("phdr", phdr),
			chunk("pbag", pbag),
			chunk("pmod", new Array<number>(10).fill(0)),
			chunk("pgen", [...pgen, 0, 0, 0, 0]),
			chunk("inst", inst),
			chunk("ibag", ibag),
			chunk("imod", new Array<number>(10).fill(0)),
			chunk("igen", [...igen, 0, 0, 0, 0]),
			chunk("shdr", [...shdr, ...asciiz("EOS", 46)]),
		),
	);
}
