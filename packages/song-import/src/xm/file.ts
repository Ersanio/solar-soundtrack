/**
 * A FastTracker II module (`.xm`), read into its instruments and their samples, its order list and its
 * patterns of cells.
 *
 * An XM is a run of blocks, each opening with its own header's size, so it is read from front to back
 * (`Cursor`). Version 1.04 holds the patterns, then each instrument with its samples' data behind it;
 * 1.02 and 1.03 hold every instrument, the patterns, then all the data. Sample data is stored as
 * differences. A ping-pong loop is laid out forward (`unrollPingPong`), since a BRR loop only runs one
 * way.
 */

import { FileBytes, sumDifferences } from "../tracker/bytes";
import { clamp } from "../tracker/effects";
import { unrollPingPong } from "../tracker/pingpong";

/** Why a file could not be read at all. */
export type XmErrorCode = "not-xm";

export class XmError extends Error {
	constructor(readonly code: XmErrorCode) {
		super(code);
	}
}

export interface XmCell {
	/** 0 for none, 1-96 (1 is C-0), 97 for key off. */
	note: number;
	/** 0 for none, else 1-128. */
	instrument: number;
	/** The volume column byte, 0 for none. */
	volume: number;
	/** 0-35: 0-9, then A (10) to Z (35). */
	effect: number;
	param: number;
}

export interface XmEnvelope {
	/** `[tick, value]`, the value 0-64. */
	points: [number, number][];
	/** The point the envelope holds at until key off. */
	sustain: number | null;
	/** The points it loops between. */
	loop: { start: number; end: number } | null;
}

export interface XmSample {
	/** The song's sample number, from 1, across every instrument. */
	index: number;
	name: string;
	/** 16-bit; an 8-bit sample is scaled by 256. A ping-pong loop is laid out forward. */
	pcm: Int16Array;
	loopStart: number;
	/** In frames; 0 means the sample plays once. */
	loopLength: number;
	/** 0-64. */
	volume: number;
	/** -128..127, in 128ths of a semitone. */
	finetune: number;
	/** 0-255. */
	panning: number;
	/** Semitones the sample is played above the note. */
	relativeNote: number;
}

export interface XmInstrument {
	name: string;
	/** For each note 1-96, which of `samples` it plays. */
	keymap: number[];
	samples: XmSample[];
	volumeEnvelope: XmEnvelope | null;
	panEnvelope: XmEnvelope | null;
	fadeout: number;
	autoVibrato: { type: number; sweep: number; depth: number; rate: number };
}

export interface XmFile {
	title: string;
	version: number;
	channels: number;
	orders: number[];
	/** The order the song restarts at. */
	restart: number;
	/** Linear frequencies rather than Amiga periods. */
	linear: boolean;
	speed: number;
	bpm: number;
	/** Pattern, then row, then channel. */
	patterns: XmCell[][][];
	/** Instrument 1 is `instruments[0]`; one with no samples has an empty list. */
	instruments: XmInstrument[];
	/** The sample data ran past the end of the file; what was there is kept. */
	truncated: boolean;
}

const SIGNATURE = "Extended Module: ";
const VERSIONS = { oldest: 0x0102, patternsFirst: 0x0104 };
/** Where the header's own size stands, which is counted from there. */
const HEADER_SIZE_AT = 60;
const ORDERS_AT = 80;
const NOTES = 96;
const KEY_OFF = 97;
const LAST_INSTRUMENT = 128;
const LAST_EFFECT = 35;
/** FT2's own limits: samples an instrument keeps, and points an envelope has. */
const KEPT_SAMPLES = 16;
const ENVELOPE_POINTS = 12;
/** The headers' sizes where a file gives them as 0. */
const INSTRUMENT_HEADER_BYTES = 263;
const SAMPLE_HEADER_BYTES = 40;

/** Whether `bytes` carry an XM signature. */
export function isXm(bytes: Uint8Array): boolean {
	return bytes.length >= ORDERS_AT && new FileBytes(bytes).signed(0, SIGNATURE);
}

/** How far into the file the reading is, the blocks standing end to end. */
interface Cursor {
	at: number;
}

/** A sample read as far as its header, and what its data, which stands further on, needs to be read. */
interface Unread {
	sample: XmSample;
	bytes: number;
	wide: boolean;
	loop: { start: number; length: number; pingPong: boolean };
}

