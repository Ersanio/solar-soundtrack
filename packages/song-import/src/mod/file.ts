/**
 * A ProTracker-family `.mod` file, read into its samples, its order list and its patterns of cells.
 *
 * The format has no version and no lengths but its samples': 31 sample headers of 30 bytes after a
 * 20-byte title, the song's length and its 128 orders at 950, a signature at 1080 that names the
 * channels, then the patterns and the samples' data, end to end. So the number of patterns stored is
 * worked out from the orders, and a fault in it moves every sample. A file without a signature (a
 * 15-sample Soundtracker module) is refused: nothing in it can be sniffed, and `detectFormat` trusts
 * signatures rather than names.
 */

import { FileBytes } from "../tracker/bytes";

/** Why a file could not be read at all. */
export type ModErrorCode = "not-mod";

export class ModError extends Error {
	constructor(readonly code: ModErrorCode) {
		super(code);
	}
}

/** One of the 31 sample slots. `pcm` is empty for an unused slot. */
export interface ModSample {
	/** 1-31, as a cell names it. */
	index: number;
	name: string;
	pcm: Int8Array;
	/** -8..7, in eighths of a semitone. */
	finetune: number;
	/** 0-64. */
	volume: number;
	/** In frames; `loopLength` 0 means the sample plays once. */
	loopStart: number;
	loopLength: number;
}

export interface ModCell {
	/** 0 for none, else 1-31. */
	sample: number;
	/** The Amiga period, 0 for no note. */
	period: number;
	effect: number;
	param: number;
}

export interface ModFile {
	title: string;
	/** The four signature bytes, as text. */
	tag: string;
	channels: number;
	/** The orders the song plays, each a pattern index. */
	orders: number[];
	/** Byte 951: the order the song restarts at, where a tracker set one. */
	restart: number;
	/** Pattern, then row (64), then channel. */
	patterns: ModCell[][][];
	samples: ModSample[];
	/** The sample data ran past the end of the file; what was there is kept. */
	truncated: boolean;
	/** A 4-channel ProTracker file whose notes stay in the Amiga's range: its period limits and quirks apply. */
	amiga: boolean;
}

const HEADER_BYTES = 1084;
const SAMPLE_HEADERS = 20;
const SAMPLE_HEADER_BYTES = 30;
const SONG_LENGTH = 950;
const RESTART = 951;
const ORDERS = 952;
const TAG = 1080;
const ROWS = 64;
const CELL_BYTES = 4;

/** The signatures that name their channels by convention rather than in figures. */
const TAGS: Record<string, number> = Object.fromEntries<number>([
	...["M.K.", "M!K!", "M&K!", "PATT", "NSMS", "LARD", "FEST", "N.T.", "FLT4", "EXO4"].map((tag): [string, number] => [
		tag,
		4,
	]),
	["CD61", 6],
	...["OKTA", "OCTA", "WARD", "CD81", "FLT8", "EXO8"].map((tag): [string, number] => [tag, 8]),
]);

/** Startrekker's eight channels, stored as two patterns of four side by side. */
const PAIRED = ["FLT8", "EXO8"];

/** The signatures of trackers that hold notes to the Amiga's range, and that range, finetunes included. */
const AMIGA_TAGS = ["M.K.", "M!K!", "PATT"];
const AMIGA_PERIODS = { low: 108, high: 907 };

/** The channel count a signature names, and whether its patterns are Startrekker's FLT8 pairs; `null` for none. */
export function channelsOfTag(tag: string): { channels: number; flt8: boolean } | null {
	const figures = /^([1-9])CHN$|^([1-9]\d)C[HN]$|^TDZ([1-9])$/.exec(tag);
	const channels = Object.hasOwn(TAGS, tag) ? TAGS[tag] : Number(figures?.slice(1).find(Boolean) ?? 0);
	return channels > 0 ? { channels, flt8: PAIRED.includes(tag) } : null;
}

const tagOf = (bytes: Uint8Array): string => String.fromCharCode(...bytes.subarray(TAG, TAG + 4));

/** Whether `bytes` carry a MOD signature. */
export function isMod(bytes: Uint8Array): boolean {
	return bytes.length >= HEADER_BYTES && channelsOfTag(tagOf(bytes)) !== null;
}

/** A cell packs a sample's two digits either side of a twelve-bit period, then an effect and its parameter. */
function cellAt(file: FileBytes, at: number): ModCell {
	const whole = file.holds(at, CELL_BYTES);
	const note = whole ? file.u16be(at) : 0;
	const rest = whole ? file.u16be(at + 2) : 0;
	const period = note & 0xfff;
	return {
		sample: ((note >> 8) & 0xf0) | (rest >> 12),
		period: period === 0xfff ? 0 : period,
		effect: (rest >> 8) & 15,
		param: rest & 0xff,
	};
}

