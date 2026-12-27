import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';

import {
  TRACKER_CHANNEL_LIMIT,
  type TrackerImport,
  addWhileFits,
  fitsShared,
  oneEach,
  withSong,
} from '@amk/import/tracker';
import { decodeBrr, loopFrame, parseBrr } from '@amk/spc/brr';
import { SPC_SAMPLE_RATE } from '@amk/spc/wasm-host';
import { Button } from '../../shared/button/button';
import { Check } from '../../shared/check/check';
import { Modal } from '../../shared/modal/modal';
import { Section } from '../../shared/section/section';
import { Setting } from '../../shared/setting/setting';
import { Audition, originalKey } from '../../state/audition';
import { EditorRequests } from '../../state/editor-requests';
import { EditorStore } from '../../state/editor-store';
import { ImportWriter, type WriteJob } from '../../state/import-writer';
import { NO_CANDIDATE } from '../../state/import-writer/candidate';
import type { Choice, WrittenTracker } from '../../state/import-writer/tracker';
import { Mixer } from '../../state/mixer';
import { Playback } from '../../state/playback';
import { SampleStore } from '../../state/sample-store';
import { stopAll } from '../../state/stop-all';
import { errorMessage } from '../../util/format';
import { ChannelSlots } from '../import-dialog/channel-slots/channel-slots';
import { moduleSampleName } from '../import-dialog/file-stem';
import { ImportNotes } from '../import-dialog/import-notes/import-notes';
import { ImportOutcome, type Working } from '../import-dialog/import-outcome/import-outcome';
import { ImportPlayer } from '../import-dialog/import-player/import-player';
import { ImportPreview } from '../import-dialog/import-preview';
import { KeepGrid, type KeepRow } from '../import-dialog/keep-grid/keep-grid';
import { ResampleSlider } from '../resample/resample-slider/resample-slider';
import { SampleBudget } from '../resample/sample-budget/sample-budget';
import { type PcmOriginal, sampledRate, sizeStops, stopAt } from '../resample/sample-original';
import { SamplePlays } from '../resample/sample-plays/sample-plays';
import { samplesNote, sampleNote, trackerNote } from '../import-dialog/note-text';
import { moduleOriginals, readModule } from '../import-dialog/read-module';

/** The select's value for a factor of the porter's own, which the slider beside it sets. */
const BY_HAND = 'hand';
/** The select's value for a library file. */
const LIBRARY_PREFIX = 'lib:';
/** How far the semitone shift reaches either way. */
const SEMITONE_REACH = 36;

/** The columns of the samples: the name and the slider take what the rest leave. */
const COLUMNS =
  'grid gap-x-3 gap-y-1 px-3 grid-cols-[7rem_minmax(0,1fr)_7.25rem_3.5rem] @3xl:gap-x-4 @3xl:grid-cols-[minmax(0,1fr)_7.25rem_2.5rem_8.5rem_minmax(0,1.6fr)_3.5rem]';
/** How long a looping sample is heard for at least, so a short loop is a tone rather than a click. */
const LOOP_SECONDS = 2;

/** Decoded `pcm` at `rate` as 32 kHz, interpolated linearly, its loop repeated out to {@link LOOP_SECONDS}. */
function heardAt(pcm: Int16Array, loopStart: number | null, rate: number): Int16Array {
  const frames = pcm.length;
  const start = loopStart ?? frames;
  const loops = start < frames;
  const step = rate / SPC_SAMPLE_RATE;
  const length = Math.ceil(
    loops ? Math.max(frames / step, LOOP_SECONDS * SPC_SAMPLE_RATE) : frames / step,
  );
  const at = (i: number): number =>
    i < frames ? pcm[i] : loops ? pcm[start + ((i - start) % (frames - start))] : 0;

  const out = new Int16Array(length);
  for (let j = 0; j < length; j++) {
    const position = j * step;
    const i = Math.floor(position);
    out[j] = Math.round(at(i) + (at(i + 1) - at(i)) * (position - i));
  }

  return out;
}

/** `text`, or `null` where there is none to show. */
const nonEmpty = (text: string | undefined): string | null =>
  text === undefined || text === '' ? null : text;

