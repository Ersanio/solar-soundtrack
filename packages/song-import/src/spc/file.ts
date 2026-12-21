/**
 * An `.spc` file, read into its CPU registers, its 64 KiB of APU RAM, its DSP registers and its
 * tags: ID666 in either of its two forms, and the extended xid6 chunk after the image.
 *
 * The layout is the SPC File Format 0.30 one every player reads: a 33-byte signature, `$1A $1A`,
 * then `$1A` where an ID666 tag follows (`$1B` where none does), the registers at `$25`, the tag
 * from `$2E`, APU RAM from `$100`, the DSP's 128 registers from `$10100` and the IPL area's RAM from
 * `$101C0`. The tag's text and binary forms put the same fields in the same places up to the date,
 * and differ after it; nothing in the file says which it holds, so the fields themselves are read
 * for it, as SNESAmp and foo_gep do.
 */

/** Why a file could not be read at all. */
export type SpcErrorCode = "not-spc" | "truncated" | "not-running";

export class SpcError extends Error {
	constructor(readonly code: SpcErrorCode) {
		super(code);
	}
}

const SIGNATURE = "SNES-SPC700 Sound File Data";
const ARAM_AT = 0x100;
const DSP_AT = 0x10100;
const EXTRA_AT = 0x101c0;
const XID6_AT = 0x10200;
/** Everything up to the end of the IPL area's RAM, which a file must hold. */
export const SPC_IMAGE_SIZE = 0x10200;

/** The tags an SPC carries, whichever form they came in; empty where it carries none. */
export interface SpcTags {
	title: string;
	game: string;
	artist: string;
	dumper: string;
	comment: string;
	/** As the file wrote it, `MM/DD/YYYY` in the text form. */
	date: string;
	/** Seconds to play before the fade, and the fade in milliseconds; 0 where unset. */
	seconds: number;
	fadeMs: number;
	/** From xid6 only. */
	ostTitle: string;
	publisher: string;
	copyrightYear: number;
	/** xid6's intro and loop lengths, in 1/64000 s, and the loop count; 0 where absent. */
	introTicks64k: number;
	loopTicks64k: number;
	loops: number;
}

export interface SpcFile {
	/** The format's minor version, `30` for 0.30. */
	version: number;
	pc: number;
	a: number;
	x: number;
	y: number;
	psw: number;
	sp: number;
	aram: Uint8Array;
	dsp: Uint8Array;
	/** The 64 bytes of RAM the IPL ROM covers at `$FFC0`. */
	extraRam: Uint8Array;
	/** Which ID666 form the tag was read as, `null` where the file has none. */
	id666: "text" | "binary" | null;
	/** Whether an xid6 chunk was read. */
	xid6: boolean;
	tags: SpcTags;
	/** The file, whole, as it came: what the emulator loads. */
	bytes: Uint8Array;
}

function ascii(bytes: Uint8Array, at: number, expected: string): boolean {
	for (let i = 0; i < expected.length; i++) {
		if (bytes[at + i] !== expected.charCodeAt(i)) {
			return false;
		}
	}

	return true;
}

/** Whether `bytes` start as an SPC does. Some writers leave out the two `$1A`s that end the signature. */
export function isSpc(bytes: Uint8Array): boolean {
	return bytes.length >= 0x24 && ascii(bytes, 0, SIGNATURE);
}

/** Latin-1 up to the first NUL, trimmed. */
function text(bytes: Uint8Array, at: number, length: number): string {
	let out = "";
	for (let i = 0; i < length; i++) {
		const byte = bytes[at + i];
		if (byte === 0) {
			break;
		}

		out += String.fromCharCode(byte);
	}

	return out.trim();
}

function digits(bytes: Uint8Array, at: number, length: number): number {
	const value = text(bytes, at, length);
	return /^\d+$/.test(value) ? Number(value) : 0;
}

function isDigitOrNul(byte: number): boolean {
	return byte === 0 || (byte >= 0x30 && byte <= 0x39);
}

/**
 * Whether the tag is in its text form. The length and fade fields decide: in text they are ASCII
 * digits (or empty), in binary a 24-bit and a 32-bit number. A binary tag also starts its artist a
 * byte earlier, at `$B0`, where the text form's fade field ends with a digit or a NUL.
 */
function isTextTag(bytes: Uint8Array): boolean {
	for (let at = 0xa9; at < 0xb1; at++) {
		if (!isDigitOrNul(bytes[at])) {
			return false;
		}
	}

	// All zero is a blank tag either way; text reads it the same.
	const date = bytes.subarray(0x9e, 0xa9);
	return date.every((byte) => byte === 0 || (byte >= 0x20 && byte < 0x7f));
}

