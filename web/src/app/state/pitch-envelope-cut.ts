/**
 * `SST0534` — a note that keys off before its `$EC` pitch envelope brings it to the pitch written.
 *
 * The key-on arms the envelope, which starts an attack `semitones` from the note and slides it in
 * (`main.asm:465-481`), so a note whose key-off (`WalkNote.gateTicks`) comes first is never heard
 * at its written pitch. A release slides away from a note that has already played true, and is not
 * judged. Nothing for a drum, noise, an arpeggio or a remote body that moves the pitch, whose
 * pitch does not start from the note.
 */

import { SST } from '@amk/core/messages/sst';
import type { Diagnostic, NoteAddress } from '@amk/core/types';
import type { SongTimeline } from '@amk/spc/song-walk';
import { keyName } from '../editor/views/piano-roll/roll-layout';

/** `$80`, the byte that is o1 c and so key 0. */
const KEY_ZERO = 0x80;

/** One finding per note written and way it is cut off, on the note, from the first pass cut off that way. */
export function pitchEnvelopeCuts(
  timeline: SongTimeline,
  noteMap: readonly NoteAddress[],
): Diagnostic[] {
  const notes = new Map(noteMap.map((entry) => [entry.address, entry]));
  const seen = new Set<string>();
  const found: Diagnostic[] = [];
  for (const note of timeline.notes) {
    const { state } = note;
    const envelope = state.pitchEnvelope;
    const mapped = notes.get(note.address);
    if (
      envelope === null ||
      envelope.release ||
      mapped === undefined ||
      note.key === null ||
      state.noise !== null ||
      state.arpeggio ||
      state.remotePitch
    ) {
      continue;
    }

    const { delay, length } = envelope;
    const gate = note.gateTicks;
    const key = note.key + state.transpose + state.tune;
    // Below o1 c the eight bits wrap the start past what the driver plays.
    const start = (key - envelope.semitones) & 0xff;
    const cut =
      delay >= gate ? (start <= 0x7f ? 'start' : null) : delay + length > gate ? 'short' : null;
    const at = `${cut}:${mapped.span.start}`;
    if (cut === null || seen.has(at)) {
      continue;
    }

    seen.add(at);
    found.push({
      severity: 'warning',
      code: 'SST0534',
      message:
        cut === 'start'
          ? SST['0534.start'](gate, keyName(start + mapped.written - KEY_ZERO - key))
          : SST['0534.short'](gate, delay + length),
      span: mapped.span,
    });
  }

  return found;
}
