import { Component, computed, inject, output, signal, viewChild } from '@angular/core';

import { decodeBrr, loopFrame, parseBrr } from '@amk/spc/brr';
import { Button } from '../../shared/button/button';
import { Check } from '../../shared/check/check';
import { Modal } from '../../shared/modal/modal';
import { Audition, originalKey } from '../../state/audition';
import { EditorStore } from '../../state/editor-store';
import { Playback } from '../../state/playback';
import { type NewFile, Resampler } from '../../state/resampler';
import { SampleStore } from '../../state/sample-store';
import { stopAll } from '../../state/stop-all';
import { ResampleSlider } from '../resample/resample-slider/resample-slider';
import { sampleStem } from '../resample/sample-files';
import {
  type SampleOriginal,
  originalPcm,
  rateRatio,
  resampled,
  sampledRate,
  sizeStops,
} from '../resample/sample-original';
import { SamplePlays } from '../resample/sample-plays/sample-plays';
import {
  type PickedFile,
  type SampleSource,
  type SampleVersion,
  type SourceSample,
  readSources,
} from '../resample/sample-sources';

/**
 * The columns of a row, with and without the count of notes only a module has: the name and the
 * slider take what the rest leave.
 */
const COLUMNS =
  'grid gap-x-3 gap-y-1 px-3 grid-cols-[minmax(0,1fr)_7.25rem_3.75rem] @2xl:grid-cols-[minmax(0,1fr)_7.25rem_minmax(0,1.3fr)_3.75rem_3.5rem]';
const COLUMNS_WITH_NOTES =
  'grid gap-x-3 gap-y-1 px-3 grid-cols-[minmax(0,1fr)_7.25rem_3.75rem] @2xl:grid-cols-[minmax(0,1fr)_7.25rem_2.5rem_minmax(0,1.3fr)_3.75rem_3.5rem]';

/** A sample to import, in the version and at the factor the porter left it at. */
interface Chosen {
  sample: SourceSample;
  version: SampleVersion;
  factor: number;
  /** The bank it is from, or `null`. */
  bank: string | null;
}

/**
 * The Samples page's Import dialog: the samples of the tracker modules, banks, SPCs and recordings
 * picked there, each to keep or leave, hear, loop and resample, before they join the library.
 *
 * The song is left as it is, so nothing here is measured against ARAM. The one exception is a sample
 * the open song plays already: at another rate, it takes the song's tuning with it ({@link Resampler}).
 */
@Component({
  selector: 'amk-sample-import-dialog',
  imports: [Button, Check, Modal, ResampleSlider, SamplePlays],
  templateUrl: './sample-import-dialog.html',
  host: { class: 'contents' },
})
export class SampleImportDialog {
  private readonly library = inject(SampleStore);
  private readonly editor = inject(EditorStore);
  private readonly resampler = inject(Resampler);
  private readonly audition = inject(Audition);
  private readonly playback = inject(Playback);

  /** Why samples that would replace ones the open song plays were left out. */
  readonly keptOut = output<string>();

  private readonly modal = viewChild.required(Modal);

  protected readonly text = {
    heading: $localize`:@@samples.import.heading:samples.import.heading`,
    hear: $localize`:@@samples.import.play.title:samples.import.play.title`,
    hearOriginal: $localize`:@@samples.import.play-original.title:samples.import.play-original.title`,
    cancel: $localize`:@@import.cancel:import.cancel`,
    keep: $localize`:@@import.keep.title:import.keep.title`,
    leaveOut: $localize`:@@import.keep.leave-out.title:import.keep.leave-out.title`,
  };

  private readonly sources = signal<readonly SampleSource[]>([]);
  /** The samples to import, by name. */
  private readonly keep = signal<ReadonlySet<string>>(new Set());
  /** The factor of each sample whose slider was moved, by name. */
  private readonly factors = signal<ReadonlyMap<string, number>>(new Map());

  /** The recordings whose Loop was pressed, by name: they are in their other version. */
  private readonly flipped = signal<ReadonlySet<string>>(new Set());

  /** Each sample encoded at a factor, kept while the dialog is open. */
  private readonly encodings = new Map<string, Uint8Array>();

  /** A sample as it would be imported, its Loop toggle counted. */
  private versionOf(sample: SourceSample): SampleVersion {
    return sample.other !== null && this.flipped().has(sample.name) ? sample.other : sample;
  }

  private factorOf(sample: SourceSample): number {
    return this.factors().get(sample.name) ?? this.versionOf(sample).factor;
  }

  private encoded(name: string, original: SampleOriginal, factor: number): Uint8Array {
    const key = `${factor}:${isLooped(original)}:${name}`;
    const bytes = this.encodings.get(key) ?? resampled(original, factor);
    this.encodings.set(key, bytes);
    return bytes;
  }

  /** Whether any file counts the notes its samples are struck on. */
  protected readonly hasNotes = computed(() =>
    this.sources().some((source) => source.samples.some((sample) => sample.notes !== null)),
  );

