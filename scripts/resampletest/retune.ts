/** A song's tunings following a resampled sample of its own, and coming back. */

import { applied } from "../../web/src/app/output/diagnostics-list/fixes/fix-diff";
import {
	type PcmOriginal,
	plannedSize,
	rateRatio,
	sampledRate,
} from "../../web/src/app/editor/resample/sample-original";
import { check, section } from "../harness";
import { brr, difference, move, refusal, rewritten, song } from "./support";

const FILES = ["a.brr", "b.brr"];
const HEADER = `#amk 4
#samples
{
	#default
	"a.brr"
	"b.brr"
}
#instruments
{
	"a.brr" $FF $E0 $7F $03 $00 ; lead
	"b.brr" $8F $E0 $7F $02 $40
	"a.brr" $FF $E0 $7F $02 $F8
	"a.brr" $FF $E0 $7F $04 $D1
}
`;
const TEXT = `${HEADER}#0 t40 o4 @30 c4d4 @31 e4 @32 [ f8 ]4 @33 g4 a4
#1 @31 o3 c1
`;

section("Every tuning of the sample, and no other");
{
	const before = song(TEXT, FILES);
	for (const ratio of [0.9, 0.5, 0.25, 0.1]) {
		const done = rewritten(`at ${ratio}`, TEXT, FILES, [move("a.brr", ratio)]);
		if (done) {
			const off = difference(before, done.song, { file: "a.brr", ratio, cents: ratio >= 0.25 ? 6 : 14 });
			check(`at ${ratio}: every note keeps its pitch`, off === "", off);
			check(`at ${ratio}: only three entries are written`, done.rewrite.edits.length === 3);
		}
	}
}

section("Down and up again");
{
	// @30 and @32 come to the same bytes at the bottom, and have to part again.
	let text = TEXT;
	let tunings: Parameters<typeof move>[3] = [];
	let at = 1;
	for (const factor of [0.3, 0.05, 0.62, 1]) {
		const done = rewritten(`to ${factor}`, text, FILES, [move("a.brr", factor / at, "a.brr", tunings)]);
		if (!done) {
			break;
		}

		text = done.song.text;
		tunings = done.rewrite.tunings.get("a.brr")!;
		at = factor;
		if (factor === 0.05) {
			const [first, , third] = done.song.timeline!.customInstruments;
			check(
				"two tunings meet at 5%",
				first[4] === third[4] && first[5] === third[5],
				`${first.join(" ")} / ${third.join(" ")}`,
			);
			check("the rounding is reported", (done.rewrite.cents.get("a.brr") ?? 0) >= 5);
		}
	}

	check("the song is the one it was", text === TEXT, text);
}

section("A tuning changed by hand since");
{
	const half = rewritten("half", TEXT, FILES, [move("a.brr", 0.5)]);
	if (half) {
		const changed = half.song.text.replace("$01 $80 ; lead", "$01 $90 ; lead");
		check("the change is there", changed !== half.song.text);
		const back = rewritten("back", changed, FILES, [move("a.brr", 2, "a.brr", half.rewrite.tunings.get("a.brr"))]);
		const entries = back?.song.timeline?.customInstruments;
		check("it is doubled as it stands", entries?.[0][4] === 3 && entries[0][5] === 0x20, String(entries?.[0]));
		check("and the rest go home", entries?.[2][5] === 0xf8 && entries[3][5] === 0xd1, String(entries));
	}
}

section("Sample loads");
{
	const text = `${HEADER}#0 t40 o4 ("a.brr", $08) c4 $F3 $14 $06 d4 ("b.brr", $02) e4\n`;
	const srcn = song(text, FILES).result.sampleList!.indexOf("a.brr");
	const written = text.replace("$F3 $14", `$F3 $${srcn.toString(16)}`);
	const done = rewritten("half", written, FILES, [move("a.brr", 0.5)]);
	if (done) {
		const music = done.song.text.slice(done.song.text.indexOf("#0"));
		check(
			"both spellings take half, and the other sample none",
			/\("a.brr", \$04\) c4 \$F3 \$\w+ \$03 d4 \("b.brr", \$02\)/.test(music),
			music,
		);
	}

	const rough = rewritten("a third", written, FILES, [move("a.brr", 0.3)]);
	check("a load that cannot be exact says by how much", (rough?.rewrite.cents.get("a.brr") ?? 0) > 50);
}

section("What is refused");
{
	const error = `${HEADER}#0 o4 @40 c4\n`;
	check("a song with an error", refusal(error, FILES, [move("a.brr", 0.5)]) === "errors");
	const srcn = song(TEXT, FILES).result.sampleList!.indexOf("a.brr").toString(16);
	const replaced = `${HEADER.replace("#amk 4\n", `#amk 4\n"LOAD=$F3 $${srcn} $08"\n`)}#0 o4 LOAD c4\n`;
	check("the replaced song compiles", song(replaced, FILES).result.ok);
	check("a load out of a replacement", refusal(replaced, FILES, [move("a.brr", 0.5)]) === "unreachable");
	const high = `${HEADER.replace("$03 $00 ; lead", "$F0 $00 ; lead")}#0 o1 @30 c4\n`;
	check("a tuning past $FF $FF", refusal(high, FILES, [move("a.brr", 2)]) === "tuning");
	const unused = rewritten("a sample the song has not got", `#amk 4\n#0 o4 @1 c4\n`, FILES, [move("a.brr", 0.5)]);
	check("a song without the sample is left alone", unused?.rewrite.edits.length === 0);
	check("and applying nothing is nothing", applied(TEXT, []) === TEXT);
}

section("A file another takes the place of");
{
	const recording = (frames: number, baseHz: number, loopLength = 0): PcmOriginal => ({
		kind: "pcm",
		pcm: new Int16Array(frames),
		baseHz,
		loopStart: frames - loopLength,
		loopLength,
	});
	const was = { original: recording(5000, 44100), factor: 0.7 };
	for (const [name, now] of [
		["at another rate", { original: recording(2500, 22050), factor: 1 }],
		["with another loop", { original: recording(5000, 44100, 333), factor: 0.7 }],
	] as const) {
		const ratio = rateRatio(was, now);
		const rates = sampledRate(now.original, now.factor) / sampledRate(was.original, was.factor);
		check(`${name}: as much faster as its rate is`, Math.abs(ratio / rates - 1) < 1e-9, `${ratio} ${rates}`);
		const done = rewritten(name, TEXT, FILES, [move("a.brr", ratio)]);
		const off = done ? difference(song(TEXT, FILES), done.song, { file: "a.brr", ratio: rates, cents: 6 }) : "refused";
		check(`${name}: every note keeps its pitch`, off === "", off);
	}

	check("the same recording edited moves nothing", rateRatio(was, { ...was, original: recording(4000, 44100) }) === 1);
	const file = { original: { kind: "brr", bytes: brr(40) }, factor: 1 } as const;
	const made = plannedSize(was.original, was.factor).factor;
	check("a .brr is taken to hold the recording frame for frame", Math.abs(rateRatio(file, was) - made) < 1e-9);
}
