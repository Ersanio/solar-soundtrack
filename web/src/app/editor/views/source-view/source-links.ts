/** What Ctrl+click in the MML goes to: a custom instrument's entry, or a sample's row in the Samples tab. */

import type { Span } from '@amk/core/types';
import type { TokenIndex } from '@amk/tokens';
import { customDefinition } from '@amk/tokens/commands/instruments';
import { quotedSamples } from '../../../state/quoted-samples';

/** A piece of the text that goes somewhere: to another `entry` of it, or to a `sample` of the library. */
export type SourceLink =
  { kind: 'instrument'; span: Span; entry: Span } | { kind: 'sample'; span: Span; sample: string };

/**
 * The link whose text holds the character at `offset`, or `null`. `rowOf` is the library's file for
 * a written name, `null` for one it does not have.
 *
 * Not `commandAt`, which counts a command's end as its own, so the left edge of the `@31` in
 * `@30@31` would answer `@30`.
 */
export function sourceLinkAt(
  text: string,
  index: TokenIndex,
  offset: number,
  rowOf: (name: string) => string | null,
): SourceLink | null {
  const holds = ({ start, end }: { start: number; end: number }) => offset >= start && offset < end;

  for (const command of index.commands) {
    const entry = holds(command.span) ? customDefinition(command, index.instruments) : null;
    if (entry) {
      return { kind: 'instrument', span: command.span, entry: entry.span };
    }
  }

  const quoted = quotedSamples(text, index).find(({ token }) => holds(token));
  const sample = quoted ? rowOf(quoted.name) : null;
  if (!quoted || sample === null) {
    return null;
  }

  const { start, end, line } = quoted.token;
  return { kind: 'sample', span: { start, end, line }, sample };
}