  protected readonly columns = computed(() => (this.hasNotes() ? COLUMNS_WITH_NOTES : COLUMNS));

  protected readonly groups = computed(() => {
    const keep = this.keep();
    const sounding = this.audition.playing();
    return this.sources().map((source, index) => {
      const fresh = source.samples.filter((sample) => this.versionOf(sample).held === null);
      return {
        index,
        file: source.file,
        format: source.format,
        count: source.samples.length,
        refusal: source.refusal,
        allRepeats: source.refusal === null && source.samples.length === 0,
        canKeepAll: fresh.length > 0,
        allKept: fresh.length > 0 && fresh.every((sample) => keep.has(sample.name)),
        rows: source.samples.map((sample) => {
          const factor = this.factorOf(sample);
          const { original, held } = this.versionOf(sample);
          return {
            sample,
            original,
            held,
            /** `null` for a sample whose file settles it. */
            looped: sample.other === null ? null : isLooped(original),
            on: keep.has(sample.name),
            label: labelOf(sample),
            repeats:
              sample.repeats.length === 0
                ? null
                : $localize`:@@import.mod.sample.copies:import.mod.sample.copies ${sample.repeats.join(', ')}:copies:`,
            factor,
            sounding: sounding === sample.name,
            soundingOriginal: sounding === originalKey(sample.name),
            rate: `${(sampledRate(original, factor) / 1000).toFixed(1)} kHz`,
          };
        }),
      };
    });
  });

  private readonly chosen = computed<Chosen[]>(() =>
    this.sources().flatMap((source) =>
      source.samples
        .filter((sample) => this.keep().has(sample.name))
        .map((sample) => ({
          sample,
          version: this.versionOf(sample),
          factor: this.factorOf(sample),
          bank: source.slots ? source.file : null,
        })),
    ),
  );
  protected readonly count = computed(() => this.chosen().length);

  /** How many times a sample listed once is in the files again. */
  protected readonly repeated = computed(() =>
    this.sources().reduce(
      (sum, source) => sum + source.samples.reduce((n, { repeats }) => n + repeats.length, 0),
      0,
    ),
  );

  /** How many of the samples would replace another file of the same name. */
  protected readonly replacing = computed(
    () =>
      this.chosen().filter(
        ({ sample: { name }, version }) => version.held !== name && this.library.has(name),
      ).length,
  );

  /** The file each bank's slots go to: `null` for a blank one, `undefined` for a sample left out. */
  private readonly banks = computed(() =>
    this.sources().flatMap(({ file, slots }) =>
      file !== null && slots
        ? [
            {
              file,
              slots: slots.map((sample) =>
                sample === null
                  ? null
                  : this.keep().has(sample.name)
                    ? sample.name
                    : (sample.held ?? undefined),
              ),
            },
          ]
        : [],
    ),
  );

  /** A bank whose samples the library all holds is still worth adding, for a song that names it. */
  protected readonly canImport = computed(
    () =>
      this.count() > 0 ||
      this.banks().some(
        ({ file, slots }) =>
          !this.library.splitBanks().has(file) && slots.some((name) => typeof name === 'string'),
      ),
  );

  /** Reads the files and opens the dialog on their samples. */
  openWith(files: readonly PickedFile[]): void {
    const sources = readSources(files, this.library.files());
    this.encodings.clear();
    this.factors.set(new Map());
    this.flipped.set(new Set());
    this.keep.set(
      new Set(
        sources.flatMap(({ samples }) =>
          samples.filter(({ held }) => held === null).map(({ name }) => name),
        ),
      ),
    );
    this.sources.set(sources);
    this.modal().open();
  }

  protected toggleKeep({ name }: SourceSample): void {
    const keep = new Set(this.keep());
    if (!keep.delete(name)) {
      keep.add(name);
    }

    this.keep.set(keep);
  }

  /** Keeps every sample of a file the library does not hold, or none of the file's. */
  protected toggleAll(index: number, all: boolean): void {
    const keep = new Set(this.keep());
    for (const sample of this.sources()[index].samples) {
      if (!all) {
        keep.delete(sample.name);
      } else if (this.versionOf(sample).held === null) {
        keep.add(sample.name);
      }
    }

    this.keep.set(keep);
  }

  /** A sample resampled while it sounds starts again as it now is, since a loop never ends by itself. */
  protected setFactor(sample: SourceSample, factor: number): void {
    this.factors.set(new Map(this.factors()).set(sample.name, factor));
    if (this.audition.playing() === sample.name) {
      this.hearSample(sample);
    }
  }

  /** Loops a recording or plays it once. What of it sounds starts again as it now is. */
  protected toggleLoop(sample: SourceSample): void {
    const { name } = sample;
    const flipped = new Set(this.flipped());
    if (!flipped.delete(name)) {
      flipped.add(name);
    }

    this.flipped.set(flipped);
    const factor = this.factors().get(name);
    if (factor !== undefined) {
      // The other version's loop rounds to other sizes, so the largest can be at another factor.
      const most = sizeStops(this.versionOf(sample).original).at(-1)!.factor;
      this.factors.set(new Map(this.factors()).set(name, Math.min(factor, most)));
    }

    const sounding = this.audition.playing();
    if (sounding === name) {
      this.hearSample(sample);
    } else if (sounding === originalKey(name)) {
      this.hearOriginal(sample);
    }
  }

