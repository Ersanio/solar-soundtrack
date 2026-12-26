import { DestroyRef, Service, computed, inject, signal } from '@angular/core';

import type { CompileResult } from '@amk/core/types';
import { NOTE_MAX, NOTE_MIN, TICKS_PER_WHOLE } from '@amk/core/hardcoded-tables';
import type { NoteAuditionRequest } from '@amk/spc/note-audition';
import type { PitchSlide } from '@amk/spc/song-walk';
import { SPC_CHANNELS, SPC_SAMPLE_RATE } from '@amk/spc/wasm-host';
import { EditorStore } from './editor-store';
import { Mixer } from './mixer';
import type { AuditionRequest, NoteReply } from './note.worker';
import { transposeAt } from './note-transpose';
import { silencedReason } from './transport-view';
import { errorMessage } from '../util/format';

/** How long an auditioned note is held when the caller does not say — a whole note. */
export const AUDITION_TICKS = TICKS_PER_WHOLE;

/** What {@link Audition.playNote} is asked for. */
export interface NotePlay {
  /** Music channel, 0 to 7. */
  channel: number;
  /** Where in the song the note is played, in music ticks. */
  tick: number;
  /**
   * The note **as written** — `$80` plus the key for a pitch, or `$D0`-`$D8` for
   * a drum. The transposition in force is applied here rather than by the caller,
   * because working it out needs the walk and the note map.
   */
  note: number;
  /** How long to hold it, in music ticks. Defaults to {@link AUDITION_TICKS}. */
  ticks?: number;
  /**
   * The `$DD` this note plays, as the walk read it — a note of the song is not
   * heard as it plays without the slide riding on it.
   *
   * Its target is the one value here that does **not** go through
   * {@link Audition.transposed}: that turns a written row pitch into the byte the
   * compiler would emit, and this is already that byte. `h` and the instrument's
   * tuning were resolved at compile time, and the driver adds `$43` and
   * `!HTuneValues+x` itself when it arms the slide (`main.asm:3277-3285`).
   */
  slide?: PitchSlide | null;
  /**
   * The instrument to hear the note on rather than the one the song has in
   * force there: what the note will be written with. A drum needs none, its
   * `$D0`-`$D8` byte being the drum.
   */
  instrument?: number | null;
  /**
   * Say nothing about a note that did not sound — out of the driver's range, or
   * on a channel the mixer has silenced. For a caller that asks on every row of
   * a drag, where the alternative is the status line answering a question nobody
   * asked twenty times over. One deliberate press is not such a caller.
   */
  quiet?: boolean;
}

/** How long a held key's level takes to fall away once the key is let go, in seconds. */
const RELEASE_SECONDS = 0.03;

/** The least a held key is heard for, so one let go before its render lands still sounds. */
const MIN_HELD_SECONDS = 0.12;

/** Held keys take their tokens from here up, clear of the one-at-a-time previews'. */
const FIRST_KEY_TOKEN = 0x4000_0000;

/** What {@link Audition.playing} calls a sample's original, beside the sample under its own name. */
export const originalKey = (name: string): string => `${name} (original)`;

/** One held key: rendering, or sounding through a gain of its own. */
interface HeldVoice {
  /** The key came back up before the render did. */
  released: boolean;
  source: AudioBufferSourceNode | null;
  gain: GainNode | null;
}

/** What {@link Audition.playRegion} is asked for. */
export interface RegionPlay {
  /** The first tick of the span, in music ticks. */
  tick: number;
  /** How many ticks of the song to play from there. */
  ticks: number;
}

