/** `charttest`: the hex dump's rows, the notes being played marked on them, and whose each byte is. */

import "../localize";
import { type DumpMark, type DumpRow, dumpRows, markRows } from "../../web/src/app/output/hex-dump/dump-rows";
import { songRegions } from "../../web/src/app/output/hex-dump/song-regions";
import { compiler } from "@amk/compiler";
import { check, section } from "../harness";

section("the hex dump's rows, and the notes lit on them");
{
	const data = Uint8Array.from({ length: 40 }, (_, n) => n);
	const regions = [
		{ start: 0, end: 4, class: "header" },
		{ start: 4, end: 30, class: "one" },
		{ start: 30, end: 35, class: "one" },
	];
	const rows = dumpRows(data, 0x1000, regions, 100);
	const text = (row: DumpRow) => row.runs.map((run) => run.text).join("");
	const lit = (row: DumpRow) => row.runs.filter((run) => run.title !== null).map((run) => `${run.title}:${run.text}`);
	const mark = (start: number, end: number, title: string): DumpMark => ({ start, end, class: title, title });

	check("sixteen bytes a row, by address", rows.map((row) => row.address).join() === "1000,1010,1020");
	check("a short last row holds what is left", text(rows[2]) === "20 21 22 23 24 25 26 27", text(rows[2]));
	check("the header is a run of its own", rows[0].runs[0].text === "00 01 02 03" && rows[0].runs[0].class === "header");
	const looks = (row: DumpRow) => row.runs.map((run) => `${run.class}:${run.text}`).join("|");
	check("bytes in no region are bare", looks(rows[2]) === "one:20 21 22|: 23 24 25 26 27", looks(rows[2]));
	check("two regions of one look are one run", rows[1].runs.length === 1, looks(rows[1]));
	check("no more rows than asked for", dumpRows(data, 0x1000, regions, 2).length === 2);

	check("nothing playing is the same rows", markRows(rows, data, regions, []) === rows);

	const over = markRows(rows, data, regions, [mark(14, 18, "a")]);
	check("a note over a row's end is lit on both", [...lit(over[0]), ...lit(over[1])].join() === "a:0E 0F,a:10 11");
	check("a row no note is on is the object it was", over[2] === rows[2] && over[1] !== rows[1]);
	check(
		"marking changes no text",
		over.every((row, n) => text(row) === text(rows[n])),
	);

	const marked = looks(markRows(rows, data, regions, [mark(20, 22, "a")])[1]);
	check(
		"a region goes on past a mark, which holds no space either side",
		marked.includes("13 |a:14 15|one: 16"),
		marked,
	);

	const beside = markRows(rows, data, regions, [mark(20, 22, "a"), mark(22, 24, "b")]);
	check("notes side by side are two runs", lit(beside[1]).join() === "a:14 15,b:16 17", lit(beside[1]).join());
	check("with the space between them in neither", text(beside[1]) === text(rows[1]));
}

section("whose each of the song's bytes are");
{
	const base = 0x1000;
	/** Every region past the header as `channels:first byte`, and the regions themselves. */
	const cut = (source: string) => {
		const result = compiler.compile({ source: `#amk 4\n${source}`, aramAddress: base });
		const { data, stats } = result;
		if (!data || !stats) {
			throw new Error(result.diagnostics.map((d) => d.message).join("; "));
		}

		const regions = songRegions(data, base, stats.headerSize, stats.channelSizes);
		const loops = regions.filter((region) => region.start >= data.length - stats.loopDataSize);
		return { data, stats, regions, loops: loops.map((region) => region.channels.join("+") || "none").join(" ") };
	};

	const plain = cut("#0 @0 o4 [c4 d4]2 e4\n#2 @0 o4 c1\n");
	check(
		"the regions cover the song after its header, end to end",
		plain.regions.every((r, n) => r.start === (plain.regions[n - 1]?.end ?? plain.stats.headerSize)) &&
			plain.regions.at(-1)?.end === plain.data.length,
	);
	check(
		"a channel's data is its own",
		plain.regions
			.slice(0, 2)
			.map((r) => r.channels.join())
			.join(" ") === "0 2",
	);
	check("a loop one channel calls is that channel's", plain.loops === "0", plain.loops);

	const shared = cut("#0 @0 o4 (1)[c4 d4]2 [e4]2 *2\n#3 @0 o4 (1)2 [f4 g4]2\n");
	check("a loop two channels call is both's, whoever wrote it", shared.loops === "0+3 0 3", shared.loops);

	const late = cut("#0 @0 o4 (1)[c4]1\n#1 @0 o4 c1 c1 (1)1\n");
	check("a call past the end of the song counts", late.loops === "0+1", late.loops);

	const nested = cut("#0 @0 o4 [c4 [[d8 e8]]2 f4]2\n");
	check("a [[ ]] is inside the loop it is written in", nested.loops === "0", nested.loops);

	const zeros = cut("#0 @0 o4 [y10 $DD $00 $0C $A6 $EF $FF $00 $00 $FB $02 $06 $00 $04 c4 d4]2 [e4]2\n");
	check("a $00 inside a command ends no body", zeros.loops === "0 0", zeros.loops);

	const remote = cut("(!1)[v100]\n(!2)[v90]\n(!3)[v80]\n#0 @0 o4 (!1, 3) c4\n#1 @0 o4 [(!2, 3) c4]2 (!3, 0) d4\n");
	check(
		"remote code is its callers', through a loop too, and a cleared one nobody's",
		remote.loops === "0 1 none 1",
		remote.loops,
	);
}
