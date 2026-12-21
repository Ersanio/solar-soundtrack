/** `spcimporttest`: the DSP trace of a Solar-built SPC held to the walk — every key-on on its channel and tick, key-offs, samples by their bytes — which pins `SpcCore.voiceStates`' offsets into the vendored `spc.wasm`. */

import type { DspTrace, TraceNote } from "@amk/core/dsp-trace";
import { cutShort, pitchLevels, planTrace } from "@amk/import/spc/trace-notes";
import { fitTempo, tickFrames, tickOf } from "@amk/import/spc/trace-tempo";
import { writeTraceSong } from "@amk/import/spc/trace-write";
import { TRACE_STEP, tickAtFrame, traceSpc } from "@amk/spc/dsp-trace";
import { walkSong } from "@amk/spc/song-walk";
import { VOICE_STATE_WORDS } from "@amk/spc/wasm-host";
import { check, info, section } from "../harness";
import { ARAM, build, core, random, read } from "./support";

/** Every key-on the walk plays and the trace sees, as `channel@tick`, held to each other over one pass. */
function keyOns(name: string, text: string): void {
	const built = build(text);
	const timeline = walkSong(built.data, ARAM);
	const trace = traceSpc(core, built.spc, { maxFrames: 32000 * 120, ticks: true, untilTick: timeline.ticks + 1 });
	check(`${name}: ticks counted to the end of the pass`, (trace.tickFrames?.length ?? 0) === timeline.ticks + 1);
	const walked = timeline.notes.map((n) => `${n.channel}@${n.tick}`).sort();
	// The pass's last tick is counted as the loop comes round, so its key-ons are the next pass's.
	const seen = trace.notes
		.map((n) => ({ voice: n.voice, tick: tickAtFrame(trace.tickFrames ?? [], n.frame) }))
		.filter((n) => n.tick < timeline.ticks)
		.map((n) => `${n.voice}@${n.tick}`)
		.sort();
	const heard = new Set(seen);
	const played = new Set(walked);
	const missing = walked.filter((key) => !heard.has(key));
	const extra = seen.filter((key) => !played.has(key));
	check(
		`${name}: the trace sees every key-on the walk plays, on its channel and tick`,
		walked.length > 0 && missing.length === 0 && extra.length === 0 && walked.length === seen.length,
		`walk ${walked.length}, trace ${seen.length}; missing ${missing.slice(0, 8).join(" ")}; extra ${extra.slice(0, 8).join(" ")}`,
	);
}

section("observe: key-ons against the walk");

keyOns("one channel", "#amk 4\n#0 t60 @0 o4 v200 c8 c8 c8 d8 e4 e4 r4 c2\n");
keyOns("a voice keyed on again on the next tick", "#amk 4\n#0 t50 @0 o4 l192 c c c c c c c c c c c c r4 d32 d32 d32\n");
keyOns(
	"eight channels at once",
	"#amk 4\n" + Array.from({ length: 8 }, (_, ch) => `#${ch} t80 @${ch} o4 v180 [c8 d16 e16]4 r4 g4`).join("\n") + "\n",
);
keyOns(
	"loops, calls and drums",
	"#amk 4\n#0 t70 @0 o4 (1)[c8 d8]2 e4 (1)3\n#1 @21 c8 @22 c8 [[@23 c16 c16]]3 r4\n#6 @24 c4 c4 c8 c8\n",
);
keyOns("a fast tempo", "#amk 4\n#0 t200 @0 o4 l16 [c d e f g a b > c <]4\n#1 @1 o3 l8 [c g]8\n");

