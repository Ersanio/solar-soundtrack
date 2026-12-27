/**
 * An SPC played silently and watched at the DSP: every key-on, with the registers it sounded under,
 * and the pitch, volume and envelope steps inside each note, whatever engine is driving the chip.
 *
 * The chip writes a log of what the engine does to it: each register write, and each key-on and
 * key-off as the chip takes it, so a voice keyed on twice with the same `KON` byte is two notes. Only
 * the envelopes, which move by themselves, are looked at, every {@link TRACE_STEP} frames.
 *
 * An engine can also strike a voice again with no key-on, by writing its envelope back up from where it
 * had fallen, which some do for drums. That is a note of its own here ({@link restrike}).
 *
 * Emulators of the 1990s kept the echo out of ARAM, and songs made on them can lay an echo buffer over
 * their own samples, which the chip fills with echo. Such a file is played with the buffer's writes held
 * off, as those emulators played it (`SpcCore.holdEcho`).
 */

import type { DspTrace, TraceNote, TraceRegister, TraceSample } from "@amk/core/dsp-trace";
import { decodeBrr, loopFrame } from "./brr";
import { CYCLES_PER_SAMPLE, LOG_DSP_WRITE, LOG_END, LOG_KEY_OFF, LOG_KEY_ON } from "./chip/chip";
import { createTickPhase, sawTick, seedTickPhase, tickVoice } from "./driver-state";
import { DspReg, SPC_DSP_REGS_AT, SPC_SAMPLE_RATE, SpcCoreError, type SpcCore } from "./wasm-host";

/**
 * Frames between two readings of the envelopes and of the driver's ticks: an eighth of a millisecond,
 * far finer than any engine's tick.
 */
export const TRACE_STEP = 4;

/**
 * Frames in which writes to a voice are one change: a pitch comes in two halves, a volume for each side
 * and an envelope in three bytes.
 */
const TOGETHER = 8;

const VOICES = 8;

/** Frames into a note in which its echo bit is still being set up: 8 ms, an engine's tick. */
const SETTING_UP = 256;
/** The least a level moves, in `VxENVX`'s steps, to be a point of its own, and in proportion: about 1 dB. */
const LEVEL_STEP = 2;
const LEVEL_SHARE = 1 / 8;

/** Frames an envelope written back up has to rise in to be a strike, 16 ms: a slower one is a swell. */
const STRIKE_RISE = 512;
/** The least a strike comes to, in `VxENVX`'s steps, and how many times over where it had fallen to. */
const STRIKE_LEVEL = 8;
const STRIKE_TIMES = 2;
/** Frames after a strike in which the pitch and volume written are the strike's own: 2 ms. */
const STRIKE_SET = 64;

/** Registers a voice owns that are written, at `$x0`-`$x7` of the register file. */
const V = { volL: 0, volR: 1, pitchL: 2, pitchH: 3, srcn: 4, adsr1: 5, adsr2: 6, gain: 7 } as const;

/** The song-wide registers whose changes a trace keeps. */
export const TRACED_REGISTERS: readonly number[] = [
	0x0c, // MVOL L
	0x1c, // MVOL R
	0x2c, // EVOL L
	0x3c, // EVOL R
	0x0d, // EFB
	0x2d, // PMON
	0x3d, // NON
	0x4d, // EON
	0x6c, // FLG
	0x6d, // ESA
	0x7d, // EDL
	0x0f,
	0x1f,
	0x2f,
	0x3f,
	0x4f,
	0x5f,
	0x6f,
	0x7f, // FIR
];

const DIR = 0x5d;
const PMON = 0x2d;
const FLG = DspReg.Flags;
/** `FLG`'s bit that stops the DSP writing the echo buffer. */
const ECHO_READ_ONLY = 0x20;
/** And the one that silences every voice for as long as it stands. */
const RESET = 0x80;

/** How often a trace tells how far it is. */
const REPORTS = 50;

export interface TraceOptions {
	/** The most frames to play. */
	maxFrames: number;
	/**
	 * Count the AddmusicK driver's music ticks as well, the way the transport does; only meaningful
	 * for an SPC on that driver.
	 */
	ticks?: boolean;
	/** With {@link ticks}, stop once this many ticks have been played. */
	untilTick?: number;
	/** Told how much of `maxFrames` has been played, 0 to 1, up to {@link REPORTS} times. A trace played again starts over. */
	progress?: (fraction: number) => void;
	/** Most points kept inside one note, for each of what moves in it; the rest are dropped. */
	pointLimit?: number;
}

