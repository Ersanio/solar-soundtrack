/** `spcimporttest`: a rebuilt song read back as a porter would write it — its beat through late and dropped ticks, plain lengths under a gate, the stock instruments by number, notes by the pitch heard — and a file saved with its sides changed over. */

import type { TraceNote } from "@amk/core/dsp-trace";
import { NOTE_DURATIONS, noteSoundingTicks } from "@amk/core/hardcoded-tables";
import { writeReconstructedSpc } from "@amk/import/spc";
import { gateLengths } from "@amk/import/spc/trace-gates";
import { gridOf, isStraight } from "@amk/import/spc/trace-grid";
import {
	type TraceTempo,
	fitTempo,
	paceOf,
	stretchAt,
	strayed,
	tickFrames,
	withLoop,
} from "@amk/import/spc/trace-tempo";
import type { BrrSample } from "@amk/spc/brr";
import { compareTraces } from "@amk/spc/dsp-compare";
import { traceFrames, traceSpc, unmirror } from "@amk/spc/dsp-trace";
import { check, section } from "../harness";
import { STOCK, build, core, read } from "./support";

const struck = (voice: number, frame: number, of: Partial<TraceNote> = {}): TraceNote => ({
	voice,
	frame: Math.round(frame),
	end: Math.round(frame) + 3000,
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
	envelopes: [],
	levels: [{ frame: Math.round(frame), value: 127 }],
	...of,
});

/** A bar's rhythm, over and over, in ticks: quarters, eighths and sixteenths. */
const BAR = [24, 24, 12, 12, 24, 48, 24, 24];
const strikesOf = (count: number): number[] => {
	const ticks = [0];
	for (let i = 0; i < count; i++) {
		ticks.push(ticks[i] + BAR[i % BAR.length]);
	}

	return ticks;
};

/** The gaps a fit wrote between key-ons that are not the ones the rhythm has, at the scale it chose. */
function oddGaps(tempo: TraceTempo, ticks: readonly number[]): number {
	const scale = (tempo.beats[1].tick - tempo.beats[0].tick) / (ticks[1] - ticks[0]);
	return tempo.beats
		.slice(1)
		.filter(({ tick }, i) => Math.abs(tick - tempo.beats[i].tick - (ticks[i + 1] - ticks[i]) * scale) > 1e-6).length;
}

section("rhythm: the beat through an engine's dropped ticks");
{
	const unit = tickFrames(48);
	const ticks = strikesOf(160);
	// A tick is lost before every seventh key-on, and everything after it is late by one for good.
	const dropped = ticks.map((tick, i) => struck(0, (tick + Math.floor(i / 7)) * unit));
	const tempo = fitTempo(dropped);
	check("a dropped tick leaves every length what it was", oddGaps(tempo, ticks) === 0, `${oddGaps(tempo, ticks)} odd`);

	const at = tempo.beats.at(-1)!;
	const last = tempo.stretches.at(-1)!;
	const played = tempo.beats.find(({ tick }) => tick === last.tick)!.frame + (at.tick - last.tick) * last.frames;
	check("and the song as long as it was", Math.abs(played - at.frame) < 2 * unit, `${played - at.frame} frames`);

	// The second voice plays the first's notes five ticks later.
	const copied = [
		...ticks.map((tick) => struck(0, tick * unit)),
		...ticks.map((tick) => struck(1, (tick + 5) * unit, { left: 20, right: 20 })),
	].sort((a, b) => a.frame - b.frame);
	const { beats } = fitTempo(copied);
	const tickAt = new Map(beats.map(({ frame, tick }) => [frame, tick]));
	const behind = ticks.map((tick) => tickAt.get(Math.round((tick + 5) * unit))! - tickAt.get(Math.round(tick * unit))!);
	check("a voice that copies another stays as far behind it all the way", new Set(behind).size === 1, behind.join());
}

