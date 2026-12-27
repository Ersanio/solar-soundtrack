/**
 * An Impulse Tracker module (`.it`), read into its samples, its instruments, its order list and its
 * patterns of cells.
 *
 * The layout is the one Impulse Tracker's own `ITTECH.TXT` gives: a header with `IMPM`, a pan and a
 * volume for each of 64 channels and the order list, then where each instrument, sample and pattern is
 * in the file. A pattern's rows are packed by channel, each remembering what its last cell held
 * (`patternAt`). A sample can be compressed (`it/compression.ts`), and a ping-pong loop is laid out
 * forward (`unrollPingPong`). Instruments in the format before 2.00 are refused.
 */

import { FileBytes, mixedDown, sumDifferences } from "../tracker/bytes";
import { unrollPingPong } from "../tracker/pingpong";
import { BLOCK_BYTES, unpack } from "./compression";

/** Why a file could not be read at all. */
export type ItErrorCode = "not-it" | "old-instruments";

export class ItError extends Error {
	constructor(readonly code: ItErrorCode) {
		super(code);
	}
}

export interface ItSample {
	/** 1-99, as a cell or a keymap names it. */
	index: number;
	name: string;
	/** 16-bit; an 8-bit sample is scaled by 256, a stereo one mixed to mono, a ping-pong loop laid out forward. */
	pcm: Int16Array;
	/** The rate C-5 plays the sample at. */
	c5Speed: number;
	/** 0-64. */
	volume: number;
	/** 0-64. */
	globalVolume: number;
	/** 0-64, or `null` where the sample sets none. */
	pan: number | null;
	loopStart: number;
	/** In frames; 0 means the sample plays once. */
	loopLength: number;
	/** The loop is the sample's sustain loop, which a note off leaves. */
	sustain: boolean;
	autoVibrato: { speed: number; depth: number; rate: number; waveform: number };
}

export interface ItEnvelope {
	/** `[tick, value]`: a volume 0-64, a pan or pitch -32..32. */
	points: [number, number][];
	loop: { start: number; end: number } | null;
	sustain: { start: number; end: number } | null;
	/** A pitch envelope that drives the filter instead. */
	filter: boolean;
}

export interface ItInstrument {
	name: string;
	/** 0 cut, 1 continue, 2 note off, 3 note fade. */
	newNoteAction: number;
	fadeout: number;
	/** 0-128. */
	globalVolume: number;
	/** 0-64, or `null` where the instrument sets none. */
	pan: number | null;
	pitchPanSeparation: number;
	pitchPanCenter: number;
	/** For each note 0-119, the note it plays and the sample (0 for none). */
	keymap: { note: number; sample: number }[];
	volumeEnvelope: ItEnvelope | null;
	panEnvelope: ItEnvelope | null;
	pitchEnvelope: ItEnvelope | null;
}

export interface ItCell {
	/** -1 for none, 0-119 a note (60 is C-5), 120-253 a note fade, 254 a cut, 255 a note off. */
	note: number;
	/** 0 for none. */
	instrument: number;
	/** -1 for none, else the volume column byte (0-212). */
	volume: number;
	/** 0 for none, 1 for A to 26 for Z. */
	command: number;
	param: number;
}

export interface ItFile {
	title: string;
	tracker: number;
	compatible: number;
	stereo: boolean;
	instrumentMode: boolean;
	linear: boolean;
	oldEffects: boolean;
	/** Gxx keeps its own memory rather than sharing E's and F's. */
	compatibleGxx: boolean;
	/** 0-128. */
	globalVolume: number;
	speed: number;
	tempo: number;
	/** 0-128: how far apart the channels' pans are put. */
	separation: number;
	/** The channels up to the last any pattern uses. */
	channels: number;
	/** Each channel's pan, 0-64, or 100 for surround. */
	channelPans: number[];
	/** Each channel's volume, 0-64. */
	channelVolumes: number[];
	/** The order list as stored: pattern indices, 254 to skip and 255 to end. */
	orders: number[];
	/** Pattern, then row, then channel; `null` where a row leaves the channel alone. */
	patterns: (ItCell | null)[][][];
	samples: ItSample[];
	instruments: ItInstrument[];
	/** The sample data ran past the end of the file; what was there is kept. */
	truncated: boolean;
}

