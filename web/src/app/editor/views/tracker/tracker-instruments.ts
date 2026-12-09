/** The song's instruments as the tracker lists them, and which one is in force on a row. */

import { FIRST_CUSTOM_INSTRUMENT } from '@amk/spc/instruments';
import type { WalkNote } from '@amk/spc/song-walk';
import type { InstrumentDefinition } from '@amk/tokens';
import { LAST_DRIVER_INSTRUMENT, selectedInstrument } from '@amk/tokens/commands/instruments';
import { STOCK_NAMES } from '../../../output/command-inspector/instrument-inspector/instrument-choices';
import { hex2 } from '../../../util/format';
import type { CellEffect } from './tracker-rows';

export interface InstrumentRow {
  number: number;
  /** `@5`. */
  label: string;
  name: string;
  /** The `#instruments` entry of a custom instrument, which a press opens. */
  custom: InstrumentDefinition | null;
}

export interface InstrumentListRequest {
  /** Every instrument a note of the song plays on, which lists an `@19` reached by a raw `$DA`. */
  played: ReadonlySet<number>;
  /** The song's `#instruments` entries. */
  definitions: readonly InstrumentDefinition[];
  /** The name of the sample at a SRCN, for a custom instrument that copies one. */
  sampleName: (srcn: number) => string | null;
}

/**
 * Whether an `@` can be written that selects the instrument: `@19` and `@20`
 * emit nothing (`parser.ts:1987`), so only a raw `$DA $13` reaches entry 19.
 */
export function writableInstrument(instrument: number): boolean {
  return (
    (instrument >= 0 && instrument <= 18) ||
    (instrument >= 21 && instrument <= 29) ||
    instrument >= FIRST_CUSTOM_INSTRUMENT
  );
}

/** A sample file's name without its folders and its `.brr`. */
export function sampleTitle(path: string): string {
  const base = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  return base.replace(/\.brr$/i, '');
}

function customName(definition: InstrumentDefinition, request: InstrumentListRequest): string {
  const sample = definition.sample;
  if (sample.form === 'file') {
    return sampleTitle(sample.name);
  }

  if (sample.form === 'copy') {
    const name = request.sampleName(sample.srcn);
    return name === null ? `@${sample.instrument}` : sampleTitle(name);
  }

  return $localize`:@@inspector.instrument.noise-at-clock:inspector.instrument.noise-at-clock ${hex2(sample.clock)}:clock:`;
}

function stockName(instrument: number): string {
  if (instrument === LAST_DRIVER_INSTRUMENT) {
    return $localize`:@@inspector.instrument.entry:inspector.instrument.entry ${instrument}:instrument:`;
  }

  return STOCK_NAMES.get(instrument) ?? '';
}

/**
 * Every stock instrument and drum, every custom one the song defines and any
 * other a note plays on, by number, used or not. A custom one is named by its
 * sample, and a sample several share is told apart by `(2)`, `(3)` and on in
 * instrument order.
 */
export function instrumentList(request: InstrumentListRequest): InstrumentRow[] {
  const byNumber = new Map(request.definitions.map((each) => [each.number, each]));
  const numbers = [...new Set([...STOCK_NAMES.keys(), ...request.played, ...byNumber.keys()])].sort(
    (a, b) => a - b,
  );
  const seen = new Map<string, number>();

  return numbers.map((number) => {
    const custom = byNumber.get(number) ?? null;
    let name = custom === null ? stockName(number) : customName(custom, request);
    if (custom !== null) {
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      if (count > 1) {
        name = `${name} (${count})`;
      }
    }

    return { number, label: `@${number}`, name, custom };
  });
}

/** The note starting in `[tick, end)`, else the one sounding across `tick`, of one channel's notes. */
export function noteAtRow(notes: readonly WalkNote[], tick: number, end: number): WalkNote | null {
  let sounding: WalkNote | null = null;
  for (const note of notes) {
    if (note.tick >= end) {
      break;
    }

    if (note.tick >= tick) {
      return note;
    }

    if (note.tick + note.ticks > tick) {
      sounding = note;
    }
  }

  return sounding;
}

/**
 * The instrument a note written on the row `[tick, end)` plays on: that of a
 * note starting in the row, else that of the last note before it as any `@` or
 * `$DA` run since has left it. `null` where the channel has played nothing.
 */
export function instrumentAt(
  notes: readonly WalkNote[],
  effects: readonly CellEffect[],
  tick: number,
  end: number,
): number | null {
  let last: WalkNote | null = null;
  for (const note of notes) {
    if (note.tick >= end) {
      break;
    }

    if (note.tick >= tick) {
      return note.state.instrument;
    }

    last = note;
  }

  let instrument = last?.state.instrument ?? null;
  let at = last?.tick ?? -1;
  for (const effect of effects) {
    const selected =
      effect.tick > at && effect.tick <= tick ? selectedInstrument(effect.command) : null;
    if (selected !== null) {
      instrument = selected;
      at = effect.tick;
    }
  }

  return instrument;
}
