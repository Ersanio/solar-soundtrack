/** Where a command goes inside a held note or rest, the tracker's cursor row or the roll's lane marker: the piece split there, the command between, and a `$DD` after a tie piece of its own. */

import { VCMD } from '@amk/core/hardcoded-tables';
import { TIED_PIECES, spellLength, spellTied } from '@amk/core/mml-text';
import type { Span } from '@amk/core/types';
import { type Command, tokenize } from '@amk/tokens';
import {
  type BendAnchor,
  MIN_BEND_TICKS,
  bendAnchor,
  bendShortfall,
} from '@amk/tokens/command-hazards';
import { type Edit, insertAt, padAround, spliceRange } from '@amk/tokens/edits';
import type { MidNote, MidNoteBend } from '../../../state/editor-requests';
import type { Strip, StripItem } from './roll-strip';

/** The item sounding across `tick`, and how far into it `tick` is. */
function heldAt(
  strip: Strip,
  tick: number,
  rests: boolean,
): { item: StripItem; offset: number } | null {
  for (const item of strip.items) {
    if (item.kind !== 'note' && !(rests && item.kind === 'rest')) {
      continue;
    }

    for (const instance of item.instances) {
      if (instance.tick < tick && tick < instance.tick + item.ticks) {
        return { item, offset: tick - instance.tick };
      }
    }
  }

  return null;
}

/** A rest starting on `tick`, which a command goes in front of. */
function restStartingAt(strip: Strip, tick: number): StripItem | null {
  return (
    strip.items.find(
      (item) => item.kind === 'rest' && item.instances.some((instance) => instance.tick === tick),
    ) ?? null
  );
}

/**
 * Where a command written at `tick` lands when a note is held across it: the
 * note split there into a head and a `^`, the command between them. `null`
 * where no note is held across `tick` — a note starting there takes a command
 * in front of it, as the palette writes one anywhere else.
 *
 * With `rests`, a rest is split the same way, `r2` into `r4 X r4`, and a rest
 * starting on `tick` takes the command in front of it: the roll's lane can mark
 * any tick, where the tracker's palette aims only at notes.
 *
 * The driver's read-ahead steps over commands to the `$C6` behind them, so the
 * note sounds on unbroken (`main.asm:2949-3186`), and a tie keys nothing on, so
 * a vibrato or a volume written there takes the voice where it is
 * (`main.asm:361-363`). Only the segment the tick falls in is rewritten, so the
 * `o` and the commands around the note stay where they are.
 */
export function midNoteAt(
  strip: Strip,
  source: string,
  tick: number,
  targetAMKVersion: number,
  options: { rests?: boolean } = {},
): MidNote | null {
  const rests = options.rests ?? false;
  const held = heldAt(strip, tick, rests);
  if (!held) {
    const starting = rests ? restStartingAt(strip, tick) : null;
    return starting
      ? {
          source,
          span: { ...starting.unitSpan, end: starting.unitSpan.start },
          before: '',
          after: '',
          refused: null,
          rest: true,
          bend: restBend(starting.unitSpan),
        }
      : null;
  }

  const { item } = held;
  const rest = item.kind === 'rest';
  let offset = held.offset;
  for (const segment of item.segments) {
    if (offset >= segment.ticks) {
      offset -= segment.ticks;
      continue;
    }

    const bendNext = bendFollows(source, segment.span.end);
    const cut =
      offset > 0 && bendNext && !rest
        ? carrierCut(source, segment, offset, targetAMKVersion)
        : null;
    if (cut) {
      return cut;
    }

    const blocked = offset > 0 && bendNext ? bendRefusal() : null;
    const bend = rest
      ? restBend(segment.span)
      : midNoteBend(source, segment, offset, bendNext, targetAMKVersion);
    if (offset === 0) {
      // On the boundary of two segments: in front of the `^`, nothing split.
      return {
        source,
        span: { ...segment.span, end: segment.span.start },
        before: '',
        after: '',
        refused: blocked,
        rest,
        bend,
      };
    }

    const head = headOf(source, segment.span);
    // Tied lengths rather than `=ticks`: the compiler folds `^`s across
    // whitespace into one length (`parser.ts:2920-2961`), so the bytes are the same.
    const first = spellTied(offset, targetAMKVersion);
    const after = spellTied(segment.ticks - offset, targetAMKVersion);
    if (head === null || first === null || after === null) {
      return null;
    }

    return {
      source,
      span: { ...segment.span },
      before: `${head}${first}`,
      // A rest goes on as a rest: a `^` after the command would tie onto it all the same, but `r` says what it is.
      after: `${head === 'r' ? 'r' : '^'}${after}`,
      refused: blocked,
      rest,
      bend,
    };
  }

  return null;
}