function signed(byte: number): number {
	return byte >= 0x80 ? byte - 0x100 : byte;
}

/** What a voice's registers, `base` up, say of its pitch, its volume and its envelope. */
const pitchOf = (regs: Uint8Array, base: number) => ({
	pitch: (regs[base + V.pitchL] | (regs[base + V.pitchH] << 8)) & 0x3fff,
});
const volumeOf = (regs: Uint8Array, base: number) => ({
	left: signed(regs[base + V.volL]),
	right: signed(regs[base + V.volR]),
});
const envelopeOf = (regs: Uint8Array, base: number) => ({
	adsr1: regs[base + V.adsr1],
	adsr2: regs[base + V.adsr2],
	gain: regs[base + V.gain],
});

/** Where a change written at `frame` goes: the last of `points` is taken off, and its frame kept, where the write is still part of it. */
function place<T extends { frame: number }>(points: T[], frame: number): { points: T[]; at: number } {
	const last = points.at(-1);
	if (last && frame - last.frame < TOGETHER) {
		points.pop();
		return { points, at: last.frame };
	}

	return { points, at: frame };
}

function keep<T>(points: T[], point: T, limit: number): void {
	if (points.length < limit) {
		points.push(point);
	}
}

/** Plays `spc` from its start and records what the DSP does. */
export function traceSpc(core: SpcCore, spc: Uint8Array, options: TraceOptions): DspTrace {
	core.watch(true);
	try {
		let trace: DspTrace | null = null;
		try {
			trace = tracePass(core, spc, options, false);
		} catch (error) {
			// The echo can lie over the engine's own code as well, which then runs off.
			if (!(error instanceof SpcCoreError) || spc[SPC_DSP_REGS_AT + FLG] & ECHO_READ_ONLY) {
				throw error;
			}
		}

		return trace ?? tracePass(core, spc, options, true)!;
	} finally {
		core.watch(false);
		core.holdEcho(false);
	}
}

/**
 * The trace, or `null` where `held` is not set and the song's echo is written over a sample it plays or
 * over the program.
 */
