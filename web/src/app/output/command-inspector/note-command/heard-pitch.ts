/** The pitch a note sounds at once the driver transposes it, and what keeps the inspector from knowing, read out under the `q`. */

import type { WalkNote } from '@amk/spc/song-walk';
import { pitchAt } from './vibrato-swing';

/** Cents in one 256th of a semitone, `$EE`'s unit. */
const CENTS_PER_STEP = 100 / 256;

/**
 * What a note sounds as when that is not the row it is written on: `h` and an instrument's
 * transposition are in the byte already, and the driver adds `$E4`, `$FA $02` and `$EE`'s fraction
 * of a semitone as it keys on (`main.asm:434-442`), as the roll's hover says. `null` where nothing
 * moves it, and for a drum or noise.
 */
export function transpositionLine(note: WalkNote, written: number | undefined): string | null {
  const { state } = note;
  if (note.key === null || state.noise !== null) {
    return null;
  }

  const shifts: string[] = [];
  const compiled = written === undefined ? 0 : note.note - written;
  if (compiled !== 0) {
    shifts.push(
      $localize`:@@inspector.note-pitch.transposed:inspector.note-pitch.transposed ${signed(compiled)}:by:`,
    );
  }

  if (state.transpose !== 0) {
    shifts.push(`$E4 ${signed(state.transpose)}`);
  }

  if (state.tune !== 0) {
    shifts.push(`$FA $02 ${signed(state.tune)}`);
  }

  if (state.fineTune !== 0) {
    shifts.push(`$EE ${signed(Math.round(state.fineTune * CENTS_PER_STEP))}¢`);
  }

  if (shifts.length === 0) {
    return null;
  }

  const sounds = pitchAt(note.key + state.transpose + state.tune, state.fineTune);
  return $localize`:@@inspector.note-pitch.sounds-as:inspector.note-pitch.sounds-as ${sounds}:pitch: ${shifts.join(', ')}:by:`;
}

/**
 * What the walk cannot follow about this note's pitch, said so the lines around it are read with
 * it: a remote body that moves the pitch, a `$F3` sample whose tuning is not known, and an
 * arpeggio whose steps cannot be worked out.
 */
export function pitchCaveats(note: WalkNote): string[] {
  const { state } = note;
  const lines: string[] = [];
  if (state.remotePitch) {
    lines.push($localize`:@@inspector.note-pitch.remote-code:inspector.note-pitch.remote-code`);
  }

  if (state.sampleLoaded) {
    lines.push($localize`:@@inspector.note-pitch.sample-load:inspector.note-pitch.sample-load`);
  }

  if (state.arpeggio && note.arpeggioSteps === null && note.key !== null) {
    lines.push(
      $localize`:@@inspector.note-pitch.arpeggio-unknown:inspector.note-pitch.arpeggio-unknown`,
    );
  }

  return lines;
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : `−${-value}`;
}
