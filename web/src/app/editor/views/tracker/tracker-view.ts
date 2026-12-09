/** The tracker as view models — the grid's columns and rows and the pattern matrix — with every class and tooltip resolved, so no template calls a method per row. */

import type { WalkNote } from '@amk/spc/song-walk';
import type { Command } from '@amk/tokens';
import type { CommandGlyph } from '../../command-palette/command-icon';
import { glyphOf } from '../../command-palette/glyph-of';
import type { ChannelState } from '../../../state/transport-view';
import { CHANNELS } from '../../../state/transport-view';
import {
  CHANNEL_BG,
  CHANNEL_QUIET,
  CHANNEL_SCOPE,
  CHANNEL_TEXT,
} from '../../../util/channel-palette';
import type { GutterRow, LoopKind, LoopPass, MatrixCell } from './tracker-loops';
import {
  type CellEffect,
  type PatternGrid,
  type TakeCell,
  type TrackerRow,
  commandText,
} from './tracker-rows';

/**
 * A row's height in pixels, which the row-number gutter's seek reads a row back
 * off: the pattern font's 13px and two, as Furnace sets a row at its line height
 * and two (`patLineHeight`).
 */
export const ROW_HEIGHT = 15;

/** The sticky headers' height, over the grid's first row and the pattern list's. */
export const HEADER_HEIGHT = 18;

/** One bracket lane, in pixels. */
const LANE_WIDTH = 6;

/** The longest command text a slot is sized for; longer is cut, its tooltip whole. */
const MAX_TEXT = 6;

export interface ColumnView {
  channel: number;
  label: string;
  chip: string;
  title: string;
  /** The cell's width, as CSS. */
  width: string;
  /** The bracket lanes' width in pixels, and whether the tag column beside them is drawn. */
  gutter: number;
  tagged: boolean;
  /** One command slot's width, as CSS: two characters for a glyph, the longest text in text mode. */
  slot: string;
}

export interface ColumnSources {
  slots: readonly number[];
  lanes: readonly number[];
  /** The longest command text each channel writes, in characters. */
  chars: readonly number[];
  asText: boolean;
  used: readonly boolean[];
  mixer: readonly ChannelState[];
  silenced: number;
  cursor: number;
}

export function columnViews(sources: ColumnSources): ColumnView[] {
  const soloed = sources.mixer.find((state) => state.soloed)?.index ?? null;
  return Array.from({ length: CHANNELS }, (_, channel) => {
    const slots = sources.slots[channel] ?? 1;
    const lanes = sources.lanes[channel] ?? 0;
    const chars = Math.max(2, Math.min(MAX_TEXT, sources.chars[channel] ?? 0));
    const used = sources.used[channel] === true;
    const quiet = (sources.silenced & (1 << channel)) !== 0;
    const gutter = lanes * LANE_WIDTH;
    const tagged = lanes > 0;
    // Furnace's fields — note 3, then the slots — half
    // a character apart, half a character in from each side, and the tag
    // beside the brackets. The pixels are the brackets and the border.
    const slot = sources.asText ? chars : 2;
    const ch = 0.5 + (tagged ? 4.5 : 0) + 3 + slots * (slot + 0.5) + 0.5;
    const look = used
      ? `${CHANNEL_BG[channel]} ${CHANNEL_SCOPE[channel]} text-(--on-ch)`
      : 'border-edge text-ink-muted border border-dashed';
    const ring =
      channel === sources.cursor
        ? ' ring-accent ring-2 ring-inset'
        : channel === soloed
          ? ' ring-ink ring-1 ring-inset'
          : '';
    return {
      channel,
      label: `#${channel}`,
      chip: `${look}${ring}${quiet ? ` ${CHANNEL_QUIET}` : ''}`,
      title: channelTitle(channel, used, quiet, channel === soloed),
      width: `calc(${gutter + 1}px + ${ch}ch)`,
      gutter,
      tagged,
      slot: `${slot}ch`,
    };
  });
}

function channelTitle(channel: number, used: boolean, quiet: boolean, soloed: boolean): string {
  return [
    used
      ? $localize`:@@tracker.channel:tracker.channel ${channel}:channel:`
      : $localize`:@@tracker.channel-not-used-yet:tracker.channel-not-used-yet ${channel}:channel:`,
    quiet ? $localize`:@@tracker.not-being-heard:tracker.not-being-heard` : '',
    soloed
      ? $localize`:@@tracker.ctrl-click-to-stop-soloing:tracker.ctrl-click-to-stop-soloing`
      : $localize`:@@tracker.ctrl-click-to-solo:tracker.ctrl-click-to-solo`,
  ]
    .filter((part) => part !== '')
    .join(' — ');
}

