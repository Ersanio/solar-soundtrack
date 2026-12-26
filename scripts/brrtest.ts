/**
 * Checks the BRR container handling and the decoder.
 *
 * The decoder has no reference implementation in the vendored sources —
 * AddmusicK treats `.brr` files as opaque blobs — so it is pinned two ways:
 *
 *   - **Exactly**, for filter 0 and for the invalid shifts. With no filter the
 *     output is a closed form of the nibble, the shift and the clamp, so every
 *     one of those paths can be asserted to the sample.
 *   - **Against the published ratios**, for filters 1-3. The documented
 *     coefficients (15/16, 61/32 and -15/16, 115/64 and -13/16) are recomputed
 *     in floating point and compared with a tolerance of a few LSB. That is
 *     tight enough to catch a wrong coefficient — a mistyped filter is wrong by
 *     percent, not by one bit — while allowing the integer rounding the
 *     hardware actually does.
 *
 * What this does not prove is the absolute sign convention against real
 * hardware; `audiotest` covers that end of it by rendering real songs through
 * the emulator and hearing them come out non-silent.
 *
 *   npm run brrtest
 */

// First, so every module after it finds $localize and the English.
import "./localize";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
	BRR_BLOCK_BYTES,
	BRR_BLOCK_SAMPLES,
	blockCount,
	decodeBrr,
	loopFrame,
	parseBrr,
	peaks,
	validateBrr,
	validateName,
	SAMPLE_BANK_BYTES,
	SAMPLE_BANK_SLOTS,
	parseSampleBank,
	usedBankSlots,
	validateSampleBank,
} from "@amk/spc/brr";
import { brrDataBytes, encodeBrr, encodeBrrWithHeadroom } from "@amk/spc/brr-encode";
import { oldestWeights } from "@amk/spc/gauss";
import { instantiate } from "@amk/spc/wasm-host";
import { BANK_SLOT_COUNT, bankSlotName } from "@amk/core/hardcoded-tables";

import { CHIP_WASM, SPC_ASSETS, check, section, summarise } from "./harness";

/** Builds a one-block `.brr` file, loop header included. */
function block(shift: number, filter: number, nibbles: number[], flags = 0): Uint8Array {
	const raw = new Uint8Array(2 + BRR_BLOCK_BYTES);
	raw[0] = 0;
	raw[1] = 0;
	raw[2] = (shift << 4) | (filter << 2) | flags;
	for (let index = 0; index < BRR_BLOCK_SAMPLES; index += 2) {
		raw[3 + (index >> 1)] = ((nibbles[index] & 0x0f) << 4) | (nibbles[index + 1] & 0x0f);
	}

	return raw;
}

const clamp16 = (v: number): number => (v > 0x7fff ? 0x7fff : v < -0x8000 ? -0x8000 : v);
const wrap16 = (v: number): number => (v << 16) >> 16;

/** Bytes of `.bnk` header that AddmusicK discards before reading anything. */
const BANK_HEADER = 12;

/**
 * Builds a `.bnk` sample bank.
 *
 * `slots` gives the blocks for each populated slot, keyed by index; anything
 * omitted stays a blank directory entry. Sample data is laid out after the
 * directory and addressed in the ARAM $8000 space the real format uses.
 */
function bankFixture(slots: Record<number, Uint8Array>, loops: Record<number, number> = {}): Uint8Array {
	const raw = new Uint8Array(SAMPLE_BANK_BYTES);
	const image = raw.subarray(BANK_HEADER);

	// Directory first, then data — 4 bytes per slot.
	let at = SAMPLE_BANK_SLOTS * 4;
	for (const [key, data] of Object.entries(slots)) {
		const slot = Number(key);
		const start = at + 0x8000;
		const loop = start + (loops[slot] ?? 0);
		image[slot * 4] = start & 0xff;
		image[slot * 4 + 1] = (start >> 8) & 0xff;
		image[slot * 4 + 2] = loop & 0xff;
		image[slot * 4 + 3] = (loop >> 8) & 0xff;
		image.set(data, at);
		at += data.length;
	}

	return raw;
}

/** One BRR block, without the `.brr` file's 2-byte loop header. */
function bareBlock(shift: number, filter: number, nibbles: number[], end = false): Uint8Array {
	return block(shift, filter, nibbles, end ? 1 : 0).subarray(2);
}

// ---------------------------------------------------------------------------

