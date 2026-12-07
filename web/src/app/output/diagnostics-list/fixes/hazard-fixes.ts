/**
 * Fixes to the bytes that compile clean and break the song: a runaway echo's feedback lowered, a
 * dead `$F7` and a `$F4` or `$FA` with no handler deleted, a `$DD` moved back against the note it
 * was written to ride on and one cut off shortened to fit, a `$F5` moved after the `$F1` that loads
 * over it, an arpeggio's earlier loop points deleted, and the ones it ends in, and a `*` with no
 * loop to repeat deleted.
 */

import { VCMD } from '@amk/core/hardcoded-tables';
import { hex2 } from '@amk/core/hex';
import { FIR_TAPS, type FirTaps, echoStability, signedByte } from '@amk/spc/fir';
import type { Command } from '@amk/tokens';
import {
  bendAnchor,
  bendShortfall,
  deadLoopPoints,
  trailingLoopPoints,
} from '@amk/tokens/command-hazards';
import { builtInTaps, echoDelayBefore } from '@amk/tokens/echo-hazards';
import { firNeverHeard, firOverriddenBy } from '@amk/tokens/fir-override';
import {
  argEditable,
  argumentText,
  commandRewritable,
  insertAt,
  spliceArg,
  spliceOut,
} from '@amk/tokens/edits';
import { deadSubcommand } from '@amk/tokens/value-hazards';
import type { Fix, FixRequest } from './fixes';
import { commandOf, makeFix, nextOnChannel } from './fix-text';

/**
 * What may stand between a note and the `$DD` moved in front of it. Each emits a byte of its own
 * or none, and none of them is structure, a note, or parse state the `$DD`'s own note target reads.
 */
const MOVABLE_ACROSS = new Set([
  'comment',
  'hex',
  'hexArg',
  'number',
  'hexNumber',
  'volume',
  'globalVolume',
  'pan',
  'tempo',
  'quantize',
  'instrument',
  'transpose',
  'vibrato',
  'noise',
]);

/** SST0600: the `$F7` and its arguments, which run nothing but a jump to `$0000`. */
function deadCommand(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  if (command?.vcmd !== VCMD.WriteByte || !commandRewritable(command)) {
    return [];
  }

  return [
    makeFix(song.text, $localize`:@@output.fix.remove-f7:output.fix.remove-f7`, [
      spliceOut(song.text, command.span),
    ]),
  ];
}

/** SST0711: the `*` and its count, a call that returns at once and plays nothing. */
function emptyRepeat(request: FixRequest): Fix[] {
  const song = request.context.compiled;
  const command = song === null ? null : commandOf(song, request);
  if (song === null || command?.kind !== '*' || !commandRewritable(command)) {
    return [];
  }

  return [
    makeFix(song.text, $localize`:@@output.fix.remove-star:output.fix.remove-star`, [
      spliceOut(song.text, command.span),
    ]),
  ];
}

/** SST0601: the `$F4` or `$FA` and its arguments, which run nothing but a jump out of the driver. */
function deadSubcommandFix(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  if (command === null || deadSubcommand(command) === null || !commandRewritable(command)) {
    return [];
  }

  return [
    makeFix(
      song.text,
      $localize`:@@output.fix.remove-dead-subcommand:output.fix.remove-dead-subcommand`,
      [spliceOut(song.text, command.span)],
    ),
  ];
}

/**
 * SST0620 (cut): the duration shortened to the ticks the delay leaves the window, so the slide
 * reaches its target, faster, before the note that ends it. Only where that note keys on and is the
 * same one every pass: a rest leaves the slide running, inaudibly, and a bracket or a call between
 * makes the window a reading of the source order alone.
 */
function cutSlide(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  const duration = command?.args[1]?.value;
  if (command?.vcmd !== VCMD.PitchBend || duration === undefined || !argEditable(command, 1)) {
    return [];
  }

  const anchor = bendAnchor(command, song.index);
  const delay = command.args[0]?.value ?? 0;
  const shortfall = bendShortfall(anchor, delay, duration);
  if (anchor.kind !== 'rides' || anchor.rest || shortfall?.kind !== 'cut') {
    return [];
  }

  const after = nextOnChannel(
    song.index,
    command,
    command.noteTarget?.span.end ?? command.span.end,
  );
  const next = after?.next;
  if (
    after === null ||
    after.called ||
    next?.noteLength === undefined ||
    next.kind.toLowerCase() === 'r'
  ) {
    return [];
  }

  const fitted = shortfall.window - delay;
  return [
    makeFix(song.text, $localize`:@@output.fix.fit-slide:output.fix.fit-slide ${fitted}:ticks:`, [
      spliceArg(song.text, command, 1, argumentText(command, fitted)),
    ]),
  ];
}

