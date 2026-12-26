/** How far a tremolo dips a note's volume, which the note inspector reads out under the `q`. */

import type { WalkNote } from '@amk/spc/song-walk';

/** A phase of `$80` is the bottom of the dip, where `$FF`'s depth holds it (`main.asm:2798-2803`). */
const BOTTOM = 0x80;

/** `L_123A`'s triangle over the phase (`main.asm:3450-3453`). */
function triangle(phase: number): number {
  const doubled = (phase << 1) & 0x1ff;
  return doubled > 0xff ? ~doubled & 0xff : doubled;
}

/**
 * How far a tremolo of this depth dips a note at the bottom of its triangle, in decibels. A note
 * lands a little off it, since the driver rounds the dip to a whole step of that note's velocity.
 */
export function tremoloDepthDb(depth: number): number {
  return -40 * Math.log10(1 - ((0xff * depth) >> 8) / 0x100);
}

/**
 * The deepest the tremolo takes the volume over the ticks this pass gives it: each step takes
 * `⌊⌊t × depth / 256⌋ × velocity / 256⌋` off the velocity (`main.asm:3450-3462`), and the
 * velocity is squared on its way to the voice (`L_124D`), so the dip in decibels is doubled.
 * `null` with no tremolo.
 */
export function tremoloLine(note: WalkNote): string | null {
  const { tremolo, velocity } = note.state;
  if (tremolo === null || velocity === 0) {
    return null;
  }

  // A rate of 0 never moves the phase off the 0 a key-on gives it, which is SST0610's to say.
  if (tremolo.rate === 0) {
    return null;
  }

  if (note.tremoloTicks === 0) {
    return $localize`:@@inspector.note-tremolo.keys-off-before-the-delay:inspector.note-tremolo.keys-off-before-the-delay ${tremolo.delay}:delay:`;
  }

  const holds = tremolo.depth === 0xff;
  let deepest = 0;
  for (let step = 1; step <= Math.min(note.tremoloTicks, 0x100); step++) {
    const phase = (step * tremolo.rate) & 0xff;
    const t = holds && step * tremolo.rate >= BOTTOM ? 0xff : triangle(phase);
    deepest = Math.max(deepest, t);
    if (deepest === 0xff) {
      break;
    }
  }

  const dip = (((deepest * tremolo.depth) >> 8) * velocity) >> 8;
  const left = (velocity - dip) / velocity;
  if (left === 0) {
    return holds
      ? $localize`:@@inspector.note-tremolo.silences-and-holds:inspector.note-tremolo.silences-and-holds`
      : $localize`:@@inspector.note-tremolo.silences:inspector.note-tremolo.silences ${Math.round(0x100 / tremolo.rate)}:cycle:`;
  }

  const db = (-40 * Math.log10(left)).toFixed(1);
  return holds
    ? $localize`:@@inspector.note-tremolo.dips-and-holds:inspector.note-tremolo.dips-and-holds ${db}:db:`
    : $localize`:@@inspector.note-tremolo.dips:inspector.note-tremolo.dips ${db}:db: ${Math.round(0x100 / tremolo.rate)}:cycle:`;
}
