/** `SST0591` — a song whose `#samples` lists a sample bank, which the library keeps as a `.brr` for each sample in it. */

import { SST } from '@amk/core/messages/sst';
import type { Diagnostic } from '@amk/core/types';
import type { Token, TokenIndex } from '@amk/tokens';
import { quotedSamples } from './quoted-samples';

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

  return quotedSamples(text, index)
    .filter(({ name, block }) => block === '#samples' && banks.has(name))
    .map(({ token, name }) => ({ token, bank: name }));
}

export function bankLists(text: string, index: TokenIndex, banks: SplitBanks): Diagnostic[] {
  return listedBanks(text, index, banks).map(({ token, bank }) => ({
    severity: 'warning',
    code: 'SST0591',
    message: SST['0591'](bank),
    span: { start: token.start, end: token.end, line: token.line },
  }));
}
