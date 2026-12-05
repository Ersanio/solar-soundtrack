/**
 * BRR — the SNES's ADPCM sample format.
 *
 * The decoder is a transcription of `SPC_DSP::decode_brr` from Blargg's snes_spc,
 * which is what `assets/player/spc.wasm` is - so matching it means the waveform
 * drawn in the sample browser is the one the player will produce.
 */

import { word } from "@amk/core/bytes";
import { hex } from "@amk/core/hex";

/** Frames per BRR block. */
export const BRR_BLOCK_SAMPLES = 16;

/** Bytes per BRR block: one header plus eight of nibble pairs. */
export const BRR_BLOCK_BYTES = 9;

export class BrrError extends Error {}

export interface BrrSample {
	sampleName: string;
	/** BRR blocks with the 2-byte loop header stripped (globals.cpp:466). */
	data: Uint8Array;
	/** Byte offset of the loop point, relative to the start of `data`. */
	loopOffset: number;
}

/**
 * Why a byte run is not a usable `.brr`, or `null` if it is.
 *
 * Separate from {@link parseBrr} because the UI wants to list a bad upload with
 * the reason rather than throw it away.
 */
export function validateBrr(bytes: Uint8Array): string | null {
	if (bytes.length === 0) {
		return $localize`:@@error.brr.the-file-is-empty:error.brr.the-file-is-empty`;
	}

	if (bytes.length < 2 + BRR_BLOCK_BYTES) {
		return $localize`:@@error.brr.it-is-too-small-to:error.brr.it-is-too-small-to`;
	}

	if ((bytes.length - 2) % BRR_BLOCK_BYTES !== 0) {
		return $localize`:@@error.brr.bytes-size-2-must-be:error.brr.bytes-size-2-must-be ${bytes.length}:length:`;
	}

	const loopOffset = bytes[0] | (bytes[1] << 8);
	const dataLength = bytes.length - 2;
	// Without the loop flag on the last block the DSP never reads the loop point, and AddmusicK
	// takes it unchecked (`globals.cpp:465`), so a one-shot's header may hold anything.
	if ((bytes[2 + dataLength - BRR_BLOCK_BYTES] & 0x02) === 0) {
		return null;
	}

	if (loopOffset >= dataLength) {
		return $localize`:@@error.brr.the-loop-point-0x-is:error.brr.the-loop-point-0x-is ${hex(loopOffset)}:loopOffset: ${dataLength}:dataLength:`;
	}

	if (loopOffset % BRR_BLOCK_BYTES !== 0) {
		return $localize`:@@error.brr.the-loop-point-is-not:error.brr.the-loop-point-is-not ${loopOffset}:loopOffset:`;
	}

	return null;
}

/**
 * Why a filename cannot be used, or `null` if it can.
 *
 * Both rules exist because a sample name ends up inside MML, where the
 * preprocessor gets to it first. A bare `#` starts a directive
 * (`preprocess.ts`), and `;` starts a comment that `stripComments` removes
 * without checking whether it is inside quotes — so either character would be
 * silently mangled in a `#samples` block.
 */
export function validateName(name: string): string | null {
	if (name.trim().length === 0) {
		return $localize`:@@error.brr.the-name-is-empty:error.brr.the-name-is-empty`;
	}

	if (name.includes("#")) {
		return $localize`:@@error.brr.contains-a-which-mml-reads:error.brr.contains-a-which-mml-reads ${name}:name:`;
	}

	if (name.includes(";")) {
		return $localize`:@@error.brr.contains-a-which-mml-reads-2:error.brr.contains-a-which-mml-reads-2 ${name}:name:`;
	}

	if (name.includes('"')) {
		return $localize`:@@error.brr.contains-a-quote-which-would:error.brr.contains-a-quote-which-would ${name}:name:`;
	}

	return null;
}

/**
 * A zero-length sample, for a directory slot that must exist but is never keyed.
 * AddmusicK's `EMPTY.brr`.
 */
export function emptySample(name: string): BrrSample {
	return { sampleName: name, data: new Uint8Array(0), loopOffset: 0 };
}

