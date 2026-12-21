/** `spcimporttest`: an AddmusicK song in an SPC decoded and written back as MML that compiles to the same bytes, construct by construct and in seeded busy songs. */

import { writeDecodedSpc } from "@amk/import/spc";
import type { BrrSample } from "@amk/spc/brr";
import { walkSong } from "@amk/spc/song-walk";
import { check, section } from "../harness";
import { ARAM, around, build, compile, firstDifference, problems, random, read, squareBrr } from "./support";

/** Compiles `text`, assembles it, reads it back and holds the decoded text's compile to the song's bytes. */
function roundTrip(name: string, text: string, extra: readonly BrrSample[] = []): void {
	let built;
	try {
		built = build(text, extra);
	} catch (error) {
		check(`${name}: the original compiles`, false, String(error));
		return;
	}

	const imported = read(built.spc);
	if (!imported.song) {
		check(`${name}: the song is decoded`, false, String(imported.songProblem));
		return;
	}

	const { song } = imported;
	check(
		`${name}: found at the driver's local slot, ending where the compile did`,
		song.address === ARAM && song.end - song.address === built.data.length,
		`$${song.address.toString(16)}-$${song.end.toString(16)}, ${built.data.length} bytes`,
	);
	const out = writeDecodedSpc(imported);
	// The SPC's own samples, under the names the text gives them.
	const own = imported.samples.samples
		.filter((sample) => sample.kind === "custom")
		.map((sample) => ({ sampleName: out.sampleNames[sample.srcn], data: sample.data, loopOffset: sample.loopOffset }));
	const again = compile(out.text, own, song.address);
	const errors = again.diagnostics.filter((d) => d.severity === "error");
	if (!again.data) {
		check(
			`${name}: the decoded text compiles`,
			false,
			`${errors.map((d) => `${d.code} ${d.message}`).join("; ")}\n${out.text}`,
		);
		return;
	}

	const original = imported.file.aram.subarray(song.address, song.end);
	const at = firstDifference(original, again.data);
	check(
		`${name}: recompiles to the identical song bytes`,
		at < 0,
		at < 0 ? "" : `first difference at +${at}: ${around(original, at)} vs ${around(again.data, at)}\n${out.text}`,
	);
	check(
		`${name}: nothing it could not write`,
		out.warnings.length === 0,
		out.warnings.map((w) => `${w.code} $${w.address.toString(16)}`).join(", "),
	);
	check(`${name}: no compile errors`, errors.length === 0, problems(errors).join("; "));
}

section("decode: construct by construct");