function tracePass(core: SpcCore, spc: Uint8Array, options: TraceOptions, held: boolean): DspTrace | null {
	core.holdEcho(held);
	core.loadSpc(spc);
	const registers = core.dspRegisters().slice();
	/** The registers as written up to the log entry being read. */
	const regs = registers.slice();

	const notes: TraceNote[] = [];
	const open: (TraceNote | null)[] = new Array<TraceNote | null>(VOICES).fill(null);
	const changes: TraceRegister[] = [];
	const last = registers.slice();
	const limit = options.pointLimit ?? 4096;

	const hashes = new Map<number, number>();
	const samples = new Map<number, TraceSample>();
	/** Each voice's last envelope write, and the level it was at and had come from by then. */
	const writes = Array.from({ length: VOICES }, () => ({ frame: -Infinity, level: 0, peak: 0 }));
	const levels = new Uint8Array(VOICES);
	const tickFrames: number[] | null = options.ticks ? [] : null;
	const phase = createTickPhase();
	let latched = false;
	/** The echo is written over a sample a note plays. */
	let overwritten = false;

	const close = (voice: number, frame: number, keyedOff: boolean): void => {
		const note = open[voice];
		if (note) {
			note.end = Math.max(note.frame, frame);
			note.keyedOff = keyedOff;
			open[voice] = null;
		}
	};

	const strike = (voice: number, frame: number, srcn: number): void => {
		close(voice, frame, false);
		const base = voice * 0x10;
		const bit = 1 << voice;
		const sample = sampleHash(core.aram(), regs[DIR], srcn, hashes);
		if (!samples.has(sample)) {
			samples.set(sample, { hash: sample, ...sampleAt(core.aram(), regs[DIR], srcn) });
		}

		const noise = (regs[DspReg.Noise] & bit) !== 0;
		if (!held && !noise && echoOver(regs, srcn, samples.get(sample)!)) {
			overwritten = true;
		}

		writes[voice].frame = -Infinity;
		levels[voice] = 0;
		const note: TraceNote = {
			voice,
			frame,
			end: frame,
			keyedOff: false,
			srcn,
			sample,
			...pitchOf(regs, base),
			...envelopeOf(regs, base),
			...volumeOf(regs, base),
			peak: 0,
			noise,
			echo: (regs[DspReg.EchoOn] & bit) !== 0,
			pitchMod: (regs[PMON] & bit) !== 0,
			pitches: [],
			volumes: [],
			envelopes: [],
			levels: [],
		};
		notes.push(note);
		open[voice] = note;
	};

	/** A write to one of `voice`'s registers, which stands in `regs`. */
	const written = (voice: number, register: number, frame: number): void => {
		const note = open[voice];
		if (!note) {
			return;
		}

		const base = voice * 0x10;
		if (register <= V.volR) {
			const now = volumeOf(regs, base);
			const { points, at } = place(note.volumes, frame);
			const standing = points.at(-1) ?? note;
			if (now.left !== standing.left || now.right !== standing.right) {
				keep(points, { frame: at, ...now }, limit);
			}
		} else if (register <= V.pitchH) {
			const { pitch } = pitchOf(regs, base);
			const { points, at } = place(note.pitches, frame);
			if (pitch !== (points.at(-1)?.value ?? note.pitch)) {
				keep(points, { frame: at, value: pitch }, limit);
			}
		} else if (register >= V.adsr1 && register <= V.gain) {
			const now = envelopeOf(regs, base);
			const { points, at } = place(note.envelopes, frame);
			const standing = points.at(-1) ?? note;
			if (now.adsr1 !== standing.adsr1 || now.adsr2 !== standing.adsr2 || now.gain !== standing.gain) {
				keep(points, { frame: at, ...now }, limit);
				// A strike under way keeps the write that began it.
				if (frame - writes[voice].frame > STRIKE_RISE || levels[voice] <= writes[voice].level) {
					writes[voice] = { frame: at, level: levels[voice], peak: note.peak };
				}
			}
		}
	};

	let frame = 0;
	let reported = 0;
	while (frame < options.maxFrames) {
		core.renderView(TRACE_STEP);
		frame += TRACE_STEP;
		if (options.progress && (frame - reported) * REPORTS >= options.maxFrames) {
			reported = frame;
			options.progress(Math.min(1, frame / options.maxFrames));
		}

		for (const { time, kind, address, value } of core.takeLog()) {
			const at = Math.floor(time / CYCLES_PER_SAMPLE);
			if (kind === LOG_KEY_ON) {
				strike(address, at, value);
			} else if (kind === LOG_KEY_OFF || kind === LOG_END) {
				close(address, at, true);
			} else if (kind === LOG_DSP_WRITE) {
				regs[address] = value;
				if ((address & 0x0f) <= V.gain) {
					written(address >> 4, address & 0x0f, at);
				}
			}
		}

		if (overwritten || (!held && inEcho(regs, core))) {
			return null;
		}

		const now = core.dspRegisters();
		for (let voice = 0; voice < VOICES; voice++) {
			let note = open[voice];
			// The chip still shows the note before for a frame or two after a key-on.
			if (!note || frame - note.frame <= TRACE_STEP) {
				continue;
			}

			if (regs[FLG] & RESET) {
				close(voice, frame, true);
				continue;
			}

			const level = now[voice * 0x10 + DspReg.Envx] & 0x7f;
			const write = writes[voice];
			if (
				frame - write.frame <= STRIKE_RISE &&
				write.peak >= STRIKE_LEVEL &&
				write.level * STRIKE_TIMES <= write.peak &&
				level >= Math.max(STRIKE_LEVEL, write.level * STRIKE_TIMES)
			) {
				note = restrike(note, write.frame, write.peak);
				notes.push(note);
				open[voice] = note;
				write.frame = -Infinity;
			}

			note.peak = Math.max(note.peak, level);
			const lastLevel = note.levels.length ? note.levels[note.levels.length - 1].value : 0;
			if (Math.abs(level - lastLevel) >= Math.max(LEVEL_STEP, lastLevel * LEVEL_SHARE) && note.levels.length < limit) {
				note.levels.push({ frame, value: level });
			}

			if (frame - note.frame <= SETTING_UP) {
				note.echo = (regs[DspReg.EchoOn] & (1 << voice)) !== 0;
			}

			levels[voice] = level;
		}

		for (const register of TRACED_REGISTERS) {
			const value = regs[register];
			if (value !== last[register]) {
				last[register] = value;
				changes.push({ frame, register, value });
			}
		}

		if (tickFrames) {
			const aram = core.aram();
			if (!latched) {
				if (tickVoice(aram) >= 0) {
					latched = true;
					seedTickPhase(phase, aram);
				}
			} else if (sawTick(phase, aram)) {
				tickFrames.push(frame);
				if (options.untilTick !== undefined && tickFrames.length >= options.untilTick) {
					break;
				}
			}
		}
	}

	for (let voice = 0; voice < VOICES; voice++) {
		close(voice, frame, false);
	}

	// A strike is known a little after it, when another voice's key-on may have been seen.
	notes.sort((a, b) => a.frame - b.frame);
	unmirror(notes, registers);
	return {
		frames: frame,
		step: TRACE_STEP,
		notes,
		samples: [...samples.values()],
		registers,
		changes,
		directory: registers[DIR],
		tickFrames,
	};
}