section("rhythm: one note late, and a passage late together");
{
	/** Eighths at `t24`, whose tick is 20 ms, each `late(i)` frames behind its beat: the ticks `strayed` moves them. */
	const unit = tickFrames(24);
	const moved = (late: (i: number) => number): number[] =>
		strayed(
			Array.from({ length: 40 }, (_, i) => ({ frame: i * 24 * unit + late(i), tick: i * 24 })),
			unit,
		).map(({ tick }, i) => tick - i * 24);
	const one = moved((i) => (i === 20 ? 580 : 0));
	check(
		"a note 18 ms off its beat goes on the tick it is struck on, alone",
		one.every((ticks, i) => ticks === (i === 20 ? 1 : 0)),
		one.join(),
	);
	const less = moved((i) => (i === 20 ? 480 : 0));
	check(
		"one 15 ms off stays",
		less.every((ticks) => ticks === 0),
		less.join(),
	);
	const together = moved((i) => 700 * Math.max(0, 1 - Math.abs(i - 20) / 12));
	check(
		"and so does a passage that falls further behind together",
		together.every((ticks) => ticks === 0),
		together.join(),
	);
}

section("rhythm: a song that changes tempo");
{
	const ticks = strikesOf(160);
	const [slow, fast] = [tickFrames(40), tickFrames(56)];
	const half = ticks[80];
	const frame = (tick: number): number => Math.min(tick, half) * slow + Math.max(0, tick - half) * fast;
	const tempo = fitTempo(ticks.map((tick) => struck(0, frame(tick))));
	check("keeps its lengths across the change", oddGaps(tempo, ticks) === 0, `${oddGaps(tempo, ticks)} odd`);
	const [first, last] = [tempo.stretches[0].frames, tempo.stretches.at(-1)!.frames];
	check("written at a t of its own", Math.abs(first / last / (slow / fast) - 1) < 0.02, `${first} then ${last}`);

	// A ritardando: every tick a little longer than the last.
	const slowing = ticks.map((tick) => struck(0, tick * fast + (tick * tick * fast) / (6 * ticks[160])));
	const bent = fitTempo(slowing);
	const strays = bent.beats.map(({ frame: heard, tick }) => {
		const stretch = stretchAt(bent, tick);
		return Math.abs(
			heard - bent.beats.find((beat) => beat.tick === stretch.tick)!.frame - (tick - stretch.tick) * stretch.frames,
		);
	});
	check("one that slows down does so in steps, no note far off", Math.max(...strays) < 1000, `${Math.max(...strays)}`);
}

section("rhythm: the beat it comes round on");
{
	/** Bars of a kick, a snare and a hat, by the ticks of a bar each is struck on. */
	const drums = (length: number, kick: number[], snare: number[], hat: number[]): TraceNote[] =>
		Array.from({ length: 24 }, (_, bar) =>
			[kick, snare, hat].flatMap((ticks, voice) =>
				ticks.map((tick) => struck(voice, (bar * length + tick) * tickFrames(42), { sample: voice + 1 })),
			),
		)
			.flat()
			.sort((a, b) => a.frame - b.frame);
	const barOf = (notes: readonly TraceNote[], length: number, metred = true): number => {
		const { beats } = fitTempo(notes, 0, metred);
		return beats.find(({ frame }) => frame === Math.round(length * tickFrames(42)))!.tick;
	};

	const whole = (bar: number, of: number): boolean => Number.isInteger(Math.log2(bar / of));
	// Swung eighths a third slower are straight ones: only what comes round on the beat tells them apart.
	const swing = drums(192, [0, 96], [48, 144], [0, 48, 80, 96, 144, 176]);
	const [swung, straight] = [barOf(swing, 192), barOf(swing, 192, false)];
	check("swung eighths are four beats to a bar", whole(swung, 192), `${swung} ticks`);
	check("which their ticks alone do not say", !whole(straight, 192), `${straight} ticks`);
	// 25 beats of the straight reading, which are 33 and a third of the swung one.
	const beats = (25 * 48 * 192) / straight;
	const metred = fitTempo(swing);
	const loopOf = (ticks: number): TraceTempo =>
		withLoop(metred, { start: 0, length: ticks * tickFrames(42) }, swing, 0);
	check(
		"unless a loop is whole beats only without it",
		loopOf(1536) === metred && loopOf(beats) !== metred,
		`${loopOf(1536) === metred} ${loopOf(beats) === metred}`,
	);
	const waltz = barOf(drums(144, [0], [48, 96], [0, 24, 48, 72, 96, 120]), 144);
	check("and a waltz is three", whole(waltz, 144), `${waltz} ticks`);
}

