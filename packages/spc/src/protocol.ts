/**
 * The message contract between `player.ts` on the page and `worklet.ts` on the
 * audio thread. Kept in its own module so both sides compile against one
 * definition — the worklet is bundled separately by esbuild, so a mismatch here
 * would otherwise only show up at runtime as silence.
 */

import type { DriverState } from "./driver-state";

/** Registered name of the processor, shared by `registerProcessor` and the node. */
export const SPC_PROCESSOR = "spc-processor";

/**
 * Passed through `AudioWorkletNodeOptions.processorOptions`. An
 * AudioWorkletGlobalScope has no `fetch`, so the page compiles the binary and
 * hands the module across — `WebAssembly.Module` is structured-cloneable.
 */
export interface SpcProcessorOptions {
	module: WebAssembly.Module;
}

/** Page to audio thread. */
export type ToWorklet =
	| {
			type: "load";
			/** A complete `.spc` file image, as `buildSpc` produces. */
			spc: Uint8Array;
			/** Start position in music ticks; the emulator fast-forwards to it. */
			atTicks: number;
			/** See {@link FromWorklet}'s `epoch`. */
			epoch: number;
			/**
			 * The song's shape in music ticks: the intro, played once, and the loop
			 * that follows it. Both 0 when the compiler could not work them out, in
			 * which case the song plays on until it is stopped.
			 *
			 * Ticks rather than seconds because the worklet counts the driver's own
			 * ticks. A tick is the same tick on both sides of the boundary, whereas
			 * the seconds it takes cannot be predicted exactly.
			 */
			introTicks: number;
			loopTicks: number;
			/** Fade tail in seconds, played after the end unless looping. */
			fadeSeconds: number;
			/**
			 * The song data loops on its own, so the emulator repeats it unaided and
			 * the "loop" mode has nothing to do. A song without a loop point has to
			 * be restarted by hand instead, or it runs on into silence.
			 */
			songLoops: boolean;
	  }
	/**
	 * Move the playhead, in music ticks — the same currency as `atTicks`, and for
	 * the same reason: the host asks for a place in the song, and only the
	 * emulator knows how many seconds of audio it takes to get there.
	 */
	| { type: "seek"; ticks: number; epoch: number }
	| { type: "paused"; paused: boolean }
	| { type: "loop"; loop: boolean }
	/**
	 * Voices to silence, as a bitmask, bit 0 being channel #0.
	 *
	 * A gate on the driver rather than a change to the song: every channel goes
	 * on being parsed, so the song keeps its tempo, its echo and its intro. The
	 * worklet holds the mask and re-applies it, so it survives loads and seeks.
	 */
	| { type: "mute"; mask: number }
	/**
	 * Hear only the echo: the DSP's main volume is held at 0 (`SpcCore.holdMainVolume`).
	 * Held across loads, as the mute mask is.
	 */
	| { type: "echoOnly"; on: boolean }
	/**
	 * Start or stop posting {@link VoiceCapture}s. Off by default: a capture is
	 * read a frame at a time, which is only worth doing while something on the
	 * page is drawing it. Held across loads, as the mute mask is.
	 */
	| { type: "capture"; on: boolean }
	| { type: "stop" };

/** Frames of each voice's waveform a {@link VoiceCapture} carries: 32 ms at the DSP's rate. */
export const CAPTURE_FRAMES = 1024;

/**
 * The last {@link CAPTURE_FRAMES} of the song as the DSP made it, voice by voice,
 * oldest first.
 */
export interface VoiceCapture {
	/** Each frame's eight `VxOUTX` bytes, voice-major within a frame. */
	outx: Int8Array;
	/** The mixed output those frames produced, interleaved stereo. */
	mix: Int16Array;
	/**
	 * Each voice's volume pair as the DSP mixes it, left then right — 0 for a
	 * muted voice — then the main volume pair: 18 signed bytes.
	 */
	volumes: Int8Array;
	/** Each voice's `VxSRCN`. */
	srcn: Uint8Array;
	/** `NON`: the voices playing noise. */
	noise: number;
}

/** Audio thread to page. */
export type FromWorklet =
	| {
			type: "position";
			/**
			 * Emulated time since the song was loaded, which a loop runs past.
			 *
			 * Read by `worklettest` and by nothing in the app, to check that the wall
			 * clock keeps step with the frames rendered — the only honest measure of
			 * that, and the audio thread is the only place it exists.
			 */
			seconds: number;
			/**
			 * Music ticks counted off the driver since the song was loaded.
			 *
			 * Unfolded, so it runs past one pass; `songTicks` below is the same
			 * count folded, and that is the one the page reads. `worklettest` uses
			 * this one to check the folding.
			 */
			ticks: number;
			/** The same playhead folded into one pass, for a transport to show. */
			songTicks: number;
			/** What the driver is doing, for anything that wants to follow along. */
			driver: DriverState;
			/**
			 * Which load or seek this position belongs to.
			 *
			 * Messages cross the thread boundary asynchronously, so a position posted
			 * just before a seek arrives at the page just after it — and a transport
			 * that trusted it would show the old playhead until the next update, a
			 * tenth of a second of the thumb snapping back to where the song *was*.
			 * The page counts its own seeks and ignores anything stamped with an
			 * earlier one.
			 */
			epoch: number;
	  }
	/** About forty a second while capture is on; see {@link VoiceCapture}. */
	| ({ type: "voices"; epoch: number } & VoiceCapture)
	| { type: "ended" }
	| { type: "error"; message: string };
