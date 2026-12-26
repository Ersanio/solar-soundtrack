/**
 * The SPC700 renderer, running on the audio thread.
 *
 * Bundled to `assets/player/spc-worklet.js` by this package's `npm run build`,
 * because `audioWorklet.addModule` needs a real URL. Nothing imports this module.
 *
 * Rendering here rather than on the page is the point: the editor recompiles MML
 * on the main thread while a song is playing, and any main-thread renderer drops
 * out every time it does.
 */

import { type CoreSnapshot, DspReg, SPC_CHANNELS, SPC_SAMPLE_RATE, type SpcCore, instantiate } from "./wasm-host";
import {
	MAX_SEEK_SECONDS,
	POLL_BLOCK_FRAMES,
	SEEK_STALL_BLOCKS,
	type TickPhase,
	createTickPhase,
	readDriverState,
	sawTick,
	seedTickPhase,
	tickVoice,
} from "./driver-state";
import { CAPTURE_FRAMES, SPC_PROCESSOR, type FromWorklet, type SpcProcessorOptions, type ToWorklet } from "./protocol";

// AudioWorkletGlobalScope is not in lib.dom, which only describes the page side.
declare const sampleRate: number;
declare abstract class AudioWorkletProcessor {
	readonly port: MessagePort;
	constructor(options?: AudioWorkletNodeOptions);
}
declare function registerProcessor(
	name: string,
	constructor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor,
): void;

/** How often to tell the page where playback has got to. */
const POSITION_INTERVAL = 0.1;

/** How often to post a voice capture while one is asked for. */
const CAPTURE_INTERVAL = 1 / 40;

const VOICES = 8;

/** Emulated frames between two kept places, and the most of them: 67 KB each, so 17 MB. */
const KEEP_INTERVAL = 2 * SPC_SAMPLE_RATE;
const KEEP_MOST = 256;

/** The song frozen at the end of a block, for a seek to run on from. */
interface Kept {
	readonly ticks: number;
	readonly voice: number;
	readonly tick: TickPhase;
	/** Emulated frames since the load. */
	readonly rendered: number;
	readonly core: CoreSnapshot;
}

const FULL_SCALE = 32768;

class SpcProcessor extends AudioWorkletProcessor {
	private readonly core: SpcCore | null = null;
	private spc: Uint8Array | null = null;

	private playing = false;
	private paused = false;
	private looping = false;

	private fadeSeconds = 0;
	private songLoops = false;

	/** Voices the mixer has silenced. */
	private muteMask = 0;

	/** One pass through the song, in ticks: the intro plus one trip round. */
	private introTicks = 0;
	private loopTicks = 0;

	/**
	 * Music ticks played since the song started, counted off the driver rather
	 * than predicted. This is the clock the playhead runs on.
	 */
	private ticks = 0;
	/** The voice whose keying on says the song is running, and the tick state. */
	private voice = -1;
	private readonly tick = createTickPhase();

	/**
	 * Where the song stops, in ticks. Normally one pass, but loop mode moves it:
	 * a song several passes in cannot stop at a point already gone by.
	 */
	private endsAtTicks = 0;
	/** When the fade began, in output seconds. -1 until the end is reached. */
	private fadeFrom = -1;

	/** Emulated frames since the load. */
	private rendered = 0;

	/**
	 * Places in the song's first pass, in order, which a seek runs on from. A muted voice is missing
	 * in the echo a place holds, so all of them are dropped as the mask changes, and none is kept
	 * until a load has started the song under the new one (`keeping`).
	 */
	private kept: Kept[] = [];
	private keepInterval = KEEP_INTERVAL;
	private keeping = false;

	/** Output frames emitted since the song started, and so the wall clock. */
	private frames = 0;
	private postedAt = -1;
	/** Stamped on every position, so the page can discard ones a seek overtook. */
	private epoch = 0;

	/**
	 * Resampler: 32 kHz source, `sampleRate` sink, linear between two frames. The page opens its
	 * context at 32 kHz (`player.ts`, `CONTEXT_OPTIONS`), where the step is 1 and every frame goes
	 * out as it is.
	 */
	private readonly step = SPC_SAMPLE_RATE / sampleRate;
	private phase = 0;
	private primed = false;
	private prevL = 0;
	private prevR = 0;
	private nextL = 0;
	private nextR = 0;

	private readonly block = new Int16Array(POLL_BLOCK_FRAMES * SPC_CHANNELS);
	private blockPos = POLL_BLOCK_FRAMES;
	private pullL = 0;
	private pullR = 0;

