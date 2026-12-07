/**
 * `SST0812` — a note whose volume works out to 0 on both sides, so it plays nothing.
 *
 * The driver multiplies velocity, volume and master volume and squares the product
 * (`@amk/spc/volume`), so a low setting rounds to nothing as surely as `v0` does. Raised on a note
 * written only where every pass of it is silent from its key-on to its key-off. Left alone: a note
 * whose volume, pan or master volume a fade set, since the walk holds a fade's target and not where
 * it has got to; one under which any of the three changes before its key-off; one under remote
 * code, which the walk does not follow; and one panned past the table, which is `SST0613`'s.
 */

import { VCMD } from '@amk/core/hardcoded-tables';
import { SST } from '@amk/core/messages/sst';
import type { Diagnostic, NoteAddress, Span } from '@amk/core/types';
import { slotAt, slotsOf } from '@amk/spc/slots';
import type { SongTimeline, WalkCommand, WalkNote } from '@amk/spc/song-walk';
import { sideVolumes } from '@amk/spc/volume';

const FADES = new Set<number>([VCMD.VolumeFade, VCMD.PanFade, VCMD.GlobalVolumeFade]);
const LEVEL_SLOTS = [slotAt('volume'), slotAt('pan'), slotAt('globalVolume')];
const REMOTE_SLOT = slotAt('remote');

/** The first command at or after `tick`. */
function firstFrom(commands: readonly WalkCommand[], tick: number): number {
  let low = 0;
  let high = commands.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (commands[middle].tick < tick) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}

/** Whether the volume, pan or master volume changes between the note's key-on and its key-off. */
function changesWhileSounding(commands: readonly WalkCommand[], note: WalkNote): boolean {
  const end = note.tick + note.gateTicks;
  for (let i = firstFrom(commands, note.tick); i < commands.length && commands[i].tick < end; i++) {
    const command = commands[i];
    const { writes } = slotsOf(command.vcmd, 0);
    const own = command.channel === note.channel;
    // One of its own channel on the key-on tick ran before the note and is in its state.
    const after = !own || command.tick > note.tick;
    if (
      after &&
      (writes === 'globalVolume' || (own && (writes === 'volume' || writes === 'pan')))
    ) {
      return true;
    }
  }

  return false;
}

/** Whether this pass of the note is heard, or cannot be judged; `false` only where it is silent throughout. */
function heard(
  note: WalkNote,
  fades: ReadonlySet<number>,
  commands: readonly WalkCommand[],
): boolean {
  const volumes = sideVolumes(note);
  return (
    volumes?.left !== 0 ||
    volumes.right !== 0 ||
    note.origins[REMOTE_SLOT] !== null ||
    LEVEL_SLOTS.some((slot) => {
      const origin = note.origins[slot];
      return origin !== null && fades.has(origin);
    }) ||
    changesWhileSounding(commands, note)
  );
}

/** One finding per note written whose every pass is silent, on the note. */
export function silentNotes(timeline: SongTimeline, noteMap: readonly NoteAddress[]): Diagnostic[] {
  const notes = new Map(noteMap.map((entry) => [entry.address, entry]));
  const fades = new Set(
    timeline.commands.filter((command) => FADES.has(command.vcmd)).map((c) => c.address),
  );
  const silent = new Map<number, Span>();
  const sounding = new Set<number>();
  for (const note of timeline.notes) {
    const span = notes.get(note.address)?.span;
    if (span === undefined || sounding.has(span.start)) {
      continue;
    }

    if (heard(note, fades, timeline.commands)) {
      sounding.add(span.start);
      silent.delete(span.start);
    } else {
      silent.set(span.start, span);
    }
  }

  return [...silent.values()].map((span) => ({
    severity: 'warning',
    code: 'SST0812',
    message: SST['0812'](),
    span,
  }));
}
