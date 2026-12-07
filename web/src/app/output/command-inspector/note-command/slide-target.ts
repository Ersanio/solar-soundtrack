/** Where a pitch envelope or a `$DD` slides a note to, which the note inspector reads out under the `q`. */

import { noteSlides } from '@amk/spc/pitch';
import type { WalkNote } from '@amk/spc/song-walk';
import { keyName } from '../../../editor/views/piano-roll/roll-layout';

/** `$80`, the byte that is o1 c and so key 0. */
const KEY_ZERO = 0x80;

/**
 * One line per slide on this pass of a note, in the order the driver runs them.
 *
 * Named in the frame the note is written in, the row the roll draws it on, as `pitch-range.ts`
 * names its findings; a target the instrument cannot play true is its `SST0533`. Nothing for a
 * drum, noise, an arpeggio or a remote body that moves the pitch, whose slides do not start from
 * the note.
 */
export function slideLines(note: WalkNote, written: number | undefined): string[] {
  const { state } = note;
  if (note.key === null || state.noise !== null || state.arpeggio || state.remotePitch) {
    return [];
  }

  const key = note.key + state.transpose + state.tune;
  const shift = (written ?? note.note) - KEY_ZERO - key;
  return noteSlides(note, key).map(({ target, up }) => {
    const pitch = keyName(target + shift);
    return up
      ? $localize`:@@inspector.note-slide.up-to:inspector.note-slide.up-to ${pitch}:pitch:`
      : $localize`:@@inspector.note-slide.down-to:inspector.note-slide.down-to ${pitch}:pitch:`;
  });
}