const HEADER_BYTES = 0xc0;
const CHANNELS = 64;
const CHANNEL_PANS = 0x40;
const CHANNEL_VOLUMES = 0x80;
const NOTES = 120;
const SAMPLE_HEADER_BYTES = 0x50;
/** The rate a sample plays C-5 at where its header names none. */
const DEFAULT_RATE = 8363;
/** The first version of the instruments read here. */
const INSTRUMENTS_2 = 0x200;
const LONGEST_PATTERN = 200;
const ENVELOPE_POINTS = 25;

/** Whether `bytes` carry an IT signature. */
export function isIt(bytes: Uint8Array): boolean {
	return bytes.length >= HEADER_BYTES && new FileBytes(bytes).signed(0, "IMPM");
}

/** Which of `bits` are set in `flags`, in order. */
const flagsOf = (flags: number, ...bits: number[]): boolean[] => bits.map((bit) => (flags & bit) !== 0);

/** A pan of 0-64 whose top bit says whether it is set at all, `set` being what the bit then reads as. */
const panOf = (value: number, set: boolean): number | null =>
	value >= 0x80 === set ? Math.min(64, value & 0x7f) : null;

/** The PCM of one side of a compressed sample from `at`, and where it ends in the file. */
function unpackSide(
	file: FileBytes,
	at: number,
	length: number,
	wide: boolean,
	differences: boolean,
): { pcm: Int16Array; end: number; cut: boolean } {
	const pcm = new Int16Array(length);
	const perBlock = BLOCK_BYTES / (wide ? 2 : 1);
	let cut = false;
	for (let from = 0; from < length; from += perBlock) {
		const to = Math.min(length, from + perBlock);
		// Each block is packed by itself, behind its packed size.
		const packedAt = at + 2;
		at = packedAt + file.u16(at);
		cut ||= at > file.length;
		pcm.set(unpack(file.bytes.subarray(packedAt, at), to - from, wide), from);
		if (differences) {
			sumDifferences(pcm, from, to);
		}
	}

	return { pcm, end: at, cut };
}

/** A sample from its header at `at`, and whether the file ends inside its data. */
function sampleAt(file: FileBytes, at: number, index: number): { sample: ItSample; cut: boolean } {
	const [speed, depth, rate, waveform] = [0x4c, 0x4d, 0x4e, 0x4f].map((offset) => file.u8(at + offset));
	const sample: ItSample = {
		index,
		name: file.text(at + 0x14, 26),
		pcm: new Int16Array(0),
		c5Speed: file.u32(at + 0x3c) || DEFAULT_RATE,
		volume: Math.min(64, file.u8(at + 0x13)),
		globalVolume: Math.min(64, file.u8(at + 0x11)),
		pan: panOf(file.u8(at + 0x2f), true),
		loopStart: 0,
		loopLength: 0,
		sustain: false,
		autoVibrato: { speed, depth, rate, waveform },
	};
	const [stored, wide, stereo, compressed, loops, sustains, loopTurns, sustainTurns] = flagsOf(
		file.u8(at + 0x12),
		...[1, 2, 4, 8, 16, 32, 64, 128],
	);
	const [signed, differences] = flagsOf(file.u8(at + 0x2e), 1, 4);
	const length = file.u32(at + 0x30);
	if (!stored || length === 0 || !file.holds(at, SAMPLE_HEADER_BYTES)) {
		return { sample, cut: false };
	}

	let cut = false;
	let dataAt = file.u32(at + 0x48);
	const sides = Array.from({ length: stereo ? 2 : 1 }, () => {
		const from = dataAt;
		if (compressed) {
			const side = unpackSide(file, from, length, wide, differences);
			dataAt = side.end;
			cut ||= side.cut;
			return side.pcm;
		}

		dataAt += length * (wide ? 2 : 1);
		cut ||= file.valuesAt(from, length, wide) < length;
		return file.pcm(from, length, wide, signed);
	});
	sample.pcm = mixedDown(sides);

	// A BRR sample has one loop: the loop, or the sustain loop where there is none.
	const loopAt = loops ? 0x34 : 0x40;
	const start = file.u32(at + loopAt);
	const end = Math.min(length, file.u32(at + loopAt + 4));
	if ((loops || sustains) && end > start) {
		const turns = loops ? loopTurns : sustainTurns;
		Object.assign(
			sample,
			turns
				? unrollPingPong(sample.pcm, start, end - start)
				: { pcm: sample.pcm.slice(0, end), loopStart: start, loopLength: end - start },
			{ sustain: !loops },
		);
	}

	return { sample, cut };
}