section("rhythm: a tempo that only wavers");
{
	const ticks = strikesOf(160);
	const [a, b] = [tickFrames(40), tickFrames(41)];
	const [first, second] = [ticks[56], ticks[112]];
	const frame = (tick: number): number =>
		Math.min(tick, first) * a + Math.max(0, Math.min(tick, second) - first) * b + Math.max(0, tick - second) * a;
	const { stretches } = fitTempo(ticks.map((tick) => struck(0, frame(tick))));
	check(
		"is written as one t",
		new Set(stretches.map(({ tempo }) => tempo)).size === 1,
		stretches.map(({ tempo }) => tempo).join(),
	);

	// One key-on in nine a tick late.
	const late = ticks.map((tick, i) => struck(0, (tick + (i % 9 === 4 ? 0.6 : 0)) * a));
	const odd = oddGaps(fitTempo(late), ticks);
	check("a key-on a little late is on its sixteenth", odd === 0, `${odd} odd`);
}

section("rhythm: a song put on its even grid");
{
	/** Key-ons `gap` frames apart, each other one `late` frames behind, over a kick and a snare every fourth. */
	const uneven = (gap: number, late: number, count = 128): TraceNote[] =>
		Array.from({ length: count }, (_, i) => [
			struck(0, i * gap + (i % 2) * late),
			...(i % 4 === 0 ? [struck(2, i * gap, { sample: 2 + ((i / 4) % 2) })] : []),
		]).flat();
	const gapsOf = ({ beats }: TraceTempo): string =>
		[...new Set(beats.slice(1).map(({ tick }, i) => tick - beats[i].tick))].sort((a, b) => a - b).join();
	const [sixteenth, triplet] = [12 * tickFrames(44), 8 * tickFrames(36)];

	// 148 ms and 125 ms by turns, as Capcom's driver plays sixteenths.
	const played = uneven(sixteenth, 370);
	const [literal, even] = [fitTempo(played), fitTempo(played, 0, true, true)];
	check("sixteenths played long and short are written so", gapsOf(literal) !== "12", gapsOf(literal));
	check("and as plain sixteenths where asked", gapsOf(even) === "12", gapsOf(even));

	// A quarter a beat, and one of triplets, so the beat is known from the notes.
	const beat = 3 * triplet;
	const threes = Array.from({ length: 48 }, (_, i) => i * beat).flatMap((at, i) =>
		(i % 2 ? [0, 1, 2] : [0]).map((third) => struck(0, at + third * triplet + (third % 2) * 300)),
	);
	const threesGaps = gapsOf(fitTempo(threes, 0, true, true));
	check("triplets stay thirds of a beat", ["8,24", "16,48"].includes(threesGaps), threesGaps);

	// Steps of no common length, up to a second.
	let at = 0;
	const free = Array.from({ length: 128 }, (_, i) => struck(0, (at += 5000 + ((i * 7919) % 9973) * 2.7)));
	const [asIs, tried] = [fitTempo(free), fitTempo(free, 0, true, true)];
	const none = gridOf(
		free.map(({ frame }) => frame),
		tickFrames(40),
	);
	check("steps of no common length are on no grid", none === null, `${none?.frames}`);
	check(
		"a song on no grid is left as it was",
		!tried.grid && JSON.stringify(tried) === JSON.stringify(asIs),
		gapsOf(tried),
	);

	const melody = played.filter(({ voice }) => voice === 0);
	const echoed = [...played, ...melody.map((note) => struck(1, note.frame + 3 * tickFrames(44), { left: 20 }))].sort(
		(a, b) => a.frame - b.frame,
	);
	const { beats, grid } = fitTempo(echoed, 0, true, true);
	const tickAt = new Map(beats.map(({ frame, tick }) => [frame, tick]));
	const behind = new Set(
		melody.map(({ frame }) => tickAt.get(Math.round(frame + 3 * tickFrames(44)))! - tickAt.get(frame)!),
	);
	check(
		"a voice that copies another keeps its delay, a quarter of a place",
		behind.size === 1 && behind.has(grid!.unit / 4),
		`${[...behind].join()} of ${grid!.unit}`,
	);

	// 128 places are 32 beats of sixteenths and no whole number of triplets' beats.
	const long = uneven(8 * tickFrames(38), 300, 257);
	const thirds = fitTempo(long, 0, true, true, [8]);
	const loop = { start: 0, length: 128 * 8 * tickFrames(38) };
	const told = withLoop(thirds, loop, long, 0, true);
	const ticks = told.beats.find(({ frame }) => frame === Math.round(loop.length))!.tick;
	check("a loop that is no whole beats tells triplets from sixteenths", ticks % 48 === 0, `${ticks} ticks`);
	check("at a tempo the driver keeps up with", told.stretches[0].tempo <= 50, `t${told.stretches[0].tempo}`);

	const round = (every: number): Set<number>[] => [new Set(Array.from({ length: 40 }, (_, i) => i * every))];
	check("what comes round after eight places is straight", isStraight(round(8)));
	check("and after six is not", !isStraight(round(6)));

	const clock = paceOf(even, null);
	const lates = even.grid!.late.get(even.beats[0].frame)! - even.grid!.late.get(even.beats.at(-1)!.frame)!;
	const heard = even.beats.at(-1)!.frame - even.beats[0].frame;
	const span = clock.at(-1)!.original - clock[0].original;
	check(
		"from place to place, however late the notes on them",
		Math.abs(lates) > 100 && Math.abs(span - heard - lates) < 1,
		`${span} of ${heard}, ${lates}`,
	);
	const rate = (clock.at(-1)!.imported - clock[0].imported) / (clock.at(-1)!.original - clock[0].original);
	const run = 12 * tickFrames(even.stretches[0].tempo);
	check(
		"the comparison's clock runs by the grid",
		Math.abs(rate - run / sixteenth) < 1e-3,
		`${rate} ${run / sixteenth}`,
	);
}