const SONGS: [string, string][] = [
	[
		"notes and lengths",
		"#amk 4\n#0 t60 @0 o4 v200 c4 d8 e8 f16 g16 a8 > c2 < b4 r4 c4.. d=7\n#1 @1 o3 l8 c c c c r c\n",
	],
	["an intro", "#amk 4\n#0 @0 o4 c4 d4 / e4 f4\n#1 @1 o3 c2 / g2\n"],
	["[ ]n loops", "#amk 4\n#0 @0 o4 [c8 d8 e8]3 f4 [g8 a8]2\n#1 @2 o3 [c4]4\n"],
	["(n)[ ]m and (n)m calls", "#amk 4\n#0 @0 o4 (1)[c8 d8]2 e4 (1)3 f4\n#1 @1 o3 (1)2 g4 (2)[a8 b8] (2)2\n"],
	["*", "#amk 4\n#0 @0 o4 [c8 d8]2 e4 *3 f4\n"],
	["[[ ]]n superloops", "#amk 4\n#0 @0 o4 [[c8 d8]]3 e4 [[ f8 [g16 a16]2 ]]2\n"],
	[
		"remote code",
		"#amk 4\n(!1)[$F4 $02]\n(!2)[$F4 $02]\n(!3)[$F4 $02]\n#0 @0 o4 (!1, 1, 8) c4 (!2, 2, $30) d4 (!3, -1) e4 (!1, 0) f4\n",
	],
	[
		"custom #instruments",
		'#amk 4\n#samples\n{\n#default\n"custom.brr"\n}\n#instruments\n{\n@0 $FF $E0 $B8 $03 $00\n@1 $8F $E0 $00 $04 $00\n"custom.brr" $FE $6A $B8 $06 $00\nn1F $00 $00 $7F $04 $00\n}\n#0 @30 o4 c4 @31 d4 @32 e4 @33 f4\n',
	],
	["drums on #0", "#amk 4\n#0 @21 c8 @22 d8 @23 e8 @0 o4 c4 @24 c8 c8\n"],
	["drums on #6 and #7", "#amk 4\n#6 @21 c8 @24 c8 d8 @0 o4 c4\n#7 @25 c4 @0 o4 e4 @26 c4\n"],
	["echo", "#amk 4\n#0 $EF $FF $20 $20 $F1 $04 $60 $01 @0 o4 c4 d4\n#1 @1 o3 c2\n"],
	["$DD", "#amk 4\n#0 @0 o4 c4 $DD $00 $08 $A4 d4 e4 $DD $04 $10 $9F f4\n"],
	["$FB", "#amk 4\n#0 @0 o4 $FB $02 $04 $04 $07 c2 $FB $80 $02 $01 d2 $FB $00 $00 e4\n"],
	["q changes", "#amk 4\n#0 @0 o4 q7F c8 q3F d8 q5A e8 l16 q7F f g a q2F b8 q7F c8\n"],
	["? (no loop)", "#amk 4\n?\n#0 @0 o4 c4 d4\n#1 @1 o3 e2\n"],
	["tempo", "#amk 4\n#0 t40 @0 o4 c4 t80 d4 $E3 $10 $50 e4 t60 f4\n"],
	["long notes and ties", "#amk 4\n#0 @0 o4 c1^1^2 d=200 e=97 r1^1 f=96 g1^4\n#1 @1 o3 l1 c^^^ r^^ d\n"],
	[
		"volume, pan, vibrato, tremolo",
		"#amk 4\n#0 @0 o4 v180 y5 p10,20,30 c4 v100,60 w200 d4 y10,1,1 $E8 $30 $80 e4 $E5 $10 $20 $30 f4 $E5 $00 $00 $00 $DF g4\n",
	],
	["transposition and tuning", "#amk 4\n#0 @0 o4 h2 c4 h-3 d4 $EE $40 e4 $FA $02 $05 f4\n"],
	["#amk 1", "#amk 1\n#0 @0 o4 c4 d4 [e8 f8]2 / g4\n#1 @21 c4\n"],
	["#am4", "#am4\n#0 @0 o4 c4 d4 [e8 f8]2\n#1 @1 o3 c2\n"],
	["#amm", "#amm\n#0 @0 o4 c4 d4 [e8 f8]2\n#1 @1 o3 c2\n"],
];

for (const [name, text] of SONGS) {
	roundTrip(name, text, [squareBrr("custom.brr")]);
}