/** Splits a `.brr` file into its loop offset and block data. */
export function parseBrr(name: string, raw: Uint8Array): BrrSample {
	const problem = validateBrr(raw);
	if (problem) {
		throw new BrrError(
			$localize`:@@error.brr.sample-is-not-valid:error.brr.sample-is-not-valid ${name}:name: ${problem}:problem:`,
		);
	}

	return {
		sampleName: name,
		loopOffset: raw[0] | (raw[1] << 8),
		data: raw.subarray(2),
	};
}

/** Number of 9-byte blocks in a parsed sample. */
export function blockCount(sample: BrrSample): number {
	return Math.floor(sample.data.length / BRR_BLOCK_BYTES);
}

// ---------------------------------------------------------------------------
// Sample banks
// ---------------------------------------------------------------------------

/** A `.bnk` is exactly 32 KB. Any other size is rejected, as per `globals.cpp:575`. */
export const SAMPLE_BANK_BYTES = 0x8000;

/** A bank always carries a 64-entry sample directory, empty slots included. */
export const SAMPLE_BANK_SLOTS = 0x40;

/** Bytes of header ahead of the directory, discarded (`globals.cpp:577`). */
const SAMPLE_BANK_HEADER = 12;

/** ARAM address the bank image is mapped at, so addresses rebase against it. */
const SAMPLE_BANK_ORIGIN = 0x8000;

/** Why a byte run is not a usable `.bnk`, or `null` if it is. */
export function validateSampleBank(bytes: Uint8Array): string | null {
	if (bytes.length !== SAMPLE_BANK_BYTES) {
		return $localize`:@@error.brr.bytes-a-sample-bank-must:error.brr.bytes-a-sample-bank-must ${bytes.length.toLocaleString()}:bytes: ${SAMPLE_BANK_BYTES.toLocaleString()}:expected:`;
	}

	return null;
}

/** Splits a `.bnk` sample bank into its slots — `addSampleBank`, globals.cpp:551. */
export function parseSampleBank(bytes: Uint8Array, names: (slot: number) => string): BrrSample[] {
	const problem = validateSampleBank(bytes);
	if (problem) {
		throw new BrrError(
			$localize`:@@error.brr.not-a-valid-sample-bank:error.brr.not-a-valid-sample-bank ${problem}:problem:`,
		);
	}

	// Every offset below — the directory *and* the addresses in it — is relative
	// to the image with its header removed, because AMK erases those 12 bytes
	// before reading anything.
	const image = bytes.subarray(SAMPLE_BANK_HEADER);

	const out: BrrSample[] = [];
	for (let slot = 0; slot < SAMPLE_BANK_SLOTS; slot++) {
		const name = names(slot);
		const start = word(image, slot * 4);
		// Deliberately computed before the rebase, exactly as `globals.cpp:584`
		// does, which makes it an offset from the sample's own start rather than
		// an address — the same thing `BrrSample.loopOffset` means.
		const loopOffset = (word(image, slot * 4 + 2) - start) & 0xffff;

		// A blank directory entry (`globals.cpp:587`). Real banks are rarely full.
		if (start === 0 && loopOffset === 0) {
			out.push(emptySample(name));
			continue;
		}

		let at = start - SAMPLE_BANK_ORIGIN;
		const from = at;
		// Walk block by block to the one whose header sets the end flag, keeping
		// it. A bank stores no length, so the flag is the only terminator; the
		// bounds check is ours, since a truncated or mis-addressed bank would
		// otherwise run off the image.
		while (at >= 0 && at + BRR_BLOCK_BYTES <= image.length) {
			const header = image[at];
			at += BRR_BLOCK_BYTES;
			if ((header & 1) === 1) {
				break;
			}
		}

		out.push(
			from >= 0 && at > from
				? { sampleName: name, data: image.subarray(from, at), loopOffset }
				: // An address outside the image is not recoverable, and an empty
					// slot is the one representation that cannot corrupt the directory.
					emptySample(name),
		);
	}

	return out;
}