  protected toggleSample(sample: SourceSample): void {
    if (this.audition.playing() === sample.name) {
      this.audition.stop();
    } else {
      this.hearSample(sample);
    }
  }

  private hearSample(sample: SourceSample): void {
    const factor = this.factorOf(sample);
    const { original } = this.versionOf(sample);
    const brr = parseBrr(sample.name, this.encoded(sample.name, original, factor));
    this.hear(sample.name, decodeBrr(brr), loopFrame(brr), sampledRate(original, factor));
  }

  protected toggleOriginal(sample: SourceSample): void {
    if (this.audition.playing() === originalKey(sample.name)) {
      this.audition.stop();
    } else {
      this.hearOriginal(sample);
    }
  }

  private hearOriginal(sample: SourceSample): void {
    const { pcm, loopFrame: loop, rate } = originalPcm(this.versionOf(sample).original);
    this.hear(originalKey(sample.name), pcm, loop, rate);
  }

  private hear(key: string, pcm: Int16Array, loop: number | null, rate: number): void {
    stopAll(this.playback, this.audition);
    this.audition.play(key, pcm, loop, rate);
  }

  /**
   * Adds the kept samples to the library, and each bank's slots. One that takes the place of a file the
   * open song may play, at another rate, goes in with the song retuned for it. A new bank the song names
   * plays its slots at 100%, so that is where its samples are retuned from.
   */
  protected confirm(): void {
    if (!this.canImport()) {
      return;
    }

    stopAll(this.playback, this.audition);
    const standing = new Map(this.library.files().map((file) => [file.name, file]));
    const added: NewFile[] = [];
    const moved: { file: NewFile; bank: string | null }[] = [];
    for (const { sample, version, factor, bank } of this.chosen()) {
      const { name } = sample;
      const file = this.file(name, version.original, factor);
      const now = standing.get(name);
      const own = version.held === name;
      if (now?.original) {
        if (rateRatio({ original: now.original, factor: now.factor }, file) !== 1) {
          moved.push({ file, bank });
        } else if (!own) {
          added.push(file);
        }
      } else if (bank !== null && factor !== version.factor) {
        added.push(this.file(name, version.original, version.factor));
        moved.push({ file, bank });
      } else {
        added.push(file);
      }
    }

    this.add(added);
    for (const { file, slots } of this.banks()) {
      this.library.addBank(file, slots);
    }

    const played = moved.filter(({ file, bank }) => this.mayPlay(file.name, bank));
    this.add(moved.filter((each) => !played.includes(each)).map(({ file }) => file));
    const why = played.length > 0 ? this.resampler.replace(played.map(({ file }) => file)) : null;
    if (why !== null) {
      this.keptOut.emit(why);
    }

    this.modal().close();
  }

  /** Whether the open song asks for a sample. One with errors is taken at its word, by name. */
  private mayPlay(name: string, bank: string | null): boolean {
    const source = this.editor.source();
    return (
      this.editor.requestedFiles().has(name) ||
      (this.resampler.blocked() !== null &&
        [name, bank].some((each) => each !== null && source.includes(`"${each}`)))
    );
  }

  private file(name: string, original: SampleOriginal, factor: number): NewFile {
    return {
      name,
      bytes: this.encoded(name, original, factor),
      // Copied, since a reader may hand out a view of the whole file and that is what is stored.
      original: original.kind === 'pcm' ? { ...original, pcm: original.pcm.slice() } : original,
      factor,
    };
  }

  /** Adds files to the library, each with what it is resampled from unless it is that itself. */
  private add(files: readonly NewFile[]): void {
    this.library.add(
      files.map(({ name, bytes, original, factor }) =>
        original.kind === 'brr' && factor >= 1
          ? { name, bytes }
          : { name, bytes, record: { original, factor, tunings: [] } },
      ),
    );
  }

  protected close(): void {
    this.modal().close();
  }

  protected onClosed(): void {
    const sounding = this.audition.playing();
    const own = this.sources().flatMap(({ samples }) =>
      samples.flatMap(({ name }) => [name, originalKey(name)]),
    );
    if (sounding !== null && own.includes(sounding)) {
      this.audition.stop();
    }

    this.sources.set([]);
    this.encodings.clear();
  }
}

const isLooped = (original: SampleOriginal): boolean =>
  original.kind === 'pcm' && original.loopLength > 0;

/** What a row calls a sample: its module's name for it, or the file it is imported as. */
function labelOf(sample: SourceSample): string {
  if (sample.label !== '') {
    return sample.label;
  }

  return sample.notes === null
    ? sampleStem(sample.name)
    : $localize`:@@import.mod.sample.unnamed:import.mod.sample.unnamed ${sample.number}:index:`;
}
