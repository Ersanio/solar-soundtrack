/**
 * `SST0800`-`SST0802` and `SST0803` — a note pitched past what its instrument can play, and a
 * vibrato, an arpeggio or a slide that takes one there.
 *
 * From `$4000` the DSP's pitch register wraps round low, and past o7 b or below o1 c the driver's
 * own arithmetic gives it nothing (`@amk/spc/pitch`). Which notes get there turns on the
 * instrument's multiplier and the transposition and fine tune the walk reports. Under an arpeggio a
 * note sounds only at its steps, so its written pitch is judged only where a step plays it. A note
 * whose tuning the walk cannot vouch for is left alone: under a `$F3`, an arpeggio it cannot follow,
 * a remote body that moves the pitch, noise, or an instrument no table holds.
 */

import { hex2 } from '@amk/core/hex';
import { SST } from '@amk/core/messages/sst';
import type { CompileResult, Diagnostic, Span } from '@amk/core/types';
import {
  FIRST_CUSTOM_INSTRUMENT,
  FIRST_PERCUSSION_INSTRUMENT,
  type InstrumentTables,
  MELODIC_SLOTS,
  NOISE_FLAG,
  PERCUSSION_SLOTS,
} from '@amk/spc/instruments';
import {
  type PitchFate,
  SEMITONE,
  SILENT_FROM,
  heardPitch,
  highestTrue,
  noteSlides,
  pitchFate,
  vibratoReach,
} from '@amk/spc/pitch';
import type { SongTimeline, WalkNote } from '@amk/spc/song-walk';
import { keyName } from '../editor/views/piano-roll/roll-layout';

/** `$80`, the byte that is o1 c and so key 0. */
const KEY_ZERO = 0x80;

export interface Tuning {
  srcn: number;
  multiplier: number;
  sub: number;
}

/** Bytes 0, 4 and 5 of the instrument in force (`Commands.asm:103-125, 211-216`), or `null` where no table holds it. */
export function tuningOf(
  instrument: number | null,
  tables: InstrumentTables,
  custom: readonly (readonly number[])[],
): Tuning | null {
  if (instrument === null) {
    return null;
  }

  const entry =
    instrument < MELODIC_SLOTS
      ? tables.melodic[instrument]
      : instrument >= FIRST_PERCUSSION_INSTRUMENT &&
          instrument < FIRST_PERCUSSION_INSTRUMENT + PERCUSSION_SLOTS
        ? tables.percussion[instrument - FIRST_PERCUSSION_INSTRUMENT]
        : undefined;
  if (entry !== undefined) {
    return { srcn: entry.srcn, multiplier: entry.tuning, sub: entry.subTuning };
  }

  const bytes =
    instrument >= FIRST_CUSTOM_INSTRUMENT
      ? custom[instrument - FIRST_CUSTOM_INSTRUMENT]
      : undefined;
  return bytes === undefined ? null : { srcn: bytes[0], multiplier: bytes[4], sub: bytes[5] };
}

/** The note number a key-on puts in `$11`, before the eight bits wrap it (`main.asm:434-452`); `null` for a `$D9`. */
export function driverKey(note: WalkNote, tables: InstrumentTables): number | null {
  // A drum plays at its own entry's note byte, which `ApplyInstrument` hands back (`Commands.asm:219-221`).
  const key =
    note.key ??
    (note.percussion === null ? null : (tables.percussion[note.percussion]?.note ?? 0) & 0x7f);
  return key === null ? null : key + note.state.transpose + note.state.tune;
}

/**
 * The four findings over every note of the pass, each on the note written, once for its own pitch,
 * once for each way its vibrato or arpeggio takes it out and once for each command that slides it
 * out. Names are in the frame the note is written in, which is the row the roll draws it on, so
 * `$FA $02 $05 @0 o6 c` is said to be above o5 b.
 */