/** Non-empty slots in a parsed bank, for display. */
export function usedBankSlots(slots: readonly BrrSample[]): number {
	return slots.reduce((count, slot) => (slot.data.length > 0 ? count + 1 : count), 0);
}

/** Clamp to signed 16 bits */
function clamp16(value: number): number {
	if (value > 0x7fff) {
		return 0x7fff;
	}

	if (value < -0x8000) {
		return -0x8000;
	}

	return value;
}

/**
 * Decodes a sample to PCM, one pass, ignoring the loop and end flags.
 * Returns 16-bit samples at the DSP's native 32000 Hz. Pitch is not applied —
 * this is the sample as stored, not as any instrument would play it.
 */
export function decodeBrr(sample: BrrSample): Int16Array {
	const blocks = blockCount(sample);
	const out = new Int16Array(blocks * BRR_BLOCK_SAMPLES);
	const data = sample.data;

	// The two most recent outputs, newest first.
	let previous1 = 0;
	let previous2 = 0;
	let at = 0;

	for (let block = 0; block < blocks; block++) {
		const base = block * BRR_BLOCK_BYTES;
		const header = data[base];
		const shift = header >> 4;
		// Left in place rather than shifted down to 0-3, so the comparisons below
		// read the same as the reference's.
		const filter = header & 0x0c;

		for (let index = 0; index < BRR_BLOCK_SAMPLES; index++) {
			const byte = data[base + 1 + (index >> 1)];
			// High nibble first, sign-extended to -8..+7.
			const raw = index & 1 ? byte & 0x0f : byte >> 4;
			let s = raw >= 8 ? raw - 16 : raw;

			s = (s << shift) >> 1;
			// Shifts of 13-15 are invalid; the hardware collapses them to -0x800
			// for a negative nibble and 0 otherwise.
			if (shift >= 0xd) {
				s = (s >> 25) << 11;
			}

			const p1 = previous1;
			const p2 = previous2 >> 1;

			if (filter >= 8) {
				s += p1;
				s -= p2;
				if (filter === 8) {
					// p1 * 0.953125 - p2 * 0.46875
					s += p2 >> 4;
					s += (p1 * -3) >> 6;
				} else {
					// p1 * 0.8984375 - p2 * 0.40625
					s += (p1 * -13) >> 7;
					s += (p2 * 3) >> 4;
				}
			} else if (filter) {
				// p1 * 0.46875
				s += p1 >> 1;
				s += -p1 >> 5;
			}

			const value = ((clamp16(s) * 2) << 16) >> 16;
			previous2 = previous1;
			previous1 = value;
			out[at++] = value;
		}
	}

	return out;
}

/** The frame a sample's loop starts at, or `null` where its last block does not set the loop flag. */
export function loopFrame(sample: BrrSample): number | null {
	const last = blockCount(sample) - 1;
	if (last < 0 || (sample.data[last * BRR_BLOCK_BYTES] & 0x02) === 0) {
		return null;
	}

	return (sample.loopOffset / BRR_BLOCK_BYTES) * BRR_BLOCK_SAMPLES;
}

/** Reduces PCM to a min/max envelope for drawing. Peaks are grouped in "buckets". */
export function peaks(pcm: Int16Array, buckets: number): Float32Array {
	const out = new Float32Array(buckets * 2);
	if (buckets <= 0) {
		return out;
	}

	if (pcm.length === 0) {
		return out;
	}

	const width = pcm.length / buckets;
	for (let bucket = 0; bucket < buckets; bucket++) {
		const start = Math.floor(bucket * width);
		// Always cover at least one sample, so a sample shorter than `buckets`
		// still draws something instead of collapsing to a flat line.
		const end = Math.max(Math.min(Math.floor((bucket + 1) * width), pcm.length), start + 1);

		let min = 0;
		let max = 0;
		for (let index = start; index < end && index < pcm.length; index++) {
			const value = pcm[index];
			if (value < min) {
				min = value;
			}

			if (value > max) {
				max = value;
			}
		}

		out[bucket * 2] = min / 0x8000;
		out[bucket * 2 + 1] = max / 0x8000;
	}

	return out;
}
