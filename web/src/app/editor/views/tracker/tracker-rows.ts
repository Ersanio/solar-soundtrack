/** The tracker's rows: one pass of the song cut into patterns of rows, and what each channel does on each row. */

import { VCMD } from '@amk/core/hardcoded-tables';
import type { WalkNote } from '@amk/spc/song-walk';
import { type Command, isFade } from '@amk/tokens';
import { NOTE_NAMES } from '@amk/tokens/commands/units';
import type { TimelineCommand } from '../../../state/command-timeline';
import { definedAt } from '../../../state/commands-in-force';
import { CHANNELS } from '../../../state/transport-view';
import { type PlaceContext, keyOf, placeOf } from '../piano-roll/percussion';

/** The most commands a cell draws before the rest go behind a `+n`. */
export const MAX_SLOTS = 4;

/** A quarter note and a whole one, which the row tints count. */
const BEAT_TICKS = 48;
const BAR_TICKS = 192;

export interface Pattern {
  index: number;
  /** The song tick its first row starts on. */
  start: number;
  /** The next pattern's start; the last row is cut short there. */
  end: number;
  rows: number;
  /** Its first row's number counted across the whole song. */
  first: number;
}

export interface PatternGrid {
  rowTicks: number;
  patterns: readonly Pattern[];
  /** Where the song's one pass ends; a row from here on is past it. */
  ticks: number;
  /** The pattern the loop point opens, or `null` for a song that does not loop. */
  loopPattern: number | null;
}

/**
 * The song as patterns of `patternRows` rows.
 *
 * The loop point always opens a pattern, so the one before it may be short, and
 * the last pattern is always whole however little of it the song fills: there is
 * a row past the end to type into, and an empty song is one empty pattern.
 */
export function patternsOf(
  ticks: number,
  loopTick: number | null,
  rowTicks: number,
  patternRows: number,
): PatternGrid {
  const span = rowTicks * patternRows;
  const patterns: Pattern[] = [];
  let first = 0;
  const push = (start: number, end: number): void => {
    const rows = Math.ceil((end - start) / rowTicks);
    patterns.push({ index: patterns.length, start, end, rows, first });
    first += rows;
  };

  const loop = loopTick !== null && loopTick > 0 && loopTick < ticks ? loopTick : null;
  let start = 0;
  if (loop !== null) {
    for (; start < loop; start += span) {
      push(start, Math.min(start + span, loop));
    }

    start = loop;
  }

  for (; start + span <= ticks; start += span) {
    push(start, start + span);
  }

  push(start, start + span);

  let loopPattern: number | null = null;
  if (loopTick !== null && loopTick < ticks) {
    loopPattern = loop === null ? 0 : patterns.findIndex((pattern) => pattern.start === loop);
  }

  return { rowTicks, patterns, ticks, loopPattern };
}

export interface RowPlace {
  pattern: number;
  row: number;
}

/** The row a tick falls in, held to the grid at either end. */
export function rowAt(grid: PatternGrid, tick: number): RowPlace {
  const { patterns } = grid;
  let low = 0;
  let high = patterns.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (patterns[middle].start <= tick) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }

  const pattern = patterns[low];
  const row = Math.floor((tick - pattern.start) / grid.rowTicks);
  return { pattern: low, row: Math.max(0, Math.min(pattern.rows - 1, row)) };
}

/** The tick a row starts on. */
export function rowTick(grid: PatternGrid, place: RowPlace): number {
  return grid.patterns[place.pattern].start + place.row * grid.rowTicks;
}

/** The tick a row ends on: a row's length on, or its pattern's end where that comes first. */
export function rowEnd(grid: PatternGrid, place: RowPlace): number {
  const pattern = grid.patterns[place.pattern];
  return Math.min(pattern.start + (place.row + 1) * grid.rowTicks, pattern.end);
}

/** The row `steps` rows on from `place`, across pattern edges, held to the grid. */
export function stepRow(grid: PatternGrid, place: RowPlace, steps: number): RowPlace {
  const { patterns } = grid;
  const last = patterns[patterns.length - 1];
  const total = last.first + last.rows;
  const at = Math.max(0, Math.min(total - 1, patterns[place.pattern].first + place.row + steps));
  let pattern = patterns[0];
  for (const each of patterns) {
    if (each.first <= at) {
      pattern = each;
    }
  }

  return { pattern: pattern.index, row: at - pattern.first };
}

/** The walk's notes, one list per channel, each in tick order. */
export function notesByChannel(notes: readonly WalkNote[]): WalkNote[][] {
  const out: WalkNote[][] = Array.from({ length: CHANNELS }, () => []);
  for (const note of notes) {
    out[note.channel]?.push(note);
  }

  return out;
}

/** A command, and the tick it takes effect on. */
export interface CellEffect {
  tick: number;
  command: Command;
}

/**
 * Every command that takes effect, by channel, in the order a cell lists them.
 *
 * The command timeline holds what the driver reads at a tick of its own. `q`,
 * `h` and the drum `@21`-`@29` emit no byte to time and fold into the note after
 * them, so those come from the notes: what is defined at a note
 * (`definedAt`) and not already timed is placed on the note's own tick, which
 * is where the roll draws them as chips too.
 */