section("the container is validated before it is trusted");
{
	check("an empty file is rejected", validateBrr(new Uint8Array(0)) !== null);
	check("a file too short for one block is rejected", validateBrr(new Uint8Array(8)) !== null);
	check("a length that is not 2 + 9n is rejected", validateBrr(new Uint8Array(2 + 9 + 3)) !== null);
	check("a valid one-block file passes", validateBrr(block(0, 0, new Array<number>(16).fill(0))) === null);

	const pastEnd = block(0, 0, new Array<number>(16).fill(0), 0x03);
	pastEnd[0] = 0xff;
	check("a looping sample's loop point past the end is rejected", validateBrr(pastEnd) !== null);

	const misaligned = new Uint8Array(2 + BRR_BLOCK_BYTES * 2);
	misaligned[0] = 4; // not a multiple of 9
	misaligned[2 + BRR_BLOCK_BYTES] = 0x03;
	check("a looping sample's loop point off the block grid is rejected", validateBrr(misaligned) !== null);

	const oneShot = block(0, 0, new Array<number>(16).fill(0), 0x01);
	oneShot[0] = 0xff;
	oneShot[1] = 0xff;
	check(
		"a one-shot's loop point past the end is accepted",
		validateBrr(oneShot) === null,
		String(validateBrr(oneShot)),
	);
	const oneShotParsed = parseBrr("t.brr", oneShot);
	check("a one-shot keeps its loop header as read", oneShotParsed.loopOffset === 0xffff, `${oneShotParsed.loopOffset}`);
	check("and does not loop", loopFrame(oneShotParsed) === null);

	const oneShotMisaligned = new Uint8Array(2 + BRR_BLOCK_BYTES * 2);
	oneShotMisaligned[0] = 4;
	oneShotMisaligned[2 + BRR_BLOCK_BYTES] = 0x01;
	check("a one-shot's loop point off the block grid is accepted", validateBrr(oneShotMisaligned) === null);

	const parsed = parseBrr("t.brr", block(0, 0, new Array<number>(16).fill(0)));
	check("parseBrr strips the 2-byte header", parsed.data.length === BRR_BLOCK_BYTES, `${parsed.data.length}`);
	check("parseBrr reads the loop offset", parsed.loopOffset === 0);
}

section("names that MML could not survive are rejected");
{
	check("a '#' is rejected", validateName("kick#1.brr") !== null);
	check("a ';' is rejected", validateName("kick;1.brr") !== null);
	check("a '\"' is rejected", validateName('kick".brr') !== null);
	check("an empty name is rejected", validateName("   ") !== null);
	check("a stock name with '@' and spaces is fine", validateName("00 SMW @0.brr") === null);
	check("a path-prefixed name is fine", validateName("drums/kick.brr") === null);
}

section("filter 0 decodes to a closed form");
{
	// Every nibble value, so sign extension is covered at both ends.
	const nibbles = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
	for (const shift of [0, 1, 4, 8, 12]) {
		const pcm = decodeBrr(parseBrr("t.brr", block(shift, 0, nibbles)));
		let ok = true;
		let detail = "";
		for (let index = 0; index < BRR_BLOCK_SAMPLES; index++) {
			const raw = nibbles[index];
			const signed = raw >= 8 ? raw - 16 : raw;
			const expected = wrap16(clamp16((signed << shift) >> 1) * 2);
			if (pcm[index] !== expected) {
				ok = false;
				detail = `nibble ${signed} at shift ${shift}: got ${pcm[index]}, expected ${expected}`;
				break;
			}
		}

		check(`shift ${shift} matches (nibble << shift) >> 1, doubled`, ok, detail);
	}
}

section("the invalid shifts collapse the way the hardware does");
{
	for (const shift of [13, 14, 15]) {
		const pcm = decodeBrr(parseBrr("t.brr", block(shift, 0, [0, 1, 7, 8, 9, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])));
		// Non-negative nibbles give 0; negative ones give -2048, doubled to -4096.
		const ok = pcm[0] === 0 && pcm[1] === 0 && pcm[2] === 0 && pcm[3] === -4096 && pcm[4] === -4096 && pcm[5] === -4096;
		check(`shift ${shift} yields 0 or -4096, never overflow`, ok, `[${pcm.slice(0, 6).join(", ")}]`);
	}
}

