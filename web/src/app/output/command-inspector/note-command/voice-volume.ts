/** The volume a note plays at on each side, and where it is panned, which the note inspector reads out under the `q`. */

import type { WalkNote } from '@amk/spc/song-walk';

/** `!MasterVolume` as a song starts (`main.asm:2186`). */
const START_MASTER = 0xc0;
/** `!Volume+x` as a song starts (`main.asm:2138`). */
const START_VOLUME = 0xff;
/** `!Pan+x` as a song starts (`main.asm:2135`), the middle of `PanValues`. */
const CENTRE = 0x0a;
/** The last entry of `PanValues`, full left. */
const FULL_LEFT = 0x14;

/** `PanValues` (`main.asm:3486-3488`). */
const PAN_VALUES = [
  0x00, 0x01, 0x03, 0x07, 0x0d, 0x15, 0x1e, 0x29, 0x34, 0x42, 0x51, 0x5e, 0x67, 0x6e, 0x73, 0x77,
  0x7a, 0x7c, 0x7d, 0x7e, 0x7f,
];

/** The high byte of an eight-by-eight-bit `mul ya`. */
const high = (a: number, b: number): number => (a * b) >> 8;

/** `VxVOL`'s two signed bytes as the driver writes them for a note, before any tremolo dips them. */
export interface SideVolumes {
  left: number;
  right: number;
}

/**
 * `L_124D` then `L_1036` (`main.asm:2830-2910, 3463-3474`): velocity × volume × master volume,
 * squared, then scaled by the pan table per side, plus `$FA $03`'s share of that in eight bits,
 * then negated where the pan's surround bits say. Under a fade the walk holds the fade's target,
 * so this is where the fade arrives. A pan past `$14` reads past the table and is `null`.
 */
export function sideVolumes(note: WalkNote): SideVolumes | null {
  const { state } = note;
  const written = state.pan ?? CENTRE;
  const pan = written & 0x1f;
  if (pan > FULL_LEFT) {
    return null;
  }

  const mixed = high(
    high(state.velocity, state.volume ?? START_VOLUME),
    state.globalVolume ?? START_MASTER,
  );
  const base = high(mixed, mixed);
  const side = (index: number, inverted: boolean): number => {
    const panned = high(PAN_VALUES[index], base);
    const boosted = (panned + high(panned, state.volumeMultiplier)) & 0xff;
    const byte = inverted ? -boosted & 0xff : boosted;
    return byte > 0x7f ? byte - 0x100 : byte;
  };

  return {
    left: side(pan, (written & 0x80) !== 0),
    right: side(FULL_LEFT - pan, (written & 0x40) !== 0),
  };
}

/** The louder side in decibels below `VxVOL`'s full scale of 127. */
function decibels({ left, right }: SideVolumes): string {
  const db = 20 * Math.log10(Math.max(Math.abs(left), Math.abs(right)) / 0x7f);
  const rounded = Math.abs(db).toFixed(1);
  return db < -0.05 ? `−${rounded}` : rounded;
}

/** What the note's volume works out to, said once for both sides where they agree. */
export function volumeLine(volumes: SideVolumes | null): string | null {
  if (volumes === null) {
    return null;
  }

  const left = Math.abs(volumes.left);
  const right = Math.abs(volumes.right);
  if (left === 0 && right === 0) {
    return $localize`:@@inspector.note-volume.silent:inspector.note-volume.silent`;
  }

  const db = decibels(volumes);
  return left === right
    ? $localize`:@@inspector.note-volume.both:inspector.note-volume.both ${left}:level: ${db}:db:`
    : $localize`:@@inspector.note-volume.sides:inspector.note-volume.sides ${left}:left: ${right}:right: ${db}:db:`;
}

/** Where the note sits between the speakers, and which side plays upside down; `null` in the middle and the right way up. */
export function panLines(note: WalkNote, volumes: SideVolumes | null): string[] {
  const pan = (note.state.pan ?? CENTRE) & 0x1f;
  if (volumes === null) {
    return [];
  }

  const lines: string[] = [];
  const amount = Math.abs(pan - CENTRE) * 10;
  if (pan > CENTRE) {
    lines.push($localize`:@@inspector.note-pan.left:inspector.note-pan.left ${amount}:amount:`);
  } else if (pan < CENTRE) {
    lines.push($localize`:@@inspector.note-pan.right:inspector.note-pan.right ${amount}:amount:`);
  }

  const left = volumes.left < 0;
  const right = volumes.right < 0;
  if (left && right) {
    lines.push($localize`:@@inspector.note-pan.inverted-both:inspector.note-pan.inverted-both`);
  } else if (left) {
    lines.push($localize`:@@inspector.note-pan.inverted-left:inspector.note-pan.inverted-left`);
  } else if (right) {
    lines.push($localize`:@@inspector.note-pan.inverted-right:inspector.note-pan.inverted-right`);
  }

  return lines;
}