export function effectsOf(
  notes: readonly (readonly WalkNote[])[],
  timeline: readonly TimelineCommand[],
  inForce: (note: WalkNote) => readonly Command[],
): CellEffect[][] {
  const out: CellEffect[][] = Array.from({ length: CHANNELS }, () => []);
  const timed = new Set<Command>();
  for (const entry of timeline) {
    timed.add(entry.command);
    out[entry.channel]?.push({ tick: entry.tick, command: entry.command });
  }

  notes.forEach((list, channel) => {
    let before: readonly Command[] = [];
    for (const note of list) {
      const acting = inForce(note);
      for (const command of definedAt(acting, before)) {
        if (!timed.has(command)) {
          out[channel].push({ tick: note.tick, command });
        }
      }

      before = acting;
    }
  });

  for (const list of out) {
    list.sort((a, b) => a.tick - b.tick || a.command.span.start - b.command.span.start);
  }

  return out;
}

/**
 * How many command slots each channel's cells get: its busiest row over the
 * whole song, from 1 to {@link MAX_SLOTS}. Over the whole song so that turning
 * to another pattern never re-lays the columns.
 */
export function effectSlots(
  effects: readonly (readonly CellEffect[])[],
  grid: PatternGrid,
): number[] {
  return effects.map((list) => {
    let busiest = 0;
    let row = -1;
    let inRow: CellEffect[] = [];
    const settle = (): void => {
      busiest = Math.max(busiest, splitRow(inRow).rest.length);
    };

    for (const effect of list) {
      const place = rowAt(grid, effect.tick);
      const at = grid.patterns[place.pattern].first + place.row;
      if (at !== row) {
        settle();
        row = at;
        inRow = [];
      }

      inRow.push(effect);
    }

    settle();
    return Math.max(1, Math.min(MAX_SLOTS, busiest));
  });
}

/** The two commands a cell gives a column of its own, as Furnace's instrument and volume columns. */
export type CellColumn = 'instrument' | 'volume';

/** An `@` or `$DA`; a `v` or `$E7` that sets the volume outright, not a fade to it. */
export function columnOf(command: Command): CellColumn | null {
  if (command.kind === '@' || command.vcmd === VCMD.Instrument) {
    return 'instrument';
  }

  if (command.vcmd === VCMD.Volume) {
    return 'volume';
  }

  return command.kind.toLowerCase() === 'v' && !isFade('v', command.args.length, command.target)
    ? 'volume'
    : null;
}

export interface SplitRow {
  instrument: CellEffect | null;
  volume: CellEffect | null;
  /** Everything else, in order: the cell's command slots. */
  rest: CellEffect[];
}

/**
 * One row's commands shared out between the columns and the slots. The last of
 * each kind takes its column, being what is in force after the row; an earlier
 * one on the same row stays a slot, so nothing written is hidden.
 */
export function splitRow(effects: readonly CellEffect[]): SplitRow {
  const last: Record<CellColumn, CellEffect | null> = { instrument: null, volume: null };
  for (const effect of effects) {
    const column = columnOf(effect.command);
    if (column !== null) {
      last[column] = effect;
    }
  }

  return {
    instrument: last.instrument,
    volume: last.volume,
    rest: effects.filter((effect) => effect !== last.instrument && effect !== last.volume),
  };
}

/** A column's value as Furnace writes it: two hex digits of the first argument. */
export function hexValue(command: Command): string {
  const value = command.args[0]?.value;
  return value === undefined ? '??' : value.toString(16).toUpperCase().padStart(2, '0');
}

export interface CellNote {
  note: WalkNote;
  /** `C-4`, `C#4`, or `@21` for a drum. */
  name: string;
  /** It starts after the row's own tick. */
  offset: boolean;
}

export interface TrackerCell {
  /** The first note starting in the row. */
  note: CellNote | null;
  /** How many more notes start in the row. */
  crowded: number;
  /** A note ends here into silence. */
  off: boolean;
  /** A note sounds over some of the row. */
  sustain: boolean;
  /** The note a click inspects: the one starting here, else the one sounding. */
  heard: WalkNote | null;
  instrument: CellEffect | null;
  volume: CellEffect | null;
  /** The rest of the row's commands, which go in the slots. */
  effects: readonly CellEffect[];
}

export interface TrackerRow {
  row: number;
  tick: number;
  ticks: number;
  beat: boolean;
  bar: boolean;
  /** At or past the end of the song's one pass. */
  past: boolean;
  cells: readonly TrackerCell[];
}

export interface RowsRequest {
  grid: PatternGrid;
  pattern: number;
  notes: readonly (readonly WalkNote[])[];
  effects: readonly (readonly CellEffect[])[];
  context: PlaceContext;
}

