/** The tracker's loops: every pass a channel plays of a body, joined back to the construct that wrote it, and what the pattern matrix names. */

import type { CommandAddress, NoteAddress, Span } from '@amk/core/types';
import type { LoopRun, WalkNote } from '@amk/spc/song-walk';
import {
  type LoopConstruct,
  type LoopReading,
  type LoopSpan,
  loopAt,
  loopsAt,
} from '@amk/tokens/commands/loops';
import { CHANNELS } from '../../../state/transport-view';
import type { PatternGrid } from './tracker-rows';

/** A `[ ]` played where it is written, a `(n)m` or `*` recalling one, or a `[[ ]]`. */
export type LoopKind = 'declaration' | 'recall' | 'sub';

export interface LoopPass {
  tick: number;
  ticks: number;
  /** 0 for the first pass. */
  pass: number;
  count: number;
  /** How many other passes this one plays inside. */
  depth: number;
  kind: LoopKind;
  /** `(1)`, `[ ]`, `[[ ]]` or `*`. */
  tag: string;
  /** The construct's text, for the loop inspector; `null` where the text could not be found. */
  text: Span | null;
  /** The body's text between its brackets. */
  body: Span | null;
  /** The body's first note or command, which a press puts the caret on. */
  caret: Span | null;
}

export interface LoopSources {
  loops: readonly LoopRun[];
  reading: LoopReading;
  noteMap: readonly NoteAddress[];
  commandMap: readonly CommandAddress[];
  /** Where the song's one pass ends; a pass past it is not drawn. */
  ticks: number;
}

/**
 * Every channel's passes, in tick order.
 *
 * The join `roll-strip.ts:discoverLoops` makes, read for its names: a run whose
 * call the command map names is a `(n)m`, a `*` or a `[[ ]]`'s close, and one
 * it cannot name is a `[ ]` playing where it is written, whose brackets are the
 * ones round the body's first byte. A body is never unrolled: every pass is the
 * same text.
 */
export function loopPasses(sources: LoopSources): LoopPass[][] {
  const { reading, ticks } = sources;
  const mapped = new Map(sources.commandMap.map((entry) => [entry.address, entry]));
  const entries = [...sources.noteMap, ...sources.commandMap].sort((a, b) => a.address - b.address);
  const firsts = new Map<string, Span | null>();
  const firstOf = (body: { start: number; end: number }): Span | null => {
    const key = `${body.start}:${body.end}`;
    if (!firsts.has(key)) {
      const entry = entries.find((each) => each.address >= body.start && each.address < body.end);
      firsts.set(key, entry ? entry.span : null);
    }

    return firsts.get(key) ?? null;
  };

  // In text order, since a body's first byte can be a call to a loop inside
  // it, which no map names, and the caret belongs on the first thing written.
  const written = [...sources.noteMap, ...sources.commandMap]
    .map((entry) => entry.span)
    .sort((a, b) => a.start - b.start);
  const firstWithin = (from: number, to: number): Span | null => {
    let low = 0;
    let high = written.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (written[middle].start < from) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    return low < written.length && written[low].start < to ? written[low] : null;
  };

  const out: LoopPass[][] = Array.from({ length: CHANNELS }, () => []);
  for (const run of sources.loops) {
    const first = firstOf(run.body);
    const call = mapped.get(run.from);
    const declared = declarationOf(reading, run.kind, call?.span.start ?? null, first);
    const caret = declared ? (firstWithin(declared.bodyFrom, declared.bodyTo) ?? first) : first;
    const recall = run.kind === 'call' && call ? loopAt(reading, call.span.start) : null;
    const construct: LoopConstruct | null = recall ?? declared;
    const kind: LoopKind =
      run.kind === 'sub' ? 'sub' : call && recall && !isSpan(recall) ? 'recall' : 'declaration';
    const line = call?.span.line ?? caret?.line ?? 1;

    run.passes.forEach((pass, index) => {
      if (pass.tick >= ticks || pass.ticks <= 0) {
        return;
      }

      out[run.channel]?.push({
        tick: pass.tick,
        ticks: Math.min(pass.ticks, ticks - pass.tick),
        pass: index,
        count: run.count,
        depth: 0,
        kind,
        tag: tagOf(construct, kind),
        text: construct ? { start: construct.from, end: construct.to, line } : null,
        body: declared ? { start: declared.bodyFrom, end: declared.bodyTo, line } : null,
        caret,
      });
    });
  }

  for (const passes of out) {
    for (const pass of passes) {
      pass.depth = passes.filter((other) => other !== pass && holds(other, pass)).length;
    }

    passes.sort((a, b) => a.tick - b.tick || a.depth - b.depth);
  }

  return out;
}

/** Whether `outer` plays `inner` inside it: a `[ ]` round a `[[ ]]` of the same length holds it. */
function holds(outer: LoopPass, inner: LoopPass): boolean {
  const within = outer.tick <= inner.tick && inner.tick + inner.ticks <= outer.tick + outer.ticks;
  return within && (outer.ticks > inner.ticks || (outer.kind !== 'sub' && inner.kind === 'sub'));
}