	/** Whether the page wants {@link VoiceCapture}s, and the rings they are cut from. */
	private capturing = false;
	private readonly heardRing = new Int16Array(CAPTURE_FRAMES * VOICES);
	private readonly mixRing = new Int16Array(CAPTURE_FRAMES * SPC_CHANNELS);
	/** The ring frame the next block lands on; a multiple of the block, so a block never wraps. */
	private ringAt = 0;
	private capturePostedAt = -1;

	constructor(options: AudioWorkletNodeOptions) {
		super(options);
		this.port.onmessage = (event: MessageEvent<ToWorklet>) => this.receive(event.data);

		try {
			const { module } = options.processorOptions as SpcProcessorOptions;
			this.core = instantiate(module);
		} catch (error) {
			this.fail(error);
		}
	}

	private send(message: FromWorklet, transfer: Transferable[] = []): void {
		this.port.postMessage(message, transfer);
	}

	private fail(error: unknown): void {
		this.playing = false;
		this.send({ type: "error", message: error instanceof Error ? error.message : String(error) });
	}

	private receive(message: ToWorklet): void {
		try {
			switch (message.type) {
				case "load":
					this.spc = message.spc;
					this.forget();
					this.fadeSeconds = message.fadeSeconds;
					this.songLoops = message.songLoops;
					this.introTicks = message.introTicks;
					this.loopTicks = message.loopTicks;
					this.epoch = message.epoch;
					this.seek(message.atTicks);
					this.playing = true;
					break;
				case "seek":
					this.epoch = message.epoch;
					this.seek(message.ticks);
					break;
				case "paused":
					this.paused = message.paused;
					break;
				case "loop":
					this.looping = message.loop;
					// Switching looping off mid-song has to decide where "the end" now
					// is; switching it on makes the question moot.
					if (!this.looping) {
						this.rebaseEnd();
					}

					break;
				case "mute":
					if (message.mask !== this.muteMask) {
						this.forget();
					}

					this.muteMask = message.mask;
					// No song yet means nothing to mute; the next load applies it.
					if (this.core && this.spc) {
						this.core.muteVoices(this.muteMask);
					}

					break;
				case "echoOnly":
					// The host holds it across loads, so there is nothing to re-apply.
					this.core?.echoOnly(message.on);
					break;
				case "capture":
					this.capturing = message.on;
					this.capturePostedAt = -1;
					break;
				case "stop":
					this.playing = false;
					this.spc = null;
					this.forget();
					this.frames = 0;
					this.postedAt = -1;
					break;
			}
		} catch (error) {
			this.fail(error);
		}
	}

	private forget(): void {
		this.kept = [];
		this.keepInterval = KEEP_INTERVAL;
		this.keeping = false;
	}

	/**
	 * Freezes the song here where the last kept place is far enough behind. Only in the first pass,
	 * where every seek lands, and once a tick has been counted, since a run to the first is short.
	 */
	private keep(core: SpcCore): void {
		const duration = this.durationTicks();
		const last = this.kept.at(-1)?.rendered ?? 0;
		if (
			!this.keeping ||
			this.ticks === 0 ||
			(duration > 0 && this.ticks > duration) ||
			this.rendered - last < this.keepInterval
		) {
			return;
		}

		this.kept.push({
			ticks: this.ticks,
			voice: this.voice,
			tick: { ...this.tick },
			rendered: this.rendered,
			core: core.snapshot(),
		});

		if (this.kept.length > KEEP_MOST) {
			this.kept = this.kept.filter((_, index) => index % 2 === 1);
			this.keepInterval *= 2;
		}
	}