export interface EffectView {
  command: Command;
  tick: number;
  channel: number;
  glyph: CommandGlyph | null;
  text: string;
  label: string;
  tint: string;
  title: string;
}

export interface LaneView {
  pass: LoopPass | null;
  class: string;
}

export interface CellView {
  channel: number;
  name: string;
  nameClass: string;
  offset: boolean;
  crowded: string | null;
  sustain: string | null;
  lanes: readonly LaneView[];
  /** The loop tag on a pass's first row, and the pass number past the first. */
  tag: { pass: LoopPass; text: string; repeat: number | null; title: string } | null;
  /** The command slots, every one drawn: `null` is an empty one. */
  slots: readonly (EffectView | null)[];
  more: { label: string; title: string; heading: string; all: readonly EffectView[] } | null;
  title: string | null;
  heard: WalkNote | null;
}

export interface RowView {
  row: number;
  tick: number;
  ticks: number;
  label: string;
  /** The row number's colour: brighter on a bar's first row. */
  labelClass: string;
  tint: string;
  cells: readonly CellView[];
}

export interface RowSources {
  rows: readonly TrackerRow[];
  gutters: readonly (readonly GutterRow[])[];
  columns: readonly ColumnView[];
  slots: readonly number[];
  source: string;
  /** A take being recorded, by channel and row, drawn over the song's own cells. */
  take?: readonly (readonly (TakeCell | null)[])[];
}

const LANE_STYLE: Readonly<Record<LoopKind, string>> = {
  declaration: 'border-dashed',
  recall: 'border-dotted',
  sub: 'border-solid',
};

/** Furnace's grey for an empty field. */
const BLANK = 'text-ink-muted/60';

/** A take's notes, in Record's own red; one on a loop, which will not be written, in the warning's tone. */
const TAKE = 'text-danger';
const TAKE_BLOCKED = 'text-warn';

/** The view's own name for a command, cached: `glyphOf` reads the catalogue, and a row is redrawn often. */
const glyphs = new WeakMap<Command, ReturnType<typeof glyphOf>>();

function glyphFor(command: Command): ReturnType<typeof glyphOf> {
  if (!glyphs.has(command)) {
    glyphs.set(command, glyphOf(command));
  }

  return glyphs.get(command) ?? null;
}

export function effectView(effect: CellEffect, channel: number, source: string): EffectView {
  const entry = glyphFor(effect.command);
  const text = commandText(source, effect.command);
  const written = source.slice(effect.command.span.start, effect.command.span.end);
  const label = entry?.label ?? effect.command.name;
  return {
    command: effect.command,
    tick: effect.tick,
    channel,
    glyph: entry?.icon ?? null,
    text,
    label,
    tint: CHANNEL_TEXT[channel],
    title: $localize`:@@tracker.command:tracker.command ${label}:name: ${elide(written)}:written:`,
  };
}

export function rowViews(sources: RowSources): RowView[] {
  const { rows, gutters, columns, slots, source, take } = sources;
  return rows.map((row) => ({
    row: row.row,
    tick: row.tick,
    ticks: row.ticks,
    label: String(row.row).padStart(2, '0'),
    labelClass: row.bar ? 'text-ink' : 'text-ink-muted',
    tint: row.past
      ? 'bg-inset/60'
      : row.bar
        ? 'bg-lane-rule/30'
        : row.beat
          ? 'bg-lane-rule/15'
          : '',
    cells: row.cells.map((cell, channel) => {
      const gutter = gutters[channel]?.[row.row] ?? null;
      const lanes = columns[channel].gutter / LANE_WIDTH;
      const laneViews: LaneView[] = Array.from({ length: lanes }, (_, lane) => {
        const mark = gutter?.lanes[lane] ?? null;
        if (!mark) {
          return { pass: null, class: '' };
        }

        const caps = `${mark.top ? ' border-t-2' : ''}${mark.bottom ? ' border-b-2' : ''}`;
        return {
          pass: mark.pass,
          class: `border-ink-muted cursor-pointer border-l-2 ${LANE_STYLE[mark.pass.kind]}${caps}`,
        };
      });
      const top = gutter?.lanes.find((mark) => mark?.top) ?? null;
      const ghost = gutter?.ghost === true;

      const effects = cell.effects.map((effect) => effectView(effect, channel, source));
      const room = slots[channel] ?? 1;
      const overflow = effects.length > room;
      const shown: (EffectView | null)[] = overflow ? effects.slice(0, room - 1) : [...effects];
      while (!overflow && shown.length < room) {
        shown.push(null);
      }

      // Furnace's spellings: `OFF` for a note-off, which a rest after a note
      // is, and dots for an empty field.
      let name = '...';
      let nameClass = BLANK;
      if (cell.note) {
        name = cell.note.name;
        nameClass = ghost ? 'text-ink-muted' : 'text-ink';
      } else if (cell.off) {
        name = 'OFF';
        nameClass = ghost ? 'text-ink-muted' : 'text-ink';
      }

      // A take writes over the rows its notes cover, so it is drawn over them.
      // Between its notes the song's own music is left standing, so a note-off
      // is drawn only where the song is silent too.
      const over = take?.[channel]?.[row.row] ?? null;
      const taken =
        over !== null && (over.name !== null || over.sustain || !cell.sustain) ? over : null;
      if (taken) {
        name = taken.name ?? (taken.sustain ? '...' : 'OFF');
        nameClass = name === '...' ? BLANK : taken.blocked ? TAKE_BLOCKED : TAKE;
      }

      return {
        channel,
        name,
        nameClass,
        offset: !taken && cell.note?.offset === true,
        crowded: !taken && cell.crowded > 0 ? `+${cell.crowded}` : null,
        sustain: cell.sustain || taken?.sustain === true ? CHANNEL_BG[channel] : null,
        lanes: laneViews,
        tag: top
          ? {
              pass: top.pass,
              text: shortTag(top.pass),
              repeat: top.pass.pass > 0 ? top.pass.pass + 1 : null,
              title: passTitle(top.pass),
            }
          : null,
        slots: shown,
        more: overflow
          ? {
              label: `+${effects.length - shown.length}`,
              title: $localize`:@@tracker.every-command-on-this.title:tracker.every-command-on-this.title ${effects.length}:count:`,
              heading: $localize`:@@tracker.row-on-channel.heading:tracker.row-on-channel.heading ${String(row.row).padStart(2, '0')}:row: ${channel}:channel:`,
              all: effects,
            }
          : null,
        title: noteTitle(cell.note?.note ?? null, cell.note?.name ?? null, row.tick, cell),
        heard: cell.heard,
      };
    }),
  }));
}

