import { Service, computed, inject, signal } from '@angular/core';

import { type Standing, rateRatio, resampled } from '../editor/resample/sample-original';
import { type Refusal, type SampleMove, rewriteSong } from '../editor/resample/song-rewrite';
import type { Edit } from '@amk/tokens/edits';
import { DriverStore } from './driver-store';
import { EditorRequests } from './editor-requests';
import { EditorStore } from './editor-store';
import { type LibraryChange, type LibraryEntry, SampleStore } from './sample-store';

/** A resampling worked out and not yet made: the song's edits and the library's. */
export interface ResamplePlan {
  /** Against the text it was planned on. */
  edits: Edit[];
  library: LibraryChange;
  /** How far out of tune each file's rounded tuning leaves it, where that can be heard. */
  cents: ReadonlyMap<string, number>;
}

/** A library file as it is to be, its bytes made from `original` at `factor`. */
export interface NewFile extends Standing {
  name: string;
  bytes: Uint8Array;
}

/** What the last resampling has to say, until the next one. */
export interface ResampleMessage {
  kind: 'refused' | 'note';
  text: string;
}

/**
 * Resamples the library's files, the open song retuned with them.
 *
 * A sample at another rate plays at another pitch, so the song and the library change together or not
 * at all: both go through {@link EditorRequests.applyAll} as one undo step.
 */
@Service()
export class Resampler {
  private readonly drivers = inject(DriverStore);
  private readonly library = inject(SampleStore);
  private readonly editor = inject(EditorStore);
  private readonly requests = inject(EditorRequests);

  readonly message = signal<ResampleMessage | null>(null);

  /** Why nothing can be resampled as the song stands, or `null`. */
  readonly blocked = computed(() =>
    this.editor.source().trim() === '' || this.editor.canDownload() ? null : refusalText('errors'),
  );

  /** Every file of `factors` at its factor, and `text` retuned for it. */
  plan(text: string, factors: ReadonlyMap<string, number>): ResamplePlan | { refused: Refusal } {
    const files = this.library.files().flatMap(({ name, original, factor }): NewFile[] => {
      const wanted = factors.get(name) ?? factor;
      return original && wanted !== factor
        ? [{ name, original, factor: wanted, bytes: resampled(original, wanted) }]
        : [];
    });
    return this.planFiles(text, files);
  }

  /** `files` in place of the porter's own of the same names, and `text` retuned for them. */
  private planFiles(text: string, files: readonly NewFile[]): ResamplePlan | { refused: Refusal } {
    const standing = new Map(this.library.files().map((file) => [file.name, file]));
    const moves: SampleMove[] = [];
    const change: LibraryChange = { before: [], after: [] };
    for (const { name, bytes, original, factor } of files) {
      const now = standing.get(name);
      if (!now?.original || now.source === 'stock') {
        continue;
      }

      const before = this.library.entry(name);
      moves.push({
        file: name,
        to: name,
        ratio: rateRatio({ original: now.original, factor: now.factor }, { original, factor }),
        tunings: before.record?.tunings ?? [],
      });
      change.before.push(before);
      change.after.push({ name, bytes, record: { original, factor, tunings: [] } });
    }

    return this.rewritten(text, moves, change);
  }

  /** Resamples one of the porter's files to `factor`, and the open song with it. */
  resample(name: string, factor: number): void {
    this.commit(this.plan(this.editor.source(), new Map([[name, factor]])));
  }

  /**
   * Puts `files` in place of the porter's own of the same names, and retunes the open song for any
   * that play at another rate than the file they replace, as one undo step.
   *
   * Returns why the song kept them out, in words, or `null` where they are in.
   */
  replace(files: readonly NewFile[]): string | null {
    const plan = this.planFiles(this.editor.source(), files);
    if ('refused' in plan) {
      const names = files.map(({ name }) => name).join(', ');
      const why = refusalText(plan.refused);
      return $localize`:@@samples.import.not-replaced:samples.import.not-replaced ${names}:names: ${why}:reason:`;
    }

    this.commit(plan);
    return null;
  }

