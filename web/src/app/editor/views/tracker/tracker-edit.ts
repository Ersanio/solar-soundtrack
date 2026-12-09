/** A key pressed in the tracker, as one of the roll's gestures on the cursor channel's strip, planned by the roll's own planner. */

import type { Edit } from '@amk/tokens/edits';
import { isDrum } from '../piano-roll/percussion';
import type { Refusal } from '../piano-roll/refusal';
import {
  type EditContext,
  type Gesture,
  frameAt,
  isEdits,
  planFrames,
} from '../piano-roll/roll-edit';
import { notesInRange } from '../piano-roll/roll-selection';
import type { Strip, StripItem } from '../piano-roll/roll-strip';
import { planGroupEdits } from '../piano-roll/roll-write/plan-edits';

/** What a key asks of the row the cursor is on. */
export type TrackerKey =
  /**
   * A note typed, as the byte it is written as, and the instrument to write in
   * front of it: a drum's `@21`-`@29` is the note itself, any other is an `@`
   * the notes after it keep. `null` writes none.
   */
  | { kind: 'note'; written: number; instrument?: number | null }
  /** `OFF`: the note sounding stops here. */
  | { kind: 'off' }
  /** Delete: the row's note or note-off is taken away. */
  | { kind: 'clear' }
  /** The row's note moved by semitones. */
  | { kind: 'transpose'; keys: number };

export interface TrackerEditRequest {
  strip: Strip;
  /** Everything `planEdits` reads but the strip and the frame, which are found here. */
  context: Omit<EditContext, 'strip' | 'frame'>;
  /** The cursor's row, as song ticks: `[tick, end)`. */
  tick: number;
  end: number;
  key: TrackerKey;
}

/** What a key asks of the notes in a selected range of rows, as the roll's selection keys ask it of its notes. */
export type RangeOp =
  | { kind: 'delete' }
  | { kind: 'transpose'; keys: number }
  | { kind: 'quantize'; snap: number }
  | { kind: 'legato' }
  | { kind: 'glue' }
  /** A copy of the notes, this many ticks later. */
  | { kind: 'duplicate'; ticks: number };

export interface RangeEditRequest {
  strip: Strip;
  context: Omit<EditContext, 'strip' | 'frame'>;
  /** The rows, as song ticks: `[from, end)`. */
  from: number;
  end: number;
  op: RangeOp;
}

/**
 * The edits a key on a range makes: the roll's gesture over every note with a
 * pass starting in the rows, planned as its `run` plans one, so a delete or a
 * transpose may span a loop's brackets and a gesture that moves a tick is
 * refused in the roll's own words where it would.
 */
export function rangeEdit(request: RangeEditRequest): Edit[] | Refusal | null {
  const { strip, from, end, op } = request;
  const items = [...notesInRange(strip, from, end - 1)];
  if (items.length === 0) {
    return null;
  }

  const gesture: Gesture =
    op.kind === 'transpose'
      ? { kind: 'move', items, deltaTicks: 0, deltaKeys: op.keys, copy: false }
      : op.kind === 'duplicate'
        ? { kind: 'move', items, deltaTicks: op.ticks, deltaKeys: 0, copy: true }
        : op.kind === 'quantize'
          ? { kind: 'quantize', items, snap: op.snap }
          : { kind: op.kind, items };
  return commit(request, gesture, strip.items[items[0]].frame);
}

/** The tracker writes over what is there, as a tracker does. */
const MODE = 'overwrite';

/** One pass of a strip item: where it sounds in the song, and the item. */
interface Sounding {
  index: number;
  item: StripItem;
  tick: number;
}

/**
 * The edits a key makes, the reason it cannot, or `null` where it changes
 * nothing.
 *
 * Every tick here is a song tick until it meets the strip, whose items are
 * frame-local: an item's instances are where it sounds, so a key in any pass of
 * a loop edits the one body every pass plays.
 */
export function trackerEdit(request: TrackerEditRequest): Edit[] | Refusal | null {
  const { strip, tick, end, key } = request;
  const notes = soundings(strip);
  const starting = notes.find((each) => each.tick >= tick && each.tick < end) ?? null;
  const sounding =
    notes.find((each) => each.tick < tick && tick < each.tick + each.item.ticks) ?? null;

  switch (key.kind) {
    case 'note':
      return typeNote(request, notes, starting, key.written, key.instrument ?? null);

    case 'off':
      if (starting) {
        return commit(request, { kind: 'delete', items: [starting.index] }, starting.item.frame);
      }

      return sounding
        ? commit(
            request,
            {
              kind: 'stretch',
              items: [sounding.index],
              edge: 'end',
              deltaTicks: tick - sounding.tick - sounding.item.ticks,
            },
            sounding.item.frame,
          )
        : null;

    case 'clear':
      return clear(request, notes, starting);

    case 'transpose': {
      const target = starting ?? sounding;
      if (target?.item.drum !== null) {
        return null;
      }

      return commit(
        request,
        { kind: 'move', items: [target.index], deltaTicks: 0, deltaKeys: key.keys, copy: false },
        target.item.frame,
      );
    }
  }
}

/** Every note of the strip at every tick it sounds, in tick order. */
function soundings(strip: Strip): Sounding[] {
  const out: Sounding[] = [];
  strip.items.forEach((item, index) => {
    if (item.kind === 'note') {
      for (const instance of item.instances) {
        out.push({ index, item, tick: instance.tick });
      }
    }
  });

  return out.sort((a, b) => a.tick - b.tick);
}

