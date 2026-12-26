/**
 * The emulated sound chip as the rest of Solar uses it: an `.spc` loaded, rendered in blocks of
 * frames, read, muted and frozen.
 *
 * The chip is `chip/own-chip.ts` over `assets/player/chip.wasm`. This module counts in frames where
 * the chip counts in cycles, holds the mixer's mask, and turns a program that has stopped into an
 * error. It needs nothing from outside, so the same host runs unchanged in Node, on the main thread
 * and inside an AudioWorkletGlobalScope.
 */

import { CYCLES_PER_SAMPLE, type LogEntry, SAMPLE_RATE, type VoiceState } from "./chip/chip";
import { OwnChip } from "./chip/own-chip";
import { imageOfSpc } from "./chip/spc-image";

/** The SPC700 DSP runs at a fixed rate; everything downstream resamples. */
export const SPC_SAMPLE_RATE = SAMPLE_RATE;

/** The DSP is stereo, and a render interleaves the two channels. */
export const SPC_CHANNELS = 2;

/** An `.spc` file carries the APU RAM image at this offset, 64 KiB of it. */
export const SPC_RAM_AT = 0x100;
export const ARAM_SIZE = 0x10000;

/** And the DSP's 128 registers at this one. */
export const SPC_DSP_REGS_AT = 0x10100;
const DSP_REGISTER_COUNT = 128;

/** The least of an `.spc` file that holds the RAM and the registers. */
const SPC_LEAST = SPC_DSP_REGS_AT + DSP_REGISTER_COUNT;

const DSP_VOICES = 8;

/**
 * Where a voice's registers sit in the DSP's register file: voice `x` owns
 * `$x0-$x9`. The rest of each row of sixteen is global (SNES Development Manual
 * §3.7).
 */
export const DspReg = {
	/** `VxSRCN`: the sample directory entry the voice plays. */
	Srcn: 0x04,
	/** `VxENVX`: the envelope, as its top seven bits. */
	Envx: 0x08,
	/** `VxOUTX`: the voice's output after the envelope and before volume, its top eight bits. */
	Outx: 0x09,
	MainVolumeL: 0x0c,
	MainVolumeR: 0x1c,
	EchoVolumeL: 0x2c,
	EchoVolumeR: 0x3c,
	/** `EFB`: echo feedback, signed. */
	EchoFeedback: 0x0d,
	/** `NON`: which voices play noise rather than their sample. */
	Noise: 0x3d,
	/** `EON`: which voices send to the echo. */
	EchoOn: 0x4d,
	/** `FLG`: bit 5 set stops the DSP writing the echo buffer. */
	Flags: 0x6c,
	/** `ESA`: the echo buffer's page. */
	EchoStart: 0x6d,
	/** `EDL`: the echo delay, 2 KiB of buffer per step in its low nybble. */
	EchoDelay: 0x7d,
} as const;

export class SpcCoreError extends Error {}

const signed = (byte: number): number => (byte << 24) >> 24;