	/**
	 * Moves the song to `songTicks`: from the last kept place before it, or from the top where there
	 * is none, and then silently on.
	 *
	 * The fast-forward is emulated a millisecond at a time because the tick count has to be carried
	 * across it. A place the song has not been to yet costs the run up to it, on the audio thread, so
	 * seeking far ahead in a long song blocks it for a moment; one it has been to costs at most
	 * {@link KEEP_INTERVAL}.
	 *
	 * A kept place standing on the target itself is passed over. The run stops at the end of the
	 * block that reached the tick, and only a run through that block ends exactly there.
	 *
	 * Stopping on the tick count rather than on a sample count is what makes a
	 * seek land where it was asked to. A host can only guess how many seconds of
	 * audio a tick is worth — the driver drops ticks when it is busy, so the
	 * guess runs progressively early the further in you seek — whereas the ticks
	 * counted here are the driver's own. `POLL_BLOCK_FRAMES` is a millisecond, which
	 * is under a tick at any tempo, so the overshoot is smaller than the unit.
	 */
	private seek(songTicks: number): void {
		const { core, spc } = this;
		if (!core || !spc) {
			return;
		}

		const target = Math.max(0, songTicks);
		const from = this.kept.filter(({ ticks }) => ticks < target).at(-1);
		if (from) {
			core.restore(from.core);
			this.ticks = from.ticks;
			this.voice = from.voice;
			Object.assign(this.tick, from.tick);
			this.rendered = from.rendered;
		} else {
			core.loadSpc(spc);
			this.ticks = 0;
			this.voice = -1;
			this.rendered = 0;
			this.keeping = true;
		}

		// A load clears the DSP's mutes along with everything else.
		core.muteVoices(this.muteMask);

		let stalledFor = 0;
		const cap = MAX_SEEK_SECONDS * SPC_SAMPLE_RATE;
		while (this.ticks < target && this.rendered < cap && stalledFor < SEEK_STALL_BLOCKS) {
			const before = this.ticks;
			core.renderView(POLL_BLOCK_FRAMES);
			this.afterBlock();
			stalledFor = this.ticks > before ? 0 : stalledFor + 1;
		}

		// What was actually rendered, not what was asked for. This is the wall
		// clock the end-of-song fade runs on, and the request is in ticks, so the
		// two are not the same number.
		this.frames = Math.round((this.rendered / SPC_SAMPLE_RATE) * sampleRate);
		this.endsAtTicks = this.durationTicks();
		this.fadeFrom = -1;
		this.postedAt = -1;
		// `frames` has just moved, backwards too, and the rings hold audio from before the jump.
		this.capturePostedAt = -1;
		this.heardRing.fill(0);
		this.mixRing.fill(0);
		this.ringAt = 0;
		this.primed = false;
		this.blockPos = POLL_BLOCK_FRAMES;
		this.phase = 0;
	}

	/** One pass: the intro, played once, plus one trip round the loop. */
	private durationTicks(): number {
		return this.introTicks + this.loopTicks;
	}

	/**
	 * Folds the driver's tempo accumulator into the running tick count, between
	 * emulated blocks. Running at the block rate is what keeps tick sampling above
	 * the driver's iteration rate.
	 */
	private afterBlock(): void {
		if (!this.core) {
			return;
		}

		this.rendered += POLL_BLOCK_FRAMES;
		const aram = this.core.aram();

		// The song has not keyed on yet at load; latch the voice once it has.
		if (this.voice < 0) {
			this.voice = tickVoice(aram);
			seedTickPhase(this.tick, aram);
			return;
		}

		this.ticks += sawTick(this.tick, aram);
		this.keep(this.core);
	}

	/**
	 * Carries the end forward to the next time the loop comes round.
	 *
	 * Leaving loop mode after several passes would otherwise end the song at a
	 * point long gone, cutting it off the instant the box is unticked. Stopping
	 * where the loop next closes finishes the phrase instead.
	 */
	private rebaseEnd(): void {
		const duration = this.durationTicks();
		if (this.loopTicks <= 0 || this.ticks <= duration) {
			this.endsAtTicks = duration;
			return;
		}

		const passes = Math.ceil((this.ticks - duration) / this.loopTicks);
		this.endsAtTicks = duration + passes * this.loopTicks;
	}

	/**
	 * The playhead as the song sees it: within one pass, however many passes the
	 * emulator has actually rendered.
	 *
	 * A looping song wraps to the start of its main loop rather than to zero,
	 * because the intro is played once and never returned to. The fade at the end
	 * pins rather than wrapping — it is the tail of the song, not the start again.
	 */
	private songTicks(): number {
		const duration = this.durationTicks();
		if (duration <= 0 || this.ticks <= duration) {
			return this.ticks;
		}

		if (!this.looping && this.ticks >= this.endsAtTicks) {
			return duration;
		}

		if (this.loopTicks <= 0) {
			return duration;
		}

		return this.introTicks + ((this.ticks - this.introTicks) % this.loopTicks);
	}

	/** Posts the rings oldest frame first, with the samples standing now. */
	private postCapture(core: SpcCore): void {
		const heard = new Int16Array(this.heardRing.length);
		const split = this.ringAt * VOICES;
		heard.set(this.heardRing.subarray(split));
		heard.set(this.heardRing.subarray(0, split), heard.length - split);

		const mix = new Int16Array(this.mixRing.length);
		const mixSplit = this.ringAt * SPC_CHANNELS;
		mix.set(this.mixRing.subarray(mixSplit));
		mix.set(this.mixRing.subarray(0, mixSplit), mix.length - mixSplit);

		const regs = core.dspRegisters();
		const srcn = new Uint8Array(VOICES);
		for (let voice = 0; voice < VOICES; voice++) {
			srcn[voice] = regs[voice * 0x10 + DspReg.Srcn];
		}

		this.send({ type: "voices", epoch: this.epoch, heard, mix, srcn, noise: regs[DspReg.Noise] }, [
			heard.buffer,
			mix.buffer,
		]);
	}

