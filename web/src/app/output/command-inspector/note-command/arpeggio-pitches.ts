/** The pitches an arpeggio plays a note at, which the note inspector reads out under the `q`. */

import type { WalkNote } from '@amk/spc/song-walk';
import { keyName } from '../../../editor/views/piano-roll/roll-layout';

/** `$80`, the byte that is o1 c and so key 0. */
const KEY_ZERO = 0x80;

/** Past this many pitches the list stops, which only a glissando reaches. */
const MOST_NAMED = 8;

/**
 * What the arpeggio in force plays one pass of a note at: each pitch once, in the order first heard.
 *
 * Named from the pitch the note is written at, the row the roll draws it on, as the vibrato line
 * is. `null` with no arpeggio, where its steps cannot be known, on a drum and under noise.
 */
export function arpeggioLine(note: WalkNote, written: number | undefined): string | null {
  const steps = note.arpeggioSteps;
  if (steps === null || note.key === null || note.state.noise !== null) {
    return null;
  }

  if (steps.length === 0) {
    return $localize`:@@inspector.note-arpeggio.silent:inspector.note-arpeggio.silent`;
  }

  const key = (written ?? note.note) - KEY_ZERO;
  const distinct = [...new Set(steps)];
  const pitches = distinct
    .slice(0, MOST_NAMED)
    .map((offset) => keyName(key + offset))
    .join(', ');
  return distinct.length > MOST_NAMED
    ? $localize`:@@inspector.note-arpeggio.plays-more:inspector.note-arpeggio.plays-more ${pitches}:pitches:`
    : $localize`:@@inspector.note-arpeggio.plays:inspector.note-arpeggio.plays ${pitches}:pitches:`;
}