/** A seeded busy song on all eight channels: notes, ties, rests, loops, calls, superloops and commands. */
function busySong(seed: number): string {
	const next = random(seed);
	const pick = (n: number): number => Math.floor(next() * n);
	const lengths = ["", "4", "8", "16", "2", "8.", "32", "=5", "4^8", "1^1^2", "=150"];
	const notes = ["c", "c+", "d", "d+", "e", "f", "f+", "g", "g+", "a", "a+", "b"];
	const commands = [
		() => `v${pick(256)}`,
		() => `y${pick(21)}`,
		() => `q${pick(8)}${"0123456789ABCDEF"[pick(16)]}`,
		() => `p${pick(64)},${pick(64)},${pick(64)}`,
		() => `$DF`,
		() => `$DD $00 $${(4 + pick(20)).toString(16).padStart(2, "0")} $${(0x90 + pick(0x20)).toString(16)}`,
		() => `$EE $${pick(256).toString(16).padStart(2, "0")}`,
		() => `h${pick(5) - 2}`,
		() => `@${pick(19)}`,
		() => `t${30 + pick(100)}`,
	];
	const labels: number[] = [];
	let label = seed * 10 + 1;
	// AddmusicK nests a `[ ]` only inside a `[[ ]]` and the other way round; a label is defined and
	// called outside both. `o` rather than `<` and `>`, so a repeat does not climb out of range.
	const phrase = (inside: "top" | "loop" | "super", depth = 0): string => {
		const out: string[] = [];
		const count = 3 + pick(6);
		for (let i = 0; i < count; i++) {
			const roll = pick(20);
			if (roll < 9) {
				out.push(`${notes[pick(12)]}${lengths[pick(lengths.length)]}`);
			} else if (roll < 11) {
				out.push(`r${lengths[pick(lengths.length)]}`);
			} else if (roll < 12) {
				out.push(`o${2 + pick(4)}`);
			} else if (roll < 15) {
				out.push(commands[pick(commands.length)]());
			} else if (roll < 16 && inside !== "loop" && depth < 2) {
				out.push(`[ ${phrase("loop", depth + 1)} ]${2 + pick(3)}`);
			} else if (roll < 17 && inside === "top") {
				const id = label++;
				labels.push(id);
				out.push(`(${id})[ ${phrase("loop", depth + 1)} ]${1 + pick(3)}`);
			} else if (roll < 18 && inside === "top" && labels.length) {
				out.push(`(${labels[pick(labels.length)]})${1 + pick(3)}`);
			} else if (roll < 19 && inside !== "super" && depth < 2) {
				out.push(`[[ ${phrase("super", depth + 1)} ]]${2 + pick(2)}`);
			} else {
				out.push(`${notes[pick(12)]}^${lengths[1 + pick(5)]}`);
			}
		}

		return out.join(" ");
	};

	const channels: string[] = [];
	for (let channel = 0; channel < 8; channel++) {
		const intro = pick(3) === 0 ? ` ${phrase("top")} /` : "";
		channels.push(
			`#${channel} @${pick(19)} o${3 + pick(2)} v${100 + pick(156)}${intro} ${phrase("top")} ${phrase("top")}`,
		);
	}

	return `#amk 4\n${channels.join("\n")}\n`;
}

section("decode: seeded busy songs");
for (let seed = 1; seed <= 12; seed++) {
	const text = busySong(seed);
	roundTrip(`busy song ${seed}`, text);
}

section("decode: tags and kept channels");
{
	const text = `#amk 4
#spc
{
	#title "Decoded"
	#game "Harness Quest"
	#author "Someone"
	#comment "Kept"
}
#0 @0 o4 (1)[c8 d8]2 e4
#1 @1 o3 (1)2 g4
#2 @2 o4 [a8 b8]3
`;
	const imported = read(build(text).spc);
	const out = writeDecodedSpc(imported, { notice: ["A notice"] });
	check(
		"the tags are a #spc block",
		out.text.includes(
			'#spc\n{\n\t#title "Decoded"\n\t#game "Harness Quest"\n\t#author "Someone"\n\t#comment "Kept"\n}',
		),
		out.text,
	);
	check("the notice is a comment at the top", out.text.split("\n")[1] === "; A notice", out.text);

	const keep = [false, true, false, true, true, true, true, true];
	const dropped = writeDecodedSpc(imported, { keep });
	const result = compile(dropped.text);
	check(
		"dropping #0, which defines the label #1 calls, still compiles",
		result.data !== null && result.diagnostics.every((d) => d.severity !== "error"),
		`${problems(result.diagnostics).join("; ")}\n${dropped.text}`,
	);
	const timeline = result.data ? walkSong(result.data, ARAM) : null;
	const channels = new Set(timeline?.notes.map((n) => n.channel));
	check("and plays #1 alone", channels.size === 1 && channels.has(1), [...channels].join(","));
}