section("observe: key-offs, samples and voice state");
{
	const built = build("#amk 4\n#0 t60 @0 o4 v200 q3F c4 r4 q7F d4 @1 e4 @0 f4\n");
	const trace = traceSpc(core, built.spc, { maxFrames: 32000 * 6 });
	const notes = trace.notes.filter((n) => n.voice === 0).slice(0, 4);
	check(
		"four key-ons on voice 0 in the first pass",
		notes.length === 4 && notes[3].frame < 32000 * 3,
		`${notes.length}`,
	);
	// The env_mode offset: a key-off is the release phase the driver starts two ticks before a note's end.
	check(
		"every note is keyed off, before the next key-on",
		notes.every((n, i) => n.keyedOff && n.end < (notes[i + 1]?.frame ?? Infinity)),
		notes.map((n) => `${n.frame}-${n.end} ${n.keyedOff}`).join(", "),
	);
	check(
		"q3F's note is released sooner than q7F's",
		notes.length === 4 && notes[0].end - notes[0].frame < notes[1].end - notes[1].frame,
	);
	check("the trace reads every four frames", trace.step === TRACE_STEP && TRACE_STEP === 4);
	check(
		"a sample carries one hash wherever it plays, another sample another",
		notes[0]?.sample === notes[3]?.sample && notes[0]?.sample !== notes[2]?.sample,
	);
	check("SRCN is the instrument's sample", notes[0]?.srcn === 0 && notes[2]?.srcn === 1);
	check("the envelope reached a peak", (notes[0]?.peak ?? 0) > 0x40, `${notes[0]?.peak}`);
	check("a key-on's pitch is set", (notes[0]?.pitch ?? 0) > 0 && notes[0]?.pitch !== notes[1]?.pitch);
	check("DIR as the trace began", trace.directory === built.spc[0x1015d]);

	// The voice state read directly: a sounding voice's envelope is up and its BRR block inside its sample.
	core.loadSpc(build("#amk 4\n#0 @0 o4 v255 c1^1\n").spc);
	core.muteVoices(0);
	core.renderView(32000 / 2);
	const states = new Int32Array(8 * VOICE_STATE_WORDS);
	core.voiceStates(states);
	const aram = core.aram();
	const dir = core.dspRegisters()[0x5d] << 8;
	const start = aram[dir] | (aram[dir + 1] << 8);
	const [delay, mode, envelope, brr] = states;
	info(`  voice 0: kon_delay ${delay}, env_mode ${mode}, env ${envelope}, brr_addr $${brr.toString(16)}`);
	check("kon_delay has run down", delay === 0);
	check("env_mode is past the attack (decay or sustain)", mode === 2 || mode === 3, `${mode}`);
	check("env is a level out of $7FF, and up", envelope > 0 && envelope <= 0x7ff, `${envelope}`);
	check(
		"brr_addr is a block of the voice's sample",
		brr >= start && brr < start + 0x4000 && (brr - start) % 9 === 0,
		`$${brr.toString(16)} from $${start.toString(16)}`,
	);
	check(
		"a silent voice reads as released",
		states[VOICE_STATE_WORDS + 1] === 0 && states[VOICE_STATE_WORDS] === 0,
		`${states[VOICE_STATE_WORDS]} ${states[VOICE_STATE_WORDS + 1]}`,
	);
}

section("observe: the tempo a trace fits");
for (const tempo of [30, 45, 60, 82, 120]) {
	const built = build(`#amk 4\n#0 t${tempo} @0 o4 l8 [c d e c e4 g4 c16 d16 e8 r4]6\n#1 @1 o3 [c4 g4]12\n`);
	const trace = traceSpc(core, built.spc, { maxFrames: 32000 * 20, ticks: true });
	const ticks = trace.tickFrames ?? [];
	const measured = (ticks[ticks.length - 1] - ticks[0]) / (ticks.length - 1);
	check(
		`t${tempo}: the driver's tick lasts tickFrames(t) frames, to 0.5%`,
		Math.abs(measured / tickFrames(tempo) - 1) < 0.005,
		`${measured.toFixed(2)} vs ${tickFrames(tempo).toFixed(2)}`,
	);
	// A tempo and its half put these key-ons on a grid alike, so the fit is held to a whole number of the
	// driver's ticks and to the tick it puts each key-on on, not to naming the tempo written.
	const fitted = fitTempo(trace.notes);
	const ratio = fitted.stretches[0].frames / tickFrames(tempo);
	const whole = ratio < 1 ? 1 / Math.round(1 / ratio) : Math.round(ratio);
	check(
		`t${tempo}: fitTempo's tick is a whole number of the driver's, or a whole share of one`,
		Math.abs(ratio / whole - 1) < 0.02,
		`t${fitted.stretches[0].tempo}, ${ratio.toFixed(3)} ticks of t${tempo} to one`,
	);
	// The driver strikes the song's first key-ons late, and those of each repeat, which a rebuilt song
	// never writes (the song is 1152 ticks, #1's twelve c4 g4). Every other key-on is held to the tick
	// the driver played it on, counted from the first after the start.
	const first = tickAtFrame(ticks, trace.notes[0].frame);
	const driverTick = (frame: number) => tickAtFrame(ticks, frame) - first;
	const placed = trace.notes.filter((n) => driverTick(n.frame) > 0 && driverTick(n.frame) % 1152 !== 0);
	const from = placed[0];
	const misplaced = placed.filter(
		(n) =>
			(tickOf(fitted, n.frame) - tickOf(fitted, from.frame)) * whole !== driverTick(n.frame) - driverTick(from.frame),
	);
	check(
		`t${tempo}: and puts every key-on on the tick the driver played it on`,
		misplaced.length === 0,
		`${misplaced.length} of ${trace.notes.length}`,
	);
}

