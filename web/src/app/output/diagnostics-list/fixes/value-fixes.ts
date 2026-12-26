/**
 * Fixes that rewrite one command's values to ones that do what was written: a still vibrato's or
 * tremolo's depth zeroed, a fade over 0 ticks given 1, `y`'s surround written as what it compiles
 * to, an echo delay written as the four bits the driver keeps, a `$F5`'s last coefficient a step
 * off `$80`, a tremolo depth that freezes the song written as `$FE`, a tempo of 255 written as 254,
 * and a raw `$DA` written as the `@` AddmusicK counts its sample for.
 */

import { FIRST_VCMD, VCMD } from '@amk/core/hardcoded-tables';
import { dollarHex } from '@amk/core/hex';
import { FIR_TAPS } from '@amk/spc/fir';
import { tokenize, type TokenIndex } from '@amk/tokens';
import { isPercussionInstrument, parseTimeInForce } from '@amk/tokens/commands/in-force';
import { argEditable, argumentText, spliceArg, spliceArgs, spliceCommand } from '@amk/tokens/edits';
import { fadeDurationAt, surroundAsCompiled, wobbleOf } from '@amk/tokens/value-hazards';
import { applied } from './fix-diff';
import type { Fix, FixRequest } from './fixes';
import { commandOf, makeFix, nextOnChannel } from './fix-text';

/** `$E5`'s depth, and the one-byte `$FE` the key-off read-ahead steps over back into line. */
const TREMOLO_DEPTH = 2;
const IN_LINE_DEPTH = 0xfe;

/** The tempo the driver stores as 0, and the fastest it keeps (`Commands.asm:320`, `:330`). */
const STOPPING_TEMPO = 0xff;
const FASTEST_TEMPO = 0xfe;

/** The highest instrument an `@` writes a `$DA` for, on `#amk` (`parser.ts:1994`). */
const LAST_WRITTEN_INSTRUMENT = 18;

/** The four bits `ModifyEchoDelay` keeps (`main.asm:2606`). */
const ECHO_DELAY_MASK = 0x0f;

/** The last tap, whose product wraps at `$80` (Anomie's S-DSP document, "FFCx"), and the step that does not. */
const LAST_TAP = FIR_TAPS - 1;
const WRAPPING_TAP = 0x80;
const SAFE_TAP = 0x81;

/**
 * SST0610: the depth zeroed, which plays the same where the next thing the channel plays is a note
 * or a rest: a key-on puts the phase at 0. Before a tie, the phase a vibrato before it reached is
 * held instead, and zeroing the depth would move the pitch.
 */
function stillWobble(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  if (command === null) {
    return [];
  }

  const wobble = wobbleOf(command);
  if (wobble?.rate !== 0 || wobble.depth === 0) {
    return [];
  }

  const after = nextOnChannel(song.index, command, command.span.end);
  if (
    after === null ||
    after.tied ||
    after.called ||
    after.next.noteLength === undefined ||
    !argEditable(command, wobble.depthAt)
  ) {
    return [];
  }

  return [
    makeFix(song.text, $localize`:@@output.fix.zero-depth:output.fix.zero-depth`, [
      spliceArg(song.text, command, wobble.depthAt, argumentText(command, 0)),
    ]),
  ];
}

/** SST0611: a duration of 1, which sets the value on the next tick, as the porter asked for it. */
function instantFade(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  const at = command === null ? null : fadeDurationAt(command);
  if (
    command === null ||
    at === null ||
    command.args[at]?.value !== 0 ||
    !argEditable(command, at)
  ) {
    return [];
  }

  return [
    makeFix(song.text, $localize`:@@output.fix.fade-over-one-tick:output.fix.fade-over-one-tick`, [
      spliceArg(song.text, command, at, argumentText(command, 1)),
    ]),
  ];
}

/** SST0701: the two surround arguments written as the byte AddmusicK compiles them to. */
function surroundAsWritten(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  if (command?.kind.toLowerCase() !== 'y' || command.args.length !== 3) {
    return [];
  }

  const [, left, right] = command.args.map((arg) => arg.value);
  const compiled = surroundAsCompiled(left, right);
  if ((left !== 2 && right !== 2) || !argEditable(command, 1) || !argEditable(command, 2)) {
    return [];
  }

  return [
    makeFix(
      song.text,
      $localize`:@@output.fix.surround-as-compiled:output.fix.surround-as-compiled ${compiled.left}:left: ${compiled.right}:right:`,
      [spliceArgs(song.text, command, [null, String(compiled.left), String(compiled.right)])],
    ),
  ];
}

/** SST0634: the delay the driver plays, so AddmusicK reserves only the buffer that needs. */
function maskedEchoDelay(request: FixRequest): Fix[] {
  const song = request.context.live;
  const command = commandOf(song, request);
  const written = command?.args[0]?.value;
  if (
    command?.vcmd !== VCMD.EchoDelay ||
    written === undefined ||
    written <= ECHO_DELAY_MASK ||
    !argEditable(command, 0)
  ) {
    return [];
  }

  const masked = written & ECHO_DELAY_MASK;
  return [
    makeFix(
      song.text,
      $localize`:@@output.fix.masked-echo-delay:output.fix.masked-echo-delay ${dollarHex(masked)}:delay:`,
      [spliceArg(song.text, command, 0, argumentText(command, masked))],
    ),
  ];
}

