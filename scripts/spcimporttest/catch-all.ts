/** `spcimporttest`: the catch-all — a Solar-built SPC traced, rebuilt from what the DSP did, looped by the optimizer, compiled clean, played again and held to the original note by note. */

import { writeReconstructedSpc } from "@amk/import/spc";
import { optimizeSong } from "@amk/optimize/optimize";
import type { BrrSample } from "@amk/spc/brr";
import { compareTraces } from "@amk/spc/dsp-compare";
import { traceFrames, traceSpc } from "@amk/spc/dsp-trace";
import { check, info, section } from "../harness";
import { ARAM, build, compile, core, diagnose, read, squareBrr } from "./support";

/** The editor's diagnostics an imported song must not raise (`.claude/rules/import.md`). */
const QUIET = new Set([
	"SST0500",
	"SST0602",
	"SST0510",
	"SST0511",
	"SST0512",
	"SST0800",
	"SST0801",
	"SST0802",
	"SST0803",
	"SST0811",
	"SST0812",
	"AMK0141",
	"AMK0142",
	"AMK0200",
]);

/** The lowest score a rebuilt Solar song may hold to its original. */
const LOWEST_SCORE = 0.9;

function rebuild(
	name: string,
	text: string,
	seconds: number,
	extra: readonly BrrSample[] = [],
	lowest = LOWEST_SCORE,
): void {
	const original = build(text, extra);
	const imported = read(original.spc, name);
	check(`${name}: read as AddmusicK`, imported.recognition.engine === "addmusick");
	const trace = traceSpc(core, original.spc, { maxFrames: traceFrames(seconds) });
	const out = writeReconstructedSpc(imported, trace, { notice: ["Reconstructed"] });
	const own = out.customSamples.map((srcn) => {
		const sample = out.samples.samples[srcn];
		return { sampleName: sample.name, data: sample.data, loopOffset: sample.loopOffset };
	});
	const optimized = optimizeSong(out.text, {
		mode: "import",
		aramAddress: ARAM,
		compile: (source, at) => compile(source, own, at),
	});
	const text2 = optimized.after < optimized.before ? optimized.text : out.text;
	const result = compile(text2, own);
	const errors = result.diagnostics.filter((d) => d.severity === "error");
	check(
		`${name}: the rebuilt song compiles`,
		result.data !== null && errors.length === 0,
		`${errors.map((d) => `${d.code} ${d.message}`).join("; ")}\n${text2}`,
	);
	if (!result.data) {
		return;
	}

	const loud = diagnose(text2, result).filter((d) => QUIET.has(d.code));
	check(
		`${name}: and raises none of the import's diagnostics`,
		loud.length === 0,
		loud.map((d) => `${d.code} ${d.message}`).join("; "),
	);

	let again;
	try {
		again = build(text2, own);
	} catch (error) {
		check(`${name}: the rebuilt song assembles`, false, String(error));
		return;
	}

	const replay = traceSpc(core, again.spc, { maxFrames: trace.frames, ticks: true });
	const comparison = compareTraces(trace, replay, { voiceMap: out.channels, pace: out.pace, passEnd: out.passEnd });
	const kinds = new Map<string, number>();
	for (const difference of comparison.differences) {
		for (const kind of difference.kinds) {
			kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
		}
	}

	info(
		`  ${name}: t${out.plan.tempo.stretches[0].tempo}, ${comparison.matched}/${comparison.original} matched, score ${(comparison.score * 100).toFixed(1)}%, ${optimized.before} -> ${optimized.after} bytes, ${[...kinds].map(([k, n]) => `${k} ${n}`).join(", ")}`,
	);
	check(
		`${name}: plays like the original, ${lowest * 100}% or better`,
		comparison.score >= lowest,
		`${(comparison.score * 100).toFixed(1)}%: ${comparison.differences
			.slice(0, 6)
			.map((d) => `#${d.channel}@${d.tick} ${d.kinds.join("+")}`)
			.join(", ")}`,
	);
	check(
		`${name}: every voice the trace heard is written on a channel`,
		[...new Set(trace.notes.map((n) => n.voice))].every((voice) => out.channels[voice] >= 0),
		out.channels.join(","),
	);
}

section("catch-all: Solar-built songs rebuilt from their trace");

rebuild(
	"a melody and a bass",
	"#amk 4\n#0 t45 @0 o4 v220 l8 [c d e c e4 g4 c16 d16 e8 r4]4\n#1 @1 o3 v200 [c4 g4]8\n",
	30,
);
rebuild(
	"a loop with an intro",
	"#amk 4\n#0 t60 @0 o4 v200 c4 d4 / [e8 f8 g4 a4 g4]2\n#1 @8 o3 v180 c2 / [c4 e4 g4 e4]2\n",
	30,
);
rebuild(
	"drums, echo and pan",
	"#amk 4\n#0 t50 $EF $03 $30 $30 $F1 $03 $40 $01 @0 o4 v200 y5 [c8 e8 g8 > c8 <]8\n#1 @21 v220 [c8 @22 c8 @21 c8 c8]8\n#2 @2 o3 v160 y15 [c2 g2]4\n",
	30,
);
rebuild(
	"a custom sample",
	'#amk 4\n#samples\n{\n#default\n"own.brr"\n}\n#instruments\n{\n"own.brr" $FF $E0 $B8 $04 $00\n}\n#0 t48 @30 o4 v220 [c4 e4 g4 > c4 <]6\n#1 @0 o3 v200 [c2 g2]6\n',
	30,
	[squareBrr("own.brr", 4, 0x6)],
);
rebuild(
	"volume and pitch moving inside notes",
	"#amk 4\n#0 t45 @0 o4 v220 p20,30,40 [c2 v96,120 e2 v220]3 d2 $DD $00 $18 $AB $DF g2\n",
	30,
);
rebuild(
	"echo that notes go in and out of, and that fades",
	"#amk 4\n#0 t45 $EF $03 $08 $08 $F1 $03 $40 $01 @0 o4 v200 [c4 e4 $F4 $03 g4 e4 $F4 $03]4 $F2 $C0 $60 $60 [c4 d4 e4 f4]4 $F2 $30 $08 $08 [c4 e4]4\n#1 @8 o3 v180 [c2 g2]12\n",
	30,
);
rebuild(
	"echo turned round on one side, and dropped to nothing",
	"#amk 4\n#0 t45 $EF $03 $40 $C0 $F1 $03 $40 $01 @0 o4 v200 [c4 e4 g4 e4]4 $EF $03 $00 $00 [c4 e4 g4 e4]4\n#1 @8 o3 v180 [c2 g2]8\n",
	30,
);
rebuild(
	"half the master volume, at which the echo is as loud beside the notes",
	"#amk 4\n#0 t45 $F6 $0C $3F $F6 $1C $3F $EF $03 $20 $20 $F1 $03 $40 $01 @0 o4 v200 [c4 e4 g4 e4]6\n#1 @8 o3 v140 [c2 g2]6\n",
	30,
);
rebuild(
	"envelopes and pans changing inside notes",
	"#amk 4\n#0 t45 [@0 o4 v220 y10 c4 $ED $80 $B0 ^4 e2 $DC $30 $04 ^2 @0 y10 g4 $ED $7A $EC ^2]4\n#1 @1 o3 v200 [c2 g2^4]6\n",
	30,
);
rebuild(
	"a volume that moves while the note slides",
	`#amk 4\n#0 t30 @0 o4 v200 [${"c=12 $DD $00 $08 $A6 v90 ^=3 v200 ^=2 v120 ^=3 $DD $00 $08 $A4 v200 ^=4 ".repeat(2)} g4]6\n`,
	30,
);
rebuild(
	"a vibrato at the ends of the range",
	"#amk 4\n#0 t45 @0 v200 $DE $0C $18 $F1 [o1 c2 o3 c2 o6 e2 o3 g2]3\n#1 @1 o3 v200 [c4 g4]12\n",
	30,
	[],
	// The notes at either end are written without it (`SST0801`), and score as different for that.
	0.8,
);
rebuild(
	"slurs, slides and a vibrato on the note they arrive at",
	"#amk 4\n#0 t45 @0 o4 v220 [c=24 ^=24 $DD $00 $02 $AB ^=48 $DD $00 $02 $A9 g4 $DD $04 $18 $A4 d1 e4 r4]3\n#1 @1 o3 v200 $DE $18 $0E $60 [e2 ^=48 $DD $00 $01 $9E g4]6\n",
	30,
);
rebuild(
	"a chord struck a voice at a time",
	`#amk 4\n${Array.from({ length: 6 }, (_, ch) => `#${ch} ${ch === 0 ? "t60 " : ""}@${ch % 3} o${3 + (ch % 2)} v160 r=${1 + ch} [c8 e8 g8 e8]12`).join("\n")}\n`,
	30,
);
rebuild("q changes", "#amk 4\n#0 t45 @0 o4 v200 [q7F c8 q3F d8 q5A e8 l16 q7F f g a q2F b8 q7F c8]4\n", 30);
rebuild(
	"drums on #6 and #7",
	"#amk 4\n#0 t40 @0 o4 v200 [c4 e4 g4 e4]4\n#6 @21 v220 [c8 @24 c8 d8 @21 c8]8\n#7 @25 v200 [c4 @0 o4 e4 @25 c4 r4]4\n",
	30,
);
rebuild(
	"long notes and ties",
	"#amk 4\n#0 t45 @0 o4 v200 c1^1^2 d=200 e=97 r1^1 f=96 g1^4\n#1 @1 o3 v200 l1 c^^^ r^^ d\n",
	40,
);
rebuild(
	"loops and calls on eight channels",
	"#amk 4\n" +
		Array.from(
			{ length: 8 },
			(_, ch) =>
				`#${ch} ${ch === 0 ? "t45 " : ""}@${ch} o${3 + (ch % 2)} v${120 + ch * 15} y${ch * 2} (${ch + 1})[c8 d16 e16 ${"cdefgabc"[ch]}4]2 r4 (${ch + 1})2 [[g8 r8]]2`,
		).join("\n") +
		"\n",
	30,
);

