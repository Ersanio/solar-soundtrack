/** When a `$EB`/`$EC` pitch envelope moves a note, which the note inspector reads out under the `q`. */

import type { WalkNote } from '@amk/spc/song-walk';
import { keyName } from '../../../editor/views/piano-roll/roll-layout';

/** `$80`, the byte that is o1 c and so key 0. */
const KEY_ZERO = 0x80;

/**
 * Where an attack starts the note and when the slide runs, then whether the note keys off before it
 * arrives — the window `bendShortfall` judges a `$DD` against, measured from the key-on, which arms
 * the envelope (`main.asm:465-481`). Where it slides to is the slide line's. Nothing for a drum,
 * noise, an arpeggio or a remote body that moves the pitch, as there.
 */
export function pitchEnvelopeLines(note: WalkNote, written: number | undefined): string[] {
  const { state } = note;
  const envelope = state.pitchEnvelope;
  if (
    envelope === null ||
    note.key === null ||
    state.noise !== null ||
    state.arpeggio ||
    state.remotePitch
  ) {
    return [];
  }

  const { delay, length } = envelope;
  const key = note.key + state.transpose + state.tune;
  const start = (key - envelope.semitones) & 0xff;
  // An attack lowers `$02b1` by the semitones in eight bits (`main.asm:470-475`); past o8 c the
  // driver plays nothing, which the slide line already says.
  const from = start > 0x7f ? null : keyName(start + (written ?? note.note) - KEY_ZERO - key);

  const lines: string[] = [];
  if (!envelope.release && from !== null) {
    lines.push(
      delay === 0
        ? $localize`:@@inspector.note-envelope.attack-at-once:inspector.note-envelope.attack-at-once ${from}:start: ${length}:length:`
        : $localize`:@@inspector.note-envelope.attack:inspector.note-envelope.attack ${from}:start: ${length}:length: ${delay}:delay:`,
    );
  } else {
    lines.push(
      delay === 0
        ? $localize`:@@inspector.note-envelope.slides-at-once:inspector.note-envelope.slides-at-once ${length}:length:`
        : $localize`:@@inspector.note-envelope.slides:inspector.note-envelope.slides ${length}:length: ${delay}:delay:`,
    );
  }

  const gate = note.gateTicks;
  if (delay >= gate) {
    lines.push(
      !envelope.release && from !== null
        ? $localize`:@@inspector.note-envelope.keys-off-at-start:inspector.note-envelope.keys-off-at-start ${gate}:gate: ${from}:start:`
        : $localize`:@@inspector.note-envelope.keys-off-before-it-moves:inspector.note-envelope.keys-off-before-it-moves ${gate}:gate:`,
    );
  } else if (delay + length > gate) {
    lines.push(
      $localize`:@@inspector.note-envelope.keys-off-before-it-arrives:inspector.note-envelope.keys-off-before-it-arrives ${gate}:gate: ${delay + length}:end:`,
    );
  }

  return lines;
}
