/** Where a pitch envelope or a `$DD` slides a note to, which the note inspector reads out under the `q`. */

import { type InstrumentTables, NOISE_FLAG } from '@amk/spc/instruments';
import { SEMITONE, heardPitch, noteSlides, pitchFate } from '@amk/spc/pitch';
import type { WalkNote } from '@amk/spc/song-walk';
import { keyName } from '../../../editor/views/piano-roll/roll-layout';
import { tuningOf } from '../../../state/pitch-range';

/** `$80`, the byte that is o1 c and so key 0. */
const KEY_ZERO = 0x80;

/**
 * One line per slide on this pass of a note, in the order the driver runs them.
 *
 * Named in the frame the note is written in, the row the roll draws it on, as `pitch-range.ts`
 * names its findings. Where the instrument's tuning is known, a target it cannot play true says
 * what is heard instead. Nothing for a drum, noise, an arpeggio or a remote body that moves the
 * pitch, whose slides do not start from the note.
 */
export function slideLines(
  note: WalkNote,
  written: number | undefined,
  tables: InstrumentTables | null,
  custom: readonly (readonly number[])[],
): string[] {
  const { state } = note;
  if (note.key === null || state.noise !== null || state.arpeggio || state.remotePitch) {
    return [];
  }

  const key = note.key + state.transpose + state.tune;
  const shift = (written ?? note.note) - KEY_ZERO - key;
  const name = (driver: number) => keyName(driver + shift);
  const tuning =
    tables === null || state.sampleLoaded ? null : tuningOf(state.instrument, tables, custom);
  const known = tuning !== null && (tuning.srcn & NOISE_FLAG) === 0 ? tuning : null;

  return noteSlides(note, key).map(({ target, up }) => {
    const pitch = name(target);
    const fate =
      known === null
        ? null
        : pitchFate(target * SEMITONE + state.fineTune, known.multiplier, known.sub);
    const heard =
      known === null || fate === null
        ? ''
        : name(Math.round(heardPitch(fate.register, known.multiplier, known.sub) / SEMITONE));
    const instrument = `@${state.instrument}`;

    switch (fate?.fate ?? 'true') {
      case 'wraps':
        return up
          ? $localize`:@@inspector.note-slide.up-past-instrument:inspector.note-slide.up-past-instrument ${pitch}:pitch: ${instrument}:instrument: ${heard}:heard:`
          : $localize`:@@inspector.note-slide.down-past-instrument:inspector.note-slide.down-past-instrument ${pitch}:pitch: ${instrument}:instrument: ${heard}:heard:`;
      case 'silent':
        return up
          ? $localize`:@@inspector.note-slide.up-to-silence:inspector.note-slide.up-to-silence ${pitch}:pitch:`
          : $localize`:@@inspector.note-slide.down-to-silence:inspector.note-slide.down-to-silence ${pitch}:pitch:`;
      case 'misplaced':
        return up
          ? $localize`:@@inspector.note-slide.up-misplaced:inspector.note-slide.up-misplaced ${pitch}:pitch: ${heard}:heard:`
          : $localize`:@@inspector.note-slide.down-misplaced:inspector.note-slide.down-misplaced ${pitch}:pitch: ${heard}:heard:`;
      case 'true':
        return up
          ? $localize`:@@inspector.note-slide.up-to:inspector.note-slide.up-to ${pitch}:pitch:`
          : $localize`:@@inspector.note-slide.down-to:inspector.note-slide.down-to ${pitch}:pitch:`;
    }
  });
}
