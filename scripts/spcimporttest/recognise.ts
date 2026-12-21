/** `spcimporttest`: which sound program an SPC carries — AddmusicK 1.0.11 exactly, patched, an older build, SMW's own driver or nothing — and AddmusicK's command lengths held to the bundled `main.bin`. */

import { FIRST_VCMD, HEX_LENGTHS } from "@amk/core/hardcoded-tables";
import { readSpcFile } from "@amk/import/spc/file";
import { commandLength } from "@amk/import/spc/nspc-song";
import { AMK_1011_LENGTHS, SMW_LENGTHS, recogniseSpc } from "@amk/import/spc/recognise";
import { SIGNATURES } from "@amk/import/spc/signatures";
import { check, info, section } from "../harness";
import { REFERENCE, build, driver, random } from "./support";

const { programPos, songPointers } = driver.manifest;
const aram = readSpcFile(build("#amk 4\n#0 @0 o4 c4 d4 e4\n").spc).aram;
const recognised = recogniseSpc(aram, REFERENCE);

section("recognise: a Solar-built SPC is AddmusicK 1.0.11");
{
	check("engine addmusick", recognised.engine === "addmusick", String(recognised.engine));
	check("exact", recognised.confidence === "exact", recognised.confidence);
	check("version 1.0.11", recognised.version === "1.0.11", recognised.version);
	check(
		"the song table is the driver's SongPointers",
		recognised.songTable === songPointers,
		`${recognised.songTable.toString(16)} vs ${songPointers.toString(16)}`,
	);
	check("the boot code at $0400 is found", recognised.found["amk-boot"] === 0x400);
	check(
		"the song fetch and the dispatch are inside the program",
		[recognised.found["amk-song-fetch"], recognised.found["amk-dispatch"]].every(
			(at) => at !== undefined && at >= programPos && at < songPointers,
		),
	);
	info(`  CommandLengthTable at $${recognised.lengthTable.toString(16)}`);
	check(
		"the length table is inside the program",
		recognised.lengthTable >= programPos && recognised.lengthTable + 38 <= songPointers,
	);
	const fromBin = Array.from(
		driver.programData.subarray(recognised.lengthTable - programPos, recognised.lengthTable - programPos + 38),
	);
	check(
		"AMK_1011_LENGTHS is main.bin's CommandLengthTable, $DA to $FF",
		AMK_1011_LENGTHS.length === 38 && fromBin.every((length, i) => length === AMK_1011_LENGTHS[i]),
		fromBin.join(","),
	);
	check(
		"and the recognition read the same table",
		recognised.lengths.every((length, i) => length === AMK_1011_LENGTHS[i]),
	);
	const recognisedWithout = recogniseSpc(aram);
	check(
		"without the reference it is patched, named from its lengths",
		recognisedWithout.confidence === "patched" && recognisedWithout.version === "1.0.9-1.0.11",
		`${recognisedWithout.confidence} ${recognisedWithout.version}`,
	);
}

section("recognise: the driver's lengths against the compiler's");
{
	// The driver's table reads ahead three bytes of `$E5`'s four, and `$FB`'s own count says how long
	// it is; `$FF` is past the commands the compiler writes.
	const differing = HEX_LENGTHS.flatMap((length, i) => (length === AMK_1011_LENGTHS[i] ? [] : [FIRST_VCMD + i]));
	check(
		"HEX_LENGTHS and the driver's table differ at $E5 and $FB only",
		differing.length === 2 && differing[0] === 0xe5 && differing[1] === 0xfb,
		differing.map((c) => c.toString(16)).join(","),
	);
	check("$E5 is 3 in the driver, 4 in HEX_LENGTHS", AMK_1011_LENGTHS[0xe5 - FIRST_VCMD] === 3);
	check("$FF is 0 in the driver's table", AMK_1011_LENGTHS[0xff - FIRST_VCMD] === 0);

	const memory = new Uint8Array(0x10000);
	const lengthAt = (bytes: number[]): { length: number; known: boolean } => {
		memory.fill(0);
		memory.set(bytes, 0x100);
		return commandLength(memory, 0x100, AMK_1011_LENGTHS);
	};

	const e5 = lengthAt([0xe5, 0x10, 0x20, 0x30]);
	check("the decoder reads $E5 as its four bytes", e5.length === 4 && e5.known, JSON.stringify(e5));
	check("$FB with a count reads its notes", lengthAt([0xfb, 0x02, 0x04, 0x04, 0x07]).length === 5);
	check("$FB trill reads four", lengthAt([0xfb, 0x80, 0x02, 0x01]).length === 4);
	check("$FA $FE reads to the first byte under $80", lengthAt([0xfa, 0xfe, 0x81, 0x82, 0x03]).length === 5);
	let agree = true;
	for (let command = FIRST_VCMD; command <= 0xfe; command++) {
		if (command === 0xfb || command === 0xfa) {
			continue;
		}

		const { length, known } = lengthAt([command, 1, 2, 3, 4, 5, 6, 7, 8]);
		agree &&= known && length === HEX_LENGTHS[command - FIRST_VCMD];
	}

	check("every other 1.0.11 command is the compiler's length, and known", agree);
	const changed = [...AMK_1011_LENGTHS];
	changed[0xe1 - FIRST_VCMD] = 5;
	memory.fill(0);
	memory.set([0xe1, 1, 2, 3, 4], 0x100);
	const own = commandLength(memory, 0x100, changed);
	check("a length the engine changed is its own, and unknown", own.length === 5 && !own.known, JSON.stringify(own));
}

