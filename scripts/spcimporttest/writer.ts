/** `spcimporttest`: the song the SPC Import dialog's worker writes — decoded and rebuilt, from copies of what it is sent, voices left out and put back, and the stock set chosen. */

import { traceFrames, traceSpc } from "@amk/spc/dsp-trace";
import { compareTraces, comparedFrames } from "@amk/spc/dsp-compare";
import { SpcWriter } from "../../web/src/app/state/import-writer/spc";
import { check, section } from "../harness";
import { kitOf, writtenAlike } from "../import-writers";
import { build, core, driver, firstDifference, read } from "./support";

const kit = kitOf(driver);
const ALL = new Array<boolean>(8).fill(true);
const CHOICES = { keep: ALL, group: null, notice: "rebuilt" };
const song = "#amk 4\n#0 t50 @0 o4 v200 [c4 e4 g4 e4]8\n#1 @1 o3 v180 [c2 g2]8\n";
const { spc, data } = build(song);
const imported = read(spc);

section("writer: a decoded song");
{
	const { written } = writtenAlike("decoded", SpcWriter, kit, { read: imported, trace: null }, CHOICES);
	check("it compiles to the SPC's bytes", written.candidate.bytes === data.length, `${written.candidate.bytes}`);
	check("and plays them", (written.candidate.song?.spc.length ?? 0) > 0 && written.candidate.error === null);
	check("it is on no plan and no stock set of the porter's", written.keys === null && written.group === null);
	check(
		"its two channels are its voices",
		written.voiceMap.join() === "0,1,-1,-1,-1,-1,-1,-1",
		written.voiceMap.join(),
	);
}

section("writer: a rebuilt song");
{
	let told: number[] = [];
	const trace = traceSpc(core, spc, { maxFrames: traceFrames(30), progress: (fraction) => told.push(fraction) });
	check(
		"the trace tells how far it is, upward to the end",
		told.length > 10 && told.length <= 50 && told.every((f, i) => f <= 1 && (i === 0 || f > told[i - 1])),
		told.join(),
	);
	told = [];
	const plain = traceSpc(core, spc, { maxFrames: traceFrames(30) });
	check(
		"and is the same untold",
		firstDifference(trace.registers, plain.registers) < 0 && trace.notes.length === plain.notes.length,
	);

	const source = { read: { ...imported, song: null }, trace };
	const { written, writer } = writtenAlike("rebuilt", SpcWriter, kit, source, CHOICES);
	check("it fits beside #default", written.group === "default" && written.candidate.song !== null);
	const again = (maxFrames: number) =>
		compareTraces(trace, traceSpc(core, written.candidate.song!.spc, { maxFrames, ticks: true }), {
			...written,
			limit: Infinity,
		});
	const passed = comparedFrames(trace, written);
	const [first, whole] = [again(passed), again(trace.frames)];
	check(
		"its first pass is judged alike whether or not the rest is played",
		passed < trace.frames && first.score === whole.score && first.differenceCount === whole.differenceCount,
		`${passed} of ${trace.frames} frames, ${first.score} and ${whole.score}`,
	);
	check(
		"a song that does not go round is played as long as it was heard",
		comparedFrames(trace, { ...written, passEnd: null }) === trace.frames,
	);
	check("the notice is at its top", written.text.includes("; rebuilt"));
	check("each voice's notes have their keys", written.keys?.[0].length !== 0 && written.keys?.[0][0].key !== null);

	const fewer = writer.write(kit, { ...CHOICES, keep: ALL.map((_, voice) => voice !== 1) });
	check("a voice left out is on no channel", fewer.voiceMap[1] === -1 && fewer.text !== written.text);
	check("and put back gives the first song again", writer.write(kit, CHOICES).text === written.text);
	const none = writer.write(kit, { ...CHOICES, group: "none" });
	check("the set the porter picks is the one taken", none.group === "none" && !none.text.includes("#default"));
}