/** A note as a trace holds one, with only what the plan reads of it. */
function struck(voice: number, frame: number, end: number, pitches: [number, number][] = []): TraceNote {
	return {
		voice,
		frame,
		end,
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
		pitches: pitches.map(([at, semis]) => ({ frame: frame + at, value: Math.round(0x1000 * 2 ** (semis / 12)) })),
		volumes: [],
		envelopes: [],
		levels: [{ frame, value: 127 }],
	};
}

section("observe: a tempo the driver keeps up with");
{
	// Eight voices struck 11 ms after one another, on a timer no tempo matches: the gap is the engine's own.
	const notes: TraceNote[] = [];
	for (let beat = 0; beat < 60; beat++) {
		for (let voice = 0; voice < 8; voice++) {
			const frame = Math.round(beat * 5313.7 + ((beat * 7919) % 211)) + voice * 352;
			notes.push(struck(voice, frame, frame + 5000));
		}
	}

	const [{ tempo }] = fitTempo(notes).stretches;
	check("voices struck one after another are no rhythm: t70 or slower", tempo <= 70 && tempo >= 20, `t${tempo}`);
}

section("observe: the semitones a note is held on");
{
	const levels = (length: number, pitches: [number, number][]): string =>
		pitchLevels(struck(0, 0, length, pitches))
			.map((level) => `${level.frame}:${level.semis}`)
			.join(" ");
	const slur = levels(12000, [
		[1500, 1],
		[8000, 0],
		[11900, -4],
	]);
	check("a slur's steps, and not the next note's pitch at the end", slur === "0:0 1500:1 8000:0", slur);
	const swing = Array.from({ length: 40 }, (_, i): [number, number] => [400 * (i + 1), Math.sin(i / 2)]);
	check("a vibrato a semitone either way stays on its note", levels(17000, swing) === "0:0", levels(17000, swing));
	const late = levels(17000, [[900, 2], ...swing.slice(3).map(([at, semis]): [number, number] => [at, 2 + semis / 2])]);
	check("and one on a note slurred to is a step and no more", late === "0:0 900:2", late);
}

section("observe: a song that ends on a repeat");
{
	const roll = "#amk 4\n?\n#0 t50 @0 o4 v200 c4 e4 g4 c4 r1^1^2\n#1 @21 v200 r1 [c32]48 r2\n";
	const ended = planTrace(traceSpc(core, build(roll).spc, { maxFrames: 32000 * 30 }));
	check("a drum roll and then silence is no loop", ended.loop === null, JSON.stringify(ended.loop));
	const goes = "#amk 4\n#0 t50 @0 o4 v200 c4 e4 g4 c4\n#1 @21 v200 [c8]8\n";
	const looped = planTrace(traceSpc(core, build(goes).spc, { maxFrames: 32000 * 30 }));
	check("a song heard repeating to the end of the trace is", looped.loop?.heard === true, JSON.stringify(looped.loop));

	// An engine late by up to 20 ms, never the same twice, and a stray sound effect: the loop still holds.
	const next = random(5);
	const late = (): number => Math.round(next() * 640);
	const notes: TraceNote[] = [];
	const beat = 8000;
	const keys = Array.from({ length: 128 }, () => Math.floor(next() * 24));
	for (let step = 0; step < 300; step++) {
		const at = 1 + step * beat;
		const key = step < 4 ? 30 + step : keys[(step - 4) % 128];
		notes.push({ ...struck(0, at + late(), at + beat - 700), pitch: Math.round(0x400 * 2 ** (key / 12)) });
		notes.push({ ...struck(1, at + late(), at + beat - 700), pitch: Math.round(0x400 * 2 ** (((key * 5) % 24) / 12)) });
	}

	notes.push({ ...struck(2, 1200000, 1210000), srcn: 9, sample: 9 });
	notes.sort((a, b) => a.frame - b.frame);
	const trace = (frames: number): DspTrace => ({
		frames,
		step: 4,
		notes: notes.filter((note) => note.frame < frames),
		registers: new Uint8Array(128),
		changes: [],
		samples: [],
		directory: 0,
		tickFrames: null,
	});
	const plan = planTrace(trace(300 * beat));
	const period = ((plan.loop?.length ?? 0) * plan.tempo.stretches[0].frames) / beat;
	const start = ((plan.loop?.start ?? 0) * plan.tempo.stretches[0].frames) / beat;
	check(
		"a loop whose notes come back late, and a stray one never, is found",
		plan.loop?.heard === true && Math.abs(period - 128) < 0.1 && Math.abs(start - 4) < 0.2,
		`${start.toFixed(2)} + ${period.toFixed(2)} beats, ${JSON.stringify(plan.loop)}`,
	);
	const stray = writeTraceSong({ plan, samples: read(build(goes).spc, "goes").samples });
	check(
		"a voice heard only after the loop came round takes no channel",
		stray.channels.join() === "0,1,-1,-1,-1,-1,-1,-1" && !stray.text.includes("#2"),
		stray.channels.join(),
	);
	const cut = trace(100 * beat);
	const over = planTrace(cut).loop;
	check(
		"a song cut off before its loop comes round starts over, and is known to be cut short",
		over?.heard === false && over.start === 0 && cutShort(cut) && !cutShort(trace(300 * beat)),
		JSON.stringify(over),
	);
}