/** The bytes the DSP writes its echo to: four a frame, over and over, even at a delay of 0. */
function echoBuffer(regs: Uint8Array): { start: number; length: number } {
	return { start: regs[DspReg.EchoStart] << 8, length: Math.max(4, (regs[DspReg.EchoDelay] & 0x0f) * 0x800) };
}

/** Whether the echo is being written over a sample, or over the directory entry that names it. */
function echoOver(regs: Uint8Array, srcn: number, sample: TraceSample): boolean {
	if (regs[FLG] & ECHO_READ_ONLY) {
		return false;
	}

	const { start, length } = echoBuffer(regs);
	const meets = (at: number, size: number): boolean =>
		((at - start) & 0xffff) < length || ((start - at) & 0xffff) < size;
	return meets((regs[DIR] << 8) + srcn * 4, 4) || meets(sample.start, sample.data.length);
}

/** Whether the program runs where the echo is being written, which overwrites it bit by bit. */
function inEcho(regs: Uint8Array, core: SpcCore): boolean {
	if (regs[FLG] & ECHO_READ_ONLY) {
		return false;
	}

	const { start, length } = echoBuffer(regs);
	return ((core.programCounter() - start) & 0xffff) < length;
}

/** The least a pair of volumes leans to a side to say which, and how near its share is to the mirrored one's. */
const LEANS = 0.1;
const MIRRORED = 0.03;

/**
 * Puts right the volumes of a file saved with every voice's two sides changed over, as SMW's and Mega Man X's
 * commonly are: `registers` is the file's own. The engine plays its first notes on them and writes the true
 * ones at the next, so a file is taken for one where more voices go straight from a pair to its mirror than do not.
 */
export function unmirror(notes: readonly TraceNote[], registers: Uint8Array): void {
	const share = (left: number, right: number): number => left / Math.max(1, left + right);
	let votes = 0;
	const saved: TraceNote[] = [];
	for (let voice = 0; voice < VOICES; voice++) {
		const [left, right] = [signed(registers[voice * 0x10 + V.volL]), signed(registers[voice * 0x10 + V.volR])];
		const own = notes.filter((note) => note.voice === voice);
		const written = own.findIndex((note) => note.left !== left || note.right !== right);
		const before = written < 0 ? own : own.slice(0, written);
		saved.push(...before.slice(0, 1));
		if (left < 0 || right < 0 || left === right || before.length === 0) {
			continue;
		}

		// The two sides are written one after the other, so a reading between them holds one twice.
		const next = own
			.slice(0, 2)
			.flatMap((note) => [note, ...note.volumes])
			.find((pair) => (pair.left !== left || pair.right !== right) && pair.left !== pair.right);
		if (Math.abs(share(left, right) - 0.5) >= LEANS) {
			votes += next && Math.abs(share(next.left, next.right) - share(right, left)) <= MIRRORED ? 1 : -1;
		} else if (next?.left === right && next.right === left) {
			votes++;
		}
	}

	if (votes > 0) {
		for (const note of saved) {
			[note.left, note.right] = [note.right, note.left];
		}
	}
}

/**
 * Ends `note` at the envelope write that struck its voice again, `at`, and gives the note struck there: on
 * the sample still playing, under the registers as they were set for it. `peak` is what the first had reached.
 */
