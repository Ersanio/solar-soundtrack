/**
 * Which sound program an SPC carries, how sure that is, and where its song table and command
 * tables are.
 *
 * The program is found by `signatures.ts`'s patterns, then held to AddmusicK 1.0.11 as the caller
 * hands it over (the bundled driver, which this package may not load): equal from the program's
 * start to the song table is `exact`, the same patterns over other bytes `patched`. A build that
 * only `likely` is one is named from its command length table, which grew as the tools added
 * commands.
 */

import { FIRST_VCMD } from "@amk/core/hardcoded-tables";
import { SIGNATURES, type SignatureId, findPattern, wordAt } from "./signatures";

export type SpcEngine = "addmusick" | "smw";

/**
 * `exact`: AddmusicK 1.0.11's code, byte for byte. `patched`: its patterns and its command lengths
 * over other code. `likely`: the family's patterns, with a length table of an older or changed
 * build. `none`: nothing of the family, which hands the SPC to the catch-all.
 */
export type SpcConfidence = "exact" | "patched" | "likely" | "none";

/** AddmusicK 1.0.11 as the caller holds it: the bundled driver's program and where it sits. */
export interface ReferenceDriver {
	/** The program as it is loaded into ARAM, from {@link programPos}. */
	program: Uint8Array;
	programPos: number;
	/** The song table, which is where the code stops and the songs begin. */
	songPointers: number;
}

export interface Recognition {
	engine: SpcEngine | null;
	confidence: SpcConfidence;
	/**
	 * The build, as far as the code says: `1.0.11`, or the oldest release the length table fits.
	 * Empty where nothing was recognised.
	 */
	version: string;
	/** Where the program's song table is: entry 1 at `songTable + 2`, as the driver indexes it. */
	songTable: number;
	/** Where the command length table is, `$DA` first; `-1` where it was not found. */
	lengthTable: number;
	/** The engine's own length for each command from `$DA` to `$FF`, read from its table. */
	lengths: number[];
	/** Which signatures matched, and where. */
	found: Partial<Record<SignatureId, number>>;
}

/** AddmusicK 1.0.11's `CommandLengthTable`, `$DA` to `$FF`, which the harness holds to `main.bin`. */
export const AMK_1011_LENGTHS: readonly number[] = [
	2, 2, 3, 4, 4, 1, 2, 3, 2, 3, 2, 3, 2, 2, 3, 4, 2, 4, 4, 3, 2, 4, 1, 4, 4, 3, 2, 9, 3, 4, 2, 3, 3, 3, 5, 1, 1, 0,
];

/** The SMW driver's own lengths, `$DA` to `$F2` (`Super Mario World.s`, `0fc2`). */
export const SMW_LENGTHS: readonly number[] = [
	2, 2, 3, 4, 4, 1, 2, 3, 2, 3, 2, 4, 1, 2, 3, 4, 2, 4, 4, 1, 2, 4, 1, 4, 4,
];

const COMMANDS = 0x100 - FIRST_VCMD;

function only(memory: Uint8Array, id: SignatureId, from = 0): number {
	const signature = SIGNATURES.find((each) => each.id === id);
	const found = signature ? findPattern(memory, signature.bytes, from) : [];
	return found.length === 1 ? found[0] : -1;
}

function sameBytes(a: Uint8Array, at: number, b: Uint8Array, from: number, length: number): boolean {
	for (let i = 0; i < length; i++) {
		if (a[at + i] !== b[from + i]) {
			return false;
		}
	}

	return true;
}

/**
 * The AddmusicK releases a length table fits. `$FD` (tremolo off) and `$FE` (pitch envelope off)
 * came with 1.0.9 (`changelog.html`, 1.0.9), and 1.0.9 to 1.0.11 share one table; before them the
 * table stops at `$FC`, remote code having been there since 1.0.
 */
function amkVersionOf(lengths: readonly number[]): string {
	if (lengths.every((length, i) => length === AMK_1011_LENGTHS[i])) {
		return "1.0.9-1.0.11";
	}

	return lengths[0xfd - FIRST_VCMD] === 1 && lengths[0xfe - FIRST_VCMD] === 1 ? "1.0.9+" : "1.0-1.0.8";
}

/** Recognises `aram`'s sound program. */
export function recogniseSpc(aram: Uint8Array, reference?: ReferenceDriver): Recognition {
	const found: Partial<Record<SignatureId, number>> = {};
	const none: Recognition = {
		engine: null,
		confidence: "none",
		version: "",
		songTable: -1,
		lengthTable: -1,
		lengths: [],
		found,
	};

	const fetch = only(aram, "amk-song-fetch");
	const dispatch = only(aram, "amk-dispatch");
	const boot = aram[0x400] === 0x20 ? findPattern(aram.subarray(0x400, 0x420), SIGNATURES[0].bytes) : [];
	if (fetch >= 0 && dispatch >= 0) {
		found["amk-song-fetch"] = fetch;
		found["amk-dispatch"] = dispatch;
		if (boot.length) {
			found["amk-boot"] = 0x400;
		}

		const songTable = wordAt(aram, fetch + 8) + 2;
		const lengthTable = (wordAt(aram, dispatch + 12) + FIRST_VCMD) & 0xffff;
		const lengths = Array.from({ length: COMMANDS }, (_, i) => aram[(lengthTable + i) & 0xffff]);
		const exact =
			songTable === reference?.songPointers &&
			sameBytes(aram, reference.programPos, reference.program, 0, reference.songPointers - reference.programPos);
		const sameLengths = lengths.every((length, i) => length === AMK_1011_LENGTHS[i]);
		return {
			engine: "addmusick",
			confidence: exact ? "exact" : sameLengths ? "patched" : "likely",
			version: exact ? "1.0.11" : amkVersionOf(lengths),
			songTable,
			lengthTable,
			lengths,
			found,
		};
	}

	const smwFetch = only(aram, "smw-song-fetch");
	const smwDispatch = only(aram, "smw-dispatch");
	if (smwFetch >= 0 && smwDispatch >= 0) {
		found["smw-song-fetch"] = smwFetch;
		found["smw-dispatch"] = smwDispatch;
		// `asl a` drops the command's top bit, so `$DA`'s entry is `$B4` bytes into the operand, and
		// the lengths follow the table's last entry. The table ends where its entries stop being code
		// addresses inside the program.
		const table = (wordAt(aram, smwDispatch + 5) + ((FIRST_VCMD * 2) & 0xff)) & 0xffff;
		let count = 0;
		while (count < COMMANDS) {
			const entry = wordAt(aram, table + count * 2);
			if (entry !== 0 && (entry < 0x0400 || entry >= 0x2000)) {
				break;
			}

			count++;
		}

		const lengthTable = table + count * 2;
		const lengths = Array.from({ length: count }, (_, i) => aram[(lengthTable + i) & 0xffff]);
		const vanilla = count === SMW_LENGTHS.length && lengths.every((length, i) => length === SMW_LENGTHS[i]);
		return {
			engine: "smw",
			confidence: vanilla ? "exact" : "likely",
			version: vanilla ? "SMW" : "AddMusic",
			songTable: wordAt(aram, smwFetch + 8) + 2,
			lengthTable,
			lengths,
			found,
		};
	}

	return none;
}