interface Header {
	name: string;
	/** In frames, as are the loop's fields; the file counts words. */
	length: number;
	finetune: number;
	volume: number;
	loopStart: number;
	loopLength: number;
}

function headerAt(file: FileBytes, at: number): Header {
	const finetune = file.u8(at + 24) & 15;
	return {
		name: file.text(at, 22),
		length: file.u16be(at + 22) * 2,
		finetune: finetune < 8 ? finetune : finetune - 16,
		volume: Math.min(64, file.u8(at + 25)),
		loopStart: file.u16be(at + 26) * 2,
		loopLength: file.u16be(at + 28) * 2,
	};
}

/** The loop a header asks for, held to the `frames` there are. A loop of two frames is how "none" is written. */
function loopOf(header: Header, frames: number): { loopStart: number; loopLength: number } {
	const fits = (start: number): boolean => start + header.loopLength <= header.length;
	// Some trackers wrote the start in bytes, so read as words it is twice what was meant.
	const doubled = header.loopLength > 2 && !fits(header.loopStart) && fits(header.loopStart / 2);
	const loopStart = Math.min(doubled ? header.loopStart / 2 : header.loopStart, Math.max(0, frames - 1));
	const loopLength = Math.min(header.loopLength, frames - loopStart);
	return loopLength < 4 ? { loopStart: 0, loopLength: 0 } : { loopStart, loopLength };
}

/** How many patterns are stored for `orders` to play. */
const patternsFor = (orders: number[]): number =>
	orders.reduce((most, o) => (o < 128 ? Math.max(most, o + 1) : most), 0);

/** Reads a MOD file. Throws {@link ModError} where it has no signature. */
export function readModFile(bytes: Uint8Array): ModFile {
	const file = new FileBytes(bytes);
	const tag = tagOf(bytes);
	const kind = channelsOfTag(tag);
	if (bytes.length < HEADER_BYTES || !kind) {
		throw new ModError("not-mod");
	}

	const { channels, flt8 } = kind;
	const headers = Array.from({ length: 31 }, (_, i) => headerAt(file, SAMPLE_HEADERS + i * SAMPLE_HEADER_BYTES));
	const songLength = Math.max(1, Math.min(128, file.u8(SONG_LENGTH)));
	const listed = Array.from({ length: 128 }, (_, i) => file.u8(ORDERS + i));
	const played = listed.slice(0, songLength);

	// Trackers store patterns that only the orders past the song's end name, so all 128 count, except
	// where the file has no room for that many.
	const stored = flt8 ? 4 : channels;
	const patternBytes = ROWS * stored * CELL_BYTES;
	const sampleBytes = headers.reduce((sum, h) => sum + h.length, 0);
	let storedPatterns = patternsFor(listed);
	if (!file.holds(HEADER_BYTES + storedPatterns * patternBytes, sampleBytes)) {
		storedPatterns = patternsFor(played);
	}

	if (flt8) {
		storedPatterns += storedPatterns % 2;
	}

	const patterns = Array.from({ length: flt8 ? storedPatterns / 2 : storedPatterns }, (_p, p) =>
		Array.from({ length: ROWS }, (_r, row) =>
			Array.from({ length: channels }, (_c, channel) => {
				const pattern = flt8 ? p * 2 + Math.floor(channel / 4) : p;
				const place = row * stored + (channel % stored);
				return cellAt(file, HEADER_BYTES + pattern * patternBytes + place * CELL_BYTES);
			}),
		),
	);

	let dataAt = HEADER_BYTES + storedPatterns * patternBytes;
	let truncated = false;
	const samples = headers.map((header, i): ModSample => {
		const data = Int8Array.from(bytes.subarray(dataAt, dataAt + header.length));
		dataAt += header.length;
		truncated ||= data.length < header.length;
		return {
			index: i + 1,
			name: header.name,
			// An unused slot is written as one silent word.
			pcm: data.length > 2 ? data : new Int8Array(0),
			finetune: header.finetune,
			volume: header.volume,
			...loopOf(header, data.length),
		};
	});

	const orders = played.map((o) => (flt8 ? o >> 1 : o)).filter((o) => o < patterns.length);
	const inRange = ({ period }: ModCell): boolean =>
		period === 0 || (period >= AMIGA_PERIODS.low && period <= AMIGA_PERIODS.high);
	const restart = file.u8(RESTART);
	return {
		title: file.text(0, 20),
		tag,
		channels,
		orders,
		restart: restart < orders.length ? restart : 0,
		patterns,
		samples,
		truncated,
		amiga: AMIGA_TAGS.includes(tag) && patterns.every((rows) => rows.every((cells) => cells.every(inRange))),
	};
}