/**
 * SST0602 (blocked): the `$DD`, its note target with it, moved to directly after the note — behind
 * any `$DD` already standing there, so a chain keeps its order.
 */
function strandedBend(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  if (command?.vcmd !== VCMD.PitchBend || !commandRewritable(command)) {
    return [];
  }

  const anchor = bendAnchor(command, song.index);
  if (anchor.kind !== 'blocked' || command.noteTarget?.replacement !== undefined) {
    return [];
  }

  const chain = song.index.commands.filter(
    (other) =>
      other.vcmd === VCMD.PitchBend &&
      other.channel === command.channel &&
      other.span.start >= anchor.note.end &&
      other.span.end <= anchor.by.span.start,
  );
  const at = chain[chain.length - 1]?.span.end ?? anchor.note.end;
  const between = song.index.tokens.filter(
    (token) => token.start >= at && token.end <= command.span.start,
  );
  if (!between.every((token) => MOVABLE_ACROSS.has(token.kind))) {
    return [];
  }

  const moved = { ...command.span, end: command.noteTarget?.span.end ?? command.span.end };
  return [
    makeFix(song.text, $localize`:@@output.fix.move-bend:output.fix.move-bend`, [
      insertAt(at, ` ${song.text.slice(moved.start, moved.end)}`),
      spliceOut(song.text, moved),
    ]),
  ];
}

/**
 * SST0621: every loop point before the last deleted and the count lowered to match. The driver
 * passes over those without taking a step, so the arpeggio plays the same steps.
 */
function deadLoopPointsFix(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  if (command?.vcmd !== VCMD.Arpeggio || !commandRewritable(command)) {
    return [];
  }

  const dead = deadLoopPoints(command);
  const count = command.args[0]?.value;
  if (
    dead.length === 0 ||
    count !== command.args.length - 2 ||
    !argEditable(command, 0) ||
    !dead.every((entry) => argEditable(command, entry + 2))
  ) {
    return [];
  }

  return [
    makeFix(song.text, $localize`:@@output.fix.remove-loop-points:output.fix.remove-loop-points`, [
      spliceArg(song.text, command, 0, argumentText(command, count - dead.length)),
      ...dead.map((entry) => spliceOut(song.text, command.args[entry + 2].span)),
    ]),
  ];
}

/**
 * SST0622: the loop points the list ends in deleted and the count lowered to match, so the list
 * wraps to the loop point before them, or to its start. A list of nothing else is left with a count
 * of `$00` and its duration, which is Off as the inspector writes it.
 */
function loopPastEndFix(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  if (command?.vcmd !== VCMD.Arpeggio || !commandRewritable(command)) {
    return [];
  }

  const trailing = trailingLoopPoints(command);
  const count = command.args[0]?.value;
  const dropped = command.args.slice(command.args.length - trailing);
  if (
    trailing === 0 ||
    count !== command.args.length - 2 ||
    !argEditable(command, 0) ||
    dropped.some((arg) => arg.replacement !== undefined)
  ) {
    return [];
  }

  const kept = count - trailing;
  const summary =
    kept === 0
      ? $localize`:@@output.fix.arpeggio-off:output.fix.arpeggio-off`
      : trailing === 1
        ? $localize`:@@output.fix.trailing-loop-points.one:output.fix.trailing-loop-points.one`
        : $localize`:@@output.fix.trailing-loop-points.other:output.fix.trailing-loop-points.other ${trailing}:count:`;
  return [
    makeFix(song.text, summary, [
      spliceArg(song.text, command, 0, argumentText(command, kept)),
      ...dropped.map((arg) => spliceOut(song.text, arg.span)),
    ]),
  ];
}

