/** The tracker Import dialog's song: the module written at the largest factor its Auto samples can share, looped, with every sample encoded. */

import {
  type LibrarySample,
  type TrackerImport,
  type TrackerSongOptions,
  type WrittenTrackerSong,
  fitFactor,
  fundamentalHz,
  libraryFactor,
  planSample,
  writeTracker,
} from '@amk/import/tracker';
import { type BrrSample, decodeBrr, emptySample, loopFrame, parseBrr } from '@amk/spc/brr';
import { brrDataBytes, encodeBrrWithHeadroom } from '@amk/spc/brr-encode';
import { SPC_SAMPLE_RATE } from '@amk/spc/wasm-host';
import { moduleSampleName, stemOf } from '../../editor/import-dialog/file-stem';
import { optimizeText } from '../optimize-text';
import { type SongKit, compileWith, freeAram, resolveSamples } from '../song-kit';
import { type Candidate, NO_CANDIDATE, buildCandidate } from './candidate';

/** A library file played in a sample's place, shifted by semitones from the pitch heard in both. */
export interface LibraryChoice {
  library: string;
  semitones: number;
}

/** What the porter chose for a sample: the factor that fits, a factor of their own, none of its notes, or a library file. */
export type Choice = 'auto' | 'drop' | number | LibraryChoice;

export interface TrackerSource {
  /** The module with the song the porter chose of it. */
  mod: TrackerImport;
  fileName: string;
}

export interface TrackerChoices {
  /** The module's channels kept. */
  keep: readonly number[];
  /** What the porter chose for each sample, by slot; one not named is on Auto. */
  samples: ReadonlyMap<number, Choice>;
  separation: number;
  loop: 'jump' | 'song';
  /** Write `#optimized` rather than `#default`, leaving the song's own samples more room. */
  optimized: boolean;
  /** Loop the music that repeats, through `@amk/optimize`. */
  loopRepeats: boolean;
  share: boolean;
}

/** A sample planned and encoded at one factor, with the loop frame and the rate it plays its reference note at. */
interface Encoding {
  sample: BrrSample;
  bytes: Uint8Array;
  loopStart: number | null;
  rate: number;
}

/** A sample file the song needs: its name, the slot it is planned from and its factor. */
interface SampleFile {
  name: string;
  index: number;
  factor: number;
}

/** A library file standing in for a sample. */
interface Replacement {
  library: LibrarySample;
  /** The rate it plays at on the module's reference note. */
  rate: number;
  pitched: boolean;
}

export interface WrittenTracker {
  text: string;
  channels: WrittenTrackerSong['channels'];
  warnings: WrittenTrackerSong['warnings'];
  /** Whether the song plays any sample. */
  sounds: boolean;
  /** The song bytes Loop Repeated Music saves. */
  saved: number;
  /** The factor every Auto sample shares. */
  autoFactor: number;
  /** The song's own samples, encoded, in `#instruments` order, with the bytes each takes in ARAM. */
  brrs: readonly (SampleFile & Omit<Encoding, 'sample'> & { size: number })[];
  replacements: ReadonlyMap<number, Omit<Replacement, 'library'>>;
  candidate: Candidate;
}

/** The files `written` needs encoded, one a name: a copy of an earlier slot shares that slot's, and a library file is the library's. */
function filesOf(mod: TrackerImport, written: WrittenTrackerSong): SampleFile[] {
  const files = new Map<string, SampleFile>();
  for (const s of written.samples) {
    if (!s.library && !files.has(s.name)) {
      files.set(s.name, {
        name: s.name,
        index: mod.sameAs.get(s.index) ?? s.index,
        factor: s.factor,
      });
    }
  }

  return [...files.values()];
}

/** Kept for as long as the dialog is open, so a change re-encodes and optimizes only what it moved. */
export class TrackerWriter {
  /** Each sample planned and encoded at a factor. */
  private readonly encodings = new Map<string, Encoding>();
  /** The pitch heard in each module sample and library file, `null` for none. */
  private readonly fundamentals = new Map<string, number | null>();
  /** Optimized writes by the text written, so a factor that writes the same song again costs nothing. */
  private readonly optimizedWrites = new Map<string, { text: string; saved: number }>();

