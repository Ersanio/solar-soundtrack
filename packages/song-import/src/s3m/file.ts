/**
 * A Scream Tracker 3 module (`.s3m`), read into its samples, its order list and its patterns of cells.
 *
 * The layout is the one Scream Tracker's own `TECH.DOC` gives: a 96-byte header with `SCRM` at 44, the
 * order list, then where each instrument and each pattern is, in paragraphs of 16 bytes. A pattern is
 * 64 packed rows: a byte naming a channel and what follows it, a 0 ending the row. Of the 32 channel
 * settings, those under 16 are the PCM channels, which are kept; AdLib's and disabled ones are not.
 */

import { FileBytes, mixedDown } from "../tracker/bytes";

/** Why a file could not be read at all. */
export type S3mErrorCode = "not-s3m";

export class S3mError extends Error {
	constructor(readonly code: S3mErrorCode) {
		super(code);
	}
}

/** One instrument slot. `pcm` is empty for an unused slot or an AdLib instrument. */
export interface S3mSample {
	/** 1-99, as a cell names it. */
	index: number;
	name: string;
	/** An AdLib (OPL2) instrument: no PCM, its notes counted rather than played. */
	adlib: boolean;
	/** 16-bit; an 8-bit sample is scaled by 256, a stereo one mixed to mono. */
	pcm: Int16Array;
	/** The rate C-4 plays the sample at. */
	c2spd: number;
	/** 0-63. */
	volume: number;
	/** In frames; `loopLength` 0 means the sample plays once. */
	loopStart: number;
	loopLength: number;
}

export interface S3mCell {
	/** 255 for none, 254 for a cut, else octave << 4 | semitone. */
	note: number;
	/** 0 for none, else 1-99. */
	instrument: number;
	/** 255 for none, else 0-64. */
	volume: number;
	/** 0 for none, 1 for A to 26 for Z. */
	command: number;
	info: number;
}

export interface S3mFile {
	title: string;
	/** The tracker that saved it: `0x13xx` for ST3, `0x32xx` for Impulse Tracker and so on. */
	tracker: number;
	/** The PCM channels kept, in their order in the file. */
	channels: number;
	/** Each channel's pan, 0 (left) to 255 (right). */
	pans: number[];
	/** The order list as stored: pattern indices, 254 to skip and 255 to end. */
	orders: number[];
	/** Pattern, then row (64), then kept channel; `null` where a row leaves the channel alone. */
	patterns: (S3mCell | null)[][][];
	samples: S3mSample[];
	/** 0-64. */
	globalVolume: number;
	speed: number;
	tempo: number;
	/** Volume slides run on tick 0 too: header flag 64, or a file saved by ST3.00. */
	fastSlides: boolean;
	/** Periods held to the Amiga's range: header flag 16. */
	amigaLimits: boolean;
	/** ST2's vibrato, twice as deep: header flag 1. */
	oldVibrato: boolean;
	/** The sample data ran past the end of the file; what was there is kept. */
	truncated: boolean;
}

const HEADER_BYTES = 0x60;
const SIGNATURE_AT = 0x2c;
const CHANNEL_SETTINGS = 0x40;
const SAMPLE_HEADER_BYTES = 0x50;
const PARAGRAPH = 16;
const ROWS = 64;
/** The rate a sample plays C-4 at where its header names none. */
const DEFAULT_RATE = 8363;

/** Whether `bytes` carry an S3M signature. */
export function isS3m(bytes: Uint8Array): boolean {
	return bytes.length >= HEADER_BYTES && new FileBytes(bytes).signed(SIGNATURE_AT, "SCRM");
}

/** A pattern's rows, `kept` giving the channel each of the file's 32 is read into. */
function patternAt(file: FileBytes, at: number, kept: readonly number[], channels: number): (S3mCell | null)[][] {
	const rows = Array.from({ length: ROWS }, () => new Array<S3mCell | null>(channels).fill(null));
	if (at === 0 || !file.holds(at, 2)) {
		return rows;
	}

	// The packed length in front is not needed: the rows are counted.
	let next = at + 2;
	const take = (wanted: boolean, otherwise: number): number =>
		wanted && file.holds(next, 1) ? file.u8(next++) : otherwise;
	for (let row = 0; row < ROWS && next < file.length;) {
		const what = file.u8(next++);
		if (what === 0) {
			row++;
			continue;
		}

		const [hasNote, hasVolume, hasCommand] = [32, 64, 128].map((bit) => (what & bit) !== 0);
		const cell: S3mCell = {
			note: take(hasNote, 255),
			instrument: take(hasNote, 0),
			volume: take(hasVolume, 255),
			command: take(hasCommand, 0),
			info: take(hasCommand, 0),
		};
		const channel = kept[what & 31];
		if (channel >= 0) {
			rows[row][channel] = cell;
		}
	}

	return rows;
}