section("rhythm: the comparison's clock");
{
	const [a, b] = [tickFrames(40), tickFrames(56)];
	const tempo: TraceTempo = {
		stretches: [
			{ tick: 0, tempo: 40, frames: a },
			{ tick: 100, tempo: 56, frames: b },
		],
		beats: [0, 100, 200, 300, 400].map((tick) => ({
			tick,
			frame: Math.min(tick, 100) * a + Math.max(0, tick - 100) * b,
		})),
	};
	const length = 100 * (a + b);
	const pace = paceOf(tempo, { start: 0, length });
	const second = pace.filter(({ original }) => original >= length - 1);
	check(
		"a loop's second pass runs at the tempos of the first",
		second.some(({ original }) => Math.abs(original - (length + 100 * a)) < 2) &&
			pace.every(({ original, imported }) => Math.abs(original - imported) < 2),
		JSON.stringify(pace),
	);
	const last = paceOf(tempo, { start: 0, length, ticks: 201 }).find(({ original }) => Math.abs(original - length) < 1);
	check(
		"and for the ticks it is written",
		last !== undefined && Math.abs(last.imported - length - b) < 2,
		`${last?.imported} for ${length + b}`,
	);
}

section("rhythm: lengths under a gate");
{
	const sounding = noteSoundingTicks(24, NOTE_DURATIONS[3]);
	const short = gateLengths(Array.from({ length: 8 }, () => ({ ticks: 24, sounds: sounding, moves: false })));
	check(
		"notes that sound half their time are written whole under one q",
		short.every(({ ticks, gate }) => ticks === 24 && noteSoundingTicks(24, NOTE_DURATIONS[gate]) === sounding) &&
			new Set(short.map(({ gate }) => gate)).size === 1,
		JSON.stringify(short),
	);
	const brief = [1, 2, 3, 4, 5, 6, 7].map((sounds) => ({ ticks: 48, sounds, moves: false }));
	const kept = gateLengths(brief).map(({ ticks, gate }) => noteSoundingTicks(ticks, NOTE_DURATIONS[gate]));
	check("a short note sounds exactly as long as it was heard", kept.join() === "1,2,3,4,5,6,7", kept.join());
	const [moving] = gateLengths([{ ticks: 48, sounds: 20, moves: true }]);
	check("one that moves keeps the full gate", moving.gate === 7, JSON.stringify(moving));
}

