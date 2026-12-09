import { signal } from '@angular/core';

import type { TakeNote } from './roll-edit';
import type { Strip, StripItem } from './roll-strip';

/**
 * The notes copied in the piano roll or the tracker, which either pastes.
 *
 * A module record rather than a service, as `roll-camera.ts` is: it holds no
 * song, compile or transport, and it lasts as long as the page does. It is the
 * editor's own clipboard rather than the system's, since what it holds is a
 * channel's notes rather than text.
 */

/** One copied note, its start counted from the copy's. */
export interface ClipNote {
  offset: number;
  ticks: number;
  /** The byte the letter and octave name. */
  written: number;
  /** `21`-`29` for a drum, or `null`. */
  drum: number | null;
}

export interface Clip {
  notes: readonly ClipNote[];
  /** How long the copy is, from its start to the end of its last note or its rows. */
  ticks: number;
}

export const clipboard = signal<Clip | null>(null);

function clipNote(item: StripItem, offset: number, ticks: number): ClipNote {
  return {
    offset,
    ticks,
    written: item.written,
    drum: item.drum?.args[0]?.value ?? null,
  };
}

/**
 * The notes of a strip starting in the song ticks `[from, end)`, each pass of a
 * body as heard, cut at `end`: a copy of rows is those rows and nothing past them.
 */
export function clipOfRange(strip: Strip, from: number, end: number): Clip | null {
  const notes: ClipNote[] = [];
  for (const item of strip.items) {
    if (item.kind !== 'note') {
      continue;
    }

    for (const pass of item.instances) {
      if (pass.tick >= from && pass.tick < end) {
        notes.push(clipNote(item, pass.tick - from, Math.min(item.ticks, end - pass.tick)));
      }
    }
  }

  notes.sort((a, b) => a.offset - b.offset);
  return notes.length === 0 ? null : { notes, ticks: end - from };
}

/** The notes of a selection, each at its first pass and whole, counted from the earliest. */
export function clipOfItems(strip: Strip, items: Iterable<number>): Clip | null {
  const picked: { item: StripItem; tick: number }[] = [];
  for (const index of items) {
    const item = strip.items[index];
    const tick = item?.instances[0]?.tick;
    if (item?.kind === 'note' && tick !== undefined) {
      picked.push({ item, tick });
    }
  }

  if (picked.length === 0) {
    return null;
  }

  const start = Math.min(...picked.map((each) => each.tick));
  const notes = picked
    .map((each) => clipNote(each.item, each.tick - start, each.item.ticks))
    .sort((a, b) => a.offset - b.offset);
  return { notes, ticks: Math.max(...notes.map((note) => note.offset + note.ticks)) };
}

/** A clip laid down from a song tick, as the notes of a take. */
export function pastedAt(clip: Clip, tick: number): TakeNote[] {
  return clip.notes.map((note) => ({
    startTick: tick + note.offset,
    ticks: note.ticks,
    written: note.written,
    drum: note.drum,
  }));
}