/** An envelope: its flags, how many points it has, its loop and its sustain loop, then the points. */
function envelopeAt(file: FileBytes, at: number): ItEnvelope | null {
	const [flags, stated, loopStart, loopEnd, sustainStart, sustainEnd] = [0, 1, 2, 3, 4, 5].map((i) => file.u8(at + i));
	const [on, loops, sustains, filter] = flagsOf(flags, 1, 2, 4, 128);
	const count = Math.min(ENVELOPE_POINTS, stated);
	if (!on || count === 0) {
		return null;
	}

	const span = (set: boolean, start: number, end: number) =>
		set && start <= end && end < count ? { start, end } : null;
	return {
		points: Array.from({ length: count }, (_, i): [number, number] => {
			const point = at + 6 + i * 3;
			return [file.u16(point + 1), file.s8(point)];
		}),
		loop: span(loops, loopStart, loopEnd),
		sustain: span(sustains, sustainStart, sustainEnd),
		filter,
	};
}

function instrumentAt(file: FileBytes, at: number): ItInstrument {
	const pitchEnvelope = envelopeAt(file, at + 0x1d4);
	const withoutFilter = (envelope: ItEnvelope | null): ItEnvelope | null => envelope && { ...envelope, filter: false };
	return {
		name: file.text(at + 0x20, 26),
		newNoteAction: file.u8(at + 0x11) & 3,
		fadeout: file.u16(at + 0x14),
		globalVolume: Math.min(128, file.u8(at + 0x18)),
		pan: panOf(file.u8(at + 0x19), false),
		pitchPanSeparation: file.s8(at + 0x16),
		pitchPanCenter: file.u8(at + 0x17),
		keymap: Array.from({ length: NOTES }, (_, note) => ({
			note: file.u8(at + 0x40 + note * 2),
			sample: file.u8(at + 0x41 + note * 2),
		})),
		volumeEnvelope: withoutFilter(envelopeAt(file, at + 0x130)),
		panEnvelope: withoutFilter(envelopeAt(file, at + 0x182)),
		pitchEnvelope,
	};
}

/** The parts of a cell, each with the bit that says it follows; the bit sixteen times it says it is the last one again. */
const NOTE = 1;
const INSTRUMENT = 2;
const VOLUME = 4;
const COMMAND = 8;

const blankCell = (): ItCell => ({ note: -1, instrument: 0, volume: -1, command: 0, param: 0 });