section("filters 1-3 match their published coefficients");
{
	// Ratios are halved because the decoder carries its history doubled.
	const ratios: Record<number, [number, number]> = {
		1: [15 / 32, 0],
		2: [61 / 64, -15 / 32],
		3: [115 / 128, -13 / 32],
	};

	// A ramp that swings both ways, so the history is never trivially zero.
	const nibbles = [7, 6, 4, 1, 15, 13, 10, 8, 9, 11, 14, 2, 5, 7, 3, 0];
	const TOLERANCE = 4; // in the doubled domain, i.e. two LSB of the real sample

	for (const filter of [1, 2, 3] as const) {
		const shift = 8;
		const pcm = decodeBrr(parseBrr("t.brr", block(shift, filter, nibbles)));
		const [r1, r2] = ratios[filter];

		let worst = 0;
		let at = -1;
		let p1 = 0;
		let p2 = 0;
		for (let index = 0; index < BRR_BLOCK_SAMPLES; index++) {
			const raw = nibbles[index];
			const signed = raw >= 8 ? raw - 16 : raw;
			const reference = wrap16(clamp16(Math.round(((signed << shift) >> 1) + p1 * r1 + p2 * r2)) * 2);
			const delta = Math.abs(pcm[index] - reference);
			if (delta > worst) {
				worst = delta;
				at = index;
			}

			p2 = p1;
			p1 = pcm[index];
		}

		check(
			`filter ${filter} tracks ${filter === 1 ? "15/16" : filter === 2 ? "61/32, -15/16" : "115/64, -13/16"} within ${TOLERANCE}`,
			worst <= TOLERANCE,
			`worst deviation ${worst} at sample ${at}`,
		);
	}

	// A filter is only worth checking if the test could tell them apart at all.
	const a = decodeBrr(parseBrr("t.brr", block(8, 1, nibbles)));
	const b = decodeBrr(parseBrr("t.brr", block(8, 2, nibbles)));
	const c = decodeBrr(parseBrr("t.brr", block(8, 3, nibbles)));
	check("the three filters produce different output", !a.every((v, i) => v === b[i]) && !b.every((v, i) => v === c[i]));
}

section("it follows the documented rules, worked out by hand");
{
	// The rules are fullsnes' "SNES APU DSP BRR
	// Samples" and Anomie's "BRR DECODING".
	const rawBlock = (header: number, ...nibbles: number[]): number[] => {
		const all = [...nibbles, ...new Array<number>(16 - nibbles.length).fill(0)];
		return [header, ...Array.from({ length: 8 }, (_, i) => ((all[i * 2] & 15) << 4) | (all[i * 2 + 1] & 15))];
	};

	const decoded = (...blocks: number[][]): Int16Array =>
		decodeBrr(parseBrr("t.brr", Uint8Array.from([0, 0, ...blocks.flat()])));
	const opens = (name: string, heard: Int16Array, want: number[]): void =>
		check(
			name,
			want.every((value, i) => heard[i] === value),
			`${heard.slice(0, want.length).join(",")}`,
		);

	opens(
		"filter 0: (value << shift) >> 1, given back at twice that",
		decoded(rawBlock(0xc0, 7, -8, 1, -1)),
		[28672, -32768, 4096, -4096, 0],
	);
	opens("shift 0 drops the lowest bit", decoded(rawBlock(0x00, 1, 2, 3, -1)), [0, 2, 2, -2]);
	for (const shift of [13, 14, 15]) {
		opens(
			`shift ${shift}: 0, or -2048 for every negative value`,
			decoded(rawBlock(shift << 4, 7, -1, -8, 0)),
			[0, -4096, -4096, 0],
		);
	}

	// 1024; 1024 - 64 = 960; 960 - 60 = 900; 900 + (-900 >> 4 = -57) = 843.
	opens("filter 1: 15/16 of the one before", decoded(rawBlock(0xa4, 2)), [2048, 1920, 1800, 1686]);
	// 1024; 2048 - 96 = 1952; 3904 + (-5856 >> 5 = -183) - 1024 + 64 = 2761.
	opens("filter 2: 61/32 of it less 15/16 of the one before that", decoded(rawBlock(0xa8, 2)), [2048, 3904, 5522]);
	// 1024; 2048 - 208 = 1840; 3680 + (-23920 >> 6 = -374) - 1024 + 192 = 2474.
	opens("filter 3: 115/64 less 13/16", decoded(rawBlock(0xac, 2)), [2048, 3680, 4948]);
	const loud = decoded(rawBlock(0xc0, ...new Array<number>(16).fill(7)), rawBlock(0xc4, 7, 7, 7));
	check(
		"a sum past sixteen bits is cut and loses its highest bit, so it changes its sign",
		loud[16] === (((14336 + 14336 - 896) << 17) >> 17) * 2 && loud[16] < 0,
		`${loud[16]}`,
	);
}

