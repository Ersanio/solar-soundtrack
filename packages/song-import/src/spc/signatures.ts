/**
 * Masked byte patterns that find the AddMusic family's sound program in an SPC's memory, and the
 * addresses inside it the decoder needs.
 *
 * Each pattern is a few instructions of the driver, written down from AddmusicK 1.0.11's assembled
 * `main.bin` and from the SMW driver's listing in `AddmusicKsrc/Super Mario World.s`, with every
 * address operand left open (`null`), so a build that moved its tables still matches. None of them
 * covers a byte a hot patch rewrites or the remote-code gate, which change while a song plays.
 */

/** A byte to match, or `null` for any byte. */
export type PatternByte = number | null;

export interface Signature {
	id: SignatureId;
	bytes: readonly PatternByte[];
}

export type SignatureId = "amk-boot" | "amk-song-fetch" | "amk-dispatch" | "smw-song-fetch" | "smw-dispatch";

const _ = null;

/**
 * AddmusicK's program start, `$0400`: `call` into the IPL-cleared state, clear the zero page with
 * `mov a,#0` and `mov (x)+` loops over the first pages (`main.asm` before `MainLoop`).
 */
const AMK_BOOT: readonly PatternByte[] = [0x20, 0xcd, 0xcf, 0xbd, 0xe8, 0x00, 0xfd, 0xd6, 0x00, 0x01, 0xd6, 0x00, 0x02];

/**
 * `PlaySong`: `mov $06,a` / `mov $0c,#2` / `asl a` / `mov y,a` / `mov a,SongPointers-2+y` / `push a`
 * / `mov $40,a` / `mov a,SongPointers-1+y` / `push a` / `mov $41,a` (`main.asm`, `L_0B5A`). The
 * first operand plus two is the song table.
 */
const AMK_SONG_FETCH: readonly PatternByte[] = [
	0xc4,
	0x06,
	0x8f,
	0x02,
	0x0c,
	0x1c,
	0xfd,
	0xf6,
	_,
	_,
	0x2d,
	0xc4,
	0x40,
	0xf6,
	_,
	_,
	0x2d,
	0xc4,
	0x41,
];

/**
 * The command dispatch, `L_0D40`: `mov x,a` / `asl a` / `mov y,a` / two `mov a,CommandDispatchTable+y`
 * pushed as a return address / `mov a,CommandLengthTable-$DA+x`. The last operand plus `$DA` is the
 * length table.
 */
const AMK_DISPATCH: readonly PatternByte[] = [0x5d, 0x1c, 0xfd, 0xf6, _, _, 0x2d, 0xf6, _, _, 0x2d, 0xf5, _, _];

/**
 * The SMW driver's song start (`Super Mario World.s`, `0b5a`): the same fetch as AddmusicK's without
 * the two `push a`, the table read as `mov a,!table+y`.
 */
const SMW_SONG_FETCH: readonly PatternByte[] = [
	0xc4,
	0x06,
	0x8f,
	0x02,
	0x0c,
	0x1c,
	0xfd,
	0xf6,
	_,
	_,
	0xc4,
	0x40,
	0xf6,
	_,
	_,
	0xc4,
	0x41,
];

/**
 * The SMW driver's dispatch (`Super Mario World.s`, `0d40`): `asl a` / `mov x,a` / `mov a,#0` /
 * `jmp (!table+x)`, the table addressed from command `$00`.
 */
const SMW_DISPATCH: readonly PatternByte[] = [0x1c, 0x5d, 0xe8, 0x00, 0x1f, _, _];

export const SIGNATURES: readonly Signature[] = [
	{ id: "amk-boot", bytes: AMK_BOOT },
	{ id: "amk-song-fetch", bytes: AMK_SONG_FETCH },
	{ id: "amk-dispatch", bytes: AMK_DISPATCH },
	{ id: "smw-song-fetch", bytes: SMW_SONG_FETCH },
	{ id: "smw-dispatch", bytes: SMW_DISPATCH },
];

/** Every address in `memory` the pattern matches at, from `from` on. */
export function findPattern(memory: Uint8Array, pattern: readonly PatternByte[], from = 0): number[] {
	const found: number[] = [];
	const first = pattern[0];
	const last = memory.length - pattern.length;
	outer: for (let at = from; at <= last; at++) {
		if (first !== null && memory[at] !== first) {
			continue;
		}

		for (let i = 1; i < pattern.length; i++) {
			const want = pattern[i];
			if (want !== null && memory[at + i] !== want) {
				continue outer;
			}
		}

		found.push(at);
	}

	return found;
}

/** The little-endian word at `at`. */
export function wordAt(memory: Uint8Array, at: number): number {
	return memory[at & 0xffff] | (memory[(at + 1) & 0xffff] << 8);
}