/** A segment's head: the note's letter and accidentals, a rest's `r`, or a later segment's `^`. */
function headOf(source: string, span: Span): string | null {
  return /^(?:[a-g][+-]*|r|\^)/.exec(source.slice(span.start, span.end))?.[0] ?? null;
}

/** A rest has no voice sounding for a slide to move. */
function restBend(span: Span): MidNoteBend {
  return {
    span: { ...span },
    before: '',
    after: '',
    refused: $localize`:@@palette.mid-note.bend-rest:palette.mid-note.bend-rest`,
  };
}

/** The longest frame a `$DD` can follow and arm at its start: `emitNote` cuts `$80` ticks or more into pieces, and the `$DD` rides the last. */
const ONE_FRAME = 0x7f;

/**
 * Where a `$DD` goes `offset` ticks into `segment`: after a tie piece of its own
 * that starts there. The compiler gives a `$DD` only the last `^` step in front
 * of it as a frame (`parser.ts:2925-2961`), so the piece is one length token,
 * and the driver's read-ahead arms the slide in that frame (`main.asm:3256-3287`).
 * The candidate is asked of `bendAnchor`, the check behind `SST0602`, so a slide
 * still running there or a frame too short is refused rather than written.
 */
function midNoteBend(
  source: string,
  segment: { span: Span; ticks: number },
  offset: number,
  bendNext: boolean,
  targetAMKVersion: number,
): MidNoteBend | null {
  const left = segment.ticks - offset;
  const piece = bendPiece(left, targetAMKVersion);
  const head = headOf(source, segment.span);
  const first = offset > 0 ? spellTied(offset, targetAMKVersion) : '';
  const rest =
    left > (piece?.ticks ?? 0) ? spellTied(left - (piece?.ticks ?? 0), targetAMKVersion) : '';
  if (piece === null || head === null || first === null || rest === null) {
    return null;
  }

  const bend: MidNoteBend = {
    span: { ...segment.span },
    before: offset > 0 ? `${head}${first} ^${piece.text}` : `^${piece.text}`,
    after: rest === '' ? '' : `^${rest}`,
    refused: null,
  };
  if (bendNext) {
    return { ...bend, refused: bendRefusal() };
  }

  const written = midNoteBendEdit(source, bend, PROBE_BEND);
  if (written === null) {
    return null;
  }

  const candidate = applied(source, written.edit);
  return { ...bend, refused: bendRefused(candidate, written.at) };
}

/** A stand-in `$DD` for asking whether a place arms one: the anchor reads where it stands, not its operands. */
const PROBE_BEND = '$DD $00 $01 $A4';

/** The text with `edit` applied. */
function applied(source: string, edit: Edit): string {
  return `${source.slice(0, edit.span.start)}${edit.text}${source.slice(edit.span.end)}`;
}

/** Why the `$DD` starting at `at` in `text` would not be picked up, or `null` where it would. */
function bendRefused(text: string, at: number): string | null {
  const index = tokenize(text);
  const command = index.commands.find(
    (each) => each.vcmd === VCMD.PitchBend && each.span.start === at,
  );
  const anchor = command ? bendAnchor(command, index) : null;
  // One that rides but only once a slide before it has finished starts later
  // than the place it was put, which is that slide still running there.
  return anchor?.kind === 'rides' && anchor.arms === 1
    ? null
    : anchor?.kind === 'tooShort'
      ? $localize`:@@palette.mid-note.bend-too-short:palette.mid-note.bend-too-short`
      : anchor?.kind === 'crowded' || anchor?.kind === 'rides'
        ? $localize`:@@palette.mid-note.bend-crowded:palette.mid-note.bend-crowded`
        : $localize`:@@palette.mid-note.bend-unarmed:palette.mid-note.bend-unarmed`;
}

