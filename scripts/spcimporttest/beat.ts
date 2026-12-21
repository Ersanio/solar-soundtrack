/** `spcimporttest`: the beat a listener would tap, found through an engine's uneven timing, and the notes put on it — the tempo four fifths too fast that also makes the loop whole, a pickup, triplets among sixteenths, and a song on no one beat. */

import type { TraceNote } from "@amk/core/dsp-trace";
import { type TraceTempo, fitTempo, onBeat, withLoop, worthEvening } from "@amk/import/spc/trace-tempo";
import { check, section } from "../harness";

const struck = (voice: number, frame: number): TraceNote => ({
	voice,
	frame: Math.round(frame),
	end: Math.round(frame) + 2000,
	keyedOff: true,
	srcn: voice,
	sample: voice + 1,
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
});

/** Frames a tick lasts at `bpm`, 48 to the beat. */
const tickAt = (bpm: number): number => (32000 * 60) / bpm / 48;
/** An engine that looks at its song every 23 ms, as Capcom's does: a note waits for the next look. */
const LOOK = 730;
const looked = (frame: number): number => Math.ceil(frame / LOOK) * LOOK;

/** A tune in ticks: eighths and sixteenths, a bass on the beat, and drums on two and four. */
const TUNE = [0, 24, 36, 48, 72, 96, 108, 120, 144, 156, 168, 180];
const BASS = [0, 48, 96, 120, 144];
const DRUMS = [48, 144];
const LEAD_TRIPLETS = [0, 16, 32, 48, 72, 96, 108, 120, 144, 160, 176];

/** `bars` bars of it from `pickup` ticks into one, each note struck where the engine next looks. */
function played(bpm: number, bars: number, { lead = TUNE, pickup = 0, late = looked } = {}): TraceNote[] {
	const frames = tickAt(bpm);
	const notes = [lead, BASS, DRUMS].flatMap((ticks, voice) =>
		Array.from({ length: bars }, (_, bar) => ticks.map((tick) => bar * 192 + tick))
			.flat()
			.filter((tick) => tick >= pickup)
			.map((tick) => struck(voice, late(tick * frames))),
	);
	return notes.sort((a, b) => a.frame - b.frame || a.voice - b.voice);
}

const bpmOf = (tempo: TraceTempo): number => tempo.grid?.bpm ?? 0;
const near = (found: number, bpm: number): boolean => Math.abs(found / bpm - 1) < 0.01;
/** The gaps a voice's notes were put at, in ticks. */
function gapsOf(tempo: TraceTempo, notes: readonly TraceNote[], voice: number): number[] {
	const ticks = new Map(tempo.beats.map(({ frame, tick }) => [frame, tick]));
	const own = notes.filter((note) => note.voice === voice).map(({ frame }) => ticks.get(frame) ?? -1);
	return own.slice(1).map((tick, i) => tick - own[i]);
}

const heard = (notes: readonly TraceNote[]): TraceTempo => onBeat(fitTempo(notes, 0, true, true), notes, 0);

section("beat: found through an uneven engine");
{
	const found = [89.4, 109.8, 125, 150].map((bpm) => bpmOf(heard(played(bpm, 16))));
	check(
		"the tempo tapped, not one with finer ticks",
		found.every((bpm, i) => near(bpm, [89.4, 109.8, 125, 150][i])),
		found.map((bpm) => bpm.toFixed(1)).join(),
	);
	const fast = bpmOf(heard(played(170.5, 16)));
	check("a very fast one at half, as a song is more often written", near(fast, 85.25), fast.toFixed(1));
	const notes = played(89.4, 16);
	const tempo = heard(notes);
	const gaps = new Set(gapsOf(tempo, notes, 0));
	check("one tempo all through", tempo.stretches.length === 1, `${tempo.stretches.length} stretches`);
	check("and plain lengths", [...gaps].sort((a, b) => a - b).join() === "12,24", [...gaps].join());
}

section("beat: a loop whole at a tempo five fourths of the song's");
{
	// 16 bars are 64 beats, and 80 at five fourths of the tempo, whose finer ticks the notes fall nearer.
	const notes = played(89.4, 32);
	const length = Math.round(tickAt(89.4) * 192 * 16);
	const beatsOf = ({ stretches }: TraceTempo): number => length / stretches[0].frames / 48;
	const followed = withLoop(fitTempo(notes), { start: 0, length }, notes, 0);
	check("the ticks alone make it no 64 beats", Math.abs(beatsOf(followed) - 64) > 1, beatsOf(followed).toFixed(2));
	const beats = beatsOf(onBeat(followed, notes, 0));
	check("and the beat does", Math.abs(beats - 64) < 0.2, beats.toFixed(2));
}

section("beat: a pickup, and triplets among sixteenths");
{
	const pickup = played(89.4, 16, { pickup: 180 });
	const late = heard(pickup);
	const tick = late.beats[1].tick;
	check("starts a sixteenth before the bar", near(bpmOf(late), 89.4) && tick === 12, `${bpmOf(late)}, ${tick} ticks`);
	// Two ticks tell a triplet from a dotted length, so this engine looks twice as often.
	const finer = (frame: number): number => Math.ceil(frame / 365) * 365;
	const notes = played(89.4, 16, { lead: LEAD_TRIPLETS, late: finer });
	const gaps = gapsOf(heard(notes), notes, 0).slice(0, 10).join();
	check("both are written as they are", gaps === "16,16,16,24,24,12,12,24,16,16", gaps);
}

section("beat: a song on no one beat");
{
	const first = played(89.4, 8);
	const from = tickAt(89.4) * 192 * 8;
	const both = [...first, ...played(131, 8).map((note) => struck(note.voice, note.frame + from))];
	const changed = heard(both);
	check("one that changes tempo is not put on either", !changed.grid?.bpm, `${changed.grid?.bpm}`);
	let seed = 7;
	const any = Array.from({ length: 200 }, () => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return (seed / 0x7fffffff) * 32000 * 40;
	}).sort((a, b) => a - b);
	const none = heard(any.map((frame, i) => struck(i % 3, frame)));
	check("nor is one struck anywhere", !none.grid?.bpm, `${none.grid?.bpm}`);
}

section("beat: put on it unasked only where the song gains");
{
	const uneven = played(89.4, 16);
	check("an uneven engine's notes are", worthEvening(heard(uneven), fitTempo(uneven), uneven), "left");

	// A steady run at `lengths` ticks by turns, each tick `frames` long.
	const run = Array.from({ length: 64 }, (_, i) => struck(0, i * 5000));
	const written = (lengths: readonly number[], frames: number): TraceTempo => {
		let tick = 0;
		const beats = run.map(({ frame }, i) => ({ frame, tick: i === 0 ? 0 : (tick += lengths[i % lengths.length]) }));
		return { stretches: [{ tick: 0, tempo: 38, frames }], beats };
	};

	const [plain, odd] = [written([12], 5000 / 12), written([15], 5000 / 15)];
	check("nor are an even one's left on odd lengths", worthEvening(plain, odd, run), "left");
	check("on plain ones they are", !worthEvening(plain, plain, run), "moved");
	check("and where they would play less evenly", !worthEvening(written([16, 18], 5000 / 17), odd, run), "moved");
}
