/** `spcimporttest`: how a rebuilt voice is let go, tuned and swung — a `GAIN` release as remote code, two voices a few cents apart, a vibrato left on through the notes it never reaches. */

import type { DspTrace, TraceComparison, TraceDifference, TraceNote } from "@amk/core/dsp-trace";
import { type Reconstructed, keyOfDifference, noteKeys, writeReconstructedSpc } from "@amk/import/spc";
import { letGo } from "@amk/import/spc/trace-release";
import { compareTraces } from "@amk/spc/dsp-compare";
import { traceFrames, traceSpc } from "@amk/spc/dsp-trace";
import { check, section } from "../harness";
import { build, compile, core, diagnose, problems, read, squareBrr } from "./support";

const tone = squareBrr("tone.brr", 4, 0x5);
const OWN = '#amk 4\n#samples\n{\n"tone.brr"\n}\n#instruments\n{\n"tone.brr" $FF $E0 $B8 $04 $00\n}\n';

interface Rebuilt {
	out: Reconstructed;
	/** The song as text from its first channel on. */
	body: string;
	comparison: TraceComparison;
	problems: string[];
}

/** `text`, on `@30`, traced, rebuilt with no stock set and played again. */
function rebuilt(text: string, seconds = 20): Rebuilt {
	const { spc } = build(`${OWN}${text}`, [tone]);
	const trace: DspTrace = traceSpc(core, spc, { maxFrames: traceFrames(seconds) });
	const out = writeReconstructedSpc(read(spc, "voices"), trace, { group: null });
	const own = out.customSamples.map((i) => {
		const { name, data, loopOffset } = out.samples.samples[i];
		return { sampleName: name, data, loopOffset };
	});
	const again = traceSpc(core, build(out.text, own).spc, { maxFrames: trace.frames, ticks: true });
	return {
		out,
		body: out.text.slice(out.text.indexOf("#0 ")),
		comparison: compareTraces(trace, again, { voiceMap: out.channels, pace: out.pace, passEnd: out.passEnd }),
		problems: problems(diagnose(out.text, compile(out.text, own))),
	};
}

const percent = (score: number): string => `${(score * 100).toFixed(1)}%`;
const count = (text: string, part: string): number => text.split(part).length - 1;

section("voices: notes let go by a fall of GAIN");
{
	const note = (letter: string): string => `$ED $7F $E0 ${letter}8 $ED $80 $B4 ^8`;
	const phrase = ["c", "e", "g", "e"].map(note).join(" ");
	const { out, body, comparison, problems: found } = rebuilt(`#0 t40 @30 v200 o4 [${phrase}]12\n`);
	check(
		"are let go by remote code stated once a pass, and put back at the key-on",
		count(body, "$FC $B4 $01 $03 $00") <= 2 && /\(!\d+, -1\)/.test(body) && /\(!\d+\)\[\$F4 \$09\]/.test(out.text),
		body.slice(0, 300),
	);
	check("with no envelope written inside them", !body.includes("$ED"), body.slice(0, 300));
	check("and play as they did", comparison.score >= 0.95, percent(comparison.score));
	check("nothing is reported of it", found.length === 0, found[0]);
}

section("voices: a voice let go both ways");
{
	// The kick is keyed off a third of the way through, and opens and closes the loop.
	const kick = "$ED $7F $E0 q2F o2 c8 r8 q7F o4";
	const hit = "$ED $7F $E0 e8 $ED $80 $B4 ^8";
	const { body, comparison, problems: found } = rebuilt(`#0 t40 @30 v200 [${kick} ${hit} ${hit} ${kick}]10\n`);
	check("turns the release on and off", body.includes("$FC $B4") && body.includes("(!!3)"), body.slice(0, 300));
	check("and plays as it did", comparison.score >= 0.95, percent(comparison.score));
	check("starting each pass with it off, as the first does", found.length === 0, found[0]);
}

section("voices: what is no release");
{
	const struck = (frame: number, gains: readonly number[]): TraceNote => ({
		voice: 0,
		frame,
		end: frame + 8000,
		keyedOff: true,
		srcn: 0,
		sample: 1,
		pitch: 0x1000,
		adsr1: 0xff,
		adsr2: 0xe0,
		gain: 0,
		left: 60,
		right: 60,
		peak: 127,
		noise: false,
		echo: false,
		pitchMod: false,
		pitches: [],
		volumes: [],
		envelopes: gains.map((gain, i) => ({ frame: frame + 2000 + i * 2000, adsr1: 0, adsr2: 0, gain })),
		levels: [{ frame, value: 127 }],
	});
	const song = (gains: readonly number[], length = 12): TraceNote[] =>
		Array.from({ length }, (_, i) => struck(i * 8000, gains));
	const falls = letGo(song([0xb8, 0x9e]));
	check(
		"a note ends at the first of the falls it closes on",
		falls.releases.size === 12 && falls.notes.every(({ frame, end }) => end === frame + 2000),
		`${falls.releases.size}`,
	);
	check("one that swells again after a fall is not let go", letGo(song([0xb8, 0xcc])).releases.size === 0);
	const after = letGo(song([0x9e, 0xcc, 0xb8]));
	check(
		"and one that falls after a swell is let go there",
		after.notes.every(({ frame, end, envelopes }) => end === frame + 6000 && envelopes.length === 2),
	);
	const few = letGo([...song([0xb8], 3), ...song([], 40).map((note) => ({ ...note, frame: note.frame + 24000 }))]);
	check("a fall three notes of a voice close on is their own", few.releases.size === 0, `${few.releases.size}`);
}