/**
 * A cut inside the tie piece a `$DD` follows, which is the frame its slide
 * starts in. The slide starts where that piece starts and needs only
 * `MIN_BEND_TICKS` of it (`bendAnchors`), so the piece is cut short to end at
 * or before the tick, the `$DD` follows it, and the rest is tied on after the
 * `$DD`, where a command or another bend can go: `c4 ^2 $DD …` cut at 120 is
 * `c4 ^4. $DD … ^8 X ^8`. Each place is checked against the anchors, and is
 * `null` where the bend would start elsewhere or lose room it had.
 */
function carrierCut(
  source: string,
  segment: { span: Span; ticks: number },
  offset: number,
  targetAMKVersion: number,
): MidNote | null {
  const index = tokenize(source);
  const old = index.commands.find(
    (each) =>
      each.vcmd === VCMD.PitchBend &&
      each.span.start >= segment.span.end &&
      /^(?:\s|;[^\n]*)*$/.test(source.slice(segment.span.end, each.span.start)),
  );
  const was = old ? bendAnchor(old, index) : null;
  const head = headOf(source, segment.span);
  if (!old || was?.kind !== 'rides' || was.frame > segment.ticks || head === null || head === 'r') {
    return null;
  }

  // The segment is plain ticks, then the frame the slide starts in.
  const plain = segment.ticks - was.frame;
  const dd = source.slice(old.span.start, old.span.end);

  // Before the cut, the ticks free after it, and what stays fixed after those.
  let before: (string | null)[];
  let free: number;
  let fixed: (string | null)[];
  if (offset <= plain) {
    const whole = spellLength(was.frame, 'note', targetAMKVersion);
    const first = spellTied(offset, targetAMKVersion);
    before = [first === null ? null : `${head}${first}`];
    free = plain - offset;
    fixed = [whole === null ? null : `^${whole}`, dd];
  } else {
    const into = offset - plain;
    const piece = bendPiece(into, targetAMKVersion);
    if (piece === null || piece.ticks < MIN_BEND_TICKS) {
      return null;
    }

    const lead = plain > 0 ? spellTied(plain, targetAMKVersion) : '';
    before = [
      lead === null ? null : lead === '' ? '' : `${head}${lead}`,
      `${plain > 0 ? '^' : head}${piece.text}`,
      dd,
      tieOf(into - piece.ticks, targetAMKVersion),
    ];
    free = was.frame - into;
    fixed = [];
  }

  const text = joined(before);
  const after = joined([tieOf(free, targetAMKVersion), ...fixed]);
  if (text === null || after === null) {
    return null;
  }

  const span = { ...segment.span, end: old.span.end };
  const landing: MidNote = {
    source,
    span,
    before: text,
    after,
    refused: null,
    rest: false,
    bend: null,
  };
  const written = midNoteEdit(source, landing, 'v100');
  if (written === null || !stillStarts(applied(source, written.edit), span.start, null, old, was)) {
    return null;
  }

  return {
    ...landing,
    bend: carrierBend(source, landing, text, free, fixed, old, was, targetAMKVersion),
  };
}

/** A `$DD` at a {@link carrierCut}: after a tie piece of its own that starts on the cut. */
function carrierBend(
  source: string,
  landing: MidNote,
  before: string,
  free: number,
  fixed: readonly (string | null)[],
  old: Command,
  was: BendAnchor,
  targetAMKVersion: number,
): MidNoteBend {
  const piece = free >= MIN_BEND_TICKS ? bendPiece(free, targetAMKVersion) : null;
  const after = piece ? joined([tieOf(free - piece.ticks, targetAMKVersion), ...fixed]) : null;
  const bend: MidNoteBend = {
    span: { ...landing.span },
    before: piece ? `${before} ^${piece.text}` : '',
    after: after ?? '',
    refused: null,
  };
  const crowded = $localize`:@@palette.mid-note.bend-crowded:palette.mid-note.bend-crowded`;
  const written = piece && after !== null ? midNoteBendEdit(source, bend, PROBE_BEND) : null;
  if (written === null) {
    return { ...bend, refused: crowded };
  }

  const candidate = applied(source, written.edit);
  const refused = bendRefused(candidate, written.at);
  return refused === null && !stillStarts(candidate, landing.span.start, written.at, old, was)
    ? { ...bend, refused: crowded }
    : { ...bend, refused };
}

/** A tie of `ticks`, `''` for none. */
function tieOf(ticks: number, targetAMKVersion: number): string | null {
  const spelled = ticks > 0 ? spellTied(ticks, targetAMKVersion) : '';
  return spelled === null || spelled === '' ? spelled : `^${spelled}`;
}