export interface SpcCore {
	/** Loads a complete `.spc` file image and resets playback to its start. Clears the mute. */
	loadSpc(spc: Uint8Array): void;
	/**
	 * Renders `frames` stereo frames into the core's own buffer and returns a
	 * view of it. The view is valid only until the next call — copy it if it has
	 * to outlive that. Throws {@link SpcCoreError} once the SPC's program has
	 * stopped, which nothing on a SNES wakes again.
	 */
	renderView(frames: number): Int16Array;
	/** As `renderView`, but returns an independent copy. */
	render(frames: number): Int16Array;
	/**
	 * As `renderView`, and writes each voice as the mix hears it into `heard` from `at` onward —
	 * voice-major within a frame, so frame `f` voice `v` lands at `at + f * 8 + v`, wrapping at the
	 * array's end. The output is the same bytes `renderView(frames)` produces (`audiotest` pins it).
	 *
	 * A voice as heard is its sound after its volume and the main volume, one value for both sides:
	 * their mean by magnitude, since a surround voice is negated on one side only. 0 for a muted voice.
	 *
	 * `clipped`, where it is given, gets a 1 for each frame in which the voices together went past
	 * sixteen bits on either side, which the chip cuts before the main volume, and a 0 for every other.
	 */
	renderVoices(frames: number, heard: Int16Array, at: number, clipped?: Uint8Array): Int16Array;
	/**
	 * The DSP's 128 registers as the program would read them now, in an array of the core's own that
	 * the next call fills again. Writing to it does nothing to the chip.
	 */
	dspRegisters(): Uint8Array;
	/** What one voice is doing now: its envelope's phase and level, its BRR block and its last sample. */
	voice(voice: number): VoiceState;
	/**
	 * Starts or stops writing down every DSP register the program writes, and every key-on, key-off
	 * and sample's end as the chip takes it. Holds across `loadSpc`, which drops what was written down.
	 */
	watch(on: boolean): void;
	/** What has been written down since the last call, in order of time, which counts in cycles since the load. */
	takeLog(): LogEntry[];
	/** The address the SPC's program runs at. */
	programCounter(): number;
	/**
	 * The emulator's 64 KiB of APU RAM, live.
	 *
	 * This is the driver's own state — where each voice is reading its music
	 * data, what tempo it is running at, how far its tick accumulator has got —
	 * and reading it is the only way to know what the song is actually doing
	 * rather than what it was predicted to do. See `driver-state.ts` for the
	 * addresses; `AddmusicKreadme/readme_files/aram_map.html` documents all of them.
	 *
	 * The RAM itself rather than a copy, so it can be written as well as read and
	 * the SPC700 sees the change on its next instruction — which is how the note
	 * previewer hands the driver a note. `loadSpc` puts the pristine image back
	 * over anything written here.
	 */
	aram(): Uint8Array;
	/**
	 * Silences the voices in `mask` inside the DSP, and lets every other voice be
	 * heard again at once, mid-note.
	 *
	 * In the DSP because nothing the driver does can reach it there: a muted voice
	 * stays silent through a `v`, a `$E8` fade, a `q` or a tremolo and sends no
	 * echo, and the driver goes on doing exactly the work it does unmuted — see
	 * `packages/spc/CLAUDE.md` for why its own registers are the wrong place.
	 *
	 * Holds until the mask changes or `loadSpc` runs, which clears it. A snapshot
	 * carries it.
	 */
	muteVoices(mask: number): void;
	/**
	 * Takes `voice` out of the mute without giving it a volume: it stays silent
	 * until the driver next writes its `VxVOL`, which a key-on always does
	 * (`NoteVCMD` sets the voice's flag in `$5C`, `main.asm:459`). A voice that is
	 * not muted is left as it is.
	 */
	unmuteOnNextWrite(voice: number): void;
	/**
	 * Drops the dry mix, so only the echo is heard: every voice keeps its `VxVOL`
	 * and its echo send. A voice silenced by {@link muteVoices} sends no echo.
	 * Holds across `loadSpc` and `restore`, and nothing the driver reads changes:
	 * APU RAM runs as it does without it (`audiotest`).
	 */
	echoOnly(on: boolean): void;
	/**
	 * Keeps the echo out of APU RAM, whatever the program writes to `FLG`, which
	 * still reads as it was written. Holds across `loadSpc` and `restore`.
	 */
	holdEcho(on: boolean): void;
	/** The whole emulator as it stands, the mute included, to be put back with {@link restore}. */
	snapshot(): CoreSnapshot;
	/** Puts a {@link snapshot} back, as if nothing had run since. */
	restore(snapshot: CoreSnapshot): void;
}

/** The emulator, frozen. Good for every core on the same build of the chip. */
export interface CoreSnapshot {
	readonly state: Uint8Array;
	/** The mask of {@link SpcCore.muteVoices}, which the chip's own state leaves out. */
	readonly muted: number;
}

/**
 * Brings up one emulator instance.
 *
 * Takes an already-compiled module rather than bytes because an
 * AudioWorkletGlobalScope has no `fetch`: the page compiles once and posts the
 * `WebAssembly.Module` across, which is structured-cloneable.
 */
