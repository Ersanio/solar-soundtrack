/** The volume a note plays at on each side, and where it is panned, which the note inspector reads out under the `q`. */

import type { WalkNote } from '@amk/spc/song-walk';
import { PAN_CENTRE, type SideVolumes } from '@amk/spc/volume';

/** The louder side in decibels below `VxVOL`'s full scale of 127. */
function decibels({ left, right }: SideVolumes): string {
  const db = 20 * Math.log10(Math.max(Math.abs(left), Math.abs(right)) / 0x7f);
  const rounded = Math.abs(db).toFixed(1);
  return db < -0.05 ? `−${rounded}` : rounded;
}

/** What the note's volume works out to, said once for both sides where they agree; nothing at 0, which is `SST0535`'s. */
export function volumeLine(volumes: SideVolumes | null): string | null {
  if (volumes === null) {
    return null;
  }

  const left = Math.abs(volumes.left);
  const right = Math.abs(volumes.right);
  if (left === 0 && right === 0) {
    return null;
  }

  const db = decibels(volumes);
  return left === right
    ? $localize`:@@inspector.note-volume.both:inspector.note-volume.both ${left}:level: ${db}:db:`
    : $localize`:@@inspector.note-volume.sides:inspector.note-volume.sides ${left}:left: ${right}:right: ${db}:db:`;
}

/** Where the note sits between the speakers, and which side plays upside down; `null` in the middle and the right way up. */
export function panLines(note: WalkNote, volumes: SideVolumes | null): string[] {
  const pan = (note.state.pan ?? PAN_CENTRE) & 0x1f;
  if (volumes === null) {
    return [];
  }

  const lines: string[] = [];
  const amount = Math.abs(pan - PAN_CENTRE) * 10;
  if (pan > PAN_CENTRE) {
    lines.push($localize`:@@inspector.note-pan.left:inspector.note-pan.left ${amount}:amount:`);
  } else if (pan < PAN_CENTRE) {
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