/**
 * SST0632 (last): `$80` written as `$81`, a hair smaller, which the DSP multiplies without wrapping.
 * Only for the diagnostic on the last coefficient, not the one on the first seven's sum.
 */
function safeLastTap(request: FixRequest): Fix[] {
  const song = request.context.live;
  const { span } = request.diagnostic;
  const command = song.index.commands.find(
    (each) => each.vcmd === VCMD.Fir && each.args[LAST_TAP]?.span.start === span.start,
  );
  if (command?.args[LAST_TAP].value !== WRAPPING_TAP || !argEditable(command, LAST_TAP)) {
    return [];
  }

  return [
    makeFix(song.text, $localize`:@@output.fix.safe-last-tap:output.fix.safe-last-tap`, [
      spliceArg(song.text, command, LAST_TAP, argumentText(command, SAFE_TAP)),
    ]),
  ];
}

/**
 * SST0603: the depth written as `$FE`, pitch envelope off to the read-ahead, which steps over its one
 * byte onto the byte after the `$E5` as if the driver had counted all four.
 */
function inLineTremolo(request: FixRequest): Fix[] {
  const song = request.context.compiled;
  const command = song === null ? null : commandOf(song, request);
  if (
    song === null ||
    command?.vcmd !== VCMD.Tremolo ||
    (command.args[TREMOLO_DEPTH]?.value ?? 0) < FIRST_VCMD ||
    !argEditable(command, TREMOLO_DEPTH)
  ) {
    return [];
  }

  return [
    makeFix(song.text, $localize`:@@output.fix.tremolo-depth-fe:output.fix.tremolo-depth-fe`, [
      spliceArg(song.text, command, TREMOLO_DEPTH, argumentText(command, IN_LINE_DEPTH)),
    ]),
  ];
}

/**
 * SST0605: the tempo written as 254, the fastest the driver keeps. Which argument holds it: `$E2`'s
 * only one, `$E3`'s second, and `t`'s last, after a fade's duration.
 */
function fastestTempo(request: FixRequest): Fix[] {
  const song = request.context.compiled;
  const command = song === null ? null : commandOf(song, request);
  if (song === null || command === null) {
    return [];
  }

  const at =
    command.vcmd === VCMD.Tempo
      ? 0
      : command.vcmd === VCMD.TempoFade
        ? 1
        : command.vcmd === undefined && command.kind.toLowerCase() === 't'
          ? command.args.length - 1
          : -1;
  if (at < 0 || command.args[at]?.value !== STOPPING_TEMPO || !argEditable(command, at)) {
    return [];
  }

  return [
    makeFix(song.text, $localize`:@@output.fix.tempo-254:output.fix.tempo-254`, [
      spliceArg(song.text, command, at, argumentText(command, FASTEST_TEMPO)),
    ]),
  ];
}

/** The drum `@` each note in `index` folds under, in order, `-1` where none. */
function drumsFolded(index: TokenIndex, text: string): number[] {
  const inForce = parseTimeInForce(index, text);
  return index.commands
    .filter((command) => command.noteLength !== undefined)
    .map(
      (note) =>
        inForce.get(note)?.find((held) => isPercussionInstrument(held))?.args[0]?.value ?? -1,
    );
}

/**
 * SST0720: `$DA $n` written as `@n`, which writes the same two bytes and counts the sample. Only on
 * `#amk`, where nothing else comes with it, and only up to `@18`: `@19` writes no `$DA` at all.
 * And only where every note folds under the drum it did, since an `@` also replaces the drum
 * remap a raw `$DA` leaves standing (`parser.ts:2035`), and a `]` restores it from before the `[`.
 */
function countedInstrument(request: FixRequest): Fix[] {
  const song = request.context.compiled;
  const command = song === null ? null : commandOf(song, request);
  const instrument = command?.args[0]?.value ?? -1;
  const edit =
    song === null || command === null ? null : spliceCommand(song.text, command, `@${instrument}`);
  if (
    song === null ||
    edit === null ||
    command?.vcmd !== VCMD.Instrument ||
    command.target.program !== 0 ||
    instrument < 0 ||
    instrument > LAST_WRITTEN_INSTRUMENT
  ) {
    return [];
  }

  const fixed = applied(song.text, [edit]);
  if (drumsFolded(tokenize(fixed), fixed).join() !== drumsFolded(song.index, song.text).join()) {
    return [];
  }

  return [
    makeFix(
      song.text,
      $localize`:@@output.fix.raw-instrument-at:output.fix.raw-instrument-at ${instrument}:instrument:`,
      [edit],
    ),
  ];
}

export const valueFixes = {
  codes: new Set([
    'SST0610',
    'SST0611',
    'SST0701',
    'SST0634',
    'SST0632',
    'SST0603',
    'SST0605',
    'SST0720',
  ]),
  fixes(request: FixRequest): readonly Fix[] {
    switch (request.diagnostic.code) {
      case 'SST0610':
        return stillWobble(request);
      case 'SST0611':
        return instantFade(request);
      case 'SST0701':
        return surroundAsWritten(request);
      case 'SST0632':
        return safeLastTap(request);
      case 'SST0603':
        return inLineTremolo(request);
      case 'SST0605':
        return fastestTempo(request);
      case 'SST0720':
        return countedInstrument(request);
      default:
        return maskedEchoDelay(request);
    }
  },
};