function isSpan(construct: LoopConstruct): construct is LoopSpan {
  return 'bodyFrom' in construct;
}

/**
 * The `[ ]` or `[[ ]]` a run plays: for a `[[ ]]` the one its mapped `]]` closes,
 * else the narrowest whose body holds the body's first mapped byte.
 */
function declarationOf(
  reading: LoopReading,
  kind: LoopRun['kind'],
  call: number | null,
  first: Span | null,
): LoopSpan | null {
  const closing = kind === 'sub' && call !== null ? loopAt(reading, call) : null;
  if (closing !== null && isSpan(closing) && closing.kind === 'sub') {
    return closing;
  }

  return first === null ? null : declarationAt(reading, first.start, kind);
}

/** The narrowest `[ ]` (or `[[ ]]`) whose body holds the offset. */
function declarationAt(
  reading: LoopReading,
  offset: number,
  kind: LoopRun['kind'],
): LoopSpan | null {
  for (const construct of loopsAt(reading, offset)) {
    if (
      isSpan(construct) &&
      construct.kind === kind &&
      construct.bodyFrom <= offset &&
      offset < construct.bodyTo
    ) {
      return construct;
    }
  }

  return null;
}

function tagOf(construct: LoopConstruct | null, kind: LoopKind): string {
  if (kind === 'sub') {
    return '[[ ]]';
  }

  if (construct?.label !== null && construct?.label !== undefined) {
    return `(${construct.label})`;
  }

  return kind === 'recall' ? '*' : '[ ]';
}

/**
 * The tag as a lane has room for it, the opening bracket alone: `(1)[` is the
 * loop where it is written and `(1)` a call to it.
 */
export function shortTag(pass: LoopPass): string {
  switch (pass.kind) {
    case 'sub':
      return '[[';
    case 'recall':
      return pass.tag;
    case 'declaration':
      return pass.tag === '[ ]' ? '[' : `${pass.tag}[`;
  }
}

/** How many bracket lanes a channel's gutter takes: its deepest nesting over the whole song. */
export function laneCounts(passes: readonly (readonly LoopPass[])[]): number[] {
  return passes.map((list) => list.reduce((most, pass) => Math.max(most, pass.depth + 1), 0));
}

/** One lane of one row of a channel's gutter. */
export interface GutterMark {
  pass: LoopPass;
  /** The row the pass starts on, which carries its tag. */
  top: boolean;
  /** The row it ends on. */
  bottom: boolean;
}

export interface GutterRow {
  lanes: readonly (GutterMark | null)[];
  /** Inside a repeat pass, where an edit lands on every pass of the body. */
  ghost: boolean;
}

/** A channel's gutter down one pattern, `lanes` wide. */
export function gutterOf(
  grid: PatternGrid,
  pattern: number,
  passes: readonly LoopPass[],
  lanes: number,
): GutterRow[] {
  const { start, end, rows } = grid.patterns[pattern];
  const rowOf = (tick: number): number => Math.floor((tick - start) / grid.rowTicks);
  const out: { lanes: (GutterMark | null)[]; ghost: boolean }[] = Array.from(
    { length: rows },
    () => ({
      lanes: Array.from<GutterMark | null>({ length: lanes }).fill(null),
      ghost: false,
    }),
  );

  for (const pass of passes) {
    const stop = pass.tick + pass.ticks;
    if (stop <= start || pass.tick >= end) {
      continue;
    }

    const from = Math.max(0, rowOf(Math.max(pass.tick, start)));
    const to = Math.min(rows - 1, rowOf(Math.min(stop, end) - 1));
    const lane = Math.min(pass.depth, lanes - 1);
    for (let row = from; row <= to; row++) {
      out[row].lanes[lane] = {
        pass,
        top: row === rowOf(pass.tick),
        bottom: row === rowOf(stop - 1),
      };
      if (pass.pass > 0) {
        out[row].ghost = true;
      }
    }
  }

  return out;
}

/** One channel's cell in the pattern matrix. */
export interface MatrixCell {
  /** The outermost loop playing at the pattern's start, or the first to start inside it. */
  loop: LoopPass | null;
  /** The channel starts a note somewhere in the pattern. */
  notes: boolean;
}

/** The matrix: one row per pattern, one cell per channel. */
export function matrixOf(
  grid: PatternGrid,
  passes: readonly (readonly LoopPass[])[],
  notes: readonly (readonly WalkNote[])[],
): MatrixCell[][] {
  return grid.patterns.map(({ start, end }) =>
    Array.from({ length: CHANNELS }, (_, channel) => {
      const outer = (passes[channel] ?? []).filter((pass) => pass.depth === 0);
      const loop =
        outer.find((pass) => pass.tick <= start && start < pass.tick + pass.ticks) ??
        outer.find((pass) => pass.tick >= start && pass.tick < end) ??
        null;
      return { loop, notes: strikes(notes[channel] ?? [], start, end) };
    }),
  );
}

/** Whether a tick-ordered list has a note starting in `[start, end)`. */
function strikes(notes: readonly WalkNote[], start: number, end: number): boolean {
  let low = 0;
  let high = notes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (notes[middle].tick < start) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low < notes.length && notes[low].tick < end;
}
