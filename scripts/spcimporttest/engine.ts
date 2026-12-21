/** `spcimporttest`: what other engines do that AddmusicK's does not — a directory loaded as the song plays, a held voice struck again by its envelope, a song too long for ARAM as it was heard. */

import type { DspTrace, TraceNote } from "@amk/core/dsp-trace";
import { writeReconstructedSpc } from "@amk/import/spc";
import { fitEnvelopes, untilSilent } from "@amk/import/spc/trace-envelopes";
import { MOST_INSTRUMENTS, planTrace } from "@amk/import/spc/trace-notes";
import { decodeAdsr } from "@amk/spc/adsr";
import type { BrrSample } from "@amk/spc/brr";
import { compareTraces } from "@amk/spc/dsp-compare";
import { traceFrames, traceSpc } from "@amk/spc/dsp-trace";
import type { SpcCore } from "@amk/spc/wasm-host";
import { check, section } from "../harness";
import { build, compile, core, read, squareBrr } from "./support";

const SECOND = 32000;

/** `spc` traced with ARAM written to as it plays, as another engine would: each write once its frame comes. */
function tracedWith(
	spc: Uint8Array,
	seconds: number,
	writes: { frame: number; at: number; bytes: number[] }[],
): DspTrace {
	const left = [...writes].sort((a, b) => a.frame - b.frame);
	let frame = 0;
	const engine: SpcCore = Object.assign(Object.create(core) as SpcCore, {
		renderView(frames: number): Int16Array {
			while (left.length > 0 && left[0].frame <= frame) {
				const { at, bytes } = left.shift()!;
				core.aram().set(bytes, at);
			}

			frame += frames;
			return core.renderView(frames);
		},
	});
	return traceSpc(engine, spc, { maxFrames: traceFrames(seconds) });
}

/** The directory's address in an SPC, and an entry's four bytes there. */
const directoryOf = (spc: Uint8Array): number => spc[0x1015d] << 8;
const entryOf = (spc: Uint8Array, srcn: number): number[] => {
	const at = 0x100 + directoryOf(spc) + srcn * 4;
	return [...spc.subarray(at, at + 4)];
};

const low = squareBrr("low.brr", 4, 0x5);
const high = squareBrr("high.brr", 6, 0x7);
const TWO =
	'#amk 4\n#samples\n{\n"low.brr"\n"high.brr"\n}\n#instruments\n{\n"low.brr" $FF $E0 $B8 $04 $00\n"high.brr" $FF $E0 $B8 $04 $00\n}\n';

const same = (a: Uint8Array | undefined, b: BrrSample): boolean =>
	a?.length === b.data.length && a.every((byte, i) => byte === b.data[i]);

section("engine: a directory loaded as the song plays");
{
	const { spc } = build(`${TWO}#0 t48 @30 v200 o4 [c4 e4 g4 e4]8\n#1 r1 @31 v200 o3 [c4 g4]12\n`, [low, high]);
	// Saved before the second sample was set up: its entry points at one block at the end of ARAM.
	const early = spc.slice();
	early.set([0xff, 0xff, 0xff, 0xff], 0x100 + directoryOf(spc) + 4);
	const trace = tracedWith(early, 20, [{ frame: SECOND / 4, at: directoryOf(spc) + 4, bytes: entryOf(spc, 1) }]);
	const imported = read(early, "early");
	const out = writeReconstructedSpc(imported, trace, { group: null });
	const own = out.customSamples.map((srcn) => out.samples.samples[srcn]);
	check(
		"the sample a voice was heard on is written, not the one its entry held in the file",
		own.length === 2 && own.some(({ data }) => same(data, low)) && own.some(({ data }) => same(data, high)),
		own.map(({ name, data }) => `${name} ${data.length}`).join(", "),
	);
	check("each under a name of its own", new Set(own.map(({ name }) => name)).size === own.length);
	check("the file's own list is left as it was read", !imported.samples.samples.some(({ data }) => same(data, high)));

	const played = build(
		out.text,
		own.map(({ name, data, loopOffset }) => ({ sampleName: name, data, loopOffset })),
	);
	const comparison = compareTraces(trace, traceSpc(core, played.spc, { maxFrames: trace.frames, ticks: true }), {
		voiceMap: out.channels,
		pace: out.pace,
		passEnd: out.passEnd,
	});
	check(
		"and the import plays it",
		comparison.score >= 0.9 && !comparison.differences.some(({ kinds }) => kinds.includes("sample")),
		`${(comparison.score * 100).toFixed(1)}%`,
	);
}