  constructor(private source: TrackerSource) {}

  /** Switches to another of the module's songs. The samples are the module's whichever is chosen. */
  choose(source: TrackerSource): void {
    this.source = source;
  }

  write(kit: SongKit, choices: TrackerChoices): WrittenTracker {
    const { mod } = this.source;
    const replacements = this.replacementsOf(kit, choices);
    const pass = new Pass(this, kit, choices, mod, replacements);
    const autoFactor = pass.autoFactor();
    const written = pass.writeAt(autoFactor);
    const brrs = filesOf(mod, written).map((file) => ({
      ...file,
      ...this.encoded(file.index, file.factor),
    }));
    return {
      text: written.text,
      channels: written.channels,
      warnings: written.warnings,
      sounds: written.samples.length > 0,
      saved: written.saved,
      autoFactor,
      brrs: brrs.map(({ sample, ...file }) => ({ ...file, size: sample.data.length })),
      replacements: new Map(
        [...replacements].map(([index, { rate, pitched }]) => [index, { rate, pitched }]),
      ),
      candidate:
        written.samples.length === 0
          ? NO_CANDIDATE
          : buildCandidate(
              kit,
              written.text,
              brrs.map((b) => b.sample),
            ),
    };
  }

  private heard(key: string, find: () => number | null): number | null {
    if (!this.fundamentals.has(key)) {
      this.fundamentals.set(key, find());
    }

    return this.fundamentals.get(key) ?? null;
  }

  /** Each sample the porter put on a library file, tuned so the module's notes sound at their pitch. */
  private replacementsOf(kit: SongKit, choices: TrackerChoices): ReadonlyMap<number, Replacement> {
    const out = new Map<number, Replacement>();
    const group = choices.optimized ? 'optimized' : 'default';
    const stock = kit.options.sampleGroups[group] ?? [];
    for (const [index, choice] of choices.samples) {
      if (typeof choice !== 'object') {
        continue;
      }

      const source = this.source.mod.song.samples[index - 1];
      const [file] = resolveSamples(
        kit.samples,
        [choice.library],
        [group === 'optimized' ? group : null],
      );
      if (!source || file.data.length === 0) {
        continue;
      }

      const loops = source.loopLength > 0;
      const moduleHz = this.heard(`module:${index}`, () =>
        fundamentalHz(
          loops ? source.pcm.subarray(0, source.loopStart + source.loopLength) : source.pcm,
          loops ? source.loopStart : null,
          source.baseHz,
        ),
      );
      const libraryHz = this.heard(`${group}:${choice.library}`, () =>
        fundamentalHz(decodeBrr(file), loopFrame(file), SPC_SAMPLE_RATE),
      );
      const { factor, pitched } = libraryFactor(
        source.baseHz,
        moduleHz,
        libraryHz,
        choice.semitones,
      );
      out.set(index, {
        library: { name: choice.library, factor, listed: !stock.includes(choice.library) },
        rate: source.baseHz * factor,
        pitched,
      });
    }

    return out;
  }

  sampleName(index: number): string {
    return moduleSampleName(this.source.fileName, index);
  }

  get title(): string {
    return stemOf(this.source.fileName);
  }

  encoded(index: number, factor: number): Encoding {
    const key = `${index}:${factor}`;
    let entry = this.encodings.get(key);
    if (!entry) {
      const source = this.source.mod.song.samples[index - 1];
      const plan = planSample(source, factor);
      const { bytes } = encodeBrrWithHeadroom(plan.pcm, plan.loopStart);
      entry = {
        sample: parseBrr(this.sampleName(index), bytes),
        bytes,
        loopStart: plan.loopStart,
        rate: source.baseHz * plan.factor,
      };
      this.encodings.set(key, entry);
    }

    return entry;
  }

  optimized(kit: SongKit, text: string, names: readonly string[]): { text: string; saved: number } {
    let optimized = this.optimizedWrites.get(text);
    if (!optimized) {
      const result = optimizeText(kit, text, 'import', names);
      optimized = { text: result.text, saved: result.before - result.after };
      if (this.optimizedWrites.size > 16) {
        this.optimizedWrites.clear();
      }

      this.optimizedWrites.set(text, optimized);
    }

    return optimized;
  }
}