function patternAt(file: FileBytes, at: number): (ItCell | null)[][] {
	const present = at > 0 && file.holds(at, 8);
	const rowCount = present ? Math.max(1, Math.min(LONGEST_PATTERN, file.u16(at + 2))) : 64;
	const rows = Array.from({ length: rowCount }, () => new Array<ItCell | null>(CHANNELS).fill(null));
	const lasts = Array.from({ length: CHANNELS }, () => ({ mask: 0, cell: blankCell() }));
	let next = at + 8;
	const end = present ? Math.min(file.length, next + file.u16(at)) : 0;
	for (let row = 0; row < rowCount && next < end;) {
		const marker = file.u8(next++);
		if (marker === 0) {
			row++;
			continue;
		}

		const channel = (marker - 1) % CHANNELS;
		const last = lasts[channel];
		if (marker >= 0x80) {
			last.mask = file.u8(next++);
		}

		const { mask } = last;
		if (mask & NOTE) last.cell.note = file.u8(next++);
		if (mask & INSTRUMENT) last.cell.instrument = file.u8(next++);
		if (mask & VOLUME) last.cell.volume = file.u8(next++);
		if (mask & COMMAND) {
			last.cell.command = file.u8(next++);
			last.cell.param = file.u8(next++);
		}

		const has = (part: number): boolean => (mask & (part | (part << 4))) !== 0;
		const blank = blankCell();
		rows[row][channel] = {
			note: has(NOTE) ? last.cell.note : blank.note,
			instrument: has(INSTRUMENT) ? last.cell.instrument : blank.instrument,
			volume: has(VOLUME) ? last.cell.volume : blank.volume,
			command: has(COMMAND) ? last.cell.command : blank.command,
			param: has(COMMAND) ? last.cell.param : blank.param,
		};
	}

	return rows;
}

/** Reads an IT file. Throws {@link ItError} where it has no signature or instruments of the old format. */
export function readItFile(bytes: Uint8Array): ItFile {
	if (!isIt(bytes)) {
		throw new ItError("not-it");
	}

	const file = new FileBytes(bytes);
	const [orderCount, instrumentCount, sampleCount, patternCount, tracker, compatible, flags] = Array.from(
		{ length: 7 },
		(_, i) => file.u16(0x20 + i * 2),
	);
	const [stereo, instrumentMode, linear, oldEffects, compatibleGxx] = flagsOf(flags, 1, 4, 8, 16, 32);
	if (instrumentMode && instrumentCount > 0 && compatible < INSTRUMENTS_2) {
		throw new ItError("old-instruments");
	}

	// After the orders stand the offsets of the instruments, the samples and the patterns, in one table.
	const offsets = Array.from({ length: instrumentCount + sampleCount + patternCount }, (_, i) =>
		file.u32(HEADER_BYTES + orderCount + i * 4),
	);
	const instrumentsAt = offsets.slice(0, instrumentCount);
	const samplesAt = offsets.slice(instrumentCount, instrumentCount + sampleCount);
	const patternsAt = offsets.slice(instrumentCount + sampleCount);

	const samples = samplesAt.map((at, i) => sampleAt(file, at, i + 1));
	const patterns = patternsAt.map((at) => patternAt(file, at));
	const lastUsed = (cells: (ItCell | null)[]): number => cells.reduce((last, cell, i) => (cell ? i : last), 0);
	const channels = 1 + patterns.flat().reduce((most, cells) => Math.max(most, lastUsed(cells)), 0);
	const perChannel = <T>(read: (channel: number) => T): T[] => Array.from({ length: CHANNELS }, (_, i) => read(i));
	return {
		title: file.text(4, 26),
		tracker,
		compatible,
		stereo,
		instrumentMode,
		linear,
		oldEffects,
		compatibleGxx,
		globalVolume: Math.min(128, file.u8(0x30)),
		speed: file.u8(0x32) || 6,
		tempo: Math.max(31, file.u8(0x33) || 125),
		separation: Math.min(128, file.u8(0x34)),
		channels,
		channelPans: perChannel((i) => file.u8(CHANNEL_PANS + i)),
		channelVolumes: perChannel((i) => Math.min(64, file.u8(CHANNEL_VOLUMES + i))),
		orders: Array.from({ length: orderCount }, (_, i) => file.u8(HEADER_BYTES + i)),
		patterns: patterns.map((rows) => rows.map((cells) => cells.slice(0, channels))),
		samples: samples.map((s) => s.sample),
		instruments: instrumentMode ? instrumentsAt.map((at) => instrumentAt(file, at)) : [],
		truncated: samples.some((s) => s.cut),
	};
}