/** `text` traced and rebuilt beside the `#default` set, and played again. */
function rebuilt(text: string, extra: readonly BrrSample[] = []): { text: string; score: number } {
	const { spc } = build(text, extra);
	const trace = traceSpc(core, spc, { maxFrames: traceFrames(30) });
	const out = writeReconstructedSpc(read(spc, "stock"), trace, { group: "default" });
	const own = out.customSamples.map((i) => {
		const { name, data, loopOffset } = out.samples.samples[i];
		return { sampleName: name, data, loopOffset };
	});
	const again = traceSpc(core, build(out.text, own).spc, { maxFrames: trace.frames, ticks: true });
	return {
		text: out.text,
		score: compareTraces(trace, again, { voiceMap: out.channels, pace: out.pace, passEnd: out.passEnd }).score,
	};
}

section("rhythm: a whole song evened out");
{
	// Two bars whose sixteenths are 13 ticks and 11 by turns, the last of them two short.
	const keys = ["c", "d", "e", "f", "g", "a", "b", "c", "e", "g", "a", "d", "f", "b", "g", "e"];
	const melody = [...keys, ...[...keys].reverse()].map((key, i) => `${key}=${i === 31 ? 9 : i % 2 ? 11 : 13}`);
	const { spc } = build(
		`#amk 4\n#0 w200 t60 @0 v200 q7F o4 ${melody.join(" ")}\n#1 @2 v200 q7F o3 [[c4 g4]]3 c4 g=46\n`,
	);
	const trace = traceSpc(core, spc, { maxFrames: traceFrames(30) });
	const [literal, even] = [false, true].map((asked) =>
		writeReconstructedSpc(read(spc, "even"), trace, { group: "default", even: asked }),
	);
	const without = writeReconstructedSpc(read(spc, "even"), trace, { group: "default" });
	check("is written as it was played unless asked", literal.text === without.text && literal.plan.evened === null);
	const unasked = writeReconstructedSpc(read(spc, "even"), trace, { group: "default", even: "auto" });
	check("evened out where the importer picks", unasked.text === even.text, "left");
	const steady = build("#amk 4\n#0 w200 t60 @0 v200 q7F o4 [c8 d16 e16 g8 a8 f16 g16 e8 d8 c8]6\n").spc;
	const heard = traceSpc(core, steady, { maxFrames: traceFrames(30) });
	const [left, asked, picked] = ([false, true, "auto"] as const).map((how) =>
		writeReconstructedSpc(read(steady, "even"), heard, { group: "default", even: how }),
	);
	check(
		"and one that plays evenly left as it is",
		asked.plan.evened !== null && picked.plan.evened === null && picked.text === left.text,
		JSON.stringify([asked.plan.evened, picked.plan.evened]),
	);
	const lengths = even.plan.voices[0].slice(0, 31).map(({ ticks }) => ticks);
	check("its sixteenths all alike", lengths.length === 31 && lengths.every((ticks) => ticks === 12), lengths.join());
	const loops = [literal, even].map(({ plan }) => plan.loop!.length);
	check(
		"its loop whole beats, and not the length it was played at",
		loops[1] === 384 && loops[0] !== 384,
		loops.join(),
	);
	const { notes, furthest } = even.plan.evened!;
	check("and the notes moved told", notes > 0 && furthest > 3 && furthest < 25, `${notes} by up to ${furthest} ms`);
}