	/** Reads one emulator frame, rendering another block when the last runs out. */
	private pull(): void {
		if (this.blockPos >= POLL_BLOCK_FRAMES) {
			if (this.capturing) {
				const view = this.core!.renderVoices(POLL_BLOCK_FRAMES, this.heardRing, this.ringAt * VOICES);
				this.mixRing.set(view, this.ringAt * SPC_CHANNELS);
				this.ringAt = (this.ringAt + POLL_BLOCK_FRAMES) % CAPTURE_FRAMES;
				this.block.set(view);
			} else {
				this.block.set(this.core!.renderView(POLL_BLOCK_FRAMES));
			}

			this.blockPos = 0;
			this.afterBlock();
		}

		const at = this.blockPos * SPC_CHANNELS;
		this.pullL = this.block[at];
		this.pullR = this.block[at + 1];
		this.blockPos++;
	}

	/**
	 * 1 up to the end of the song, then a linear ramp across the fade.
	 *
	 * The end is a tick count and the fade is a duration, so the moment the two
	 * meet is latched in `fadeFrom` — the ramp has to run on the wall clock or a
	 * song whose tempo drops during the tail would fade at the wrong speed.
	 */
	private gainAt(position: number): number {
		if (this.looping || this.fadeFrom < 0) {
			return 1;
		}

		if (this.fadeSeconds <= 0) {
			return 0;
		}

		return Math.max(0, 1 - (position - this.fadeFrom) / this.fadeSeconds);
	}

	process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
		const output = outputs[0];
		if (!output?.length) {
			return true;
		}

		const left = output[0];
		const right = output[1] ?? output[0];
		const frames = left.length;

		if (!this.core || !this.spc || !this.playing || this.paused) {
			left.fill(0);
			if (right !== left) {
				right.fill(0);
			}

			return true;
		}

		try {
			const position = this.frames / sampleRate;

			if (this.durationTicks() > 0) {
				if (this.looping) {
					// N-SPC channel data ends by jumping back to the loop point, so the
					// emulator repeats the song by itself and restarting it here would
					// only replay the intro and cost a re-emulation. A song with no loop
					// point is the exception: nothing brings it round, so it is restarted
					// by hand rather than left running into silence.
					if (!this.songLoops && this.ticks >= this.durationTicks()) {
						this.seek(0);
					}
				} else {
					// The end is a tick count, so it is reached exactly; the fade that
					// follows it is wall time, latched here so it runs at a steady rate.
					if (this.fadeFrom < 0 && this.ticks >= this.endsAtTicks) {
						this.fadeFrom = position;
					}

					if (this.fadeFrom >= 0 && position >= this.fadeFrom + this.fadeSeconds) {
						this.playing = false;
						left.fill(0);
						if (right !== left) {
							right.fill(0);
						}

						this.send({ type: "ended" });
						return true;
					}
				}
			}

			if (!this.primed) {
				this.pull();
				this.prevL = this.pullL;
				this.prevR = this.pullR;
				this.pull();
				this.nextL = this.pullL;
				this.nextR = this.pullR;
				this.phase = 0;
				this.primed = true;
			}

			for (let i = 0; i < frames; i++) {
				const gain = this.gainAt((this.frames + i) / sampleRate) / FULL_SCALE;
				left[i] = (this.prevL + (this.nextL - this.prevL) * this.phase) * gain;
				right[i] = (this.prevR + (this.nextR - this.prevR) * this.phase) * gain;

				this.phase += this.step;
				while (this.phase >= 1) {
					this.phase -= 1;
					this.prevL = this.nextL;
					this.prevR = this.nextR;
					this.pull();
					this.nextL = this.pullL;
					this.nextR = this.pullR;
				}
			}

			this.frames += frames;

			const now = this.frames / sampleRate;
			const due =
				this.postedAt < 0 ? this.ticks > 0 || now >= POSITION_INTERVAL : now - this.postedAt >= POSITION_INTERVAL;
			if (due) {
				this.postedAt = now;
				this.send({
					type: "position",
					seconds: now,
					ticks: this.ticks,
					songTicks: this.songTicks(),
					driver: readDriverState(this.core.aram()),
					epoch: this.epoch,
				});
			}

			if (this.capturing && (this.capturePostedAt < 0 || now - this.capturePostedAt >= CAPTURE_INTERVAL)) {
				this.capturePostedAt = now;
				this.postCapture(this.core);
			}
		} catch (error) {
			left.fill(0);
			if (right !== left) {
				right.fill(0);
			}

			this.fail(error);
		}

		return true;
	}
}

registerProcessor(SPC_PROCESSOR, SpcProcessor);