/**
 * The Import dialog for a tracker module (a MOD, an S3M, an XM or an IT, or a UMX holding one): its channels to
 * keep, each sample's resampling, and a preview of the song they make before it replaces the document
 * and its samples join the library.
 *
 * AddmusicK has far less room for samples than a module carries, so every sample left on Auto shares the
 * one factor that fills what ARAM has left once the song and `#default` are in, and a porter can slide a
 * sample to a factor of its own, drop it, or play its notes on a library file, tuned to the pitch heard in both. Every change rewrites, re-encodes and recompiles the candidate on a worker, and a
 * playing preview carries on from where it was.
 */
@Component({
  selector: 'amk-mod-import-dialog',
  imports: [
    Button,
    ChannelSlots,
    Check,
    ImportNotes,
    ImportOutcome,
    ImportPlayer,
    KeepGrid,
    Modal,
    ResampleSlider,
    SampleBudget,
    SamplePlays,
    Section,
    Setting,
  ],
  templateUrl: './mod-import-dialog.html',
  host: { class: 'contents' },
})
export class ModImportDialog {
  private readonly store = inject(EditorStore);
  private readonly library = inject(SampleStore);
  private readonly requests = inject(EditorRequests);
  private readonly playback = inject(Playback);
  private readonly audition = inject(Audition);
  private readonly mixer = inject(Mixer);

  private readonly modal = viewChild.required(Modal);

  protected readonly text = {
    refused: $localize`:@@import.refused.heading:import.refused.heading`,
    cancel: $localize`:@@import.cancel:import.cancel`,
    close: $localize`:@@import.close:import.close`,
    nothing: $localize`:@@import.blocked.no-channels:import.blocked.no-channels`,
    silent: $localize`:@@import.mod.blocked.no-samples:import.mod.blocked.no-samples`,
    full: $localize`:@@import.keep.full.title:import.keep.full.title`,
    fullShared: $localize`:@@import.keep.full-shared.title:import.keep.full-shared.title`,
    unplayed: $localize`:@@import.mod.sample.unplayed:import.mod.sample.unplayed`,
    leftOut: $localize`:@@import.mod.sample.left-out:import.mod.sample.left-out`,
    loopNote: $localize`:@@import.mod.loop-repeats.note:import.mod.loop-repeats.note`,
    auto: $localize`:@@import.mod.rate.auto:import.mod.rate.auto`,
    byHand: $localize`:@@import.mod.rate.by-hand:import.mod.rate.by-hand`,
    drop: $localize`:@@import.mod.rate.drop:import.mod.rate.drop`,
    writing: $localize`:@@import.working.writing:import.working.writing`,
    hear: $localize`:@@import.mod.sample.play.title:import.mod.sample.play.title`,
    hearLibrary: $localize`:@@import.mod.sample.play-library.title:import.mod.sample.play-library.title`,
    hearOriginal: $localize`:@@import.mod.sample.play-original.title:import.mod.sample.play-original.title`,
  };
  protected readonly semitoneReach = SEMITONE_REACH;

  protected readonly separations = [
    { value: 1, label: '100%' },
    { value: 0.5, label: '50%' },
    { value: 0.25, label: '25%' },
    { value: 0, label: $localize`:@@import.mod.separation.mono:import.mod.separation.mono` },
  ];
  protected readonly columns = COLUMNS;

  protected readonly fileName = signal('');
  protected readonly refusal = signal<string | null>(null);
  private readonly mod = signal<TrackerImport | null>(null);
  /** The format the heading names: the module's, or `UMX` for a package it could not open. */
  private readonly format = signal('MOD');
  protected readonly keep = signal<readonly number[]>([]);
  private readonly choices = signal<ReadonlyMap<number, Choice>>(new Map());
  protected readonly separation = signal(0.5);
  protected readonly loopAtJump = signal(true);
  /** Write `#optimized` rather than `#default`, leaving the song's own samples more room. */
  protected readonly optimized = signal(false);
  /** Loop the music that repeats, through `@amk/optimize`, so the song takes less of ARAM. */
  protected readonly loopRepeats = signal(true);
  /** Let channels whose notes never overlap take turns on one of AddmusicK's. */
  protected readonly share = signal(false);
  protected readonly preview = signal<ImportPreview | null>(null);
  protected readonly previewError = signal<string | null>(null);