section("it decodes what the emulated chip decodes");
{
	// The chip itself, played at the sample's own rate. Its interpolation at that rate is three fixed weights,
	// so what it plays is worked out from the decoded samples and held to its own voice.
	const chip = instantiate(new WebAssembly.Module(readFileSync(CHIP_WASM)));
	/** The voice's output under a full envelope, frame by frame, with `data` in ARAM looping whole. */
	const played = (data: Uint8Array, frames: number): number[] => {
		const spc = new Uint8Array(0x10200);
		const aram = spc.subarray(0x100, 0x10100);
		const dsp = spc.subarray(0x10100, 0x10180);
		aram.set([0x00, 0x21, 0x00, 0x21], 0x2000);
		aram.set(data, 0x2100);
		// `bra` to itself: the chip plays on what the registers hold.
		aram.set([0x2f, 0xfe], 0x0200);
		dsp.set([0x7f, 0x7f, 0x00, 0x10, 0x00, 0x00, 0x00, 0x7f], 0);
		dsp[0x0c] = dsp[0x1c] = 0x7f;
		dsp[0x4c] = 1;
		dsp[0x5d] = 0x20;
		dsp[0x6c] = 0x20;
		[spc[0x25], spc[0x26], spc[0x2b]] = [0x00, 0x02, 0xef];
		chip.loadSpc(spc);
		return Array.from({ length: frames }, () => {
			chip.renderView(1);
			return chip.voice(0).output;
		});
	};

	let seed = 0x1337;
	const next = (): number => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed >>> 16;
	};

	const [a, b, c] = oldestWeights(0);
	const wrap = (value: number): number => (value << 16) >> 16;
	let apart = "";
	for (let trial = 0; trial < 64 && apart === ""; trial++) {
		const data = new Uint8Array(BRR_BLOCK_BYTES * 6);
		for (let k = 0; k < 6; k++) {
			// Every shift and every filter comes up; the first block has no history to predict from.
			const [shift, filter] = [(trial + k) % 13, k === 0 ? 0 : (trial + k) % 4];
			data.set([(shift << 4) | (filter << 2), ...Array.from({ length: 8 }, () => next() & 0xff)], k * BRR_BLOCK_BYTES);
		}

		data[5 * BRR_BLOCK_BYTES] |= 0x03;
		const pcm = decodeBrr({ sampleName: "", data, loopOffset: 0 });
		// Samples in the chip's fifteen bits, the envelope ahead of them at $7F0 of $800.
		const want = Array.from({ length: 80 }, (_, i) => {
			const [x, y, z] = [pcm[i], pcm[i + 1], pcm[i + 2]];
			const sum = wrap(((a * x) >> 11) + ((b * y) >> 11) + ((c * z) >> 11)) & ~1;
			return ((sum * 0x7f0) >> 11) & ~1;
		});
		const heard = played(data, 120);
		const fits = heard.some(
			(_, at) => at + 80 <= heard.length && want.every((value, i) => Math.abs(heard[at + i] - value) <= 2),
		);
		if (!fits) {
			apart = `trial ${trial}: ${want.slice(0, 8).join(",")} is nowhere in ${heard.slice(0, 24).join(",")}`;
		}
	}

	check("64 random samples of six blocks, every shift and filter among them", apart === "", apart);

	// The chip keeps fifteen bits of a sample, so what is given back is always even, which the encoder
	// relies on where it halves its history.
	let allEven = true;
	for (let shift = 0; shift < 16 && allEven; shift++) {
		for (let filter = 0; filter < 4 && allEven; filter++) {
			const raw = new Uint8Array(2 + BRR_BLOCK_BYTES);
			raw[2] = (shift << 4) | (filter << 2);
			for (let k = 1; k < BRR_BLOCK_BYTES; k++) {
				raw[2 + k] = next() & 0xff;
			}

			for (const value of decodeBrr(parseBrr("t.brr", raw))) {
				if (value % 2 !== 0) {
					allEven = false;
				}
			}
		}
	}

	check("every decoded sample is even", allEven);
}