/** One write of the song: the choices it is made under, and the writes that measure its room. */
class Pass {
  constructor(
    private readonly writer: TrackerWriter,
    private readonly kit: SongKit,
    private readonly choices: TrackerChoices,
    private readonly mod: TrackerImport,
    private readonly replacements: ReadonlyMap<number, Replacement>,
  ) {}

  private choiceOf(index: number): Choice {
    return this.choices.samples.get(index) ?? 'auto';
  }

  /** Whether a sample shares the Auto factor: left on Auto, or on a library file that is no longer there. */
  private isAuto(index: number): boolean {
    const choice = this.choiceOf(index);
    return choice === 'auto' || (typeof choice === 'object' && !this.replacements.has(index));
  }

  /** Each sample's factor: its own, or `auto` for those left on Auto (1 where `auto` is `null`); a library file's is the writer's. */
  private factorsWith(auto: number | null): Map<number, number | 'drop'> {
    const factors = new Map<number, number | 'drop'>();
    for (const { index } of this.mod.samples) {
      if (this.replacements.has(index)) {
        continue;
      }

      const choice = this.choiceOf(index);
      if (typeof choice !== 'object' && choice !== 'auto') {
        factors.set(index, choice);
      } else if (auto !== null) {
        factors.set(index, auto);
      }
    }

    return factors;
  }

  /**
   * The song with every Auto sample at `auto` (1 where it is `null`). With Loop Repeated Music it is
   * written flat and optimized; a song too long to compile flat, or that the optimizer cannot shorten,
   * is written with the writer's own pass loops and optimized from there.
   */
  writeAt(auto: number | null): WrittenTrackerSong & { saved: number } {
    const { keep, separation, loop, optimized, share, loopRepeats } = this.choices;
    const options: TrackerSongOptions = {
      keep,
      factors: this.factorsWith(auto),
      separation,
      loop,
      sampleName: (index) => this.writer.sampleName(index),
      fallbackTitle: this.writer.title,
      optimized,
      share,
      library: new Map([...this.replacements].map(([index, r]) => [index, r.library])),
    };
    if (!loopRepeats) {
      return { ...writeTracker(this.mod, options), saved: 0 };
    }

    const attempt = (passLoops: boolean) => {
      const written = writeTracker(this.mod, { ...options, passLoops });
      const names = filesOf(this.mod, written).map((file) => file.name);
      return { ...written, ...this.writer.optimized(this.kit, written.text, names) };
    };

    const flat = attempt(false);
    return flat.saved > 0 ? flat : attempt(true);
  }

  /** The bytes ARAM has for the Auto samples once `written`, the stock set and the samples with a factor of their own are in. */
  private roomAfter(written: WrittenTrackerSong): number | null {
    const extra = filesOf(this.mod, written).map((file) =>
      this.isAuto(file.index)
        ? emptySample(file.name)
        : this.writer.encoded(file.index, file.factor).sample,
    );
    const names = extra.map((sample) => sample.sampleName);
    return freeAram(this.kit, compileWith(this.kit, written.text, names).result, extra);
  }

  /** The largest factor, to a thousandth, that the Auto samples of `written` can share in `room`. */
  private fitIn(written: WrittenTrackerSong, room: number): number {
    const autos = filesOf(this.mod, written)
      .filter((file) => this.isAuto(file.index))
      .map((file) => this.mod.song.samples[file.index - 1]);
    return Math.floor(fitFactor(autos, room, brrDataBytes) * 1000) / 1000;
  }

  /** The factor found on a write with every Auto sample at 1. */
  private firstFactor(): number {
    const written = this.writeAt(null);
    const room = this.roomAfter(written);
    return room === null ? 1 : this.fitIn(written, room);
  }

  /**
   * The one factor every Auto sample shares, the largest that fits the room, to a thousandth. Each
   * instrument's tuning, and so the octave its notes are written in, moves with the factor, so the
   * song is measured again at the first factor found and the factor lowered if it no longer fits.
   */
  autoFactor(): number {
    const first = this.firstFactor();
    const written = this.writeAt(first);
    const room = this.roomAfter(written);
    return room === null ? first : Math.min(first, this.fitIn(written, room));
  }
}
