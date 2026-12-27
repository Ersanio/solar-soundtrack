/** The SPC Import dialog's song: decoded where its driver is AddmusicK, and otherwise rebuilt from the trace, looped and fitted to ARAM. */

import type { DspTrace, TracePace } from '@amk/core/dsp-trace';
import {
  type NoteKeys,
  type SpcImport,
  type SpcImportWarning,
  type SpcSamples,
  TRACE_DETAILS,
  type TraceDetail,
  type TraceImportWarning,
  noteKeys,
  writeDecodedSpc,
  writeReconstructedSpc,
} from '@amk/import/spc';
import type { BrrSample } from '@amk/spc/brr';
import { brrFile } from '../../editor/resample/bank-split';
import { optimizeText } from '../optimize-text';
import type { SongKit } from '../song-kit';
import { type Candidate, buildCandidate } from './candidate';

/** The stock set a rebuilt song lists first: a key, worded by the dialog. */
export type Group = 'default' | 'optimized' | 'none';
export const GROUPS: readonly Group[] = ['default', 'optimized', 'none'];

export interface SpcSource {
  read: SpcImport;
  /** The SPC as the chip played it, which only a rebuilt song is written from. */
  trace: DspTrace | null;
}

export interface SpcChoices {
  /** The channels (decoded) or voices (rebuilt) kept. */
  keep: readonly boolean[];
  /** The stock set the porter picked, or `null` for the first one the song fits beside. */
  group: Group | null;
  /** The line put at the top of a rebuilt song, in the porter's language. */
  notice: string;
}

export interface WrittenSpc {
  text: string;
  /** What could not be written as it was read, by which path the song took. */
  decodeWarnings: readonly SpcImportWarning[];
  traceWarnings: readonly TraceImportWarning[];
  /** With how much of what moves inside its notes a song too big for ARAM was written, `null` for all of it. */
  reduced: TraceDetail | null;
  /** The SPC's own samples the song plays, as the files the library takes. */
  files: readonly { name: string; bytes: Uint8Array; size: number }[];
  samples: SpcSamples['samples'];
  /** The song's channel for each of the SPC's voices, `-1` where it has none. */
  voiceMap: readonly number[];
  /** How the song's time runs beside the SPC's, and where the pass it is written from ends: for the comparison. */
  pace: readonly TracePace[];
  passEnd: number | null;
  /** The notes a difference is named by; `null` for a decoded song, which is not planned. */
  keys: NoteKeys | null;
  /** The stock set a rebuilt song took. */
  group: Group | null;
  candidate: Candidate;
}

/** A sample of the SPC's as the song's own, under the name `#samples` gives it. */
const ownSample = (
  name: string,
  { data, loopOffset }: SpcSamples['samples'][number],
): BrrSample => ({ sampleName: name, data, loopOffset });

const fileOf = (sample: BrrSample) => ({
  name: sample.sampleName,
  bytes: brrFile(sample),
  size: sample.data.length,
});

export class SpcWriter {
  /** Optimized texts by the flat text written, so a choice that writes the same song costs nothing. */
  private readonly optimizedTexts = new Map<string, string>();

  constructor(private source: SpcSource) {}

  /** Takes the SPC with its trace, once that is made. */
  choose(source: SpcSource): void {
    this.source = source;
  }

  write(kit: SongKit, choices: SpcChoices): WrittenSpc {
    const { read, trace } = this.source;
    if (read.song) {
      return this.decode(kit, choices.keep);
    }

    if (!trace) {
      throw new Error('The SPC has not been heard.');
    }

    // The porter's set, or the first that leaves the song room: `#default` keeps the song safe beside
    // SMW's sound effects, so it is tried first, and a song whose samples need its room goes without.
    const first: Group = read.samples.group === 'optimized' ? 'optimized' : 'default';
    const groups = choices.group
      ? [choices.group]
      : [first, ...GROUPS.filter((group) => group !== first)];
    // Last, the shortened copies `#optimized` holds of the stock samples the song was heard on.
    const tries: { group: Group; standIns?: boolean }[] = groups.map((group) => ({ group }));
    if (groups.includes('optimized')) {
      tries.push({ group: 'optimized', standIns: true });
    }

    let chosen: WrittenSpc | null = null;
    // One that fits with nothing is written with less of what moves inside its notes.
    for (const detail of TRACE_DETAILS) {
      for (const each of tries) {
        const attempt = this.rebuild(kit, trace, choices, { ...each, detail });
        chosen ??= attempt;
        if (attempt.candidate.song) {
          return attempt;
        }
      }
    }

    return chosen!;
  }

  private decode(kit: SongKit, keep: readonly boolean[]): WrittenSpc {
    const { read } = this.source;
    const out = writeDecodedSpc(read, { keep });
    const own = new Map<string, BrrSample>();
    out.sampleNames.forEach((name, srcn) => {
      const sample = read.samples.samples[srcn];
      if (srcn >= read.samples.groupLength && sample.kind === 'custom' && !own.has(name)) {
        own.set(name, ownSample(name, sample));
      }
    });

    const samples = [...own.values()];
    return {
      text: out.text,
      decodeWarnings: out.warnings,
      traceWarnings: [],
      reduced: null,
      files: samples.map(fileOf),
      samples: read.samples.samples,
      voiceMap: keep.map((on, channel) => (on && read.song?.channels[channel] ? channel : -1)),
      pace: [],
      passEnd: null,
      keys: null,
      group: null,
      candidate: buildCandidate(kit, out.text, samples),
    };
  }

  /** A rebuilt song with `group` listed first, looped and compiled. */
  private rebuild(
    kit: SongKit,
    trace: DspTrace,
    { keep, notice }: SpcChoices,
    { group, standIns, detail }: { group: Group; standIns?: boolean; detail: TraceDetail },
  ): WrittenSpc {
    const out = writeReconstructedSpc(this.source.read, trace, {
      keep,
      group: group === 'none' ? null : group,
      standIns,
      notice: [notice],
      detail,
      even: 'auto',
    });
    const samples = out.customSamples.map((srcn) => {
      const sample = out.samples.samples[srcn];
      return ownSample(sample.name, sample);
    });
    const text = this.optimized(kit, out.text, samples);
    return {
      text,
      decodeWarnings: [],
      traceWarnings: out.warnings,
      reduced: out.plan.fitted ? detail : null,
      files: samples.map(fileOf),
      samples: out.samples.samples,
      voiceMap: out.channels,
      pace: out.pace,
      passEnd: out.passEnd,
      keys: noteKeys(out.plan),
      group,
      candidate: buildCandidate(kit, text, samples),
    };
  }

  /** A rebuilt song looped by the optimizer: it is written flat, and a flat song soon outgrows ARAM. */
  private optimized(kit: SongKit, text: string, samples: readonly BrrSample[]): string {
    const known = this.optimizedTexts.get(text);
    if (known !== undefined) {
      return known;
    }

    const names = samples.map((sample) => sample.sampleName);
    const result = optimizeText(kit, text, 'import', names);
    const out = result.after < result.before ? result.text : text;
    this.optimizedTexts.set(text, out);
    return out;
  }
}