/** The program's code, past the signatures and the length table, where a changed byte changes nothing found. */
function untouchedCodeByte(): number {
	const covered = new Set<number>();
	for (const signature of SIGNATURES) {
		const at = recognised.found[signature.id];
		if (at !== undefined) {
			for (let i = 0; i < signature.bytes.length; i++) {
				covered.add(at + i);
			}
		}
	}

	for (let i = 0; i < 38; i++) {
		covered.add(recognised.lengthTable + i);
	}

	let at = programPos + 0x200;
	while (covered.has(at)) {
		at++;
	}

	return at;
}

section("recognise: patched and older builds");
{
	const patched = aram.slice();
	const at = untouchedCodeByte();
	patched[at] ^= 0xff;
	const result = recogniseSpc(patched, REFERENCE);
	check(
		"a byte of code changed is patched",
		result.engine === "addmusick" && result.confidence === "patched",
		`${result.confidence} at $${at.toString(16)}`,
	);
	check("named from its length table", result.version === "1.0.9-1.0.11", result.version);

	const older = aram.slice();
	older[recognised.lengthTable + 0xfd - FIRST_VCMD] = 0;
	older[recognised.lengthTable + 0xfe - FIRST_VCMD] = 0;
	const old = recogniseSpc(older, REFERENCE);
	check(
		"a table without $FD and $FE is likely, from before 1.0.9",
		old.confidence === "likely" && old.version === "1.0-1.0.8",
		`${old.confidence} ${old.version}`,
	);

	const changed = aram.slice();
	changed[recognised.lengthTable + 0xe1 - FIRST_VCMD] = 5;
	const other = recogniseSpc(changed, REFERENCE);
	check(
		"a table with $FD and $FE but another length is likely, 1.0.9 or later",
		other.confidence === "likely" && other.version === "1.0.9+",
		`${other.confidence} ${other.version}`,
	);

	const moved = aram.slice();
	moved[recognised.found["amk-song-fetch"] ?? 0] ^= 0xff;
	check("without its song fetch it is not AddmusicK", recogniseSpc(moved, REFERENCE).engine !== "addmusick");
}

section("recognise: SMW's driver");
{
	// The SMW driver's song fetch and dispatch, the dispatch table's 25 entries all code addresses and
	// its lengths straight after them, as the listing lays them out.
	const smw = new Uint8Array(0x10000);
	const fetch = 0x0b5a;
	smw.set(
		[0xc4, 0x06, 0x8f, 0x02, 0x0c, 0x1c, 0xfd, 0xf6, 0x3e, 0x13, 0xc4, 0x40, 0xf6, 0x3f, 0x13, 0xc4, 0x41],
		fetch,
	);
	const dispatch = 0x0d40;
	const operand = 0x1000;
	smw.set([0x1c, 0x5d, 0xe8, 0x00, 0x1f, operand & 0xff, operand >> 8], dispatch);
	const table = operand + ((FIRST_VCMD * 2) & 0xff);
	for (let i = 0; i < SMW_LENGTHS.length; i++) {
		smw[table + i * 2] = 0x00;
		smw[table + i * 2 + 1] = 0x0e;
	}

	smw.set(SMW_LENGTHS, table + SMW_LENGTHS.length * 2);
	const result = recogniseSpc(smw, REFERENCE);
	check("engine smw", result.engine === "smw", String(result.engine));
	check("its own lengths are vanilla: exact, SMW", result.confidence === "exact" && result.version === "SMW");
	check("the song table from the fetch", result.songTable === 0x133e + 2, result.songTable.toString(16));
	check("the lengths after the table", result.lengthTable === table + SMW_LENGTHS.length * 2);

	smw[table + SMW_LENGTHS.length * 2 + 11] = 3;
	const changed = recogniseSpc(smw, REFERENCE);
	check("another length is likely, AddMusic", changed.confidence === "likely" && changed.version === "AddMusic");
}

section("recognise: nothing");
{
	const zero = recogniseSpc(new Uint8Array(0x10000), REFERENCE);
	check(
		"zero ARAM is no engine",
		zero.engine === null && zero.confidence === "none" && zero.version === "" && zero.songTable === -1,
	);
	const next = random(7);
	const noise = new Uint8Array(0x10000).map(() => Math.floor(next() * 256));
	const heard = recogniseSpc(noise, REFERENCE);
	check("random ARAM is no engine", heard.engine === null && heard.confidence === "none");
}
