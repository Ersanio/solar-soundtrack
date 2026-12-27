/** The MIDI Import dialog's song: its parts on the stock instruments, or on a sound bank's samples resampled to what the song leaves of ARAM, looped where the music repeats. */

import { type BankSample, type SoundBank, heardSample, shareRoom } from '@amk/import/bank';
import {
  type MidiImport,
  type SongBankSample,
  type SongOptions,
  type WrittenSong,
  writeMidi,
} from '@amk/import/midi';
import { planSample } from '@amk/import/tracker';
import { emptySample, parseBrr } from '@amk/spc/brr';
import { brrDataBytes, encodeBrrWithHeadroom } from '@amk/spc/brr-encode';
import { readInstrumentTables } from '@amk/spc/instruments';
import { bankSampleNames } from '../../editor/import-dialog/sound-bank/bank-names';
import { type SongKit, compileWith, freeAram } from '../song-kit';
import { type Candidate, NO_CANDIDATE, buildCandidate } from './candidate';
import { LoopedTexts } from './looped-texts';

export interface MidiSource {
  midi: MidiImport;
  fileName: string;
  /** The sound bank loaded, or `null` for none. Kept while it is off, since a bank can be large. */
  bank: SoundBank | null;
}

export interface MidiChoices extends Omit<SongOptions, 'bank' | 'fallbackTitle'> {
  /** Loop the music that repeats, through `@amk/optimize`. */
  loopRepeats: boolean;
  /** Whether the parts are played on the bank rather than the stock instruments. */
  onBank: boolean;
  /** What is chosen of the bank, read only while it is on. */
  programs: ReadonlyMap<string, number>;
  stockDrums: ReadonlySet<number>;
  ranges: number;
  optimized: boolean;
}

export interface WrittenMidi {
  text: string;
  channels: WrittenSong['channels'];
  warnings: WrittenSong['warnings'];
  /** The song bytes Loop Repeated Music saves. */
  saved: number;
  /** The bank's samples the song plays, encoded. */
  brrs: readonly (SongBankSample & { bytes: Uint8Array; size: number })[];
  candidate: Candidate;
}

/** Kept for as long as the dialog is open, so a change re-encodes only what it moved. */
export class MidiWriter {
  /** Each encoding of the bank's samples, by what it was made at. */
  private readonly encodings = new WeakMap<BankSample, Map<string, Uint8Array>>();
  private readonly loopedTexts = new LoopedTexts();

  constructor(private source: MidiSource) {}

  /** Puts the song on another bank, or on none. */
  choose(source: MidiSource): void {
    this.source = source;
  }

  private bankOf({ onBank }: MidiChoices): SoundBank | null {
    return onBank ? this.source.bank : null;
  }

  write(kit: SongKit, choices: MidiChoices): WrittenMidi {
    const bank = this.bankOf(choices);
    const written = this.writeAt(kit, choices, this.factors(kit, choices));
    const brrs = written.samples.flatMap((sample) => {
      const source = bank?.samples[sample.index];
      if (!source) {
        return [];
      }

      const bytes = this.encoded(source, sample);
      return [{ ...sample, bytes, brr: parseBrr(sample.name, bytes) }];
    });
    return {
      text: written.text,
      channels: written.channels,
      warnings: written.warnings,
      saved: written.saved,
      brrs: brrs.map(({ brr, ...sample }) => ({ ...sample, size: brr.data.length })),
      candidate:
        written.channels.length === 0
          ? NO_CANDIDATE
          : buildCandidate(
              kit,
              written.text,
              brrs.map((each) => each.brr),
            ),
    };
  }

  /** The song, its bank samples at `factors` (1 where one is not named), looped with Loop Repeated Music. */
  private writeAt(
    kit: SongKit,
    choices: MidiChoices,
    factors: ReadonlyMap<number, number>,
  ): WrittenSong & { saved: number } {
    const { midi, fileName } = this.source;
    const bank = this.bankOf(choices);
    const { grid, keep, share, instruments, drums, echo, loop } = choices;
    const { programs, stockDrums, ranges, optimized } = choices;
    const names = bank ? bankSampleNames(bank, fileName) : [];
    const written = writeMidi(
      midi,
      {
        grid,
        keep,
        share,
        instruments,
        drums,
        echo,
        loop,
        fallbackTitle: fileName.replace(/\.[^.]*$/, ''),
        bank: bank && {
          bank,
          programs,
          stockDrums,
          ranges,
          factors,
          sampleName: (index) => names[index],
          optimized,
        },
      },
      readInstrumentTables(kit.driver.programData, kit.driver.manifest.programPos),
    );
    if (!choices.loopRepeats) {
      return { ...written, saved: 0 };
    }

    const files = written.samples.map((sample) => sample.name);
    return { ...written, ...this.loopedTexts.of(kit, written.text, files) };
  }

  /**
   * The factor each of the bank's samples is resampled by, the room the song leaves shared between
   * them. The tunings, and so the octaves the notes are written in, move with the factors, so the
   * room is measured again on the song they make and a factor lowered where it no longer fits.
   */
  private factors(kit: SongKit, choices: MidiChoices): ReadonlyMap<number, number> {
    const bank = this.bankOf(choices);
    let factors: ReadonlyMap<number, number> = new Map();
    if (!bank) {
      return factors;
    }

    for (let pass = 0; pass < 2; pass++) {
      const { text, samples } = this.writeAt(kit, choices, factors);
      const extra = samples.map((s) => emptySample(s.name));
      const names = extra.map((sample) => sample.sampleName);
      const room = freeAram(kit, compileWith(kit, text, names).result, extra);
      if (room === null) {
        return factors;
      }

      const heard = samples.map((s) => heardSample(bank.samples[s.index], s.frames));
      const shares = shareRoom(heard, room, brrDataBytes);
      const last = factors;
      factors = new Map(
        samples.map((s, i) => [s.index, Math.min(last.get(s.index) ?? 1, shares[i])]),
      );
    }

    return factors;
  }

  private encoded(source: BankSample, { factor, frames }: SongBankSample): Uint8Array {
    const made = this.encodings.get(source) ?? new Map<string, Uint8Array>();
    this.encodings.set(source, made);
    const key = `${factor}:${frames}`;
    let bytes = made.get(key);
    if (!bytes) {
      const plan = planSample(heardSample(source, frames), factor);
      bytes = encodeBrrWithHeadroom(plan.pcm, plan.loopStart).bytes;
      made.set(key, bytes);
    }

    return bytes;
  }
}