section("catch-all: samples the directory lists twice");
{
	const samples = [squareBrr("one.brr", 4, 0x6), squareBrr("two.brr", 4, 0x6)];
	const original = build(
		'#amk 4\n#samples\n{\n#default\n"one.brr"\n"two.brr"\n}\n#instruments\n{\n"one.brr" $FF $E0 $B8 $04 $00\n"two.brr" $FF $E0 $B8 $04 $00\n}\n#0 t48 @30 v200 o4 [c4 @31 e4 @30]4\n',
		samples,
	);
	const trace = traceSpc(core, original.spc, { maxFrames: traceFrames(10) });
	const out = writeReconstructedSpc(read(original.spc, "twice"), trace);
	check("are written as one", out.customSamples.length === 1 && out.plan.instruments.length === 1, out.text);
}

section("catch-all: a stock set beside the samples heard");
{
	const original = build("#amk 4\n#samples\n{\n#default\n}\n#0 w200 t48 @0 v200 [o4 c8 d8 e8 @8 c8 r4]8\n");
	const imported = read(original.spc, "beside");
	const trace = traceSpc(core, original.spc, { maxFrames: traceFrames(20) });
	const scored = (options: {
		group: string | null;
		standIns?: boolean;
	}): { score: number; own: string[]; text: string } => {
		const out = writeReconstructedSpc(imported, trace, options);
		const files = out.customSamples.map((srcn) => {
			const { name, data, loopOffset } = out.samples.samples[srcn];
			return { sampleName: name, data, loopOffset };
		});
		const again = traceSpc(core, build(out.text, files).spc, { maxFrames: trace.frames, ticks: true });
		const { score } = compareTraces(trace, again, { voiceMap: out.channels, pace: out.pace, passEnd: out.passEnd });
		return { score, own: files.map((file) => file.sampleName), text: out.text };
	};

	const whole = scored({ group: "default" });
	check("#default holds them, so none are the song's own", whole.own.length === 0 && whole.score > LOWEST_SCORE);
	const beside = scored({ group: "optimized" });
	check(
		"#optimized does not, so the song brings the ones it was heard on",
		beside.own.length === 2 && beside.score > LOWEST_SCORE && beside.text.includes("#optimized"),
		`${beside.own.join()} ${beside.score}`,
	);
	const standIns = scored({ group: "optimized", standIns: true });
	check(
		"or its shortened copies stand in for them",
		standIns.own.length === 0 && standIns.score < 0.1,
		`${standIns.score}`,
	);
}