function restrike(note: TraceNote, at: number, peak: number): TraceNote {
	const set = at + STRIKE_SET;
	const envelope = note.envelopes.filter((point) => point.frame <= at).at(-1) ?? note;
	const volume = note.volumes.filter((point) => point.frame <= set).at(-1) ?? note;
	const struck: TraceNote = {
		...note,
		frame: at,
		pitch: note.pitches.filter((point) => point.frame <= set).at(-1)?.value ?? note.pitch,
		adsr1: envelope.adsr1,
		adsr2: envelope.adsr2,
		gain: envelope.gain,
		left: volume.left,
		right: volume.right,
		peak: 0,
		pitches: note.pitches.filter((point) => point.frame > set),
		volumes: note.volumes.filter((point) => point.frame > set),
		envelopes: note.envelopes.filter((point) => point.frame > at),
		// The reading that saw the write can already hold the level it raised.
		levels: note.levels.filter((point) => point.frame >= at),
	};
	note.end = at;
	note.keyedOff = false;
	note.peak = peak;
	note.pitches = note.pitches.filter((point) => point.frame < at);
	note.volumes = note.volumes.filter((point) => point.frame < at);
	note.envelopes = note.envelopes.filter((point) => point.frame < at);
	note.levels = note.levels.filter((point) => point.frame < at);
	return struck;
}

/** The most bytes a sample is followed through before it is taken to have no end block. */
const SAMPLE_LIMIT = 0x10000;

/**
 * FNV-1a over a sample's BRR blocks, up to and including its end block, and its loop's offset from
 * its start. Kept per start and loop address, since the engines this reads never rewrite a sample
 * in place while a song plays.
 */
export function sampleHash(aram: Uint8Array, directory: number, srcn: number, cache?: Map<number, number>): number {
	const { start, loop } = entryAt(aram, directory, srcn);
	const key = start * 0x10000 + loop;
	const known = cache?.get(key);
	if (known !== undefined) {
		return known;
	}

	let hash = 0x811c9dc5;
	const mix = (byte: number): void => {
		hash ^= byte;
		hash = Math.imul(hash, 0x01000193) >>> 0;
	};

	const offset = (loop - start) & 0xffff;
	mix(offset & 0xff);
	mix(offset >> 8);
	for (let at = 0; at < SAMPLE_LIMIT; at += 9) {
		const header = aram[(start + at) & 0xffff];
		for (let i = 0; i < 9; i++) {
			mix(aram[(start + at + i) & 0xffff]);
		}

		if (header & 1) {
			break;
		}
	}

	cache?.set(key, hash);
	return hash;
}

/** A directory entry's two addresses. */
function entryAt(aram: Uint8Array, directory: number, srcn: number): { start: number; loop: number } {
	const entry = ((directory << 8) + srcn * 4) & 0xffff;
	return {
		start: aram[entry] | (aram[(entry + 1) & 0xffff] << 8),
		loop: aram[(entry + 2) & 0xffff] | (aram[(entry + 3) & 0xffff] << 8),
	};
}

/** The sample an entry points at, its blocks copied up to and including the end block. */
function sampleAt(aram: Uint8Array, directory: number, srcn: number): Omit<TraceSample, "hash"> {
	const { start, loop } = entryAt(aram, directory, srcn);
	let length = 9;
	while (length < SAMPLE_LIMIT && !(aram[(start + length - 9) & 0xffff] & 1)) {
		length += 9;
	}

	const data = Uint8Array.from({ length }, (_, i) => aram[(start + i) & 0xffff]);
	const sample = { sampleName: "", data, loopOffset: (loop - start) & 0xffff };
	return { start, loop, data, pcm: decodeBrr(sample), loopFrame: loopFrame(sample) };
}

/** Frames of play for a number of seconds, the unit a cap on a trace is set in. */
export function traceFrames(seconds: number): number {
	return Math.round(seconds * SPC_SAMPLE_RATE);
}

/**
 * The walk's tick `frame` falls in: the ticks seen before it, the first being tick 0. A key-on
 * comes just ahead of the pass that counts its tick, so one on that pass's own frame is still in it.
 */
export function tickAtFrame(tickFrames: readonly number[], frame: number): number {
	let low = 0;
	let high = tickFrames.length - 1;
	let found = -1;
	while (low <= high) {
		const mid = (low + high) >> 1;
		if (tickFrames[mid] < frame) {
			found = mid;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}

	return found + 1;
}