section("engine: two samples through one entry");
{
	const { spc } = build(`${TWO}#0 t48 @30 v200 o4 [c4 e4 g4 e4]8 @31 c4\n`, [low, high]);
	const trace = tracedWith(spc, 12, [{ frame: 4 * SECOND, at: directoryOf(spc), bytes: entryOf(spc, 1) }]);
	const out = writeReconstructedSpc(read(spc, "swap"), trace, { group: null });
	check(
		"are two instruments, each on its own sample",
		out.plan.instruments.length === 2 && out.plan.instruments[0].srcn !== out.plan.instruments[1].srcn,
		JSON.stringify(out.plan.instruments.map(({ srcn, sample }) => ({ srcn, sample }))),
	);
}

/** How many notes voice 0 of a song is traced as, over its first pass. */
const strikes = (text: string, seconds: number): TraceNote[] =>
	traceSpc(core, build(text).spc, { maxFrames: traceFrames(seconds) }).notes.filter(({ voice }) => voice === 0);

section("engine: a held voice struck again by its envelope");
{
	// GAIN: $00-$7F set the level at once, $80-$9F take it down evenly, $A0-$BF by a share of it, $C0-$DF raise it.
	const hit = (fall: string): string => `$ED $80 $7F ^16 $ED $80 ${fall} ^8.`;
	const silent = strikes(`#amk 4\n#0 t40 @0 v220 o4 $ED $80 $7F c16 $ED $80 $9C ^8. ${hit("$9C").repeat(3)} r1^1\n`, 3);
	check("each hit that rises from silence is a note", silent.length === 4, `${silent.length}`);
	check(
		"on the sample still playing, at its pitch, and not keyed off",
		silent.every(({ sample, pitch }) => sample === silent[0].sample && pitch === silent[0].pitch) &&
			silent.slice(0, -1).every(({ keyedOff, end }, i) => !keyedOff && end === silent[i + 1].frame),
	);
	const ringing = strikes(
		`#amk 4\n#0 t40 @0 v220 o4 $ED $80 $7F c16 $ED $80 $B4 ^8. ${hit("$B4").repeat(3)} r1^1\n`,
		3,
	);
	check(
		"and each that rises from a hit still ringing",
		ringing.length === 4 && ringing.slice(0, -1).every(({ levels }) => levels.at(-1)!.value > 1),
		ringing.map(({ levels }) => levels.at(-1)?.value).join(),
	);
	check(
		"a hit's own rise is never the last of the one before it",
		[...silent, ...ringing].every(({ levels, peak }) => levels.length > 1 && levels.at(-1)!.value < peak / 2),
	);
	const swell = strikes("#amk 4\n#0 t40 @0 v220 o4 $ED $80 $7F c8 [$ED $80 $90 ^4 $ED $80 $CC ^4]3 r1^1\n", 4);
	check("a slow swell is one note", swell.length === 1, `${swell.length}`);
	const steps = strikes("#amk 4\n#0 t40 @0 v220 o4 $ED $80 $60 c8 [$ED $80 $48 ^16 $ED $80 $60 ^16]6 r1^1\n", 4);
	check("and so is a tremolo", steps.length === 1, `${steps.length}`);
}

/** A note whose level falls by `rate` a frame, its envelope written as it does. */
const falling = (frame: number, length: number, rate: number, of: Partial<TraceNote> = {}): TraceNote => {
	const levels = Array.from({ length: 40 }, (_, i) => (i * length) / 40)
		.map((at) => ({ frame: frame + at, value: Math.round(127 * Math.exp(-rate * at)) }))
		.filter(({ value }, i, all) => i === 0 || value !== all[i - 1].value);
	return {
		voice: 0,
		frame,
		end: frame + length,
		keyedOff: false,
		srcn: 0,
		sample: 1,
		pitch: 0x800,
		adsr1: 0,
		adsr2: 0,
		gain: 0x7f,
		left: 40,
		right: 40,
		peak: 127,
		noise: false,
		pitchMod: false,
		echo: false,
		pitches: [],
		volumes: [],
		envelopes: [{ frame: frame + 300, adsr1: 0, adsr2: 0, gain: 0x90 }],
		levels,
		...of,
	};
};

const traceOf = (notes: TraceNote[], frames: number): DspTrace => ({
	frames,
	step: 4,
	notes,
	samples: [],
	registers: new Uint8Array(128).fill(0x40),
	changes: [],
	directory: 0,
	tickFrames: null,
});

