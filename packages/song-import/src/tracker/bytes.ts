/**
 * A module file read by offset: numbers in either byte order, text, and stored samples as 16-bit PCM.
 *
 * A module is often cut short or damaged, and what is left of it is still worth reading, so nothing
 * here throws: whatever lies past the end of the file reads as 0, and as silence in a sample.
 */

export class FileBytes {
	private readonly view: DataView;

	constructor(readonly bytes: Uint8Array) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}

	get length(): number {
		return this.bytes.length;
	}

	u8(at: number): number {
		return this.bytes[at] ?? 0;
	}

	s8(at: number): number {
		const v = this.u8(at);
		return v < 0x80 ? v : v - 0x100;
	}

	u16(at: number): number {
		return this.holds(at, 2) ? this.view.getUint16(at, true) : 0;
	}

	/** Big-endian, as an Amiga writes it. */
	u16be(at: number): number {
		return this.holds(at, 2) ? this.view.getUint16(at) : 0;
	}

	u32(at: number): number {
		return this.holds(at, 4) ? this.view.getUint32(at, true) : 0;
	}

	/** Whether the file has `length` bytes at `at`. */
	holds(at: number, length: number): boolean {
		return at + length <= this.bytes.length;
	}

	/** Whether the characters of `signature` stand at `at`. */
	signed(at: number, signature: string): boolean {
		return [...signature].every((c, i) => this.bytes[at + i] === c.charCodeAt(0));
	}

	/** A name in a field of `length` bytes: up to its NUL, what cannot be printed as spaces, none at its end. */
	text(at: number, length: number): string {
		const field = this.bytes.subarray(at, at + length);
		const end = field.indexOf(0);
		return Array.from(end < 0 ? field : field.subarray(0, end), (c) =>
			c >= 0x20 && c <= 0x7e ? String.fromCharCode(c) : " ",
		)
			.join("")
			.trimEnd();
	}

	/** How many values `wide` (16-bit) or not the file holds from `at`, up to `count`. */
	valuesAt(at: number, count: number, wide: boolean): number {
		return Math.min(count, Math.max(0, Math.floor((this.bytes.length - at) / (wide ? 2 : 1))));
	}

	/** `count` stored sample values from `at` as 16-bit PCM, an 8-bit one scaled by 256. */
	pcm(at: number, count: number, wide: boolean, signed: boolean): Int16Array {
		const out = new Int16Array(count);
		const middle = signed ? 0 : 0x8000;
		const held = this.valuesAt(at, count, wide);
		for (let i = 0; i < held; i++) {
			// The array keeps the low sixteen bits, which is all the sign needs.
			out[i] = (wide ? this.u16(at + i * 2) : this.bytes[at + i] << 8) - middle;
		}

		return out;
	}
}

/** Turns values stored as differences, from `from` up to `to`, into the sums they stand for. */
export function sumDifferences(pcm: Int16Array, from = 0, to = pcm.length): void {
	for (let i = from + 1; i < to; i++) {
		pcm[i] += pcm[i - 1];
	}
}

/** A stereo sample's sides as one: a voice of the DSP plays one sample, wherever it is panned. */
export function mixedDown(sides: readonly Int16Array[]): Int16Array {
	const [left, right] = sides;
	return right === undefined ? left : left.map((v, i) => Math.round((v + right[i]) / 2));
}
