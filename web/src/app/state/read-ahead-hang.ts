/**
 * `SST0536` — an `$E5` whose depth sends the driver's key-off read-ahead round the same byte
 * forever, which freezes the song.
 *
 * The read-ahead steps over `$E5` as three bytes of its four and reads the depth as the next event
 * (`main.asm:3032-3039`). A depth of `$FF`, or a depth read as a command that steps it onto a later
 * `$FF`, is a length of 0, so it never moves again. The walk runs the driver's read-ahead after
 * every frame (`SongTimeline.readAheadHangs`); this names the `$E5` that put it out of step: the
 * last real one it passed, since until then it steps in line with the commands. Not judged: the
 * read-ahead inside remote code, which the walk does not follow, past the walk's first pass, and
 * through a loop or a call under the hot patch that opens its gates.
 */

import { dollarHex } from '@amk/core/hex';
import { SST } from '@amk/core/messages/sst';
import type { CompileResult, Diagnostic, Span } from '@amk/core/types';
import type { SongTimeline } from '@amk/spc/song-walk';

/** Where `$E5`'s depth sits, which is where the read-ahead lands after it. */
const DEPTH_AT = 3;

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
    const tremolo = [...hang.stepped].reverse().find((address) => commands.has(address));
    const span: Span | undefined = tremolo === undefined ? undefined : commands.get(tremolo);
    if (tremolo === undefined || span === undefined || found.has(span.start)) {
      continue;
    }

    const depth = data[tremolo + DEPTH_AT - compiled.aramAddress];
    found.set(span.start, {
      severity: 'severe',
      code: 'SST0536',
      message:
        hang.at === tremolo + DEPTH_AT ? SST['0536.depth']() : SST['0536.lands'](dollarHex(depth)),
      span: { ...span },
    });
  }

  return [...found.values()];
}
