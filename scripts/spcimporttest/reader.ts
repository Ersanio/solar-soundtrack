/** `spcimporttest`: an `.spc` file read into its registers, ARAM, DSP and tags — text and binary ID666, an xid6 chunk — and the files it refuses. */

import { detectFormat } from "@amk/import/format";
import { SpcError, readSpc, traceSeconds } from "@amk/import/spc";
import { SPC_IMAGE_SIZE, isSpc, readSpcFile } from "@amk/import/spc/file";
import { check, section } from "../harness";
import { STOCK, build, driver } from "./support";

const TAGGED = `#amk 4
#spc
{
	#title "Reader Song"
	#game "Harness Quest"
	#author "Someone"
	#comment "A comment"
	#length "1:23"
}
#0 t60 @0 o4 v200 c4 d4 e4 f4
`;

const built = build(TAGGED);

section("reader: a Solar-built SPC, text ID666");
{
	check("detectFormat calls it spc", detectFormat(built.spc) === "spc");
	check("isSpc", isSpc(built.spc));
	const file = readSpcFile(built.spc);
	check("the image is 0x10200 bytes and read whole", built.spc.length === SPC_IMAGE_SIZE && file.bytes === built.spc);
	check("version is $1E (0.30)", file.version === 30, `${file.version}`);
	check("PC is the driver's main loop", file.pc === driver.manifest.mainLoopPos, file.pc.toString(16));
	check(
		"ARAM is the 64 KiB from $100",
		file.aram.length === 0x10000 && file.aram.every((b, i) => b === built.spc[0x100 + i]),
	);
	check(
		"the song sits at the driver's local slot",
		built.data.every((b, i) => file.aram[driver.manifest.localPos + i] === b),
	);
	check("DSP is the 128 registers from $10100", file.dsp.length === 0x80 && file.dsp[0x5d] === built.spc[0x1015d]);
	check("the IPL area's RAM is 64 bytes", file.extraRam.length === 0x40);
	check("the tag is read as text", file.id666 === "text", String(file.id666));
	check("no xid6", !file.xid6);
	const { tags } = file;
	check("#title", tags.title === "Reader Song", tags.title);
	check("#game", tags.game === "Harness Quest", tags.game);
	check("#author is the artist", tags.artist === "Someone", tags.artist);
	check("#comment", tags.comment === "A comment", tags.comment);
	check("the dumper is Solar Soundtrack", tags.dumper === "Solar Soundtrack", tags.dumper);
	check("the date as buildSpc wrote it", tags.date === "01/02/2026", tags.date);
	check("#length is the seconds", tags.seconds === 83, `${tags.seconds}`);
	check("the fade is AddmusicK's 10000 ms", tags.fadeMs === 10000, `${tags.fadeMs}`);
	check("no xid6 fields", tags.ostTitle === "" && tags.introTicks64k === 0 && tags.loops === 0);
	check("traceSeconds is twice the length and 15 more", traceSeconds(file) === 2 * 83 + 15, `${traceSeconds(file)}`);
}

section("reader: binary ID666");
{
	const bytes = built.spc.slice();
	bytes.fill(0, 0x9e, 0xd2);
	bytes[0x9e] = 4; // day
	bytes[0x9f] = 3; // month
	bytes[0xa0] = 1995 & 0xff;
	bytes[0xa1] = 1995 >> 8;
	bytes[0xa9] = 200; // seconds, 24 bits
	bytes[0xac] = 7000 & 0xff; // fade, 32 bits
	bytes[0xad] = 7000 >> 8;
	[..."Binary Artist"].forEach((c, i) => (bytes[0xb0 + i] = c.charCodeAt(0)));
	const file = readSpcFile(bytes);
	check("the tag is read as binary", file.id666 === "binary", String(file.id666));
	check("the date from its day, month and year", file.tags.date === "03/04/1995", file.tags.date);
	check("seconds from 24 bits", file.tags.seconds === 200, `${file.tags.seconds}`);
	check("fade from 32 bits", file.tags.fadeMs === 7000, `${file.tags.fadeMs}`);
	check("the artist a byte earlier, at $B0", file.tags.artist === "Binary Artist", file.tags.artist);
	check(
		"the fields before the date read alike",
		file.tags.title === "Reader Song" && file.tags.game === "Harness Quest",
	);
}

section("reader: no ID666");
{
	const bytes = built.spc.slice();
	bytes[0x23] = 0x1b;
	const file = readSpcFile(bytes);
	check("$1B at $23 is no tag", file.id666 === null && file.tags.title === "" && file.tags.seconds === 0);
	check("traceSeconds falls back to five minutes", traceSeconds(file) === 300, `${traceSeconds(file)}`);
}