section("the twenty bundled samples decode");
{
	const manifest = JSON.parse(readFileSync(join(SPC_ASSETS, "driver", "manifest.json"), "utf8")) as {
		sampleGroups: Record<string, string[]>;
		optimizedSamples: string;
	};
	const names = manifest.sampleGroups["default"];
	check("the default group has 20 names", names.length === 20, `${names.length}`);
	check(
		"the optimized group names the same twenty, in order",
		JSON.stringify(manifest.sampleGroups["optimized"]) === JSON.stringify(names),
	);

	let allValid = true;
	let allSized = true;
	let allAudible = true;
	let quiet = "";
	const files = [
		...names.map((name) => join(SPC_ASSETS, "driver", "samples", name)),
		...names.map((name) => join(SPC_ASSETS, "driver", manifest.optimizedSamples, name)),
	];
	for (const name of files) {
		const raw = new Uint8Array(readFileSync(name));
		if (validateBrr(raw) !== null) {
			allValid = false;
			quiet = `${name}: ${validateBrr(raw)}`;
			break;
		}

		const sample = parseBrr(name, raw);
		const pcm = decodeBrr(sample);
		if (pcm.length !== blockCount(sample) * BRR_BLOCK_SAMPLES) {
			allSized = false;
		}

		let peak = 0;
		for (const value of pcm) {
			peak = Math.max(peak, Math.abs(value));
		}

		if (peak === 0) {
			allAudible = false;
			quiet = name;
		}
	}

	check("every bundled sample passes validation", allValid, quiet);
	check("decoded length is blocks x 16 for all of them", allSized);
	check("none of them decode to pure silence", allAudible, quiet);
}

section("peaks reduces without lying");
{
	const sample = parseBrr("t.brr", block(10, 0, [7, 8, 7, 8, 7, 8, 7, 8, 7, 8, 7, 8, 7, 8, 7, 8]));
	const pcm = decodeBrr(sample);

	const envelope = peaks(pcm, 8);
	check("it returns two values per bucket", envelope.length === 16, `${envelope.length}`);

	let inRange = true;
	let ordered = true;
	for (let bucket = 0; bucket < 8; bucket++) {
		const min = envelope[bucket * 2];
		const max = envelope[bucket * 2 + 1];
		if (min < -1 || max > 1) {
			inRange = false;
		}

		if (min > max) {
			ordered = false;
		}
	}

	check("every value is within -1..1", inRange);
	check("min never exceeds max", ordered);

	// More buckets than samples must still draw something.
	const wide = peaks(pcm, 64);
	let anyNonZero = false;
	for (const value of wide) {
		if (value !== 0) {
			anyNonZero = true;
		}
	}

	check("more buckets than samples still produces signal", anyNonZero);

	check(
		"no samples gives no geometry",
		peaks(new Int16Array(0), 8).every((v) => v === 0),
	);
	check("zero buckets is handled", peaks(pcm, 0).length === 0);
}

