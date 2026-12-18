/**
 * Fixes to the `#samples` list: a sample the song uses added to it, `#default` put first where a
 * stock instrument reaches past the list's end, and a bank's samples listed one by one.
 */

import { EMPTY_SAMPLE_NAME, bankSlotName } from '@amk/core/hardcoded-tables';
import { insertAt, spliceRange } from '@amk/tokens/edits';
import { listedBanks } from '../../../state/bank-lists';
import type { Fix, FixRequest } from './fixes';
import {
  appendEntry,
  directives,
  eolOf,
  firstChannelMarker,
  indentOf,
  lineEnd,
  lineStart,
  makeFix,
  onlyBlock,
  prependEntry,
  quoted,
  textOf,
  tokenBefore,
} from './fix-text';

/** The group every stock instrument's sample is in, and so the one the list has to open with. */
const DEFAULT_GROUP = '#default';

/**
 * AMK0089, AMK0132: the sample the parser had just read, added to `#samples`. AMK0132's span
 * covers the sample load's `(` and its string (`parser.ts:2173`), AMK0089's stands just after it.
 */
function missingSample({ diagnostic, context }: FixRequest): Fix[] {
  const song = context.compiled;
  const token = song && tokenBefore(song.index, diagnostic.span.end, 'string');
  if (!song || !token || song.text.slice(token.end, diagnostic.span.start).trim() !== '') {
    return [];
  }

  const name = quoted(song.text, token);
  if (!context.sampleNames.includes(name)) {
    return [];
  }

  const entry = `"${name}"`;
  const summary = $localize`:@@output.fix.add-sample:output.fix.add-sample ${entry}:sample:`;
  const block = onlyBlock(song, '#samples');
  if (block !== null) {
    // A list written after the use cannot be what the use reads.
    return block.close.start < token.start
      ? [makeFix(song.text, summary, [appendEntry(song, block.open, block.close, entry)])]
      : [];
  }

  if (directives(song.index, song.text, '#samples').length > 0) {
    return [];
  }

  // A new list goes above whatever reads it first: the `#instruments` block or the music.
  const readers = [
    directives(song.index, song.text, '#instruments')[0],
    firstChannelMarker(song.index, song.text),
  ].filter((each) => each !== undefined && each !== null);
  const at = Math.min(token.start, ...readers.map((each) => each.start));
  const line = eolOf(song.text);
  const list = ['#samples', '{', `\t${DEFAULT_GROUP}`, `\t${entry}`, '}', ''].join(line);
  return [makeFix(song.text, summary, [insertAt(lineStart(song.text, at), list)])];
}

/** AMK0109: `#default` first in the list, so `@0`-`@29` find their samples where they expect. */
function missingDefault({ context }: FixRequest): Fix[] {
  const song = context.compiled;
  const block = song && onlyBlock(song, '#samples');
  if (!song || !block) {
    return [];
  }

  const listed = song.index.tokens.some(
    (token) =>
      token.start > block.open.end &&
      token.end <= block.close.start &&
      textOf(song.text, token) === DEFAULT_GROUP,
  );
  if (listed) {
    return [];
  }

  return [
    makeFix(song.text, $localize`:@@output.fix.add-default:output.fix.add-default`, [
      prependEntry(song, block.open, block.close, DEFAULT_GROUP),
    ]),
  ];
}

/**
 * SST0591: the bank's samples listed one by one in its place. Every slot keeps its place, a blank
 * one on the `EMPTY.brr` AddmusicK ships, so no sample number in the song moves.
 */
function splitBank({ diagnostic, context }: FixRequest): Fix[] {
  const { text, index } = context.live;
  const banks = context.banks ?? new Map<string, readonly (string | null)[]>();
  const listed = listedBanks(text, index, banks).find(
    ({ token }) => token.start === diagnostic.span.start,
  );
  if (!listed) {
    return [];
  }

  const { bank, token } = listed;
  const files = banks.get(bank) ?? [];
  const alone =
    text.slice(lineStart(text, token.start), token.start).trim() === '' &&
    /^\s*(;|$)/.test(text.slice(token.end, lineEnd(text, token.end)));
  const list = files
    .map((file) => `"${file ?? EMPTY_SAMPLE_NAME}"`)
    .join(alone ? `${eolOf(text)}${indentOf(text, token.start)}` : ' ');
  const slots = new Map(files.map((file, slot) => [`"${bankSlotName(bank, slot)}"`, file]));
  return [
    makeFix(text, $localize`:@@output.fix.split-bank:output.fix.split-bank ${bank}:bank:`, [
      spliceRange(text, token, list),
      ...index.tokens
        .filter((each) => each.kind === 'string' && slots.has(textOf(text, each)))
        .map((each) =>
          spliceRange(text, each, `"${slots.get(textOf(text, each)) ?? EMPTY_SAMPLE_NAME}"`),
        ),
    ]),
  ];
}

export const sampleFixes = {
  codes: new Set(['AMK0089', 'AMK0109', 'AMK0132', 'SST0591']),
  fixes(request: FixRequest): readonly Fix[] {
    switch (request.diagnostic.code) {
      case 'AMK0109':
        return missingDefault(request);
      case 'SST0591':
        return splitBank(request);
      default:
        return missingSample(request);
    }
  },
};