  /**
   * Adds a copy of a stock sample to resample, and moves what plays the stock one onto it. A copy,
   * because the stock name is every other song's too, and SMW's own sound effects'. A song that does
   * not play the sample is left as it is, since listing the copy would cost it ARAM for nothing.
   *
   * Returns the copy's name, or `null` where none was made.
   */
  copyStock(name: string): string | null {
    const files =
      this.editor.stockGroup() === 'optimized'
        ? this.library.optimizedFiles()
        : this.library.files();
    const file = files.find((each) => each.name === name);
    if (!file) {
      return null;
    }

    const played = this.editor.playedFiles().has(name);
    const to = this.copyName(name);
    const entry: LibraryEntry = { name: to, bytes: file.bytes, record: null };
    const moves = played ? [{ file: name, to, ratio: 1, tunings: [] }] : [];
    const made = this.commit(
      this.rewritten(this.editor.source(), moves, {
        before: [this.library.entry(to)],
        after: [entry],
      }),
    );
    return made ? to : null;
  }

  private copyName(name: string): string {
    const stem = name.replace(/\.brr$/i, '');
    let copy = `${stem} resampled.brr`;
    for (let n = 2; this.library.has(copy); n++) {
      copy = `${stem} resampled ${n}.brr`;
    }

    return copy;
  }

  private rewritten(
    text: string,
    moves: readonly SampleMove[],
    change: LibraryChange,
  ): ResamplePlan | { refused: Refusal } {
    const driver = this.drivers.driver();
    const tables = this.drivers.instruments();
    if (!driver || !tables) {
      return { refused: 'errors' };
    }

    // With no text there is no song to keep in tune.
    if (text.trim() === '' || moves.length === 0) {
      return { edits: [], library: change, cents: new Map() };
    }

    const copies = moves.filter(({ file, to }) => file !== to).map(({ to }) => to);
    const song = rewriteSong(
      {
        text,
        compile: (source) => this.editor.compileText(source, copies)!.result,
        aramAddress: driver.manifest.localPos,
        tables,
        fileOf: (name) => this.library.fileOf(name),
      },
      moves,
    );
    if ('refused' in song) {
      return song;
    }

    const after = change.after.map((entry): LibraryEntry => {
      const record = entry.record;
      if (!record || (record.original.kind === 'brr' && record.factor >= 1)) {
        return { ...entry, record: null };
      }

      return { ...entry, record: { ...record, tunings: song.tunings.get(entry.name) ?? [] } };
    });
    return { edits: song.edits, library: { ...change, after }, cents: song.cents };
  }

  /** Whether the plan was made, rather than refused. */
  private commit(plan: ResamplePlan | { refused: Refusal }): boolean {
    if ('refused' in plan) {
      this.message.set({ kind: 'refused', text: refusalText(plan.refused) });
      return false;
    }

    this.message.set(centsMessage(plan.cents));
    if (plan.library.after.length > 0) {
      this.requests.applyAll(plan.edits, null, false, false, plan.library);
    }

    return true;
  }
}

/** What to say of the files a rounded tuning leaves audibly out of tune, if any. */
export function centsMessage(cents: ReadonlyMap<string, number>): ResampleMessage | null {
  if (cents.size === 0) {
    return null;
  }

  const [name, worst] = [...cents].reduce((a, b) => (b[1] > a[1] ? b : a));
  return {
    kind: 'note',
    text: $localize`:@@samples.resample.rounded:samples.resample.rounded ${name}:name: ${worst}:cents:`,
  };
}

/** Why a song kept a resampling from being made. */
export function refusalText(refusal: Refusal): string {
  switch (refusal) {
    case 'errors':
      return $localize`:@@samples.resample.refused.errors:samples.resample.refused.errors`;
    case 'unreachable':
      return $localize`:@@samples.resample.refused.unreachable:samples.resample.refused.unreachable`;
    case 'tuning':
      return $localize`:@@samples.resample.refused.tuning:samples.resample.refused.tuning`;
    case 'different':
      return $localize`:@@samples.resample.refused.different:samples.resample.refused.different`;
  }
}