function emptyTags(): SpcTags {
	return {
		title: "",
		game: "",
		artist: "",
		dumper: "",
		comment: "",
		date: "",
		seconds: 0,
		fadeMs: 0,
		ostTitle: "",
		publisher: "",
		copyrightYear: 0,
		introTicks64k: 0,
		loopTicks64k: 0,
		loops: 0,
	};
}

/** xid6's sub-chunks over what ID666 already gave: a string replaces, a number fills in. */
function readXid6(bytes: Uint8Array, tags: SpcTags): boolean {
	if (bytes.length < XID6_AT + 8 || !ascii(bytes, XID6_AT, "xid6")) {
		return false;
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const size = view.getUint32(XID6_AT + 4, true);
	const end = Math.min(bytes.length, XID6_AT + 8 + size);
	let at = XID6_AT + 8;
	while (at + 4 <= end) {
		const id = bytes[at];
		const type = bytes[at + 1];
		const data = view.getUint16(at + 2, true);
		at += 4;
		if (type === 0) {
			if (id === 0x14) {
				tags.copyrightYear = data;
			} else if (id === 0x35) {
				tags.loops = data & 0xff;
			}

			continue;
		}

		const length = data;
		if (at + length > end) {
			break;
		}

		if (type === 1) {
			const value = text(bytes, at, length);
			if (value !== "") {
				if (id === 0x01) {
					tags.title = value;
				} else if (id === 0x02) {
					tags.game = value;
				} else if (id === 0x03) {
					tags.artist = value;
				} else if (id === 0x04) {
					tags.dumper = value;
				} else if (id === 0x07) {
					tags.comment = value;
				} else if (id === 0x10) {
					tags.ostTitle = value;
				} else if (id === 0x13) {
					tags.publisher = value;
				}
			}
		} else if (type === 4 && length >= 4) {
			const value = view.getUint32(at, true);
			if (id === 0x30) {
				tags.introTicks64k = value;
			} else if (id === 0x31) {
				tags.loopTicks64k = value;
			} else if (id === 0x33) {
				tags.fadeMs = Math.round(value / 64);
			}
		}

		at += (length + 3) & ~3;
	}

	return true;
}

/** Reads an SPC. Throws {@link SpcError} where it is not one or stops before its DSP registers. */
export function readSpcFile(bytes: Uint8Array): SpcFile {
	if (!isSpc(bytes)) {
		throw new SpcError("not-spc");
	}

	if (bytes.length < SPC_IMAGE_SIZE) {
		throw new SpcError("truncated");
	}

	const tags = emptyTags();
	let id666: SpcFile["id666"] = null;
	if (bytes[0x23] === 0x1a) {
		tags.title = text(bytes, 0x2e, 32);
		tags.game = text(bytes, 0x4e, 32);
		tags.dumper = text(bytes, 0x6e, 16);
		tags.comment = text(bytes, 0x7e, 32);
		if (isTextTag(bytes)) {
			id666 = "text";
			tags.date = text(bytes, 0x9e, 11);
			tags.seconds = digits(bytes, 0xa9, 3);
			tags.fadeMs = digits(bytes, 0xac, 5);
			tags.artist = text(bytes, 0xb1, 32);
		} else {
			id666 = "binary";
			const day = bytes[0x9e];
			const month = bytes[0x9f];
			const year = bytes[0xa0] | (bytes[0xa1] << 8);
			tags.date = year ? `${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}/${year}` : "";
			tags.seconds = bytes[0xa9] | (bytes[0xaa] << 8) | (bytes[0xab] << 16);
			tags.fadeMs = (bytes[0xac] | (bytes[0xad] << 8) | (bytes[0xae] << 16) | (bytes[0xaf] << 24)) >>> 0;
			tags.artist = text(bytes, 0xb0, 32);
		}
	}

	const xid6 = readXid6(bytes, tags);
	return {
		version: bytes[0x24],
		pc: bytes[0x25] | (bytes[0x26] << 8),
		a: bytes[0x27],
		x: bytes[0x28],
		y: bytes[0x29],
		psw: bytes[0x2a],
		sp: bytes[0x2b],
		aram: bytes.slice(ARAM_AT, ARAM_AT + 0x10000),
		dsp: bytes.slice(DSP_AT, DSP_AT + 0x80),
		extraRam: bytes.slice(EXTRA_AT, EXTRA_AT + 0x40),
		id666,
		xid6,
		tags,
		bytes,
	};
}