section("voices: one part played twice a few cents apart");
{
	const part = "v180 o4 [c8 e8 g8 > c8 < b8 g8 e8 d8]10";
	const { out, comparison } = rebuilt(`#0 t40 @30 y5 ${part}\n#1 @30 y15 $EE $28 ${part}\n`);
	const fine = out.plan.voices.map((notes) => notes[0]?.fine ?? 0);
	check("keeps the second's $EE over the first", fine[0] === 0 && Math.abs(fine[1] - 0x28) <= 3, fine.join());
	check("on one instrument", out.plan.instruments.length === 1, `${out.plan.instruments.length}`);
	check(
		"which leaves both in tune with the original",
		comparison.tuning <= 3 && comparison.score >= 0.95,
		`${comparison.tuning} cents, ${percent(comparison.score)}`,
	);
	const traced = (cents: string): DspTrace =>
		traceSpc(core, build(`${OWN}#0 t40 @30 y5 ${part}\n#1 @30 y15 ${cents} ${part}\n`, [tone]).spc, {
			maxFrames: traceFrames(20),
		});
	const lost = compareTraces(traced("$EE $28"), traced(""), { voiceMap: [0, 1, -1, -1, -1, -1, -1, -1] });
	check(
		"and the comparison says how far out one without it is, every note in tolerance",
		lost.score === 1 && Math.abs(lost.tuning - (100 * 0x28) / 256 / 2) < 1.5,
		`${lost.tuning} cents, ${percent(lost.score)}`,
	);
	const alone = rebuilt(`#0 t40 @30 y5 ${part}\n#1 @30 y15 ${part}\n`);
	check("two in tune have none", !alone.body.includes("$EE"), alone.body.slice(0, 200));
}

section("voices: a vibrato through notes too short for it");
{
	const { body, comparison } = rebuilt("#0 t40 @30 v200 o4 $DE $20 $18 $40 [c2 d16 e16 d16 e16 d8 e8]8\n");
	check("is left on", count(body, "$DE") <= 2 && !body.includes("$DF"), body.slice(0, 300));
	check("and the song plays as it did", comparison.score >= 0.95, percent(comparison.score));
}

section("voices: brief notes on a slow attack");
{
	const missing: TraceDifference = {
		voice: 0,
		channel: 0,
		tick: 0,
		kinds: [],
		frame: null,
		ticks: 0,
		milliseconds: 0,
		cents: 0,
		left: 0,
		right: 0,
		volumeOf: null,
		echoOf: null,
		echoLevel: 0,
		pitchMoves: false,
	};
	const { out, body, comparison } = rebuilt(
		`#0 t50 @30 o4 v200 $ED $09 $E0 ${"c=4 r=20 e=4 r=8 g=4 r=8 ".repeat(8)}\n`,
	);
	check(
		"get as loud as they were, the driver cutting every note a little short",
		comparison.score === 1,
		`${percent(comparison.score)}: ${JSON.stringify(comparison.differences[0])}`,
	);

	const [first] = out.plan.voices[0];
	const named = keyOfDifference(
		noteKeys(out.plan),
		{ ...missing, voice: 0, channel: -1, tick: first.tick, frame: first.from.frame },
		out.channels,
	);
	const [, octave] = /o(\d) c/.exec(body) ?? [];
	check(
		"a difference is named by the note it is about as the text has it, 0 for o1 c",
		named === 12 * (Number(octave) - 1),
		`${named}, o${octave} c`,
	);
	const alone = keyOfDifference(
		noteKeys(out.plan),
		{ ...missing, voice: -1, channel: 0, tick: out.plan.voices[0][1].tick + 2, frame: null },
		out.channels,
	);
	check("and one the import has alone by its own", alone === (named ?? 0) + 4, `${alone}`);

	// `@2` is written five semitones off where it sounds.
	const { spc } = build("#amk 4\n#0 t50 @2 o4 v200 c4 e4 g4 c4\n");
	const stock = writeReconstructedSpc(read(spc, "stock"), traceSpc(core, spc, { maxFrames: traceFrames(10) }));
	const { from, tick } = stock.plan.voices[0][0];
	const plain = keyOfDifference(
		noteKeys(stock.plan),
		{ ...missing, voice: 0, channel: -1, tick, frame: from.frame },
		stock.channels,
	);
	check("a transposed stock instrument's by its letter", plain === 36 && /@2 .*o4 c/.test(stock.text), `${plain}`);
}
