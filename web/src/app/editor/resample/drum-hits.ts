/**
 * Drum hits written as notes on an `#instruments` entry. `@21`-`@29` play one fixed note whatever letter
 * is written, so each hit's letter becomes that note, with the octave put back where something reads it.
 */

import { PITCH_TABLE } from '@amk/core/hardcoded-tables';
import type { NoteAddress } from '@amk/core/types';
import type { Command, Token } from '@amk/tokens';
import { type Edit, spliceOut, spliceRange } from '@amk/tokens/edits';
import type { ScannedText } from '../../output/diagnostics-list/fixes/fixes';

const NOTE_NAMES = ['c', 'c+', 'd', 'd+', 'e', 'f', 'f+', 'g', 'g+', 'a', 'a+', 'b'];

/** What may stand between two hits and leave the instrument the first loaded as it was. */
const KEEPS_INSTRUMENT: ReadonlySet<Token['kind']> = new Set([
  'comment',
  'rest',
  'tie',
  'octave',
  'octaveShift',
  'defaultLength',
  'volume',
  'globalVolume',
  'pan',
  'tempo',
  'quantize',
  'number',
  'hexNumber',
]);

/** What reads the octave standing in front of it, or could. */
const READS_OCTAVE: ReadonlySet<Token['kind']> = new Set([
  'note',
  'hexNote',
  'octaveShift',
  'replacement',
]);

/** One hit to rewrite: its entry in the note map, and the instrument and note byte it becomes. */
export interface DrumHit {
  note: NoteAddress;
  /** The `@21`-`@29` it was written under. */
  drum: number;
  instrument: number;
  byte: number;
  /** Semitones added to the letter for what the compiler takes off it again, as `h` does. */
  shift: number;
}

const keyOf = (hit: DrumHit): number => hit.byte + hit.shift - 0x80;

/** `octave` as MML: `o` reaches 0 to 6, and `>` and `<` one either side (`parser.ts:parseOctave`). */
function octaveText(octave: number): string {
  return octave > 6 ? 'o6>' : octave < 0 ? 'o0<' : `o${octave}`;
}

/** The octave in force where `note` was written as `letter` and its accidental. */
function octaveOf(note: NoteAddress, letter: string): number {
  const accidental = letter[1] === '+' ? 1 : letter[1] === '-' ? -1 : 0;
  const base = PITCH_TABLE[letter.toLowerCase().charCodeAt(0) - 0x61];
  return (note.written - 0x80 - base - accidental) / 12 + 1;
}

/**
 * The edits that write `hits`, in source order, as their notes; `null` where one cannot be, its
 * letter standing in a replacement or its pitch past what an octave reaches.
 */
export function drumHitEdits(
  { text, index }: ScannedText,
  hits: readonly DrumHit[],
): Edit[] | null {
  const edits: (Edit | null)[] = [];
  const spent = new Set<Command>();
  const instruments = index.commands.filter((each) => each.kind === '@');
  // Looked up per hit, and a song can have thousands of either.
  const tokenAfter = (offset: number): number => {
    let low = 0;
    let high = index.tokens.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (index.tokens[mid].start < offset) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low;
  };

  /** How many of `instruments` stand before the hit. */
  let reached = 0;
  /** The octave the text so far leaves standing, or `null` for the one the song wrote. */
  let left: number | null = null;
  for (const [i, hit] of hits.entries()) {
    const { span } = hit.note;
    const letter = /^[a-g][+-]?/i.exec(text.slice(span.start, span.end))?.[0];
    const octave = Math.floor(keyOf(hit) / 12) + 1;
    if (letter === undefined || octave < 0 || octave > 6) {
      return null;
    }

    const before = hits[i - 1];
    const between = before
      ? index.tokens.slice(tokenAfter(before.note.span.end), tokenAfter(span.start))
      : null;

    // The `@21` the hit is under. Nothing else reads it: the compiler forgets a drum at its first
    // hit, and the channels that keep it play every note as one.
    while (reached < instruments.length && instruments[reached].span.start < span.start) {
      reached++;
    }

    const at = instruments[reached - 1] as Command | undefined;
    const drum = at && !spent.has(at) && at.args[0]?.value === hit.drum ? at : undefined;
    if (drum) {
      if (drum.replacement !== undefined || drum.args[0].replacement !== undefined) {
        return null;
      }

      spent.add(drum);
    }

    const loaded =
      before?.instrument === hit.instrument &&
      between!.every((token) => KEEPS_INSTRUMENT.has(token.kind));
    const load = loaded ? '' : `@${hit.instrument}`;
    const written = octaveOf(hit.note, letter);
    let pitch = NOTE_NAMES[keyOf(hit) % 12];
    if ((left ?? written) !== octave) {
      pitch = `${octaveText(octave)}${pitch}`;
    }

    if (drum && load !== '' && text.slice(drum.span.end, span.start).trim() === '') {
      edits.push(spliceRange(text, drum.span, load));
    } else {
      if (drum) {
        edits.push(spliceOut(text, drum.span));
      }

      pitch = load === '' ? pitch : `${load} ${pitch}`;
    }

    edits.push(spliceRange(text, { ...span, end: span.start + letter.length }, pitch));

    const reader = index.tokens
      .slice(tokenAfter(span.end))
      .find((token) => token.kind === 'octave' || READS_OCTAVE.has(token.kind));
    left = reader?.start === hits[i + 1]?.note.span.start ? octave : null;
    if (left === null && reader && reader.kind !== 'octave' && octave !== written) {
      const gap = /\s/.test(text[span.end] ?? ' ') ? '' : ' ';
      edits.push({
        span: { ...span, start: span.end },
        text: ` ${octaveText(written)}${gap}`,
        expect: '',
      });
    }
  }

  return edits.filter((edit) => edit !== null);
}