section("sample banks split into their slots");
{
	const names = (bank: string) => (slot: number) => bankSlotName(bank, slot);
	const ramp = [7, 6, 4, 1, 15, 13, 10, 8, 9, 11, 14, 2, 5, 7, 3, 0];

	check(
		"the two slot counts agree",
		BANK_SLOT_COUNT === SAMPLE_BANK_SLOTS,
		`${BANK_SLOT_COUNT} vs ${SAMPLE_BANK_SLOTS}`,
	);

	check("a bank must be exactly 32 KB", validateSampleBank(new Uint8Array(0x4000)) !== null);
	check("32 KB passes", validateSampleBank(new Uint8Array(SAMPLE_BANK_BYTES)) === null);
	check("one byte short is rejected", validateSampleBank(new Uint8Array(SAMPLE_BANK_BYTES - 1)) !== null);

	{
		// A single-block sample in slot 0, everything else blank.
		const bank = bankFixture({ 0: bareBlock(8, 0, ramp, true) });
		const slots = parseSampleBank(bank, names("t.bnk"));

		check("it always yields 64 slots", slots.length === SAMPLE_BANK_SLOTS, `${slots.length}`);
		check("slot names follow the convention", slots[0].sampleName === "t.bnk:00", slots[0].sampleName);
		check("slot 63 is named 3F", slots[63].sampleName === "t.bnk:3F", slots[63].sampleName);
		check("a blank directory entry is an empty slot", slots[1].data.length === 0);
		check("blank slots are still named", slots[1].sampleName === "t.bnk:01", slots[1].sampleName);
		check("the populated slot holds one block", slots[0].data.length === BRR_BLOCK_BYTES, `${slots[0].data.length}`);
		check("used-slot count ignores the blanks", usedBankSlots(slots) === 1, `${usedBankSlots(slots)}`);
	}

	{
		// Three blocks, only the last flagged END: the walk must take all three.
		const three = new Uint8Array(BRR_BLOCK_BYTES * 3);
		three.set(bareBlock(8, 0, ramp), 0);
		three.set(bareBlock(8, 0, ramp), BRR_BLOCK_BYTES);
		three.set(bareBlock(8, 0, ramp, true), BRR_BLOCK_BYTES * 2);

		const slots = parseSampleBank(bankFixture({ 5: three }), names("t.bnk"));
		check(
			"the walk runs to the END flag, inclusive",
			slots[5].data.length === BRR_BLOCK_BYTES * 3,
			`${slots[5].data.length}`,
		);
		check("and stops there", blockCount(slots[5]) === 3, `${blockCount(slots[5])}`);
	}

	{
		// The directory stores an address; loopOffset must come out relative.
		const two = new Uint8Array(BRR_BLOCK_BYTES * 2);
		two.set(bareBlock(8, 0, ramp), 0);
		two.set(bareBlock(8, 0, ramp, true), BRR_BLOCK_BYTES);

		const slots = parseSampleBank(bankFixture({ 2: two }, { 2: BRR_BLOCK_BYTES }), names("t.bnk"));
		check(
			"loopOffset is the loop address minus the start",
			slots[2].loopOffset === BRR_BLOCK_BYTES,
			`${slots[2].loopOffset}`,
		);
	}

	{
		// A slot must decode to exactly what the same blocks would as a `.brr`.
		const data = bareBlock(9, 2, ramp, true);
		const slots = parseSampleBank(bankFixture({ 0: data }), names("t.bnk"));
		const fromBank = decodeBrr(slots[0]);

		const standalone = new Uint8Array(2 + data.length);
		standalone.set(data, 2);
		const fromFile = decodeBrr(parseBrr("t.brr", standalone));

		check(
			"a slot decodes like the equivalent .brr",
			fromBank.length === fromFile.length && fromBank.every((value, index) => value === fromFile[index]),
			`${fromBank.length} vs ${fromFile.length} samples`,
		);
	}

	{
		// A directory entry pointing outside the image cannot be followed, and
		// must not be allowed to read past the buffer or shift the slot list.
		const bank = bankFixture({});
		const image = bank.subarray(BANK_HEADER);
		image[0] = 0x00; // start $0000 — below the $8000 origin
		image[1] = 0x00;
		image[2] = 0x10; // a non-zero loop, so it is not read as a blank entry
		image[3] = 0x00;

		const slots = parseSampleBank(bank, names("t.bnk"));
		check(
			"an out-of-range address yields an empty slot, not a crash",
			slots.length === SAMPLE_BANK_SLOTS && slots[0].data.length === 0,
			`${slots.length} slots, slot 0 has ${slots[0].data.length} bytes`,
		);
	}

	check(
		"a wrong-sized bank throws rather than guessing",
		(() => {
			try {
				parseSampleBank(new Uint8Array(16), names("t.bnk"));
				return false;
			} catch {
				return true;
			}
		})(),
	);
}