export function pitchRange(
  timeline: SongTimeline,
  result: CompileResult,
  tables: InstrumentTables,
): Diagnostic[] {
  const notes = new Map((result.noteMap ?? []).map((entry) => [entry.address, entry]));
  const found: Diagnostic[] = [];
  const seen = new Set<string>();
  const report = (key: string, code: string, message: string, span: Span): void => {
    if (!seen.has(key)) {
      seen.add(key);
      found.push({ severity: 'severe', code, message, span });
    }
  };

  for (const note of timeline.notes) {
    const { state } = note;
    const steps = note.arpeggioSteps;
    const mapped = notes.get(note.address);
    const tuning = tuningOf(state.instrument, tables, timeline.customInstruments);
    const key = driverKey(note, tables);
    if (
      mapped === undefined ||
      tuning === null ||
      key === null ||
      (tuning.srcn & NOISE_FLAG) !== 0 ||
      state.noise !== null ||
      state.sampleLoaded ||
      (state.arpeggio && steps === null) ||
      state.remotePitch
    ) {
      continue;
    }

    const { multiplier, sub } = tuning;
    const shift = (note.key === null ? key : mapped.written - KEY_ZERO) - key;
    const name = (driver: number) => keyName(driver + shift);
    const heard = (register: number) =>
      name(Math.round(heardPitch(register, multiplier, sub) / SEMITONE));
    const instrument = `@${state.instrument}`;
    const pitch = key * SEMITONE + state.fineTune;
    const own = pitchFate(pitch, multiplier, sub);
    const highest = highestTrue(multiplier, sub, state.fineTune);
    const at = `note:${mapped.span.start}`;
    const heardOwn = steps === null || steps.includes(0);

    if (heardOwn && own.fate === 'silent') {
      report(
        at,
        'SST0800',
        pitch < 0
          ? SST['0800.silent-low'](name(0))
          : SST['0800.silent-high'](name(SILENT_FROM - 1)),
        mapped.span,
      );
      continue;
    }

    if (heardOwn && own.fate === 'misplaced' && pitch < 0) {
      report(at, 'SST0800', SST['0800.low'](name(0), heard(own.register)), mapped.span);
    } else if (heardOwn && own.fate !== 'true') {
      report(
        at,
        'SST0800',
        highest < 0
          ? SST['0800.no-true-pitch'](instrument, heard(own.register))
          : SST['0800.high'](name(highest), instrument, heard(own.register)),
        mapped.span,
      );
    }

    // A slide off a note `SST0800` reports adds nothing; under an arpeggio the steps set the pitch.
    if (note.key !== null && own.fate === 'true' && !state.arpeggio) {
      for (const slide of noteSlides(note, key)) {
        const reached = pitchFate(slide.target * SEMITONE + state.fineTune, multiplier, sub);
        if (reached.fate === 'true') {
          continue;
        }

        // Seven bits of target stop at o11 g, and `SetPitch` places nothing from o8 c up, so a
        // slide past the driver's range is silent and never lands somewhere else.
        const command = `$${hex2(slide.vcmd)}`;
        const target = name(slide.target);
        report(
          `slide:${at}:${slide.vcmd}`,
          'SST0803',
          reached.fate === 'wraps'
            ? SST['0803.wraps'](command, target, instrument, heard(reached.register))
            : SST['0803.silent'](command, target),
          mapped.span,
        );
      }
    }

    if (steps !== null) {
      const fate = (step: number) => pitchFate(step * SEMITONE + state.fineTune, multiplier, sub);
      const stepped = steps.filter((offset) => offset !== 0).map((offset) => key + offset);
      const above = stepped.filter((step) => step >= 0);
      const below = stepped.filter((step) => step < 0);
      const top = above.length > 0 ? Math.max(...above) : null;
      const reach = top === null ? null : fate(top);
      if (above.some((step) => fate(step).fate === 'silent')) {
        report(
          `arp-up:${at}`,
          'SST0802',
          SST['0802.silent-high'](name(SILENT_FROM - 1)),
          mapped.span,
        );
      } else if (
        top !== null &&
        reach !== null &&
        reach.fate !== 'true' &&
        (!heardOwn || own.fate === 'true')
      ) {
        report(
          `arp-up:${at}`,
          'SST0802',
          highest < 0
            ? SST['0802.no-true-pitch'](instrument)
            : SST['0802.high'](name(top), name(highest), instrument, heard(reach.register)),
          mapped.span,
        );
      }

      if (below.some((step) => fate(step).fate === 'silent')) {
        report(`arp-down:${at}`, 'SST0802', SST['0802.silent-low'](name(0)), mapped.span);
      } else if (below.length > 0) {
        const lowest = fate(Math.min(...below));
        report(
          `arp-down:${at}`,
          'SST0802',
          SST['0802.low'](name(0), heard(lowest.register)),
          mapped.span,
        );
      }

      // Each step restarts the vibrato (`main.asm:453-457`), which `vibratoTicks` does not follow.
      continue;
    }

    // A fade ramps the depth in from nothing on every note, which `vibratoReach` does not follow.
    const vibrato = state.vibrato;
    if (vibrato?.fade !== 0 || vibrato.rate === 0 || note.vibratoTicks === 0) {
      continue;
    }

    const reach = vibratoReach(vibrato, note.vibratoTicks);
    const top = pitch + reach.up;
    const bottom = pitch - reach.down;
    const fate = (value: number): PitchFate => pitchFate(value, multiplier, sub).fate;
    if (fate(top) === 'silent') {
      report(`up:${at}`, 'SST0801', SST['0801.silent-high'](name(SILENT_FROM - 1)), mapped.span);
    } else if (own.fate === 'true' && fate(top) === 'wraps') {
      report(`up:${at}`, 'SST0801', SST['0801.wraps'](name(highest), instrument), mapped.span);
    }

    if (fate(bottom) === 'silent') {
      report(`down:${at}`, 'SST0801', SST['0801.silent-low'](name(0)), mapped.span);
    }
  }

  return found;
}