section("engine: envelopes fitted for a song with no room for them");
{
	const dying = falling(0, 20 * SECOND, 1 / 2000);
	const cut = untilSilent(dying);
	check(
		"a note left keyed on ends where it fell silent",
		cut.keyedOff && cut.end < SECOND && cut.end > SECOND / 8,
		`${cut.end}`,
	);
	const held = falling(0, SECOND, 0);
	check("one still sounding is left alone", untilSilent(held) === held);

	const fits = fitEnvelopes([cut, held], MOST_INSTRUMENTS);
	const [fast, still] = [fits.get(cut)!, fits.get(held)!];
	check(
		"a fall is written as an ADSR that falls, a level held as one that holds",
		fast.envelopes.length === 0 &&
			decodeAdsr(fast.adsr1, fast.adsr2).adsrEnabled &&
			decodeAdsr(still.adsr1, still.adsr2).sustain === 7 &&
			decodeAdsr(still.adsr1, still.adsr2).release === 0,
		JSON.stringify([fast, still].map((note) => decodeAdsr(note.adsr1, note.adsr2))),
	);
	const quiet = fitEnvelopes([falling(0, SECOND, 1 / 4000, { peak: 64 })], 1);
	check("a note that peaked at half is played at half its volume", Math.abs([...quiet.values()][0].left - 20) < 1);

	// 300 falls of their own on four samples, and an envelope moved in each.
	const many = Array.from({ length: 300 }, (_, i) =>
		falling(i * 8000, 7000, 1 / (300 * 1.015 ** i), { sample: 1 + (i % 4), srcn: i % 4 }),
	);
	const plan = planTrace(traceOf(many, 300 * 8000), { fitted: true });
	check(
		"the instruments stay within what the driver reads as a song's own",
		plan.fitted &&
			plan.instruments.length <= MOST_INSTRUMENTS &&
			new Set(plan.instruments.map((i) => i.sample)).size === 4,
		`${plan.instruments.length}`,
	);
	const struck = Array.from({ length: 300 }, (_, i) =>
		falling(i * 8000, 7000, 0, { gain: 0, adsr1: 0x80 | (i % 128), adsr2: 0xe0 + (i % 3), envelopes: [] }),
	);
	const forced = planTrace(traceOf(struck, 300 * 8000));
	check(
		"with or without being asked, where the notes are struck on more",
		forced.fitted && forced.instruments.length <= MOST_INSTRUMENTS,
		`${forced.instruments.length}`,
	);
}

section("engine: a loop whose envelopes are written a little late");
{
	const beat = 8000;
	const keys = [0, 7, 3, 10, 5, 12, 2, 9, 4, 11, 1, 8, 6, 14, 13, 15];
	const notes = Array.from({ length: 256 }, (_, step) => {
		// Four bars' worth of notes come round, the write that sets their envelope falling either side of 8 ms in.
		const key = keys[step % 16] + 2 * (Math.floor(step / 16) % 4);
		const at = step * beat;
		return falling(at, beat - 600, 1 / 3000, {
			pitch: Math.round(0x400 * 2 ** (key / 12)),
			envelopes: [{ frame: at + 200 + ((step * 37) % 120), adsr1: 0, adsr2: 0, gain: 0x90 }],
		});
	});
	const { loop, tempo } = planTrace(traceOf(notes, 256 * beat));
	const beats = ((loop?.length ?? 0) * tempo.stretches[0].frames) / beat;
	check("is found all the same", loop?.heard === true && Math.abs(beats - 64) < 0.2, `${beats.toFixed(2)} beats`);
}

section("engine: nothing sounds on in a song written plain");
{
	const { spc } = build("#amk 4\n#0 t40 @0 v220 o4 [$ED $80 $7F c16 $ED $80 $96 ^1^1]3\n#1 @1 v180 o3 [c4 g4]12\n");
	const trace = traceSpc(core, spc, { maxFrames: traceFrames(20) });
	for (const detail of ["full", "fitted", "plain"] as const) {
		const out = writeReconstructedSpc(read(spc, "held"), trace, { detail });
		check(`${detail}: the song compiles`, compile(out.text).data !== null);
		const again = traceSpc(core, build(out.text).spc, { maxFrames: traceFrames(20) });
		const longest = (of: DspTrace, voice: number): number =>
			Math.max(
				...of.notes.filter((note) => note.voice === voice).map((note) => (untilSilent(note).end - note.frame) / SECOND),
			);
		const [was, is] = [longest(trace, 0), longest(again, out.channels[0])];
		check(`${detail}: a note that dies away dies away`, is < was + 0.25, `${was.toFixed(2)}s, then ${is.toFixed(2)}s`);
	}
}
