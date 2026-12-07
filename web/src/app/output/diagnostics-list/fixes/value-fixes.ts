/**
 * Fixes that rewrite one command's values to ones that do what was written: a still vibrato's or
 * tremolo's depth zeroed, a fade over 0 ticks given 1, `y`'s surround written as what it compiles
 * to, an echo delay written as the four bits the driver keeps, a `$F5`'s last coefficient a step
 * off `$80`, and a tremolo depth that freezes the song written as `$FE`.
 */

import { FIRST_VCMD, VCMD } from '@amk/core/hardcoded-tables';
import { dollarHex } from '@amk/core/hex';
import { FIR_TAPS } from '@amk/spc/fir';
import { argEditable, argumentText, spliceArg, spliceArgs } from '@amk/tokens/edits';
import { fadeDurationAt, surroundAsCompiled, wobbleOf } from '@amk/tokens/value-hazards';
import type { Fix, FixRequest } from './fixes';
import { commandOf, makeFix, nextOnChannel } from './fix-text';

/** `$E5`'s depth, and the one-byte `$FE` the key-off read-ahead steps over back into line. */
const TREMOLO_DEPTH = 2;
const IN_LINE_DEPTH = 0xfe;

/** The four bits `ModifyEchoDelay` keeps (`main.asm:2606`). */
const ECHO_DELAY_MASK = 0x0f;

/** The last tap, whose product wraps at `$80` (`SPC_DSP.cpp:671`), and the step that does not. */
const LAST_TAP = FIR_TAPS - 1;
const WRAPPING_TAP = 0x80;
const SAFE_TAP = 0x81;

/**
 * SST0521: the depth zeroed, which plays the same where the next thing the channel plays is a note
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

/** SST0522: a duration of 1, which sets the value on the next tick, as the porter asked for it. */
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

/** SST0525: the two surround arguments written as the byte AddmusicK compiles them to. */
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

/** SST0526: the delay the driver plays, so AddmusicK reserves only the buffer that needs. */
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
 * SST0529 (last): `$80` written as `$81`, a hair smaller, which the DSP multiplies without wrapping.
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
 * SST0536: the depth written as `$FE`, pitch envelope off to the read-ahead, which steps over its one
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

export const valueFixes = {
  codes: new Set(['SST0521', 'SST0522', 'SST0525', 'SST0526', 'SST0529', 'SST0536']),
  fixes(request: FixRequest): readonly Fix[] {
    switch (request.diagnostic.code) {
      case 'SST0521':
        return stillWobble(request);
      case 'SST0522':
        return instantFade(request);
      case 'SST0525':
        return surroundAsWritten(request);
      case 'SST0529':
        return safeLastTap(request);
      case 'SST0536':
        return inLineTremolo(request);
      default:
        return maskedEchoDelay(request);
    }
  },
};