section("observe: an echo buffer over the song's own samples");
{
	/** An SPC that strikes voice 0 over and over, its directory, sample and code where they are told, and its echo from `$3000` to `$5000`. */
	const striking = (at: { directory: number; sample: number; code: number }): Uint8Array => {
		const spc = build("#amk 4\n#0 r4\n").spc.slice();
		const aram = spc.subarray(0x100, 0x10100);
		const dsp = spc.subarray(0x10100, 0x10180);
		aram.fill(0);
		dsp.fill(0);
		const word = (value: number): number[] => [value & 0xff, value >> 8];
		aram.set([...word(at.sample), ...word(at.sample)], at.directory);
		aram.set([0xc0, 0x70, 0x12, 0x34, 0x56, 0x07, 0x61, 0x25, 0x43], at.sample);
		aram.set([0xc3, 0x17, 0x26, 0x35, 0x44, 0x53, 0x62, 0x71, 0x00], at.sample + 9);
		// FLG = 0, KON = 1, a wait of some 40 ms, and round again.
		aram.set([0x8f, 0x6c, 0xf2, 0x8f, 0x00, 0xf3, 0x8f, 0x4c, 0xf2, 0x8f, 0x01, 0xf3], at.code);
		aram.set([0x8d, 0x20, 0xcd, 0x00, 0x1d, 0xd0, 0xfd, 0xdc, 0xd0, 0xf8, 0x2f, 0xe8], at.code + 12);
		dsp.set([0x7f, 0x7f, 0x00, 0x10, 0x00, 0xff, 0xe0], 0);
		dsp[0x0c] = dsp[0x1c] = dsp[0x2c] = dsp[0x3c] = 0x7f;
		dsp[0x4d] = 1;
		dsp[0x5d] = at.directory >> 8;
		dsp[0x6d] = 0x30;
		dsp[0x7d] = 4;
		[spc[0x25], spc[0x26]] = word(at.code);
		spc[0x2a] = 0;
		spc[0x2b] = 0xef;
		return spc;
	};

	const heard = (name: string, at: { directory: number; sample: number; code: number }): string => {
		const spc = striking(at);
		const trace = traceSpc(core, spc, { maxFrames: 32000 * 3 });
		const own = [...spc.subarray(0x100 + at.sample, 0x100 + at.sample + 18)].join();
		check(
			`${name}: every note is on the file's own sample`,
			trace.notes.length > 20 && trace.samples.length === 1 && [...trace.samples[0].data].join() === own,
			`${trace.notes.length} notes, ${trace.samples.map((s) => `${s.start}:${s.data.length}`).join(" ")}`,
		);
		check(`${name}: FLG reads as the engine wrote it`, !trace.changes.some((change) => change.register === 0x6c));
		return trace.notes.map((note) => note.frame).join();
	};

	const clear = heard("clear of it", { directory: 0x2000, sample: 0x2100, code: 0x0200 });
	check(
		"over the sample, the same notes",
		heard("over the sample", { directory: 0x2000, sample: 0x4000, code: 0x0200 }) === clear,
	);
	check(
		"over the directory, the same notes",
		heard("over the directory", { directory: 0x4000, sample: 0x2100, code: 0x0200 }) === clear,
	);
	check(
		"over the engine's code, the same notes",
		heard("over the code", { directory: 0x2000, sample: 0x2100, code: 0x4800 }) === clear,
	);
}
