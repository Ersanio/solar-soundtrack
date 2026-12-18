/**
 * A `.wav` recording read as a sample: its frames as 16-bit mono, the rate they play at, and the loop
 * a sample editor saved in it.
 *
 * Not one of `format.ts`'s formats, since it holds a sample and no song.
 */

import { unrollPingPong } from "./tracker/pingpong";

/** Why a recording gave no sample. */
export type WavErrorCode = "not-wav" | "compressed" | "empty";

export class WavError extends Error {
	constructor(readonly code: WavErrorCode) {
		super(code);
	}
}

export interface WavSample {
	pcm: Int16Array;
	/** Frames a second. */
	rate: number;
	/** The sample with the loop its `smpl` chunk gives, `null` where it gives none. Its frames are its own where the loop runs both ways. */
	looped: { pcm: Int16Array; loopStart: number; loopLength: number } | null;
}

const PCM = 1;
const FLOAT = 3;
/** The format is in the header's extension. */
const EXTENSIBLE = 0xfffe;
/** A `smpl` chunk before its loops, and one loop. */
const SMPL_HEADER = 36;
const SMPL_LOOP = 24;
const PING_PONG = 1;

const tagAt = (bytes: Uint8Array, at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));

/** Whether `bytes` open as a RIFF WAVE file. */
export function isWav(bytes: Uint8Array): boolean {
	return bytes.length >= 12 && tagAt(bytes, 0) === "RIFF" && tagAt(bytes, 8) === "WAVE";
}

/** The first chunk of each kind. One whose size runs past the file ends with it, as does a `data` a recorder never sized. */
function chunksOf(bytes: Uint8Array): Map<string, DataView> {
	const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const chunks = new Map<string, DataView>();
	for (let at = 12; at + 8 <= bytes.length;) {
		const tag = tagAt(bytes, at);
		const left = bytes.length - at - 8;
		const written = file.getUint32(at + 4, true);
		const size = tag === "data" && written === 0 ? left : Math.min(written, left);
		if (!chunks.has(tag)) {
			chunks.set(tag, new DataView(bytes.buffer, bytes.byteOffset + at + 8, size));
		}

		at += 8 + size + (size & 1);
	}

	return chunks;
}

/** A reader of one channel's value at a byte of the `data` chunk, as 16-bit; `null` for a size there is none for. */
function valueReader(data: DataView, format: number, width: number): ((at: number) => number) | null {
	if (format === FLOAT) {
		switch (width) {
			case 4:
				return (at) => data.getFloat32(at, true) * 0x8000;
			case 8:
				return (at) => data.getFloat64(at, true) * 0x8000;
			default:
				return null;
		}
	}

	switch (width) {
		case 1:
			return (at) => (data.getUint8(at) - 0x80) * 0x100;
		case 2:
			return (at) => data.getInt16(at, true);
		case 3:
			return (at) => data.getInt16(at + 1, true) + data.getUint8(at) / 0x100;
		case 4:
			return (at) => data.getInt32(at, true) / 0x10000;
		default:
			return null;
	}
}

/** The first loop of a `smpl` chunk that lies in `frames`. Its end is the last frame played. */
function loopOf(
	smpl: DataView | undefined,
	frames: number,
): { start: number; length: number; pingPong: boolean } | null {
	if (!smpl || smpl.byteLength < SMPL_HEADER) {
		return null;
	}

	const count = smpl.getUint32(28, true);
	for (let i = 0; i < count && SMPL_HEADER + (i + 1) * SMPL_LOOP <= smpl.byteLength; i++) {
		const at = SMPL_HEADER + i * SMPL_LOOP;
		const start = smpl.getUint32(at + 8, true);
		const end = smpl.getUint32(at + 12, true);
		if (start < end && end < frames) {
			return { start, length: end - start + 1, pingPong: smpl.getUint32(at + 4, true) === PING_PONG };
		}
	}

	return null;
}

/** Reads a recording, its channels mixed to one. Throws {@link WavError}. */
export function readWav(bytes: Uint8Array): WavSample {
	const chunks = isWav(bytes) ? chunksOf(bytes) : new Map<string, DataView>();
	const fmt = chunks.get("fmt ");
	const data = chunks.get("data");
	if (!fmt || fmt.byteLength < 16 || !data) {
		throw new WavError("not-wav");
	}

	const written = fmt.getUint16(0, true);
	const format = written === EXTENSIBLE && fmt.byteLength >= 26 ? fmt.getUint16(24, true) : written;
	if (format !== PCM && format !== FLOAT) {
		throw new WavError("compressed");
	}

	const channels = fmt.getUint16(2, true);
	const rate = fmt.getUint32(4, true);
	const frameBytes = fmt.getUint16(12, true);
	// The width a value is stored in, which its bits can be fewer than, as 20 in three bytes are.
	const width = frameBytes / channels;
	const read = valueReader(data, format, width);
	if (channels === 0 || rate === 0 || !read) {
		throw new WavError("not-wav");
	}

	const frames = Math.floor(data.byteLength / frameBytes);
	if (frames === 0) {
		throw new WavError("empty");
	}

	const pcm = new Int16Array(frames);
	for (let frame = 0; frame < frames; frame++) {
		let sum = 0;
		for (let channel = 0; channel < channels; channel++) {
			sum += read(frame * frameBytes + channel * width);
		}

		// A float that is no number is stored as 0.
		pcm[frame] = Math.max(-0x8000, Math.min(0x7fff, Math.round(sum / channels)));
	}

	const loop = loopOf(chunks.get("smpl"), frames);
	if (!loop) {
		return { pcm, rate, looped: null };
	}

	return {
		pcm,
		rate,
		looped: loop.pingPong
			? unrollPingPong(pcm, loop.start, loop.length)
			: { pcm, loopStart: loop.start, loopLength: loop.length },
	};
}