/**
 * The feedback nearest `feedback` on its own side of zero, and below it, that fades through
 * `taps`; 0 always does.
 */
function fadingFeedback(taps: FirTaps, feedback: number): number {
  const signed = signedByte(feedback);
  for (let size = Math.abs(signed) - 1; size > 0; size--) {
    const byte = signed < 0 ? (256 - size) & 0xff : size;
    if (!echoStability(taps, byte).runaway) {
      return byte;
    }
  }

  return 0;
}

/**
 * SST0633 (never): the `$F5` moved to directly after the `$F1` that loads over it before a tick has
 * passed, so its coefficients are the ones heard. Not where another `$F5` stands between the two or
 * another `$F1` follows, nor where these coefficients and that `$F1`'s feedback would run away.
 */
function heardFir(request: FixRequest): Fix[] {
  const song = request.context.live;
  const fir = commandOf(song, request);
  if (fir?.vcmd !== VCMD.Fir || fir.args.length < FIR_TAPS || !commandRewritable(fir)) {
    return [];
  }

  const { commands } = song.index;
  const later = firOverriddenBy(fir, commands);
  if (
    later === null ||
    later.args.length < 3 ||
    !commandRewritable(later) ||
    !firNeverHeard(fir, later, song.index)
  ) {
    return [];
  }

  const onChannel = (other: Command): boolean =>
    other.channel === fir.channel && other.span.start > fir.span.start;
  const crowded = commands.some(
    (other) =>
      onChannel(other) &&
      ((other.vcmd === VCMD.Fir && other.span.start < later.span.start) ||
        (other.vcmd === VCMD.EchoDelay && other.span.start > later.span.start)),
  );
  const taps = fir.args.slice(0, FIR_TAPS).map((arg) => signedByte(arg.value));
  if (crowded || echoStability(taps, later.args[1].value).runaway) {
    return [];
  }

  return [
    makeFix(
      song.text,
      $localize`:@@output.fix.move-fir:output.fix.move-fir ${later.span.line}:line:`,
      [
        insertAt(later.span.end, ` ${song.text.slice(fir.span.start, fir.span.end)}`),
        spliceOut(song.text, fir.span),
      ],
    ),
  ];
}

/** SST0630, SST0631: the governing `$F1`'s feedback lowered until this filter fades. */
function runawayEcho(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  if (command === null) {
    return [];
  }

  let delay: Command | null;
  let taps: FirTaps | null;
  if (command.vcmd === VCMD.EchoDelay && command.args.length >= 3) {
    delay = command;
    taps = builtInTaps(command.args[2].value);
  } else if (command.vcmd === VCMD.Fir && command.args.length >= FIR_TAPS) {
    delay = echoDelayBefore(command, song.index.commands);
    taps = command.args.slice(0, FIR_TAPS).map((arg) => signedByte(arg.value));
  } else {
    return [];
  }

  if (delay === null || taps === null || !argEditable(delay, 1)) {
    return [];
  }

  const feedback = delay.args[1].value;
  const lowered = fadingFeedback(taps, feedback);
  const from = `$${hex2(feedback)}`;
  const to = `$${hex2(lowered)}`;
  return [
    makeFix(
      song.text,
      $localize`:@@output.fix.lower-feedback:output.fix.lower-feedback ${from}:from: ${to}:to:`,
      [spliceArg(song.text, delay, 1, argumentText(delay, lowered))],
    ),
  ];
}

export const hazardFixes = {
  codes: new Set([
    'SST0630',
    'SST0631',
    'SST0600',
    'SST0602',
    'SST0621',
    'SST0622',
    'SST0620',
    'SST0601',
    'SST0633',
    'SST0711',
  ]),
  fixes(request: FixRequest): readonly Fix[] {
    switch (request.diagnostic.code) {
      case 'SST0600':
        return deadCommand(request);
      case 'SST0602':
        return strandedBend(request);
      case 'SST0621':
        return deadLoopPointsFix(request);
      case 'SST0622':
        return loopPastEndFix(request);
      case 'SST0620':
        return cutSlide(request);
      case 'SST0601':
        return deadSubcommandFix(request);
      case 'SST0633':
        return heardFir(request);
      case 'SST0711':
        return emptyRepeat(request);
      default:
        return runawayEcho(request);
    }
  },
};