  /** The song the choices ask for. */
  private readonly job = computed((): WriteJob<'tracker'> | null => {
    const mod = this.mod();
    const kit = this.store.kit();
    return (
      mod &&
      kit && {
        kit,
        source: { mod, fileName: this.fileName() },
        choices: {
          keep: this.keep(),
          samples: this.choices(),
          separation: this.separation(),
          loop: this.loopAtJump() ? 'jump' : 'song',
          optimized: this.optimized(),
          loopRepeats: this.loopRepeats(),
          share: this.share(),
        },
      }
    );
  });
  private readonly writer = new ImportWriter('tracker', this.job);
  /** The last song written. */
  private readonly written = this.writer.written;
  private readonly candidate = computed(() => this.written()?.candidate ?? NO_CANDIDATE);
  /** The song's samples, encoded, in `#instruments` order. */
  protected readonly brrs = computed(() => this.written()?.brrs ?? []);
  protected readonly working = computed((): Working | null =>
    this.writer.pending() ? { label: this.text.writing, fraction: null } : null,
  );

  /** The library files a sample can be played on: every valid `.brr` but those this import writes. */
  protected readonly libraryOptions = computed(() => {
    const own = new Set((this.mod()?.song.samples ?? []).map((s) => this.sampleName(s.index)));
    const files = this.optimized() ? this.library.optimizedFiles() : this.library.files();
    return files
      .filter((f) => f.error === null && f.frames > 0 && !own.has(f.name))
      .map((f) => ({ value: LIBRARY_PREFIX + f.name, label: f.name.replace(/\.brr$/i, '') }));
  });

  protected readonly heading = computed(() => {
    const format = this.format();
    return $localize`:@@import.mod.heading:import.mod.heading ${format}:format:`;
  });

  protected readonly summary = computed(() => {
    const mod = this.mod();
    if (!mod) {
      return '';
    }

    const { tag, channels, orders: count } = mod.song;
    const samples = mod.samples.length;
    // A MOD's tag says which tracker wrote it; another format's is the one in the heading.
    return tag === this.format()
      ? $localize`:@@import.mod.summary:import.mod.summary ${channels}:channels: ${count}:orders: ${samples}:samples:`
      : $localize`:@@import.mod.summary.tag:import.mod.summary.tag ${tag}:tag: ${channels}:channels: ${count}:orders: ${samples}:samples:`;
  });

  protected readonly loops = computed(() => (this.mod()?.play.loopTick ?? 0) > 0);

  /** The songs the module holds, where it holds more than one. */
  protected readonly songs = computed(() => {
    const mod = this.mod();
    if (!mod || mod.songs.length < 2) {
      return [];
    }

    return mod.songs.map((s, index) => {
      const number = index + 1;
      const { order, pattern, orders } = s;
      return {
        index,
        selected: index === mod.chosen,
        label: $localize`:@@import.mod.song.option:import.mod.song.option ${number}:number: ${order}:order: ${pattern}:pattern: ${orders}:orders:`,
      };
    });
  });

  private sampleName(index: number): string {
    return moduleSampleName(this.fileName(), index);
  }

  /** Each of the module's samples as it is kept beside its `.brr`. */
  private readonly originals = computed<readonly PcmOriginal[]>(() => {
    const mod = this.mod();
    return mod ? moduleOriginals(mod) : [];
  });

  private choiceOf(index: number): Choice {
    return this.choices().get(index) ?? 'auto';
  }

  /** Under Loop Repeated Music, the song bytes it saves, or what it does while it saves none. */
  protected readonly loopNote = computed(() => {
    const bytes = this.written()?.saved ?? 0;
    return bytes > 0
      ? $localize`:@@import.mod.loop-repeats.saved:import.mod.loop-repeats.saved ${bytes.toLocaleString()}:bytes:`
      : this.text.loopNote;
  });

  /** Why there is no song to import: nothing kept, or every sample dropped. */
  protected readonly blocked = computed(() => {
    if (this.keep().length === 0) {
      return this.text.nothing;
    }

    return this.written()?.sounds === false ? this.text.silent : null;
  });
  protected readonly error = computed(() => this.writer.failure() ?? this.candidate().error);
  /** Whether there is a song to play. The last one stands while the next is written. */
  protected readonly playable = computed(() => this.candidate().song !== null);
  protected readonly canImport = computed(() => this.playable() && !this.writer.pending());

  /** The song's samples against what ARAM has for them. */
  protected readonly budget = computed(() => {
    const used = this.brrs().reduce((sum, b) => sum + b.size, 0);
    const { free } = this.candidate();
    return free === null ? null : { used, available: Math.max(1, used + free) };
  });