/** An instrument's header and its sample, and whether the file ends inside that. */
function sampleAt(file: FileBytes, at: number, index: number, signed: boolean): { sample: S3mSample; cut: boolean } {
	const type = file.u8(at);
	const sample: S3mSample = {
		index,
		name: file.text(at + 0x30, 28),
		adlib: type >= 2,
		pcm: new Int16Array(0),
		c2spd: DEFAULT_RATE,
		volume: Math.min(63, file.u8(at + 0x1c)),
		loopStart: 0,
		loopLength: 0,
	};
	if (type !== 1 || !file.holds(at, SAMPLE_HEADER_BYTES)) {
		return { sample, cut: false };
	}

	const flags = file.u8(at + 0x1f);
	const [loops, stereo, wide] = [1, 2, 4].map((bit) => (flags & bit) !== 0);
	const length = file.u32(at + 0x10);
	// Three bytes of paragraphs, the highest first and the other two little-endian.
	const dataAt = (file.u8(at + 0x0d) * 0x10000 + file.u16(at + 0x0e)) * PARAGRAPH;
	const sides = stereo ? 2 : 1;
	const frames = Math.min(length, Math.floor(file.valuesAt(dataAt, length * sides, wide) / sides));
	const sideBytes = length * (wide ? 2 : 1);
	// The left side whole, then the right.
	sample.pcm = mixedDown(
		Array.from({ length: sides }, (_, side) => file.pcm(dataAt + side * sideBytes, frames, wide, signed)),
	);
	// Impulse Tracker writes rates past sixteen bits here, so all 32 are read.
	sample.c2spd = file.u32(at + 0x20) || DEFAULT_RATE;
	const start = file.u32(at + 0x14);
	const end = Math.min(file.u32(at + 0x18), frames);
	if (loops && end > start) {
		sample.loopStart = start;
		sample.loopLength = end - start;
	}

	return { sample, cut: frames < length };
}

/** Reads an S3M file. Throws {@link S3mError} where it has no signature. */
export function readS3mFile(bytes: Uint8Array): S3mFile {
	if (!isS3m(bytes)) {
		throw new S3mError("not-s3m");
	}

	const file = new FileBytes(bytes);
	const [orderCount, instrumentCount, patternCount, flags, tracker, sampleFormat] = [0, 1, 2, 3, 4, 5].map((i) =>
		file.u16(0x20 + i * 2),
	);
	const ordersAt = HEADER_BYTES;
	const instrumentsAt = ordersAt + orderCount;
	const patternsAt = instrumentsAt + instrumentCount * 2;
	const pansAt = patternsAt + patternCount * 2;
	const pointed = (tableAt: number, i: number): number => file.u16(tableAt + i * 2) * PARAGRAPH;

	const settings = Array.from({ length: 32 }, (_, i) => file.u8(CHANNEL_SETTINGS + i));
	const kept = settings.flatMap((setting, i) => (setting < 16 ? [i] : []));
	const stereo = (file.u8(0x33) & 0x80) !== 0;
	const hasPans = file.u8(0x35) === 252;
	// A channel's pan is its entry in the pan table, else the side its setting puts it on (0-7 left, 8-15
	// right) at the width ST3 plays on a GUS. Both are of sixteen steps.
	const pans = kept.map((i) => {
		const entry = hasPans ? file.u8(pansAt + i) : 0;
		const step = entry & 0x20 ? entry & 15 : settings[i] < 8 ? 3 : 12;
		return stereo ? step * 17 : 128;
	});

	const read = Array.from({ length: instrumentCount }, (_, i) =>
		sampleAt(file, pointed(instrumentsAt, i), i + 1, sampleFormat === 1),
	);
	const channelOf = settings.map((_, i) => kept.indexOf(i));
	const speed = file.u8(0x31);
	const tempo = file.u8(0x32);
	return {
		title: file.text(0, 28),
		tracker,
		channels: kept.length,
		pans,
		orders: Array.from({ length: orderCount }, (_, i) => (file.holds(ordersAt + i, 1) ? file.u8(ordersAt + i) : 255)),
		patterns: Array.from({ length: patternCount }, (_, i) =>
			patternAt(file, pointed(patternsAt, i), channelOf, kept.length),
		),
		samples: read.map((r) => r.sample),
		globalVolume: Math.min(64, file.u8(0x30)),
		speed: speed === 0 || speed === 255 ? 6 : speed,
		tempo: tempo > 32 ? tempo : 125,
		fastSlides: (flags & 64) !== 0 || tracker === 0x1300,
		amigaLimits: (flags & 16) !== 0,
		oldVibrato: (flags & 1) !== 0,
		truncated: read.some((r) => r.cut),
	};
}
