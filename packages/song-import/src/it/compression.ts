/**
 * Impulse Tracker 2.14's sample compression: each value stored as its difference from the one before, in
 * as many bits as the music around it needs.
 *
 * A block opens with values a bit wider than the sample's own depth, and a code among the values changes
 * the width from there on. Which codes do depends on the width they are read at:
 *
 * - One to six bits: the lowest negative value, with the new width in the few bits after it.
 * - Seven bits up to the depth: as many values as the depth has bits, half of them either side of the
 *   sign's turn, each naming a width.
 * - A bit over the depth: any value with that top bit set, the width in its low bits.
 *
 * A width is counted from one and leaves out the one in force, as changing to that would say nothing.
 */

/** What one block unpacks to. */
export const BLOCK_BYTES = 0x8000;

/** Numbers of any width out of a run of bytes, the lowest bit first; past the end they read as 0. */
class Bits {
	private at = 0;

	constructor(private readonly bytes: Uint8Array) {}

	/** The next `width` bits, of which only the lowest `kept` are wanted. */
	read(width: number, kept = width): number {
		let value = 0;
		for (let got = 0; got < Math.min(width, kept);) {
			const place = this.at + got;
			const skipped = place & 7;
			value |= ((this.bytes[place >> 3] ?? 0) >> skipped) << got;
			got += 8 - skipped;
		}

		this.at += width;
		return value & (2 ** Math.min(width, kept) - 1);
	}
}

/** Unpacks one block of `count` values of a 16-bit (`wide`) or an 8-bit sample, as 16-bit PCM. */
export function unpack(bytes: Uint8Array, count: number, wide: boolean): Int16Array {
	const depth = wide ? 16 : 8;
	const widest = depth + 1;
	const scale = wide ? 1 : 256;
	const out = new Int16Array(count);
	const bits = new Bits(bytes);
	const other = (code: number, width: number): number => (code + 1 >= width ? code + 2 : code + 1);
	let width = widest;
	let value = 0;
	for (let i = 0; i < count;) {
		// Only a damaged block asks for more than the widest, and what is over is passed by.
		const read = bits.read(width, widest);
		const turn = 2 ** (Math.min(width, widest) - 1);
		if (width >= widest) {
			if (read >= turn) {
				const code = read - turn;
				width = wide ? (code + 1) & 0xff : other(code, width);
				continue;
			}
		} else if (width > 6) {
			const code = read - (turn - depth / 2);
			if (code >= 0 && code < depth) {
				width = other(code, width);
				continue;
			}
		} else if (read === turn) {
			width = other(bits.read(Math.log2(depth)), width);
			continue;
		}

		// Two's complement in `width` bits; at the widest the value is the whole difference already.
		value += width < widest && read >= turn ? read - turn * 2 : read;
		out[i++] = value * scale;
	}

	return out;
}