function readCell(file: FileBytes, cursor: Cursor): XmCell {
	// A byte with its top bit set says which of the five fields follow; any other is the first of all five.
	const first = file.u8(cursor.at);
	const packed = first >= 0x80;
	cursor.at += packed ? 1 : 0;
	const [note, instrument, volume, effect, param] = [0, 1, 2, 3, 4].map((field) =>
		!packed || first & (1 << field) ? file.u8(cursor.at++) : 0,
	);
	// What FT2 cannot play it leaves out as it loads the file.
	const plays = effect <= LAST_EFFECT;
	return {
		note: note <= KEY_OFF ? note : 0,
		instrument: instrument <= LAST_INSTRUMENT ? instrument : 0,
		volume,
		effect: plays ? effect : 0,
		param: plays ? param : 0,
	};
}

function readPattern(file: FileBytes, cursor: Cursor, channels: number, version: number): XmCell[][] {
	const { at } = cursor;
	// Version 1.02 counts its rows in one byte, less one, where the others take two.
	const narrow = version === VERSIONS.oldest;
	const rowCount = narrow ? file.u8(at + 5) + 1 : file.u16(at + 5) || 64;
	const packedBytes = file.u16(at + (narrow ? 6 : 7));
	const dataAt = at + Math.max(narrow ? 8 : 9, file.u32(at));
	const end = dataAt + packedBytes;
	const inside: Cursor = { at: dataAt };
	cursor.at = end;
	return Array.from({ length: Math.min(256, rowCount) }, () =>
		Array.from({ length: channels }, () =>
			inside.at < end ? readCell(file, inside) : { note: 0, instrument: 0, volume: 0, effect: 0, param: 0 },
		),
	);
}

/** An envelope: its points at `pointsAt`, and its count, sustain point, loop and flags. */
function envelopeAt(
	file: FileBytes,
	pointsAt: number,
	[count, sustain, start, end, flags]: readonly number[],
): XmEnvelope | null {
	const [on, sustained, looped] = [1, 2, 4].map((bit) => (flags & bit) !== 0);
	const length = Math.min(ENVELOPE_POINTS, count);
	if (!on || length === 0) {
		return null;
	}

	return {
		points: Array.from({ length }, (_, i): [number, number] => {
			const at = pointsAt + i * 4;
			return [file.u16(at), Math.min(64, file.u16(at + 2))];
		}),
		sustain: sustained && sustain < length ? sustain : null,
		loop: looped && start <= end && end < length ? { start, end } : null,
	};
}

function readSampleHeader(file: FileBytes, at: number): Unread {
	const type = file.u8(at + 14);
	const wide = (type & 16) !== 0;
	// The loop is in bytes. One past 31 bits, which only a damaged file has, comes out negative.
	const frames = (bytes: number): number => (wide ? bytes >> 1 : bytes);
	return {
		sample: {
			index: 0,
			name: file.text(at + 18, 22),
			pcm: new Int16Array(0),
			loopStart: 0,
			loopLength: 0,
			volume: Math.min(64, file.u8(at + 12)),
			finetune: file.s8(at + 13),
			panning: file.u8(at + 15),
			relativeNote: file.s8(at + 16),
		},
		bytes: file.u32(at),
		wide,
		loop: {
			start: frames(file.u32(at + 4)),
			length: (type & 3) === 0 ? 0 : frames(file.u32(at + 8)),
			pingPong: (type & 3) === 2,
		},
	};
}