export function instantiate(module: WebAssembly.Module): SpcCore {
	const chip = new OwnChip(module);
	const registers = new Uint8Array(DSP_REGISTER_COUNT);

	let loaded = false;
	let muted = 0;
	let onlyEcho = false;

	/**
	 * The last render, and the view of it handed out. A render runs about a thousand times a second
	 * on the audio thread, which should allocate nothing, so both are made again only for another
	 * number of frames.
	 */
	let sound = new Int16Array(0);
	let view = sound;

	const requireSpc = (): void => {
		if (!loaded) {
			throw new SpcCoreError("the emulator can only be read once an SPC has been loaded");
		}
	};

	const run = (frames: number): Int16Array => {
		requireSpc();
		const length = frames * SPC_CHANNELS;
		if (view.length !== length) {
			if (sound.length < length) {
				sound = new Int16Array(length);
			}

			view = sound.subarray(0, length);
		}

		chip.run(frames * CYCLES_PER_SAMPLE, view);
		if (chip.stopped) {
			throw new SpcCoreError(`the SPC's program stopped at $${chip.cpu().pc.toString(16).padStart(4, "0")}`);
		}

		return view;
	};

	const isMuted = (voice: number): boolean => (muted & (1 << voice)) !== 0;

	/** Whether the voices of the last run, added in the chip's order, pass sixteen bits at sample `at`. */
	const sumClips = (at: number): boolean => {
		let sum = 0;
		for (let voice = 0; voice < DSP_VOICES; voice++) {
			sum += isMuted(voice) ? 0 : chip.voiceSound(voice)[at];
			if (sum > 0x7fff || sum < -0x8000) {
				return true;
			}
		}

		return false;
	};

	const mute = (mask: number): void => {
		muted = mask & 0xff;
		chip.mute(muted);
	};

	return {
		loadSpc(spc: Uint8Array): void {
			if (spc.length < SPC_LEAST) {
				throw new SpcCoreError(`an SPC is at least ${SPC_LEAST} bytes, this is ${spc.length}`);
			}

			chip.load(imageOfSpc(spc));
			loaded = true;
			mute(0);
		},

		renderView: run,

		render(frames: number): Int16Array {
			return run(frames).slice();
		},

		renderVoices(frames: number, heard: Int16Array, at: number, clipped?: Uint8Array): Int16Array {
			chip.keepVoices(true);
			let mix: Int16Array;
			try {
				mix = run(frames);
			} finally {
				chip.keepVoices(false);
			}

			chip.readDsp(registers);
			const main = Math.abs(signed(registers[DspReg.MainVolumeL])) + Math.abs(signed(registers[DspReg.MainVolumeR]));
			for (let voice = 0; voice < DSP_VOICES; voice++) {
				// The chip keeps a muted voice's sound as it would be.
				const scale = isMuted(voice) ? 0 : main;
				const own = chip.voiceSound(voice);
				// The side that says which way the wave points, and whether its volume turns it round.
				const left = signed(registers[voice * 0x10]);
				const right = signed(registers[voice * 0x10 + 1]);
				const side = left === 0 ? 1 : 0;
				const turned = (left === 0 ? right : left) < 0;
				for (let frame = 0; frame < frames; frame++) {
					const l = own[frame * SPC_CHANNELS];
					const r = own[frame * SPC_CHANNELS + 1];
					const size = Math.min(0x7fff, ((Math.abs(l) + Math.abs(r)) * scale) >> 9);
					heard[(at + frame * DSP_VOICES + voice) % heard.length] = (side ? r : l) < 0 !== turned ? -size : size;
				}
			}

			if (clipped) {
				for (let frame = 0; frame < frames; frame++) {
					clipped[frame] = onlyEcho || !(sumClips(frame * SPC_CHANNELS) || sumClips(frame * SPC_CHANNELS + 1)) ? 0 : 1;
				}
			}

			return mix;
		},

		dspRegisters(): Uint8Array {
			requireSpc();
			chip.readDsp(registers);
			return registers;
		},

		voice: (voice: number): VoiceState => chip.voice(voice),

		watch(on: boolean): void {
			chip.watch({ dspWrites: on, keys: on });
			chip.takeLog();
		},

		takeLog: (): LogEntry[] => chip.takeLog(),

		programCounter(): number {
			return chip.cpu().pc;
		},

		aram(): Uint8Array {
			requireSpc();
			return chip.ram;
		},

		muteVoices: mute,

		unmuteOnNextWrite(voice: number): void {
			const bit = 1 << voice;
			if ((muted & bit) === 0) {
				return;
			}

			chip.writeDsp(voice * 0x10, 0);
			chip.writeDsp(voice * 0x10 + 1, 0);
			mute(muted & ~bit);
		},

		echoOnly(on: boolean): void {
			onlyEcho = on;
			chip.echoOnly(on);
		},

		holdEcho(on: boolean): void {
			chip.holdEcho(on);
		},

		snapshot(): CoreSnapshot {
			requireSpc();
			return { state: chip.save(), muted };
		},

		restore(snapshot: CoreSnapshot): void {
			chip.restore(snapshot.state);
			loaded = true;
			mute(snapshot.muted);
		},
	};
}