  protected readonly channelRows = computed((): KeepRow[] => {
    const mod = this.mod();
    if (!mod) {
      return [];
    }

    const keep = this.keep();
    const channelOf = new Map(
      (this.written()?.channels ?? []).flatMap((group, channel) =>
        group.map((index) => [index, channel]),
      ),
    );
    return mod.used.map((index) => {
      const number = index + 1;
      const on = keep.includes(index);
      return {
        id: index,
        name: $localize`:@@import.mod.channel:import.mod.channel ${number}:number:`,
        notes: mod.channelNotes[index],
        on,
        disabled: !on && !this.room(mod, keep, index),
        channel: channelOf.get(index) ?? null,
      };
    });
  });

  /** The module's channels on each channel the song uses. */
  protected readonly slots = computed(() => {
    const slots = new Map<number, string[]>();
    for (const { channel, name } of this.channelRows()) {
      if (channel !== null) {
        slots.set(channel, [...(slots.get(channel) ?? []), name]);
      }
    }

    return slots;
  });

  /** What the writer changed of each sample's notes, but for those a drop leaves out. */
  private readonly sampleChanges = computed(() => {
    const changes = new Map<number, string[]>();
    for (const warning of this.written()?.warnings ?? []) {
      if ('sample' in warning && warning.code !== 'dropped-notes') {
        changes.set(warning.sample, [...(changes.get(warning.sample) ?? []), sampleNote(warning)]);
      }
    }

    return changes;
  });

  /** What stands where the slider of a sample with nothing to encode would. */
  private idle(summary: TrackerImport['samples'][number]): string {
    if (this.choiceOf(summary.index) === 'drop') {
      return sampleNote({ code: 'dropped-notes', sample: summary.index, count: summary.notes });
    }

    return summary.notes === 0 ? this.text.unplayed : this.text.leftOut;
  }

  /** What a sample's row shows of the module's own sample, whatever it is played on. */
  private sampleRow(summary: TrackerImport['samples'][number]) {
    return {
      index: summary.index,
      original: this.originals()[summary.index - 1],
      soundingOriginal: this.audition.playing() === originalKey(this.sampleName(summary.index)),
      name:
        nonEmpty(summary.name) ??
        $localize`:@@import.mod.sample.unnamed:import.mod.sample.unnamed ${summary.index}:index:`,
      copies:
        summary.copies.length === 0
          ? null
          : $localize`:@@import.mod.sample.copies:import.mod.sample.copies ${summary.copies.join(', ')}:copies:`,
      notes: summary.notes,
      notices: this.sampleChanges().get(summary.index) ?? [],
      idle: this.idle(summary),
    };
  }

  protected readonly sampleRows = computed(() => {
    const mod = this.mod();
    const written = this.written();
    if (!mod || !written) {
      return [];
    }

    const encoded = new Set(this.brrs().map((b) => b.index));
    const factors = new Map(this.brrs().map((b) => [b.index, b.factor]));
    const sounding = this.audition.playing();
    const { replacements } = written;
    return mod.samples.map((summary) => {
      const choice = this.choiceOf(summary.index);
      const replacement = replacements.get(summary.index);
      const original = this.originals()[summary.index - 1];
      if (replacement && typeof choice === 'object') {
        return {
          ...this.sampleRow(summary),
          playable: true,
          sounding: sounding === this.sampleName(summary.index),
          choice: LIBRARY_PREFIX + choice.library,
          replaced: true,
          semitones: choice.semitones,
          unpitched: !replacement.pitched,
          rate: `${(replacement.rate / 1000).toFixed(1)} kHz`,
          factor: null,
        };
      }

      // The porter's own at once: a slider told the last song's would go back under the pointer.
      const factor = typeof choice === 'number' ? choice : factors.get(summary.index);
      return {
        ...this.sampleRow(summary),
        playable: encoded.has(summary.index),
        sounding: sounding === this.sampleName(summary.index),
        choice:
          typeof choice === 'object'
            ? LIBRARY_PREFIX + choice.library
            : typeof choice === 'number'
              ? BY_HAND
              : choice,
        replaced: false,
        semitones: 0,
        unpitched: false,
        rate:
          factor === undefined ? '' : `${(sampledRate(original, factor) / 1000).toFixed(1)} kHz`,
        factor: factor ?? null,
      };
    });
  });

