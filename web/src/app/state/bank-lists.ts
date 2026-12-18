/** `SST0591` — a song whose `#samples` lists a sample bank, which the library keeps as a `.brr` for each sample in it. */

import { SST } from '@amk/core/messages/sst';
import type { Diagnostic } from '@amk/core/types';
import type { Token, TokenIndex } from '@amk/tokens';

/** The files each bank was taken apart into, by slot, `null` for a blank one. */
export type SplitBanks = ReadonlyMap<string, readonly (string | null)[]>;

/** Every string in a `#samples` block that names one of `banks`. */
export function listedBanks(
  text: string,
  index: TokenIndex,
  banks: SplitBanks,
): { token: Token; bank: string }[] {
  if (banks.size === 0) {
    return [];
  }

  const found: { token: Token; bank: string }[] = [];
  let listing = false;
  for (const token of index.tokens) {
    const written = text.slice(token.start, token.end);
    if (token.kind === 'directive' && !listing) {
      listing = written.toLowerCase() === '#samples';
    } else if (written === '}') {
      listing = false;
    } else if (listing && token.kind === 'string' && banks.has(written.slice(1, -1))) {
      found.push({ token, bank: written.slice(1, -1) });
    }
  }

  return found;
}

export function bankLists(text: string, index: TokenIndex, banks: SplitBanks): Diagnostic[] {
  return listedBanks(text, index, banks).map(({ token, bank }) => ({
    severity: 'warning',
    code: 'SST0591',
    message: SST['0591'](bank),
    span: { start: token.start, end: token.end, line: token.line },
  }));
}
