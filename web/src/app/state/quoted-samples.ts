/** The sample names a song writes in quotes, in its `#samples` and `#instruments` blocks. */

import type { Token, TokenIndex } from '@amk/tokens';

export interface QuotedSample {
  token: Token;
  /** What is between the quotes. */
  name: string;
  block: '#samples' | '#instruments';
}

/** Every quoted name in a `#samples` or `#instruments` block, in the order written. */
export function quotedSamples(text: string, index: TokenIndex): QuotedSample[] {
  const found: QuotedSample[] = [];
  let block: QuotedSample['block'] | null = null;
  for (const token of index.tokens) {
    const written = text.slice(token.start, token.end);
    if (token.kind === 'directive') {
      const directive = written.toLowerCase();
      // Any other leaves the block open: `#default` is written inside one.
      if (directive === '#samples' || directive === '#instruments') {
        block = directive;
      }
    } else if (written === '}') {
      block = null;
    } else if (block && token.kind === 'string') {
      found.push({ token, name: written.slice(1, -1), block });
    }
  }

  return found;
}