/** Parts joined by spaces, the empty ones left out; `null` if any could not be spelled. */
function joined(parts: readonly (string | null)[]): string | null {
  return parts.includes(null) ? null : parts.filter((part) => part !== '').join(' ');
}

/**
 * Whether the `$DD` a cut rewrote still starts its slide where it did, in
 * `text`: the first one from `from` on that is not the new one at `skip`.
 * With no new bend, its slide must also still fit where it fitted, since the
 * ties after it are all the room it has.
 */
function stillStarts(
  text: string,
  from: number,
  skip: number | null,
  old: Command,
  was: BendAnchor,
): boolean {
  const index = tokenize(text);
  const moved = index.commands.find(
    (each) => each.vcmd === VCMD.PitchBend && each.span.start >= from && each.span.start !== skip,
  );
  const now = moved ? bendAnchor(moved, index) : null;
  if (
    now?.kind !== 'rides' ||
    was.kind !== 'rides' ||
    now.lead !== was.lead ||
    now.arms !== was.arms
  ) {
    return false;
  }

  const delay = old.args[0]?.value ?? 0;
  const duration = old.args[1]?.value ?? 0;
  return (
    skip !== null ||
    bendShortfall(was, delay, duration) !== null ||
    bendShortfall(now, delay, duration) === null
  );
}

/** The tie piece a `$DD` follows: all of `left` where one length token spells it within a frame, else the longest common length that fits. */
function bendPiece(left: number, targetAMKVersion: number): { ticks: number; text: string } | null {
  const whole = left <= ONE_FRAME ? spellLength(left, 'note', targetAMKVersion) : null;
  if (whole !== null && !whole.startsWith('=')) {
    return { ticks: left, text: whole };
  }

  const ticks = TIED_PIECES.find((each) => each <= Math.min(left, ONE_FRAME));
  const text = ticks === undefined ? null : spellLength(ticks, 'note', targetAMKVersion);
  return ticks === undefined || text === null ? null : { ticks, text };
}

/**
 * A `$DD` bend's text written at a {@link MidNoteBend}: the segment rewritten
 * as its tie piece, the `$DD`, and a `^` for what is left. `at` is where the
 * command starts in the text after the edit.
 */
export function midNoteBendEdit(
  source: string,
  landing: MidNoteBend,
  text: string,
): { edit: Edit; at: number } | null {
  const written = `${landing.before} ${text}${landing.after === '' ? '' : ` ${landing.after}`}${apart(source, landing.span.end)}`;
  const edit = spliceRange(source, landing.span, written);
  return edit === null ? null : { edit, at: landing.span.start + landing.before.length + 1 };
}

/**
 * A command's text written at a {@link midNoteAt} landing: the segment
 * rewritten as its head, the command and a `^` for the rest, or on the boundary
 * of two segments the command in front of the `^`. `at` is where the command
 * starts in the text after the edit.
 */
export function midNoteEdit(
  source: string,
  landing: MidNote,
  text: string,
): { edit: Edit; at: number } | null {
  const { span } = landing;
  const split = landing.before !== '';
  const pad = padAround(source, span.start, span.end);
  const lead = split ? `${landing.before} ` : pad.before;
  const written = `${lead}${text}${split ? ` ${landing.after}${apart(source, span.end)}` : pad.after}`;
  const edit = split
    ? spliceRange(source, span, written)
    : insertAt(span.start, written, span.line);
  return edit === null ? null : { edit, at: span.start + lead.length };
}

/** A space where the text after `end` would otherwise run on from what is written in front of it. */
function apart(source: string, end: number): string {
  return /[\w^$=.+-]/.test(source[end] ?? '') ? ' ' : '';
}

/**
 * Whether a `$DD` is written straight after the segment ending at `end`, with
 * only spaces and comments between. Splitting that segment would put a command
 * between the note and its bend, which the driver then dispatches as a command
 * and jumps to `$0000` (`main.asm:3256-3287`); a command in front of a later
 * `^` stands after the bend, which is where a bend may be followed. Matched as
 * `Music.cpp:2224` matches it, `$DD` or `$dd`.
 */
function bendFollows(source: string, end: number): boolean {
  return /^(?:\s|;[^\n]*)*\$(?:DD|dd)/.test(source.slice(end, end + 256));
}

function bendRefusal(): string {
  return $localize`:@@palette.mid-note.bend:palette.mid-note.bend`;
}
