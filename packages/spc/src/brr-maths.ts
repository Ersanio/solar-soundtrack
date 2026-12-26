/**
 * What the sound chip makes of a BRR block, bit for bit: the filters' prediction, the sum in its fifteen
 * bits, and whole blocks decoded. `brr.ts` decodes with it and `brr-encode.ts` measures its choices by it.
 *
 * The rules are the ones that fullsnes (Nocash)
 * gives in "SNES APU DSP BRR Samples" and Anomie's S-DSP document in "BRR DECODING"; both agree.
 */

const BLOCK_BYTES = 9;
const BLOCK_SAMPLES = 16;

/** What a filter makes of the two samples before, in the chip's 15 bits. It can be more than 15 bits hold. */
export function predict(filter: number, old: number, older: number): number {
	switch (filter) {
		case 1:
			return old + (-old >> 4);
		case 2:
			return 2 * old + ((-3 * old) >> 5) - older + (older >> 4);
		case 3:
			return 2 * old + ((-13 * old) >> 6) - older + ((3 * older) >> 4);
		default:
			return 0;
	}
}

/**
 * One sample as the chip decodes it, in its 15 bits: half of the 16-bit value. `nibble`: -8 to 7. Sums outside of 16
 * bits are cut off, then bit 15 is dropped, so what is too loud comes out with the other sign.
 */
export function add(nibble: number, shift: number, prediction: number): number {
	let s = prediction + (shift <= 12 ? (nibble << shift) >> 1 : nibble < 0 ? -2048 : 0);
	if (s > 32767) {
		s = 32767;
	} else if (s < -32768) {
		s = -32768;
	}

	return (s << 17) >> 17;
}

/** What the chip's decoder remembers between two blocks. */
export interface DecoderState {
	readonly old: number;
	readonly older: number;
}
const SILENCE: DecoderState = { old: 0, older: 0 };

/** Decodes whole blocks to 16-bit samples, going on from a state. Returns the state behind them. */
export function decodeInto(brr: Uint8Array, out: Int16Array, state: DecoderState = SILENCE): DecoderState {
	let { old, older } = state;
	const blocks = Math.floor(brr.length / BLOCK_BYTES);
	for (let b = 0; b < blocks; b++) {
		const at = b * BLOCK_BYTES;
		const header = brr[at];
		const shift = header >> 4;
		const filter = (header >> 2) & 3;
		for (let i = 0; i < BLOCK_SAMPLES; i++) {
			const byte = brr[at + 1 + (i >> 1)];
			const v = add(((i & 1 ? byte : byte >> 4) << 28) >> 28, shift, predict(filter, old, older));
			out[b * BLOCK_SAMPLES + i] = v * 2;
			older = old;
			old = v;
		}
	}

	return { old, older };
}