  /** What became of the module as a whole, and how many samples say something of their own. */
  protected readonly notes = computed(() => [
    ...(this.written()?.warnings ?? []).flatMap((warning) =>
      'sample' in warning ? [] : [trackerNote(warning)],
    ),
    ...samplesNote(this.sampleChanges().size),
  ]);

  /** How many of the song's samples would replace a library file of the same name. */
  protected readonly replacing = computed(
    () => this.brrs().filter((b) => this.library.has(b.name)).length,
  );

  constructor() {
    // Sanctioned effect: drives the worker that writes the song.
    effect(() => {
      this.job();
      untracked(() => this.writer.update());
    });

    // Sanctioned effect: mirrors the candidate into the preview's player.
    effect(() => {
      const song = this.candidate().song;
      untracked(() => this.preview()?.load(song));
    });

    let last: WrittenTracker['brrs'][number] | null = null;
    // Sanctioned effect: drives the sound from the sample. One resampled while it sounds starts
    // again as it now is.
    effect(() => {
      const playing = this.audition.playing();
      const entry = this.brrs().find((each) => each.name === playing);
      const changed = last !== null && entry?.name === last.name && entry.factor !== last.factor;
      last = entry ?? null;
      if (changed) {
        untracked(() => this.hearSample(entry.index));
      }
    });
  }

  /** Reads `bytes`, a tracker module or a UMX holding one, and opens the dialog on them, or on why they cannot be read. */
  openWith(name: string, bytes: Uint8Array): void {
    this.fileName.set(name);
    this.previewError.set(null);
    this.choices.set(new Map());
    this.separation.set(0.5);
    this.mod.set(null);
    const { format, mod, refusal } = readModule(bytes);
    this.format.set(format);
    this.refusal.set(refusal);
    if (mod) {
      this.keep.set(this.share() ? mod.suggestedShared : mod.suggested);
      this.loopAtJump.set(mod.play.loopTick > 0);
      this.mod.set(mod);
    }

    if (this.refusal() === null) {
      this.preview.set(
        new ImportPreview(
          () => this.mixer.volume() / 100,
          () => stopAll(this.playback, this.audition),
          (error) => this.previewError.set(errorMessage(error)),
        ),
      );
      this.preview()?.load(this.candidate().song);
    }

    this.modal().open();
  }

  /** Whether keeping `index` as well as `keep` still fits on AddmusicK's channels. */
  private room(mod: TrackerImport, keep: readonly number[], index: number): boolean {
    return this.share() ? fitsShared(mod, [...keep, index]) : keep.length < TRACKER_CHANNEL_LIMIT;
  }

  /**
   * Sharing on keeps the porter's choice and adds the channels that now fit; sharing off keeps the
   * eight of it that strike the most notes, one each.
   */
  protected toggleShare(): void {
    const mod = this.mod();
    const share = !this.share();
    this.share.set(share);
    if (mod) {
      this.keep.set(share ? addWhileFits(mod, this.keep()) : oneEach(mod, this.keep()));
    }
  }

  /** Switches to another of the module's songs, its channels suggested afresh; each sample's choice stays. */
  protected chooseSong(event: Event): void {
    const mod = this.mod();
    if (!mod) {
      return;
    }

    const next = withSong(mod, Number((event.target as HTMLSelectElement).value));
    this.keep.set(this.share() ? next.suggestedShared : next.suggested);
    this.loopAtJump.set(next.play.loopTick > 0);
    this.mod.set(next);
  }

  protected toggleKeep(index: number): void {
    const mod = this.mod();
    if (!mod) {
      return;
    }

    const kept = new Set(this.keep());
    if (kept.has(index)) {
      kept.delete(index);
    } else if (this.room(mod, this.keep(), index)) {
      kept.add(index);
    }

    this.keep.set([...kept].sort((a, b) => a - b));
  }

  protected setChoice(index: number, event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const previous = this.choiceOf(index);
    const choice: Choice = value.startsWith(LIBRARY_PREFIX)
      ? {
          library: value.slice(LIBRARY_PREFIX.length),
          semitones: typeof previous === 'object' ? previous.semitones : 0,
        }
      : value === BY_HAND
        ? this.handFactor(index)
        : value === 'drop'
          ? value
          : 'auto';
    this.choose(index, choice);
  }

