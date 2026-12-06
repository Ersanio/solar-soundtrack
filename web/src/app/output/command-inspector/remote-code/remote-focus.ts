import type { Span } from '@amk/core/types';
import { TICKS_PER_WHOLE } from '@amk/core/hardcoded-tables';
import type { TokenIndex } from '@amk/tokens';
import type { LoopReading, LoopSpan } from '@amk/tokens/commands/loops';
import type { EnumOption } from '@amk/tokens/commands/param';
import {
  REMOTE_EVENTS,
  type RemoteCall,
  type RemoteConstruct,
  type RemoteReset,
  bodyCommands,
  remoteBody,
  remoteEvent,
  runsCode,
  takesWait,
} from '@amk/tokens/commands/remote';
import { tempoAt } from '@amk/tokens/dialect';
import { type Edit, spliceRange } from '@amk/tokens/edits';
import type { CommandGlyph } from '../../../editor/command-palette/command-icon';
import { glyphOf } from '../../../editor/command-palette/glyph-of';
import { dollarHex } from '../../../util/format';
import { clamp } from '../../../util/math';

/** One command the body runs, drawn as the note inspector draws one. */
export interface RemoteChip {
  key: string;
  icon: CommandGlyph;
  label: string;
  blurb: string;
  span: Span;
}

export interface RemoteCallView {
  kind: 'call';
  /** `(!1)`, for the heading. */
  name: string;
  type: number;
  types: readonly EnumOption[];
  /** What the chosen type does; `null` for a type no event answers to, which SST0530 reports. */
  typeNote: string | null;
  /** What a type no option names reads as. */
  unknownType: string;
  /** Types 1 and 2 only; the tempo is for the readout's seconds. */
  wait: { ticks: number; tempo: number | null } | null;
  chips: readonly RemoteChip[];
  /** Said in place of the chips where nothing is run. */
  runsNothing: string | null;
  construct: RemoteCall;
}

export interface RemoteResetView {
  kind: 'reset';
  name: string;
  which: number;
  options: readonly EnumOption[];
  note: string;
  construct: RemoteReset;
}

export type RemoteView = RemoteCallView | RemoteResetView;

export interface RemoteViewRequest {
  index: TokenIndex;
  loops: LoopReading;
  construct: RemoteConstruct;
}

/** What switching to a type that waits writes, in hex because hex is the exact-ticks spelling. */
export const DEFAULT_WAIT = 24;

const TYPES: readonly EnumOption[] = REMOTE_EVENTS.map((event) => ({
  value: event.type,
  label: `${event.type} — ${event.name}`,
}));

export function remoteView(request: RemoteViewRequest): RemoteView {
  const { construct } = request;
  return construct.kind === 'call' ? callView(request, construct) : resetView(construct);
}

function callView(request: RemoteViewRequest, call: RemoteCall): RemoteCallView {
  const { index, loops } = request;
  const event = remoteEvent(call.type);
  const body = remoteBody(loops, call);
  const chips = body === null ? [] : bodyChips(index, body);

  return {
    kind: 'call',
    name: `(!${call.label})`,
    type: call.type,
    types: TYPES,
    typeNote: event?.note ?? null,
    unknownType: event
      ? $localize`:@@inspector.remote-code.the-same-byte-as:inspector.remote-code.the-same-byte-as ${call.type}:type: ${event.type}:type2: ${event.name}:name:`
      : String(call.type),
    wait: call.wait ? { ticks: call.wait.ticks, tempo: tempoAt(call.from, index.commands) } : null,
    chips,
    runsNothing: runsNothing(call),
    construct: call,
  };
}

/** A call with no body is SST0509's to say, and one whose body is empty SST0530's. */
function runsNothing(call: RemoteCall): string | null {
  return runsCode(call.type)
    ? null
    : $localize`:@@inspector.remote-code.type-runs-no-code-so:inspector.remote-code.type-runs-no-code-so ${call.type}:type: ${call.label}:label:`;
}

function bodyChips(index: TokenIndex, body: LoopSpan): RemoteChip[] {
  return bodyCommands(index, body).flatMap((command, at) => {
    const entry = glyphOf(command);
    return entry === null
      ? []
      : [
          {
            // By position too: every command one replacement expands to shares its span.
            key: `${at}:${command.span.start}`,
            icon: entry.icon,
            label: entry.label,
            blurb: entry.blurb,
            span: command.span,
          },
        ];
  });
}

/**
 * `(!!n)` writes type 0 for 0, 8 for -1 and 7 for anything else
 * (`parser.ts:2316-2321`), so its three choices are those three events.
 */
function resetView(reset: RemoteReset): RemoteResetView {
  const other = reset.which === 0 || reset.which === -1 ? 1 : reset.which;
  const named = (which: number, type: number): EnumOption => ({
    value: which,
    label: `${which} — ${remoteEvent(type)?.name ?? ''}`,
  });

  return {
    kind: 'reset',
    name: `(!!${reset.which})`,
    which: reset.which,
    options: [named(0, 0), named(-1, 8), named(other, 7)],
    note: remoteEvent(resetType(reset.which))?.note ?? '',
    construct: reset,
  };
}

function resetType(which: number): number {
  return which === 0 ? 0 : which === -1 ? 8 : 7;
}

/**
 * A call moved to another type.
 *
 * Only types 1 and 2 read a wait (Music.cpp:1085), so a move onto one of them
 * writes one and a move off takes it out, which would otherwise be AMK0146 or
 * AMK0149. A wait added goes after the same spacing the type was written with.
 */
export function remoteTypeEdit(source: string, call: RemoteCall, type: number): Edit | null {
  if (type === call.type) {
    return null;
  }

  const span = { start: call.typeAt.start, end: call.typeAt.end, line: 1 };
  if (takesWait(type) && call.wait === null) {
    return spliceRange(source, span, `${type},${call.separator}${dollarHex(DEFAULT_WAIT)}`);
  }

  if (!takesWait(type) && call.wait !== null) {
    return spliceRange(source, { ...span, end: call.wait.at.end }, String(type));
  }

  return spliceRange(source, span, String(type));
}

/**
 * A call's wait, in the spelling it was written in: `$hh` stays hex, with 256 as
 * `$00`; a length stays a length, as a denominator where one is exact and as an
 * `=` count where none is.
 */
export function remoteWaitEdit(source: string, call: RemoteCall, ticks: number): Edit | null {
  const wait = call.wait;
  const clamped = clamp(Math.round(ticks), 1, 0x100);
  if (wait === null || clamped === wait.ticks) {
    return null;
  }

  const text = wait.hex
    ? dollarHex(clamped & 0xff)
    : TICKS_PER_WHOLE % clamped === 0
      ? String(TICKS_PER_WHOLE / clamped)
      : `=${clamped}`;

  return spliceRange(source, { start: wait.at.start, end: wait.at.end, line: 1 }, text);
}

export function remoteResetEdit(source: string, reset: RemoteReset, which: number): Edit | null {
  return spliceRange(
    source,
    { start: reset.whichAt.start, end: reset.whichAt.end, line: 1 },
    String(which),
  );
}