section("the encoder decodes back to what it was given");
{
	/** Signal-to-noise of `decoded` against `source`, in dB, over the first `frames`. */
	const snr = (source: Int16Array, decoded: Int16Array, frames: number): number => {
		let signal = 0;
		let noise = 0;
		for (let i = 0; i < frames; i++) {
			signal += source[i] * source[i];
			noise += (source[i] - decoded[i]) ** 2;
		}

		return 10 * Math.log10(signal / Math.max(1, noise));
	};

	const sine = new Int16Array(1000).map((_, i) => Math.round(12000 * Math.sin((2 * Math.PI * i) / 37)));
	const oneShot = encodeBrr(sine, null);
	check("a one-shot encoding is a valid .brr", validateBrr(oneShot) === null, String(validateBrr(oneShot)));
	const parsed = parseBrr("sine.brr", oneShot);
	const decoded = decodeBrr(parsed);
	const sineSnr = snr(sine, decoded, sine.length);
	check("a sine decodes within 30 dB of itself", sineSnr > 30, `${sineSnr.toFixed(1)} dB`);
	check(
		"a one-shot is whole blocks and a silent end block, the last one flagged end and not loop",
		parsed.data.length === brrDataBytes(sine.length, false) &&
			(parsed.data[parsed.data.length - BRR_BLOCK_BYTES] & 0x03) === 0x01 &&
			parsed.data.slice(-BRR_BLOCK_BYTES).every((byte, i) => (i === 0 ? byte === 0x01 : byte === 0)),
		`${parsed.data.length} bytes`,
	);
	check(
		"only the end block of a one-shot carries a flag",
		Array.from({ length: blockCount(parsed) - 1 }, (_, b) => parsed.data[b * BRR_BLOCK_BYTES] & 0x03).every(
			(flags) => flags === 0,
		),
	);

	let state = 7;
	const noise = new Int16Array(512).map(() => {
		state = (state * 1103515245 + 12345) >>> 0;
		return ((state >>> 16) & 0xffff) - 0x8000;
	});
	const noiseSnr = snr(noise, decodeBrr(parseBrr("noise.brr", encodeBrr(noise, null))), noise.length);
	check("full-scale noise still decodes within 10 dB", noiseSnr > 10, `${noiseSnr.toFixed(1)} dB`);

	const looped = parseBrr("loop.brr", encodeBrr(sine.subarray(0, 992), 320));
	const lastHeader = looped.data[looped.data.length - BRR_BLOCK_BYTES];
	check(
		"a looped sample has no extra block, flags its last block loop and end, and points at its loop block",
		looped.data.length === brrDataBytes(992, true) &&
			(lastHeader & 0x03) === 0x03 &&
			looped.loopOffset === (320 / BRR_BLOCK_SAMPLES) * BRR_BLOCK_BYTES,
		`${looped.data.length} bytes, header ${lastHeader}, loop ${looped.loopOffset}`,
	);
	check(
		"the first block and the loop block take filter 0, so neither depends on what came before",
		(looped.data[0] & 0x0c) === 0 && (looped.data[looped.loopOffset] & 0x0c) === 0,
	);
	check(
		"a loop start inside a block is refused",
		(() => {
			try {
				encodeBrr(sine, 17);
				return false;
			} catch {
				return true;
			}
		})(),
	);
}

section("the encoder leaves the interpolator headroom");
{
	// The three places at which the oldest samples' weights sum past 2048, and there are no others.
	const WEIGHTS = Array.from({ length: 256 }, (_, place) => oldestWeights(place)).filter(
		([a, b, c]) => a + b + c > 2048,
	);
	check("three places can wrap", WEIGHTS.length === 3, `${WEIGHTS.length}`);
	const wraps = (decoded: Int16Array): boolean =>
		decoded.some((_, i) =>
			i + 2 < decoded.length
				? WEIGHTS.some(([a, b, c]) => {
						const sum = ((a * decoded[i]) >> 11) + ((b * decoded[i + 1]) >> 11) + ((c * decoded[i + 2]) >> 11);
						return sum > 0x7fff || sum < -0x8000;
					})
				: false,
		);
	const square = new Int16Array(512).map((_, i) => ((i >> 5) & 1 ? -32768 : 32767));
	check(
		"a full-scale square wraps the interpolator as encoded plainly",
		wraps(decodeBrr(parseBrr("square.brr", encodeBrr(square, 0)))),
	);
	const safe = encodeBrrWithHeadroom(square, 0);
	check("so it is lowered", safe.level < 1 && safe.level >= 0.9, String(safe.level));
	check("and then nothing wraps", !wraps(decodeBrr(parseBrr("square.brr", safe.bytes))));
	const quiet = new Int16Array(512).map((_, i) => Math.round(12000 * Math.sin((2 * Math.PI * i) / 37)));
	const kept = encodeBrrWithHeadroom(quiet, null);
	check(
		"a sample with room is encoded as it is",
		kept.level === 1 && kept.bytes.every((b, i) => b === encodeBrr(quiet, null)[i]),
	);
}

summarise();