/**
 * Playing one sample, one note of the song, or one stretch of it, on its own
 * AudioContext.
 *
 * Separate from `Playback` because it shares no machinery with the transport —
 * no worklet, no audio thread, no song being played — and because the separation
 * is the point rather than an accident of layout: auditioning must not interrupt
 * or be interrupted by the song, and the two contexts are what makes that true. A
 * note can be sounded while the song plays, and is meant to be.
 *
 * What the two do share is `Mixer`, and only as a number. A note on a channel the
 * mixer silences is refused here, before an emulator is asked for; one that
 * sounds carries the mask with it, so the echo it lands on is the echo the
 * transport is making. Neither is a route back to the worklet's emulator.
 *
 * Neither path reaches the emulator that is playing the song. A sample needs no
 * emulator at all — making that wait on `player.init()` would mean downloading
 * and compiling the SPC core just to hear a 65-byte square wave. A note needs
 * one, and gets a second, in a worker: `note.worker.ts` runs the song silently up
 * to the tick, hands the driver the note there and renders it, so what arrives
 * back is finished PCM and this end only has a buffer to play.
 *
 * The context is built on the first audition rather than on construction, so a
 * session that never auditions never opens one; the worker likewise waits for the
 * first note.
 */
@Service()
export class Audition {
  private readonly editor = inject(EditorStore);
  private readonly mixer = inject(Mixer);

  private context: AudioContext | null = null;
  /** The node sounding right now, and so what {@link previewing} is built on. */
  private readonly source = signal<AudioBufferSourceNode | null>(null);
  /** The slider's level, between every source and the destination. */
  private gain: GainNode | null = null;
  private worker: Worker | null = null;

  /**
   * Counts auditions, so PCM that was already being rendered when the next one
   * was asked for is dropped rather than played on top of it.
   */
  private token = 0;

  /**
   * The SPC the last note was auditioned against, and the compilation it came
   * from. Building one copies the whole 64 KiB image and every sample, and a run
   * of clicks is all the same song.
   */
  private image: { result: CompileResult; spc: Uint8Array; song: number } | null = null;
  /** Counts the images built, which is how the worker tells one song from the next. */
  private songs = 0;

  /**
   * The keys being held, by the token each was asked for with.
   *
   * Apart from {@link source}, which is one preview replacing the last: a chord
   * is several notes at once, and each ends when its own key comes up.
   */
  private readonly voices = new Map<number, HeldVoice>();
  private readonly holding = signal(0);
  private keyToken = FIRST_KEY_TOKEN;
  /** The last ticks the worker was asked to be ready for, so a standing pointer asks once. */
  private prepared = '';

  /** The sample currently being auditioned, for the UI to show. */
  readonly playing = signal<string | null>(null);

  /** Where the sample being auditioned is, 0..1 across its frames, updated every animation frame. */
  readonly sampleHead = signal<number | null>(null);
  private headRequest = 0;

  /**
   * Whether a render whose answer is still wanted is in flight.
   *
   * A note is heard by running the song silently up to its tick, which costs
   * what the fast-forward costs — so a drag across twenty rows would queue
   * twenty of them on the worker and hear them long after the pointer stopped.
   * The roll waits for this to clear and then asks for the row it is on *now*,
   * which keeps one render in flight and always the latest pitch.
   *
   * *Wanted* rather than merely running, because a run cannot be cancelled: a
   * {@link stop} clears this while the worker goes on rendering an answer that
   * will be dropped, and a reply the token has passed by leaves it alone rather
   * than clearing the flag of the request that superseded it.
   */
  readonly notePending = signal(false);

