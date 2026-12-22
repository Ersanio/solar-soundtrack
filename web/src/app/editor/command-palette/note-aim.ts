/**
 * Which pass of a written note is being asked about, and what that pass puts in force — the reading
 * the note inspector and the command palette share, so the two cannot disagree about a note.
 */

import type { NoteAddress } from '@amk/core/types';
import type { SongTimeline, WalkNote } from '@amk/spc/song-walk';
import type { Command } from '@amk/tokens';
import { definedAt, notePreceding } from '../../state/commands-in-force';
import { glyphOf } from './glyph-of';

/**
 * Every pass of the note written at `note`, in the order the song plays them; none while the
 * compile is behind the text, since a stale walk would describe a different note.
 */
export function passesOf(
  song: SongTimeline | null,
  compiledText: string | null,
  source: string,
  notesByAddress: ReadonlyMap<number, NoteAddress>,
  note: Command,
): readonly WalkNote[] {
  if (!song || compiledText !== source) {
    return [];
  }

  const addresses = new Set<number>();
  for (const entry of notesByAddress.values()) {
    if (entry.span.start === note.span.start) {
      addresses.add(entry.address);
    }
  }

  return addresses.size === 0 ? [] : song.notes.filter((each) => addresses.has(each.address));
}

/** The pass the roll asked about while it is still one of these, else the first. */
export function passOf(
  passes: readonly WalkNote[],
  inspecting: { address: number; tick: number } | null,
): WalkNote | null {
  if (passes.length === 0) {
    return null;
  }

  const found =
    inspecting === null
      ? undefined
      : passes.find((each) => each.address === inspecting.address && each.tick === inspecting.tick);

  return found ?? passes[0];
}

/** The commands this pass puts in force, against the note before it on its channel. */
export function definingAt(
  pass: WalkNote,
  notes: readonly WalkNote[],
  inForce: (note: WalkNote) => readonly Command[],
): ReadonlySet<Command> {
  const before = notePreceding(notes, pass);
  return definedAt(inForce(pass), before === null ? [] : inForce(before));
}

/** What this pass puts in force, by palette entry: the palette opens these rather than adding them twice. */
export function definedEntries(
  pass: WalkNote,
  notes: readonly WalkNote[],
  inForce: (note: WalkNote) => readonly Command[],
): ReadonlyMap<string, Command> {
  const defined = new Map<string, Command>();
  for (const command of definingAt(pass, notes, inForce)) {
    const entry = glyphOf(command);
    if (entry !== null) {
      defined.set(entry.key, command);
    }
  }

  return defined;
}