/** One pattern's rows, every channel's cell on each. */
export function rowsOf(request: RowsRequest): TrackerRow[] {
  const { grid, notes, effects, context } = request;
  const pattern = grid.patterns[request.pattern];
  const { rowTicks } = grid;
  const rowOf = (tick: number): number => Math.floor((tick - pattern.start) / rowTicks);

  const columns = Array.from({ length: CHANNELS }, (_, channel) =>
    channelCells(pattern, rowOf, notes[channel] ?? [], effects[channel] ?? [], grid.ticks),
  );

  const rows: TrackerRow[] = [];
  for (let row = 0; row < pattern.rows; row++) {
    const tick = pattern.start + row * rowTicks;
    const local = row * rowTicks;
    rows.push({
      row,
      tick,
      ticks: Math.min(tick + rowTicks, pattern.end) - tick,
      beat: rowTicks < BEAT_TICKS && local % BEAT_TICKS === 0,
      bar: local % BAR_TICKS === 0,
      past: tick >= grid.ticks,
      cells: columns.map((cells) => {
        const cell = cells[row];
        const first = cell.starts[0];
        const split = splitRow(cell.effects);
        return {
          note: first
            ? { note: first, name: trackerNoteName(first, context), offset: first.tick !== tick }
            : null,
          crowded: Math.max(0, cell.starts.length - 1),
          off: cell.off,
          sustain: cell.sustain,
          heard: first ?? cell.heard,
          instrument: split.instrument,
          volume: split.volume,
          effects: split.rest,
        };
      }),
    });
  }

  return rows;
}

interface Gathered {
  starts: WalkNote[];
  off: boolean;
  sustain: boolean;
  heard: WalkNote | null;
  effects: CellEffect[];
}

function channelCells(
  pattern: Pattern,
  rowOf: (tick: number) => number,
  notes: readonly WalkNote[],
  effects: readonly CellEffect[],
  songTicks: number,
): Gathered[] {
  const cells: Gathered[] = Array.from({ length: pattern.rows }, () => ({
    starts: [],
    off: false,
    sustain: false,
    heard: null,
    effects: [],
  }));
  const last = pattern.rows - 1;

  // A channel plays one note at a time, so the one note that can reach in from
  // before the pattern is the last to start ahead of it.
  for (let at = Math.max(0, firstFrom(notes, pattern.start) - 1); at < notes.length; at++) {
    const note = notes[at];
    if (note.tick >= pattern.end) {
      break;
    }

    const end = note.tick + note.ticks;
    if (end <= pattern.start) {
      continue;
    }

    const from = Math.max(0, rowOf(Math.max(note.tick, pattern.start)));
    const to = Math.min(last, rowOf(Math.min(end, pattern.end) - 1));
    for (let row = from; row <= to; row++) {
      cells[row].sustain = true;
      cells[row].heard ??= note;
    }

    if (note.tick >= pattern.start) {
      cells[rowOf(note.tick)].starts.push(note);
    }

    // Ending into silence, which is a rest in the text: the end of the song is
    // not one, and neither is a note that runs straight into the next.
    const next = notes[at + 1];
    if (end < pattern.end && end < songTicks && (next === undefined || next.tick > end)) {
      cells[rowOf(end)].off = true;
    }
  }

  for (let at = firstFrom(effects, pattern.start); at < effects.length; at++) {
    const effect = effects[at];
    if (effect.tick >= pattern.end) {
      break;
    }

    cells[rowOf(effect.tick)].effects.push(effect);
  }

  return cells;
}

/** The first entry at or after `tick` in a tick-ordered list. */
function firstFrom(list: readonly { tick: number }[], tick: number): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle].tick < tick) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}

/**
 * A note as a tracker names it: `C-4`, `C#4`, in the MML octave of the pitch it
 * was written at (`keyOf`), or the instrument for a drum and anything else with
 * no key, as the roll's own heading names it.
 */
export function trackerNoteName(note: WalkNote, context: PlaceContext): string {
  const key = placeOf(note, context) === 'key' ? keyOf(note, context) : null;
  if (key === null) {
    return `@${note.state.instrument ?? 0}`;
  }

  const name = NOTE_NAMES[((key % 12) + 12) % 12];
  return `${name[0].toUpperCase()}${name.length > 1 ? '#' : '-'}${Math.floor(key / 12) + 1}`;
}

/** The two bytes whose glyph is chosen by the byte after them, which the text keeps too. */
const SUBCOMMANDS = new Set<number>([VCMD.Toggles, VCMD.Settings]);

/**
 * A command's head as it is written — `t`, `v`, `@`, `$ED`, or the replacement's
 * own name where one wrote it — with the sub-command byte after `$F4` and `$FA`.
 */
export function commandText(source: string, command: Command): string {
  const head = source.slice(command.head.start, command.head.end);
  const first = command.args[0];
  if (
    command.vcmd !== undefined &&
    SUBCOMMANDS.has(command.vcmd) &&
    first !== undefined &&
    command.headReplacement === undefined &&
    first.replacement === undefined
  ) {
    return `${head} ${source.slice(first.span.start, first.span.end)}`;
  }

  return head;
}
