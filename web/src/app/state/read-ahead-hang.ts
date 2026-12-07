/**
 * `SST0536` and `SST0539` — an `$E5` whose depth sends the driver's key-off read-ahead round the
 * same byte forever, which freezes the song, or to the wrong answer about a tie.
 *
 * The read-ahead steps over `$E5` as three bytes of its four and reads the depth as the next event
 * (`main.asm:3032-3039`). A depth of `$FF`, or a depth read as a command that steps it onto a later
 * `$FF`, is a length of 0, so it never moves again. The walk runs the driver's read-ahead after
 * every frame (`SongTimeline.readAheadHangs`); this names the `$E5` that put it out of step: the
 * last real one it passed, since until then it steps in line with the commands. Not judged: the
 * read-ahead inside remote code, which the walk does not follow, past the walk's first pass, and
 * through a loop or a call under the hot patch that opens its gates. A depth that steps the
 * read-ahead on to a tie that is not there, or past one that is, keys the note off at the wrong
 * time (`SongTimeline.readAheadMisreads`), and is named the same way.
 */

import { dollarHex } from '@amk/core/hex';
import { SST } from '@amk/core/messages/sst';
import type { CompileResult, Diagnostic, Span } from '@amk/core/types';
import type { SongTimeline } from '@amk/spc/song-walk';

/** Where `$E5`'s depth sits, which is where the read-ahead lands after it. */
const DEPTH_AT = 3;

/** The last real `$E5` the read-ahead passed, its span and its depth. */
function culprit(
  stepped: readonly number[],
  commands: ReadonlyMap<number, Span>,
  data: Uint8Array,
  aramAddress: number,
): { address: number; span: Span; depth: number } | null {
  const address = [...stepped].reverse().find((each) => commands.has(each));
  const span = address === undefined ? undefined : commands.get(address);
  if (address === undefined || span === undefined) {
    return null;
  }

  return { address, span, depth: data[address + DEPTH_AT - aramAddress] };
}

/** One finding per `$E5` written that freezes the song, on the command. */
export function readAheadHangs(
  timeline: SongTimeline,
  compiled: { result: CompileResult; aramAddress: number },
): Diagnostic[] {
  const { data, commandMap } = compiled.result;
  if (data === null || commandMap === null || timeline.readAheadHangs.length === 0) {
    return [];
  }

  const commands = new Map(commandMap.map((entry) => [entry.address, entry.span]));
  const found = new Map<number, Diagnostic>();
  for (const hang of timeline.readAheadHangs) {
    const tremolo = culprit(hang.stepped, commands, data, compiled.aramAddress);
    if (tremolo === null || found.has(tremolo.span.start)) {
      continue;
    }

    found.set(tremolo.span.start, {
      severity: 'severe',
      code: 'SST0536',
      message:
        hang.at === tremolo.address + DEPTH_AT
          ? SST['0536.depth']()
          : SST['0536.lands'](dollarHex(tremolo.depth)),
      span: { ...tremolo.span },
    });
  }

  return [...found.values()];
}

/** One finding per `$E5` written that changes a key-off, on the command. */
export function readAheadMisreads(
  timeline: SongTimeline,
  compiled: { result: CompileResult; aramAddress: number },
): Diagnostic[] {
  const { data, commandMap } = compiled.result;
  if (data === null || commandMap === null || timeline.readAheadMisreads.length === 0) {
    return [];
  }

  const commands = new Map(commandMap.map((entry) => [entry.address, entry.span]));
  const found = new Map<number, Diagnostic>();
  for (const misread of timeline.readAheadMisreads) {
    const tremolo = culprit(misread.stepped, commands, data, compiled.aramAddress);
    if (tremolo === null || found.has(tremolo.span.start)) {
      continue;
    }

    const depth = dollarHex(tremolo.depth);
    found.set(tremolo.span.start, {
      severity: 'warning',
      code: 'SST0539',
      message: misread.holds ? SST['0539.holds'](depth) : SST['0539.breaks-tie'](depth),
      span: { ...tremolo.span },
    });
  }

  return [...found.values()];
}