/** An xid6 chunk of `items`: each an id, a type and either a 16-bit value (type 0) or its data. */
function xid6(items: [id: number, type: number, value: number | Uint8Array][]): Uint8Array {
	const body: number[] = [];
	for (const [id, type, value] of items) {
		if (typeof value === "number") {
			body.push(id, type, value & 0xff, value >> 8);
			continue;
		}

		body.push(id, type, value.length & 0xff, value.length >> 8, ...value);
		while (body.length % 4) {
			body.push(0);
		}
	}

	const size = body.length;
	return new Uint8Array([
		..."xid6".split("").map((c) => c.charCodeAt(0)),
		size & 0xff,
		(size >> 8) & 0xff,
		0,
		0,
		...body,
	]);
}

const latin = (text: string): Uint8Array => new Uint8Array([...[...text].map((c) => c.charCodeAt(0)), 0]);
const u32 = (value: number): Uint8Array => new Uint8Array([value, value >> 8, value >> 16, value >>> 24]);

section("reader: xid6");
{
	const longTitle = "A Title Longer Than ID666's Thirty-Two Bytes";
	const chunk = xid6([
		[0x01, 1, latin(longTitle)],
		[0x03, 1, latin("Xid Artist")],
		[0x10, 1, latin("Soundtrack")],
		[0x13, 1, latin("Publisher")],
		[0x14, 0, 1996],
		[0x30, 4, u32(64000 * 20)],
		[0x31, 4, u32(64000 * 40)],
		[0x33, 4, u32(64 * 3000)],
		[0x35, 0, 2],
	]);
	const bytes = new Uint8Array(SPC_IMAGE_SIZE + chunk.length);
	bytes.set(built.spc);
	bytes.set(chunk, SPC_IMAGE_SIZE);
	const file = readSpcFile(bytes);
	check("the chunk is read", file.xid6);
	check("a string replaces ID666's", file.tags.title === longTitle && file.tags.artist === "Xid Artist");
	check("what xid6 does not give is ID666's", file.tags.game === "Harness Quest");
	check("the OST title and publisher", file.tags.ostTitle === "Soundtrack" && file.tags.publisher === "Publisher");
	check("the copyright year from a type-0 item", file.tags.copyrightYear === 1996, `${file.tags.copyrightYear}`);
	check(
		"intro and loop in 1/64000 s, and the loop count",
		file.tags.introTicks64k === 64000 * 20 && file.tags.loopTicks64k === 64000 * 40 && file.tags.loops === 2,
	);
	check("the fade from 1/64000 s to ms", file.tags.fadeMs === 3000, `${file.tags.fadeMs}`);
	check(
		"traceSeconds is the intro, two loops and ten more",
		traceSeconds(file) === 20 + 80 + 10,
		`${traceSeconds(file)}`,
	);

	const cut = readSpcFile(bytes.subarray(0, SPC_IMAGE_SIZE + 4));
	check("a chunk cut inside its header is not read", !cut.xid6 && cut.tags.title === "Reader Song");
}

section("reader: refusals");
{
	const code = (bytes: Uint8Array): string => {
		try {
			readSpc(bytes, { stock: STOCK, stem: "x" });
			return "read";
		} catch (error) {
			return error instanceof SpcError ? error.code : `threw ${String(error)}`;
		}
	};

	check("an empty file is not an SPC", code(new Uint8Array(0)) === "not-spc");
	check("zeros are not an SPC", code(new Uint8Array(SPC_IMAGE_SIZE)) === "not-spc");
	const wrong = built.spc.slice();
	wrong[0x20] = 0x1b;
	wrong[0x21] = wrong[0x22] = 0;
	check(
		"a signature without the $1A $1A after it is still an SPC's",
		code(wrong) === "read" && detectFormat(wrong) === "spc",
	);
	wrong[0] = 0x73;
	check("one spelled another way is not", code(wrong) === "not-spc");
	const stopped = built.spc.slice();
	stopped[0x25] = stopped[0x26] = 0;
	check("a file saved without a program counter has nothing running", code(stopped) === "not-running");
	check("a file cut inside ARAM is truncated", code(built.spc.subarray(0, 0x8000)) === "truncated");
	check(
		"a file cut a byte short of the image is truncated",
		code(built.spc.subarray(0, SPC_IMAGE_SIZE - 1)) === "truncated",
	);
	check("detectFormat does not call zeros an SPC", detectFormat(new Uint8Array(SPC_IMAGE_SIZE)) !== "spc");
}