/**
 * A note typed on the row.
 *
 * Over a note starting there, it takes that note's pitch and keeps its length
 * and the commands written before it; a drum has no pitch to move, and a note
 * changing instrument needs its `@` written, so both are written over instead. Anywhere else the new note lasts until the next thing
 * the channel does — the next note, the note-off of the one it cuts short, a
 * loop pass, the loop point — or one row past the end of the song.
 */
function typeNote(
  request: TrackerEditRequest,
  notes: readonly Sounding[],
  starting: Sounding | null,
  written: number,
  instrument: number | null,
): Edit[] | Refusal | null {
  const { strip, tick } = request;
  const drum = instrument !== null && isDrum(instrument) ? instrument : null;
  const prefix = instrument !== null && drum === null ? instrument : null;
  if (starting?.item.drum === null && instrument === null) {
    const keys = written - starting.item.written;
    return keys === 0
      ? null
      : commit(
          request,
          { kind: 'move', items: [starting.index], deltaTicks: 0, deltaKeys: keys, copy: false },
          starting.item.frame,
        );
  }

  const at = starting?.tick ?? tick;
  const { frame, base } = frameAt(strip, at);
  const length = starting ? starting.item.ticks : spawnLength(request, notes, frame, base, at);
  const spawn = (ticks: number): Gesture => ({
    kind: 'spawn',
    startTick: at - base,
    ticks,
    written,
    drum,
    ...(prefix === null ? {} : { instrument: prefix }),
  });

  // A long note can run into something the planner will not write over — a
  // command, a loop's bracket. One row is the least a typed note can be.
  const first = commit(request, spawn(length), frame);
  const row = request.end - at;
  return first !== null && !isEdits(first) && row > 0 && row < length
    ? commit(request, spawn(row), frame)
    : first;
}

/** How long a note typed at `at` lasts, in ticks. */
function spawnLength(
  request: TrackerEditRequest,
  notes: readonly Sounding[],
  frameIndex: number,
  base: number,
  at: number,
): number {
  const { strip, context } = request;
  const frame = strip.frames[frameIndex];
  let stop = frame.body < 0 ? context.playableTicks : base + frame.ticks;

  for (const each of notes) {
    if (each.tick > at) {
      stop = Math.min(stop, each.tick);
      break;
    }

    if (each.tick + each.item.ticks > at) {
      stop = Math.min(stop, each.tick + each.item.ticks);
    }
  }

  for (const other of strip.frames) {
    for (const run of other.runs) {
      if (run.channel !== strip.channel) {
        continue;
      }

      for (const pass of run.passes) {
        if (pass.tick > at) {
          stop = Math.min(stop, pass.tick);
        }
      }
    }
  }

  if (frame.body < 0 && context.introTicks !== null && context.introTicks > at) {
    stop = Math.min(stop, context.introTicks);
  }

  return stop > at ? stop - at : Math.max(1, request.end - request.tick);
}

/**
 * The row's note or note-off taken away.
 *
 * A note the one before it ran straight into is cleared by letting that one
 * ring on over it, as clearing a tracker's note does; overwrite carves the
 * cleared note away. A note-off is cleared by letting its note ring on to the
 * next thing the channel does.
 */
function clear(
  request: TrackerEditRequest,
  notes: readonly Sounding[],
  starting: Sounding | null,
): Edit[] | Refusal | null {
  const { strip, tick, end } = request;
  if (starting) {
    const before = previousInFrame(strip, starting.index);
    const joined = before !== null && before.startTick + before.ticks === starting.item.startTick;
    return joined
      ? commit(
          request,
          {
            kind: 'stretch',
            items: [strip.items.indexOf(before)],
            edge: 'end',
            deltaTicks: starting.item.ticks,
          },
          before.frame,
        )
      : commit(request, { kind: 'delete', items: [starting.index] }, starting.item.frame);
  }

  const ended = notes.find((each) => {
    const stop = each.tick + each.item.ticks;
    return stop >= tick && stop < end;
  });
  if (!ended) {
    return null;
  }

  const stop = ended.tick + ended.item.ticks;
  const next = notes.find((each) => each.tick > stop);
  const frame = strip.frames[ended.item.frame];
  const base = ended.tick - ended.item.startTick;
  const limit = frame.body < 0 ? request.context.playableTicks : base + frame.ticks;
  const to = Math.min(next?.tick ?? limit, limit);
  return to > stop
    ? commit(
        request,
        { kind: 'stretch', items: [ended.index], edge: 'end', deltaTicks: to - stop },
        ended.item.frame,
      )
    : null;
}

/** The note before `index` in the same frame, with only rests between them. */
function previousInFrame(strip: Strip, index: number): StripItem | null {
  const frame = strip.items[index].frame;
  for (let at = index - 1; at >= strip.frames[frame].from; at--) {
    const item = strip.items[at];
    if (item.frame !== frame || item.kind === 'construct') {
      return null;
    }

    if (item.kind === 'note') {
      return item;
    }
  }

  return null;
}

/** A gesture planned in overwrite mode and written out. */
function commit(
  request: Pick<TrackerEditRequest, 'strip' | 'context'>,
  gesture: Gesture,
  held: number,
): Edit[] | Refusal | null {
  const parts = planFrames(request.strip, gesture, MODE, held);
  if (parts.length === 0) {
    return null;
  }

  const outcome = planGroupEdits(
    { ...request.context, strip: request.strip, frame: parts[0].frame },
    parts,
  );
  return isEdits(outcome) && outcome.length === 0 ? null : outcome;
}