section("rhythm: stock instruments and the pitch heard");
{
	const { text, score } = rebuilt(
		"#amk 4\n#0 t48 @0 v200 y15 o4 [c8 e16 g16 > c8 < b8]12\n#1 @1 v180 y10 o3 [a8 e8 f8 g8]12\n",
	);
	check(
		"are played by number, with no instrument of the song's own",
		/@0\b/.test(text) && /@1\b/.test(text) && !text.includes("#instruments"),
		text.slice(0, 300),
	);
	check(
		"their notes on the letters and lengths they were written on, and the sides as they were",
		/@0 .*y15 o4 c8 e16 g16 > c8 < b8/.test(text) && /@1 .*y10 o3 a8 e8 f8 g8/.test(text),
		text.slice(0, 300),
	);
	check("and play as they did", score >= 0.95, `${(score * 100).toFixed(1)}%`);

	const oneShot = STOCK[0].samples.find(({ data }) => (data[data.length - 9] & 3) === 1)!;
	const padded = new Uint8Array(oneShot.data.length + 27);
	padded.set(oneShot.data);
	padded[oneShot.data.length - 9] &= 0xfc;
	padded[padded.length - 9] = 1;
	const long: BrrSample = { sampleName: "long.brr", data: padded, loopOffset: 0 };
	const own = '#amk 4\n#samples\n{\n"long.brr"\n}\n#instruments\n{\n"long.brr" $FF $E0 $B8 $04 $00\n}\n';
	const trimmed = rebuilt(`${own}#0 t48 @30 v200 o4 [c4 e4 g4 e4]6\n`, [long]);
	check(
		"a stock one-shot with silent blocks after it is the stock one",
		!trimmed.text.includes("stock 00") && trimmed.score >= 0.9,
		`${oneShot.name}, ${(trimmed.score * 100).toFixed(1)}%: ${trimmed.text.slice(0, 300)}`,
	);
}

section("rhythm: a file saved with its sides changed over");
{
	const registers = new Uint8Array(128);
	const sides = [
		[36, 6],
		[10, 30],
		[25, 12],
	];
	const notes = (first: (pair: number[]) => number[]): TraceNote[] =>
		sides.flatMap((pair, voice) =>
			[first(pair), pair, pair].map(([left, right], i) => struck(voice, i * 8000 + voice, { left, right })),
		);
	sides.forEach(([left, right], voice) => registers.set([right, left], voice * 0x10));
	const heard = notes(([left, right]) => [right, left]);
	unmirror(heard, registers);
	check(
		"plays its first notes on the sides of those after",
		heard.every(({ voice, left, right }) => left === sides[voice][0] && right === sides[voice][1]),
		heard.map(({ left, right }) => `${left}/${right}`).join(" "),
	);

	const plain = new Uint8Array(128);
	sides.forEach((pair, voice) => plain.set(pair, voice * 0x10));
	const moved = notes((pair) => pair);
	moved[1].left = 6;
	moved[1].right = 36;
	unmirror(moved, plain);
	check(
		"and one saved the right way round is left alone",
		moved[0].left === 36 && moved[3].left === 10 && moved[6].left === 25,
		moved.map(({ left, right }) => `${left}/${right}`).join(" "),
	);
}