function noteTitle(
  note: WalkNote | null,
  name: string | null,
  tick: number,
  cell: TrackerRow['cells'][number],
): string | null {
  if (note && name) {
    const into = note.tick - tick;
    const base =
      into > 0
        ? $localize`:@@tracker.note-into-the-row:tracker.note-into-the-row ${name}:name: ${note.ticks}:ticks: ${into}:offset:`
        : $localize`:@@tracker.note-for-ticks:tracker.note-for-ticks ${name}:name: ${note.ticks}:ticks:`;
    return cell.crowded > 0
      ? `${base} — ${
          cell.crowded === 1
            ? $localize`:@@tracker.more-notes-start.one:tracker.more-notes-start.one`
            : $localize`:@@tracker.more-notes-start.other:tracker.more-notes-start.other ${cell.crowded}:count:`
        }`
      : base;
  }

  return cell.off ? $localize`:@@tracker.note-off:tracker.note-off` : null;
}

/** The tag as the gutter has room for it; the tooltip has the whole of it. */
function shortTag(pass: LoopPass): string {
  if (pass.kind === 'sub') {
    return '[[';
  }

  return pass.tag === '[ ]' ? '[' : pass.tag;
}

export function passTitle(pass: LoopPass): string {
  return $localize`:@@tracker.loop-pass:tracker.loop-pass ${pass.tag}:tag: ${pass.pass + 1}:pass: ${pass.count}:count:`;
}

export interface MatrixRowView {
  index: number;
  label: string;
  marker: string;
  title: string | null;
  cells: readonly { text: string; repeat: number | null; class: string; title: string | null }[];
}

export function matrixViews(
  grid: PatternGrid,
  matrix: readonly (readonly MatrixCell[])[],
): MatrixRowView[] {
  return grid.patterns.map((pattern) => ({
    index: pattern.index,
    label: String(pattern.index).padStart(2, '0'),
    marker: pattern.index === grid.loopPattern ? '↻' : '',
    title:
      pattern.index === grid.loopPattern
        ? $localize`:@@tracker.the-song-loops-back.title:tracker.the-song-loops-back.title`
        : null,
    cells: (matrix[pattern.index] ?? []).map((cell, channel) => {
      if (cell.loop) {
        return {
          text: shortTag(cell.loop),
          repeat: cell.loop.pass > 0 ? cell.loop.pass + 1 : null,
          class: CHANNEL_TEXT[channel],
          title: passTitle(cell.loop),
        };
      }

      return {
        text: cell.notes ? '•' : '',
        repeat: null,
        class: CHANNEL_TEXT[channel],
        title: null,
      };
    }),
  }));
}

/** The middle of a long command taken out, as the loop inspector does with a construct. */
function elide(text: string): string {
  const line = text.replace(/\s+/g, ' ');
  return line.length > 40 ? `${line.slice(0, 24)}…${line.slice(-12)}` : line;
}