  protected choose(index: number, choice: Choice): void {
    const next = new Map(this.choices());
    next.set(index, choice);
    this.choices.set(next);
  }

  /** Where the slider starts for a sample taken over by hand: the size it stands at. */
  private handFactor(index: number): number {
    const now =
      this.sampleRows().find((row) => row.index === index)?.factor ??
      this.written()?.autoFactor ??
      1;
    const original = this.originals()[index - 1];
    return stopAt(original, sizeStops(original), now).factor;
  }

  /** Shifts the library file a sample is played on by whole semitones. */
  protected setSemitones(index: number, event: Event): void {
    const choice = this.choiceOf(index);
    const value = Math.round(Number((event.target as HTMLInputElement).value));
    if (typeof choice !== 'object' || !Number.isFinite(value)) {
      return;
    }

    const semitones = Math.max(-SEMITONE_REACH, Math.min(SEMITONE_REACH, value));
    this.choose(index, { ...choice, semitones });
  }

  /** Plays a sample as encoded at its factor, or the library file it is played on, at the pitch of its base note, or stops it. */
  protected toggleSample(index: number): void {
    const name = this.sampleName(index);
    if (this.audition.playing() === name) {
      this.audition.stop();
    } else {
      this.hearSample(index);
    }
  }

  private hearSample(index: number): void {
    const name = this.sampleName(index);
    const choice = this.choiceOf(index);
    const replacement = this.written()?.replacements.get(index);
    if (replacement && typeof choice === 'object') {
      const group = this.optimized() ? 'optimized' : null;
      const [file] = this.library.resolve([choice.library], [group]);
      this.hear(name, heardAt(decodeBrr(file), loopFrame(file), replacement.rate));
      return;
    }

    const entry = this.brrs().find((b) => b.index === index);
    if (entry) {
      const pcm = decodeBrr(parseBrr(name, entry.bytes));
      this.hear(name, heardAt(pcm, entry.loopStart, entry.rate));
    }
  }

  /** Plays a sample as the module holds it, at the pitch {@link toggleSample} plays it at, or stops it. */
  protected toggleOriginal(index: number): void {
    const name = originalKey(this.sampleName(index));
    if (this.audition.playing() === name) {
      this.audition.stop();
      return;
    }

    const { pcm, loopStart, loopLength, baseHz } = this.originals()[index - 1];
    const loops = loopLength > 0;
    this.hear(
      name,
      heardAt(
        loops ? pcm.subarray(0, loopStart + loopLength) : pcm,
        loops ? loopStart : null,
        baseHz,
      ),
    );
  }

  /** Plays `pcm` under `name` with everything else that sounds stopped. */
  private hear(name: string, pcm: Int16Array): void {
    const preview = this.preview();
    if (preview?.state() === 'playing') {
      void preview.toggle();
    }

    stopAll(this.playback, this.audition);
    this.audition.play(name, pcm);
  }

  protected setSeparation(event: Event): void {
    this.separation.set(Number((event.target as HTMLSelectElement).value));
  }

  /** Adds the samples to the library, each with the module's own beside it, and replaces the whole document with the song, one undo step back to what was open. */
  protected confirm(): void {
    const written = this.written();
    if (!written || !this.canImport()) {
      return;
    }

    stopAll(this.playback, this.audition);
    this.library.add(
      this.brrs().map(({ name, bytes, index, factor }) => {
        const original = this.originals()[index - 1];
        return {
          name,
          bytes,
          // Copied, since a reader may hand out a view of the whole file and that is what is stored.
          record: { original: { ...original, pcm: original.pcm.slice() }, factor, tunings: [] },
        };
      }),
    );
    const current = this.store.source();
    this.requests.applyAll(
      [{ span: { start: 0, end: current.length, line: 1 }, text: written.text, expect: current }],
      null,
      false,
      true,
    );
    this.modal().close();
  }

  protected close(): void {
    this.modal().close();
  }

  /** However the dialog closed, the preview stops and lets its audio go. */
  protected onClosed(): void {
    const sounding = this.audition.playing();
    const own = (this.mod()?.samples ?? []).flatMap((s) => {
      const name = this.sampleName(s.index);
      return [name, originalKey(name)];
    });
    if (sounding !== null && own.includes(sounding)) {
      this.audition.stop();
    }

    this.preview()?.dispose();
    this.preview.set(null);
    this.mod.set(null);
    this.writer.dispose();
  }
}