  /**
   * Whether a preview is on its way or sounding — what there is for a stop to
   * stop, and the one question the transport's button asks here.
   */
  readonly previewing = computed(
    () => this.notePending() || this.source() !== null || this.holding() > 0,
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stop();
      this.worker?.terminate();
      this.worker = null;
      void this.context?.close();
    });
  }

  /**
   * Plays decoded sample PCM at the DSP's native rate.
   *
   * This is the sample *as stored*: no instrument tuning, no pitch, no envelope.
   * A sample that sounds an octave off here can still be correct in a song — the
   * `$F3`/`@` tuning is what decides pitch at playback. {@link playNote} is the
   * other question, and answers it by playing the song.
   *
   * With a `loopFrame` it plays once and then repeats from that frame to the end until stopped,
   * as the DSP repeats a sample whose last block sets the loop flag. `rate` is the frames a second
   * it plays at, 32000 being what the DSP plays a sample at untuned.
   */
  play(
    name: string,
    pcm: Int16Array,
    loopFrame: number | null = null,
    rate = SPC_SAMPLE_RATE,
  ): void {
    this.stop();
    this.start(name, pcm, 1, loopFrame, rate);
  }

  /**
   * Plays one note as it would sound at a point in the song.
   *
   * The whole song up to that tick is emulated, so the note is heard under the
   * instrument, volume, pan, tuning, `q` and echo that are in force there rather
   * than under a reconstruction of them. That takes as long as the fast-forward
   * does — a few hundred milliseconds for a click deep into a long song — and it
   * happens on a worker, so nothing that is playing is disturbed by the wait.
   */
  playNote(request: NotePlay): void {
    const note = this.noteFor(request);
    if (!note) {
      return;
    }

    this.stop();
    // This note sounds, so a hint saying why the last one did not has stopped
    // being true — un-muting a channel and hearing it again must not leave the
    // status line still calling it muted.
    this.editor.clearHint();

    this.render({ kind: 'note', token: this.token, ...note });
  }

  /**
   * Sounds a note for as long as a key is held, beside whatever else is held.
   *
   * {@link playNote} with two differences, both a keyboard's: it replaces
   * nothing, so a chord is every one of its notes, and it ends at
   * {@link releaseNote} rather than at a length fixed when it was asked for. The
   * render is still a whole one — `ticks` is the most the key can be heard for —
   * and letting go fades what is left of it.
   *
   * Answers the handle to release it by, or `null` for a note that will not sound.
   */
  holdNote(request: NotePlay): number | null {
    const note = this.noteFor(request);
    if (!note) {
      return null;
    }

    const token = this.keyToken++;
    try {
      this.worker ??= this.startWorker();
      this.worker.postMessage({ kind: 'note', token, ...note } satisfies AuditionRequest);
    } catch (error) {
      this.worker = null;
      this.editor.fail(errorMessage(error));
      return null;
    }

    this.voices.set(token, { released: false, source: null, gain: null });
    this.holding.set(this.voices.size);
    return token;
  }

  /** Lets a held key go: what is sounding fades, and what is still rendering sounds briefly. */
  releaseNote(handle: number): void {
    const voice = this.voices.get(handle);
    if (!voice) {
      return;
    }

    if (voice.source) {
      this.fade(handle, voice, 0);
    } else {
      voice.released = true;
    }
  }

  /**
   * Has the worker run the song to each of `ticks` and keep it there, so a note
   * asked for after one starts from that point rather than from the top of the
   * song.
   *
   * Asked for ahead of the notes, by whoever knows where the next ones will
   * land: the wait a note costs is the song emulated up to its tick, and this is
   * that wait taken before the click. The whole set every time, since the worker
   * keeps what it is asked for and lets the rest go.
   */
  prepare(ticks: readonly number[]): void {
    const spc = this.songImage();
    if (!spc || !this.image || typeof Worker === 'undefined') {
      return;
    }

    // A checkpoint at the top of the song is the run from the top.
    const atTicks = [...new Set(ticks.map((tick) => Math.round(tick)))]
      .filter((tick) => tick > 0)
      .sort((a, b) => a - b);
    const silenced = this.mixer.silenced();
    const key = `${this.image.song}:${atTicks.join(',')}:${silenced}`;
    if (key === this.prepared) {
      return;
    }

    try {
      this.worker ??= this.startWorker();
      this.worker.postMessage({
        kind: 'prepare',
        token: 0,
        spc,
        song: this.image.song,
        wasmUrl: this.wasmUrl(),
        atTicks,
        silenced,
      } satisfies AuditionRequest);
      this.prepared = key;
    } catch {
      this.worker = null; // The note it was for runs from the top instead.
    }
  }

  /**
   * Opens the audio context and starts the worker ahead of the first note.
   *
   * From a press, because a context made outside one starts suspended and the
   * first key would be spent waking it.
   */
  warm(): void {
    try {
      void this.audio().resume();
      if (typeof Worker !== 'undefined') {
        this.worker ??= this.startWorker();
      }
    } catch {
      // No audio, or no worker: a note says so when one is asked for.
    }
  }

  /**
   * What the worker is asked for a note with, or `null` for one that will not
   * sound — refused by the mixer, out of range, or with no song to play it in.
   */
  private noteFor(
    request: NotePlay,
  ): { spc: Uint8Array; song: number; wasmUrl: string; note: NoteAuditionRequest } | null {
    const songAt = this.editor.aramAddress();
    const spc = this.songImage();
    if (!spc || !this.image || songAt === null || typeof Worker === 'undefined') {
      return null;
    }

    // Before the range check, and before an emulator is asked for: hearing
    // nothing needs neither. The mask is the more actionable of the two answers
    // anyway, so a note that is both silenced and out of range reports this one.
    if (this.mixer.silenced() & (1 << request.channel)) {
      if (!request.quiet) {
        this.editor.say(silencedReason(request.channel, this.mixer.soloed()));
      }

      return null;
    }

    const note = this.transposed(request);
    if (note === null) {
      // A drag crossing the end of the range asks for this on every row, so a
      // caller that expects to is allowed to ask quietly rather than filling
      // the status line with a message about a note it never committed.
      if (!request.quiet) {
        this.editor.fail($localize`:@@status.that-note-is-out-of:status.that-note-is-out-of`);
      }

      return null;
    }

    return {
      spc,
      song: this.image.song,
      wasmUrl: this.wasmUrl(),
      note: {
        atTicks: Math.max(0, Math.round(request.tick)),
        channel: request.channel,
        note,
        ticks: request.ticks ?? AUDITION_TICKS,
        slide: request.slide ?? null,
        instrument: request.instrument ?? null,
        songAt,
        // Read here rather than taken from the caller, so nothing can route a
        // preview around the mixer. The target's own bit is never set — a
        // silenced channel was refused above.
        silenced: this.mixer.silenced(),
        echoOnly: this.mixer.echoOnly(),
      },
    };
  }

  /**
   * Plays a stretch of the song as it stands — the ticks a selection covers.
   *
   * The whole song up to the first of them is emulated, as {@link playNote}
   * emulates up to its note, and then it is simply allowed to play: nothing is
   * handed to the driver and no voice is parked, so what is heard is every
   * channel the mixer allows and every command that runs in between. A span past
   * the ceiling comes back cut and says nothing about it — the porter asked to
   * hear the selection, and the transport is what plays a whole song.
   *
   * No mixer refusal either, where a note has one: a region is the song rather
   * than one channel, so a silenced voice is not heard and that is all.
   */
  playRegion(request: RegionPlay): void {
    const spc = this.songImage();
    const ticks = Math.round(request.ticks);
    if (!spc || !this.image || ticks <= 0 || typeof Worker === 'undefined') {
      return;
    }

    this.stop();
    this.editor.clearHint();
    this.render({
      kind: 'region',
      token: this.token,
      spc,
      song: this.image.song,
      wasmUrl: this.wasmUrl(),
      region: {
        atTicks: Math.max(0, Math.round(request.tick)),
        ticks,
        silenced: this.mixer.silenced(),
        echoOnly: this.mixer.echoOnly(),
      },
    });
  }

  /**
   * Resolved here and not in the worker: a relative fetch there would resolve
   * against the worker's own bundled URL rather than the app's base href, which
   * is `/<repo>/` on Pages.
   */
  private wasmUrl(): string {
    return new URL('player/chip.wasm', document.baseURI).href;
  }

  private render(request: AuditionRequest): void {
    try {
      this.worker ??= this.startWorker();
      this.worker.postMessage(request);
      this.notePending.set(true);
    } catch (error) {
      this.worker = null;
      this.notePending.set(false);
      this.editor.fail(errorMessage(error));
    }
  }

  stop(): void {
    // Anything still rendering belongs to the audition being replaced, so its
    // answer is no longer wanted — a caller replacing it sets the flag again in
    // `render` a moment later, and one that is only stopping has nothing coming.
    this.token++;
    this.notePending.set(false);
    cancelAnimationFrame(this.headRequest);
    this.sampleHead.set(null);

    // Held keys too: a stop is everything this service is sounding.
    for (const [handle, voice] of this.voices) {
      this.silence(handle, voice);
    }

    const source = this.source();
    this.source.set(null);
    this.playing.set(null);
    if (!source) {
      return;
    }

    source.onended = null;
    try {
      source.stop();
    } catch {
      // Already finished; nothing to stop.
    }
  }

  /**
   * `name` for a sample, so the browser can show which row is sounding; `null`
   * for a note, which belongs to no row.
   */
  private start(
    name: string | null,
    pcm: Int16Array,
    channels: number,
    loopFrame: number | null = null,
    rate = SPC_SAMPLE_RATE,
  ): void {
    try {
      const source = this.sourceOf(pcm, channels);
      if (!source) {
        return;
      }

      const frames = Math.floor(pcm.length / channels);
      const loop = loopFrame !== null && loopFrame < frames ? loopFrame : null;
      if (loop !== null) {
        source.loop = true;
        source.loopStart = loop / SPC_SAMPLE_RATE;
        source.loopEnd = frames / SPC_SAMPLE_RATE;
      }

      // The buffer is at the DSP's rate whatever the sample's: one built at a rate of its own would
      // be refused below 8 kHz by some browsers.
      source.playbackRate.value = rate / SPC_SAMPLE_RATE;
      const context = this.audio();
      source.connect(this.output());
      source.onended = () => {
        if (this.source() === source) {
          this.source.set(null);
          this.playing.set(null);
        }
      };

      source.start();

      this.source.set(source);
      this.playing.set(name);
      if (name !== null) {
        this.follow(source, context.currentTime, frames, loop, rate);
      }

      void context.resume();
    } catch (error) {
      this.editor.fail(errorMessage(error));
    }
  }

  /** Moves {@link sampleHead} with the sample sounding on `source`, once per animation frame. */
  private follow(
    source: AudioBufferSourceNode,
    startedAt: number,
    frames: number,
    loop: number | null,
    rate: number,
  ): void {
    const step = (): void => {
      if (this.source() !== source) {
        this.sampleHead.set(null);
        return;
      }

      const context = this.audio();
      const heard = context.currentTime - startedAt - (context.outputLatency || 0);
      let frame = Math.max(0, heard * rate);
      if (loop !== null && frame >= frames) {
        frame = loop + ((frame - loop) % (frames - loop));
      }

      this.sampleHead.set(Math.min(frame / frames, 1));
      this.headRequest = requestAnimationFrame(step);
    };

    step();
  }

  /**
   * The one context, built on the first thing that needs it.
   *
   * At the rate of the buffers it plays: a buffer in a context of another rate is taken there by a
   * straight line between two samples, which costs 2.6 dB of treble at 10 kHz, and a note would
   * sound duller than the song (`CONTEXT_OPTIONS`, `player.ts`).
   */
  private audio(): AudioContext {
    this.context ??= new AudioContext({
      latencyHint: 'interactive',
      sampleRate: SPC_SAMPLE_RATE,
    });
    return this.context;
  }

  /**
   * The slider's level, which everything here plays through.
   *
   * The transport's slider, on this path too: the same note under the pointer
   * and under the playhead is the same note, and one of them ignoring the slider
   * is one of them at a level nobody asked for. Read as each sound starts rather
   * than mirrored by an effect — a preview lasts about a second, and the level
   * it starts at is the level it was asked for.
   */
  private output(): GainNode {
    const context = this.audio();
    if (!this.gain) {
      this.gain = context.createGain();
      this.gain.connect(context.destination);
    }

    this.gain.gain.value = this.mixer.volume() / 100;
    return this.gain;
  }

  /** PCM as a source ready to be connected and started, or `null` for none at all. */
  private sourceOf(pcm: Int16Array, channels: number): AudioBufferSourceNode | null {
    const frames = Math.floor(pcm.length / channels);
    if (frames === 0) {
      return null;
    }

    const context = this.audio();
    const buffer = context.createBuffer(channels, frames, SPC_SAMPLE_RATE);
    for (let channel = 0; channel < channels; channel++) {
      const data = buffer.getChannelData(channel);
      for (let frame = 0; frame < frames; frame++) {
        data[frame] = pcm[frame * channels + channel] / 0x8000;
      }
    }

    const source = context.createBufferSource();
    source.buffer = buffer;
    return source;
  }

  /** A held key's render has landed: sound it, through a gain its release can ramp. */
  private sound(handle: number, voice: HeldVoice, pcm: Int16Array): void {
    try {
      const source = this.sourceOf(pcm, SPC_CHANNELS);
      if (!source) {
        this.silence(handle, voice);
        return;
      }

      const context = this.audio();
      const gain = context.createGain();
      gain.connect(this.output());
      source.connect(gain);
      source.onended = () => this.silence(handle, voice);
      source.start();
      void context.resume();

      voice.source = source;
      voice.gain = gain;
      // Let go while it was rendering: heard briefly rather than not at all.
      if (voice.released) {
        this.fade(handle, voice, MIN_HELD_SECONDS);
      }
    } catch (error) {
      this.silence(handle, voice);
      this.editor.fail(errorMessage(error));
    }
  }

  /** Ramps a held key down from `after` seconds on, and stops it once it is silent. */
  private fade(handle: number, voice: HeldVoice, after: number): void {
    const { source, gain } = voice;
    if (!source || !gain) {
      return;
    }

    const from = this.audio().currentTime + after;
    gain.gain.setValueAtTime(1, from);
    gain.gain.linearRampToValueAtTime(0, from + RELEASE_SECONDS);
    try {
      source.stop(from + RELEASE_SECONDS);
    } catch {
      this.silence(handle, voice); // Already finished.
    }
  }

  /** Takes a held key out at once, sounding or not. */
  private silence(handle: number, voice: HeldVoice): void {
    if (this.voices.get(handle) !== voice) {
      return;
    }

    this.voices.delete(handle);
    this.holding.set(this.voices.size);
    if (voice.source) {
      voice.source.onended = null;
      try {
        voice.source.stop();
      } catch {
        // Already finished; nothing to stop.
      }

      voice.gain?.disconnect();
    }
  }

  /**
   * The written note carried to the byte the compiler would emit for it. `null`
   * when that byte is out of the range the driver can play, which is what the
   * compiler would say about the same note written in the same place.
   */
  private transposed(request: NotePlay): number | null {
    // A drum emits `$D0`-`$D8` whatever pitch is written against it, so there is
    // nothing to carry.
    if (request.note < NOTE_MIN || request.note >= NOTE_MAX) {
      return request.note;
    }

    const timeline = this.editor.timeline();
    const offset = timeline
      ? transposeAt(
          timeline.notes,
          this.editor.notesByAddress(),
          request.channel,
          request.tick,
          request.instrument ?? null,
        )
      : 0;

    const note = request.note + offset;
    return note >= NOTE_MIN && note < NOTE_MAX ? note : null;
  }

  private songImage(): Uint8Array | null {
    const result = this.editor.result();
    if (!result?.ok || !result.data) {
      return null;
    }

    if (this.image?.result !== result) {
      const spc = this.editor.auditionSpc();
      this.image = spc ? { result, spc, song: ++this.songs } : null;
    }

    return this.image?.spc ?? null;
  }

  private startWorker(): Worker {
    const worker = new Worker(new URL('./note.worker', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<NoteReply>) => {
      const reply = event.data;
      // A held key's own render, which answers to its key and to nothing else.
      const voice = this.voices.get(reply.token);
      if (voice) {
        if (reply.ok) {
          this.sound(reply.token, voice, reply.pcm);
        } else {
          this.silence(reply.token, voice);
          this.editor.fail(reply.message);
        }

        return;
      }

      // Superseded while it rendered: a run cannot be cancelled, so late answers
      // are dropped here rather than played over the newer one — and the flag is
      // left alone with them, since it belongs to whatever was asked for last
      // and `playRegion` may have asked while this one was still running.
      if (reply.token !== this.token) {
        return;
      }

      this.notePending.set(false);
      if (!reply.ok) {
        this.editor.fail(reply.message);
        return;
      }

      this.start(null, reply.pcm, SPC_CHANNELS);
    };

    worker.onerror = () => {
      this.worker?.terminate();
      this.worker = null;
      this.notePending.set(false);
      this.prepared = '';
      for (const [handle, voice] of this.voices) {
        this.silence(handle, voice);
      }
    };

    return worker;
  }
}