/** An instrument and its samples' headers, their data still to be read. */
function readInstrument(file: FileBytes, cursor: Cursor): { instrument: XmInstrument; unread: Unread[] } {
	const { at } = cursor;
	// Signed: a count below 0 is none.
	const stated = file.u16(at + 27);
	const sampleCount = stated < 0x8000 ? Math.min(32, stated) : 0;
	const instrument: XmInstrument = {
		name: file.text(at + 4, 22),
		keymap: new Array<number>(NOTES).fill(0),
		samples: [],
		volumeEnvelope: null,
		panEnvelope: null,
		fadeout: 0,
		autoVibrato: { type: 0, sweep: 0, depth: 0, rate: 0 },
	};
	cursor.at = at + (file.u32(at) || INSTRUMENT_HEADER_BYTES);
	// Only one with samples has the rest of its header.
	if (sampleCount === 0) {
		return { instrument, unread: [] };
	}

	const field = (offset: number): number => file.u8(at + offset);
	instrument.keymap = instrument.keymap.map((_, note) => field(33 + note) & 15);
	instrument.volumeEnvelope = envelopeAt(file, at + 129, [225, 227, 228, 229, 233].map(field));
	instrument.panEnvelope = envelopeAt(file, at + 177, [226, 230, 231, 232, 234].map(field));
	const [type, sweep, depth, rate] = [235, 236, 237, 238].map(field);
	instrument.autoVibrato = { type, sweep, depth, rate };
	instrument.fadeout = file.u16(at + 239);

	const headerBytes = file.u32(at + 29) || SAMPLE_HEADER_BYTES;
	const unread = Array.from({ length: sampleCount }, (_, i) => readSampleHeader(file, cursor.at + i * headerBytes));
	cursor.at += sampleCount * headerBytes;
	instrument.samples = unread.slice(0, KEPT_SAMPLES).map((u) => u.sample);
	return { instrument, unread };
}

/** Reads a sample's data into it. Returns whether the file ends inside it. */
function readData(file: FileBytes, cursor: Cursor, { sample, bytes, wide, loop }: Unread): boolean {
	const stored = wide ? Math.floor(bytes / 2) : bytes;
	const held = file.valuesAt(cursor.at, stored, wide);
	const pcm = file.pcm(cursor.at, held, wide, true);
	sumDifferences(pcm);
	cursor.at += bytes;
	sample.pcm = pcm;
	const length = Math.min(held - loop.start, loop.length);
	if (length > 0) {
		const laid = { pcm, loopStart: loop.start, loopLength: length };
		Object.assign(sample, loop.pingPong ? unrollPingPong(pcm, loop.start, length) : laid);
	}

	return held < stored;
}

/** Reads an XM file. Throws {@link XmError} where it has no signature or a version FT2 does not read. */
export function readXmFile(bytes: Uint8Array): XmFile {
	const file = new FileBytes(bytes);
	const version = file.u16(58);
	if (!isXm(bytes) || version < VERSIONS.oldest || version > VERSIONS.patternsFirst) {
		throw new XmError("not-xm");
	}

	const [length, restart, channelCount, patternCount, instrumentCount, flags, speed, bpm] = Array.from(
		{ length: 8 },
		(_, i) => file.u16(64 + i * 2),
	);
	const songLength = clamp(length, 1, 256);
	// FT2 plays an even number of channels.
	const channels = clamp(channelCount + (channelCount % 2), 2, 32);
	const cursor: Cursor = { at: HEADER_SIZE_AT + file.u32(HEADER_SIZE_AT) };
	const readPatterns = (): XmCell[][][] =>
		Array.from({ length: Math.min(256, patternCount) }, () => readPattern(file, cursor, channels, version));
	let truncated = false;
	const readAll = (unread: Unread[]): void => {
		for (const u of unread) {
			truncated = readData(file, cursor, u) || truncated;
		}
	};

	const patternsFirst = version === VERSIONS.patternsFirst;
	let patterns = patternsFirst ? readPatterns() : [];
	const waiting: Unread[] = [];
	const instruments = Array.from({ length: Math.min(256, instrumentCount) }, () => {
		const { instrument, unread } = readInstrument(file, cursor);
		if (patternsFirst) {
			readAll(unread);
		} else {
			waiting.push(...unread);
		}

		return instrument;
	});
	if (!patternsFirst) {
		patterns = readPatterns();
		readAll(waiting);
	}

	instruments
		.flatMap((instrument) => instrument.samples)
		.forEach((sample, i) => {
			sample.index = i + 1;
		});
	return {
		title: file.text(17, 20),
		version,
		channels,
		orders: Array.from({ length: songLength }, (_, i) => file.u8(ORDERS_AT + i)),
		restart: restart < songLength ? restart : 0,
		linear: (flags & 1) !== 0,
		speed: clamp(speed || 6, 1, 31),
		bpm: clamp(bpm || 125, 32, 255),
		patterns,
		instruments,
		truncated,
	};
}
