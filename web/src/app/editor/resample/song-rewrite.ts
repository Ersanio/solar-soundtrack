/**
 * A song rewritten for samples that have been resampled: every tuning that plays one scaled with it,
 * and a stock instrument that plays one given an `#instruments` entry of its own to be tuned in.
 *
 * Every edit is against the one text, so a rewrite is one undo step. A song whose instruments moved
 * is first compiled untuned and held to playing every note as it did before.
 */

import {
  DEFAULT_TRANSPOSE,
  FIRST_PERCUSSION_INSTRUMENT,
  FIRST_PERCUSSION_NOTE,
  INSTRUMENT_TO_SAMPLE,
} from '@amk/core/hardcoded-tables';
import { hex2 } from '@amk/core/hex';
import type { CompileResult, NoteAddress } from '@amk/core/types';
import { compareSongs } from '@amk/optimize/equivalence';
import {
  FIRST_CUSTOM_INSTRUMENT,
  type InstrumentEntry,
  type InstrumentTables,
} from '@amk/spc/instruments';
import { INSTRUMENT_SLOT } from '@amk/spc/slots';
import { type SongTimeline, walkSong } from '@amk/spc/song-walk';
import { type Token, tokenize } from '@amk/tokens';
import {
  type Edit,
  insertAt,
  spliceArg,
  spliceArgs,
  spliceInstrumentBytes,
  spliceInstrumentSample,
  spliceRange,
} from '@amk/tokens/edits';
import { applied } from '../../output/diagnostics-list/fixes/fix-diff';
import {
  appendEntry,
  blockAfter,
  directives,
  eolOf,
  firstChannelMarker,
  lineEnd,
  lineStart,
  textOf,
} from '../../output/diagnostics-list/fixes/fix-text';
import type { ScannedText } from '../../output/diagnostics-list/fixes/fixes';
import { type DrumHit, drumHitEdits } from './drum-hits';
import { Retuner } from './retune';
import type { ExactTuning } from './sample-original';

/** What a rewrite reads beside the moves. */
export interface SongSetup {
  text: string;
  /** Compiles a text with the library's samples and every {@link SampleMove.to}. */
  compile: (text: string) => CompileResult;
  aramAddress: number;
  tables: InstrumentTables;
  /** The library file behind one of the compiler's sample names. */
  fileOf: (name: string) => string;
}

/** One sample resampled. */
export interface SampleMove {
  file: string;
  /** The file the song plays it from afterwards: `file` again, or a copy under another name. */
  to: string;
  /** How much slower or faster it is to be played, 1 to leave every tuning alone. */
  ratio: number;
  tunings: readonly ExactTuning[];
}

/** Why a song was left as it is. */
export type Refusal =
  /** It has errors, so nothing says what it plays. */
  | 'errors'
  /** What plays the sample comes out of a replacement, or is written some way an edit cannot reach. */
  | 'unreachable'
  /** Tuned up, it would need more than `$FF $FF`. */
  | 'tuning'
  /** The rewrite would not play as the song does. */
  | 'different';

export interface SongRewrite {
  /** Sorted, apart, and against {@link SongSetup.text}. */
  edits: Edit[];
  /** By {@link SampleMove.to}: what each of its tunings stands for now. */
  tunings: ReadonlyMap<string, readonly ExactTuning[]>;
  /** By {@link SampleMove.to}: how many cents out the worst of its tunings is, where that can be heard. */
  cents: ReadonlyMap<string, number>;
}

type Moves = ReadonlyMap<string, SampleMove>;

/** A sample load as `parser.ts:parseSampleLoad` reads it. */
const SAMPLE_LOAD = /^\((@\d+|"[^"]*"),\s*(\$[0-9a-f]+)\)$/i;
const WRITTEN_INSTRUMENT = /^@@?\d+$/;

/** The edits that move `setup`'s song onto `moves`, or why it cannot be moved. */
export function rewriteSong(
  setup: SongSetup,
  moves: readonly SampleMove[],
): SongRewrite | { refused: Refusal } {
  const before = setup.compile(setup.text);
  if (!before.data || !before.sampleList || !before.commandMap || !before.noteMap) {
    return { refused: 'errors' };
  }

  const moved: Moves = new Map(moves.map((move) => [move.file, move]));
  const song = new SongReading(setup, before, moved);
  const untuned = song.edits(false);
  if (typeof untuned === 'string') {
    return { refused: untuned };
  }

  let shifts: number[] = [];
  if (song.renumbers()) {
    // The letter a drum's note takes depends on what `h` and the tunings in force take off it, so it
    // is read back from a compile rather than worked out here.
    const first = song.compiled(untuned.edits);
    const notes = first?.noteMap && sourceOrder(first.noteMap);
    if (notes?.length !== song.notes.length) {
      return { refused: 'different' };
    }

    shifts = song.hits.map((hit) => hit.byte - notes[song.notes.indexOf(hit.note)].note);
    const proof = song.edits(false, shifts);
    if (typeof proof === 'string') {
      return { refused: proof };
    }

    const after = song.compiled(proof.edits);
    if (!after?.data || !song.playsAlike(after)) {
      return { refused: 'different' };
    }
  }

  const tuned = song.edits(true, shifts);
  if (typeof tuned === 'string') {
    return { refused: tuned };
  }

  return tuned.edits.length > 0 && !song.compiled(tuned.edits)?.data
    ? { refused: 'different' }
    : tuned;
}

function sourceOrder<T extends { span: { start: number } }>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => a.span.start - b.span.start);
}

/** The song as it stands, and the edits the moves ask of it. */
class SongReading {
  private readonly scan: ScannedText;
  private readonly data: Uint8Array;
  /** The library file at each sample number. */
  private readonly files: readonly string[];
  private readonly timeline: SongTimeline;
  /** Every note, rest and tie in source order. */
  readonly notes: readonly NoteAddress[];
  /** Every drum hit on a moved sample in source order, as {@link edits} last read them. */
  hits: readonly DrumHit[] = [];
  /** The `#instruments` entry each stock instrument on a moved sample becomes. */
  private numbers: ReadonlyMap<number, number> = new Map();

  constructor(
    private readonly setup: SongSetup,
    private readonly before: CompileResult,
    private readonly moved: Moves,
  ) {
    this.scan = { text: setup.text, index: tokenize(setup.text) };
    this.data = before.data!;
    this.files = before.sampleList!.map(setup.fileOf);
    this.timeline = walkSong(this.data, setup.aramAddress);
    this.notes = sourceOrder(before.noteMap!);
  }

  compiled(edits: readonly Edit[]): CompileResult | null {
    const result = this.setup.compile(applied(this.setup.text, edits));
    return result.ok ? result : null;
  }

  /** Whether the moves change which instrument or sample number anything plays. */
  renumbers(): boolean {
    return this.numbers.size > 0 || this.copies().length > 0;
  }

  /** The files the moves add to the song's `#samples`, in the order they are listed. */
  private copies(): string[] {
    return [...this.moved.values()]
      .filter((move) => move.to !== move.file && this.files.includes(move.file))
      .map((move) => move.to)
      .filter((to) => !this.before.sampleList!.includes(to));
  }

  playsAlike(after: CompileResult): boolean {
    const files = (after.sampleList ?? []).map(this.setup.fileOf);
    const { aramAddress, tables } = this.setup;
    return (
      compareSongs(this.data, aramAddress, after.data!, aramAddress, {
        instrument: (n) => this.numbers.get(n) ?? n,
        drum: (percussion) =>
          this.numbers.has(FIRST_PERCUSSION_INSTRUMENT + percussion)
            ? tables.percussion[percussion].note!
            : null,
        sample: (srcn) => {
          const move = this.moved.get(this.files[srcn]);
          return !move || move.to === move.file ? srcn : files.indexOf(move.to);
        },
      }) === null
    );
  }

  /** Every edit the moves ask for, its tunings scaled or, for the proof, as they were. */
  edits(tuned: boolean, shifts: readonly number[] = []): SongRewrite | Refusal {
    const retuners = new Map(
      [...this.moved.values()].map((move) => [
        move.file,
        new Retuner(tuned ? move.ratio : 1, move.tunings),
      ]),
    );
    const groups: (Edit | null)[][] = [this.listEdits()];
    for (const part of [
      this.entryEdits(retuners),
      this.stockEdits(retuners, shifts),
      this.loadEdits(retuners),
    ]) {
      if (typeof part === 'string') {
        return part;
      }

      groups.push(part);
    }

    const edits = groups
      .flat()
      .filter((edit) => edit !== null)
      .sort((a, b) => a.span.start - b.span.start || a.span.end - b.span.end);
    if (edits.some((edit, i) => i > 0 && edit.span.start < edits[i - 1].span.end)) {
      return 'unreachable';
    }

    const tunings = new Map<string, readonly ExactTuning[]>();
    const cents = new Map<string, number>();
    for (const move of this.moved.values()) {
      const retuner = retuners.get(move.file)!;
      const heard = retuner.heardCents();
      tunings.set(move.to, retuner.tunings);
      if (heard !== null) {
        cents.set(move.to, heard);
      }
    }

    return { edits, tunings, cents };
  }

  /** The `#instruments` entries on a moved sample. */
  private entryEdits(retuners: ReadonlyMap<string, Retuner>): (Edit | null)[] | Refusal {
    const { text, index } = this.scan;
    const customs = this.timeline.customInstruments;
    if (customs.length !== index.instruments.length) {
      // An `#if` left some of a block out, so an entry's place in the text is not its number.
      return 'unreachable';
    }

    const edits: (Edit | null)[] = [];
    for (const [i, entry] of index.instruments.entries()) {
      const [srcn, , , , multiplier, sub] = customs[i];
      const move = srcn < 0x80 ? this.moved.get(this.files[srcn]) : undefined;
      if (!move) {
        continue;
      }

      if (move.to !== move.file) {
        edits.push(spliceInstrumentSample(text, entry, `"${move.to}"`));
      }

      const written = multiplier * 256 + sub;
      const total = retuners.get(move.file)!.scale(written, 1);
      if (total === null) {
        return 'tuning';
      }

      if (total !== written) {
        const edit = spliceInstrumentBytes(text, entry, [null, null, null, ...tuningText(total)]);
        if (!edit) {
          return 'unreachable';
        }

        edits.push(edit);
      }
    }

    return edits;
  }

  /** The move of the sample stock instrument `n` plays. */
  private moveOf(n: number): SampleMove | undefined {
    const stock = n < DEFAULT_TRANSPOSE.length || n >= FIRST_PERCUSSION_INSTRUMENT;
    return stock && n < FIRST_CUSTOM_INSTRUMENT
      ? this.moved.get(this.files[INSTRUMENT_TO_SAMPLE[n]] ?? '')
      : undefined;
  }

  /**
   * The stock instruments on a moved sample: each given an entry holding the driver's own bytes, and
   * every `@`, `$DA` and drum hit that names it moved there.
   */
  private stockEdits(
    retuners: ReadonlyMap<string, Retuner>,
    shifts: readonly number[],
  ): (Edit | null)[] | Refusal {
    const { text, index } = this.scan;
    const { melodic, percussion } = this.setup.tables;
    const loads = this.before.commandMap!.flatMap((command) => {
      const at = command.address - this.setup.aramAddress;
      const n = this.data[at] === 0xda ? this.data[at + 1] : null;
      return n !== null && this.moveOf(n) ? [{ n, span: command.span }] : [];
    });
    const drums = this.notes.flatMap((note) => {
      const n = note.note - FIRST_PERCUSSION_NOTE + FIRST_PERCUSSION_INSTRUMENT;
      return note.note >= FIRST_PERCUSSION_NOTE && this.moveOf(n) ? [{ n, note }] : [];
    });
    // A channel that never writes an `@` plays `@0` (`main.asm:2321`).
    const unset = new Set(
      this.timeline.notes
        .filter(({ state, origins }) => state.instrument === 0 && origins[INSTRUMENT_SLOT] === null)
        .filter(() => this.moveOf(0))
        .map((note) => note.channel),
    );

    const named = [...loads, ...drums].map((each) => each.n);
    const used = [...new Set(unset.size > 0 ? [0, ...named] : named)].sort((a, b) => a - b);
    const first = FIRST_CUSTOM_INSTRUMENT + index.instruments.length;
    const numbers = new Map(used.map((n, i) => [n, first + i]));
    this.numbers = numbers;
    this.hits = drums.map(({ n, note }, i) => ({
      note,
      drum: n,
      instrument: numbers.get(n)!,
      byte: percussion[n - FIRST_PERCUSSION_INSTRUMENT].note!,
      shift: shifts[i] ?? 0,
    }));
    if (used.length === 0) {
      return [];
    }

    const edits: (Edit | null)[] = [];
    for (const { n, span } of loads) {
      const number = numbers.get(n)!;
      if (WRITTEN_INSTRUMENT.test(text.slice(span.start, span.end))) {
        edits.push(spliceRange(text, span, `@${number}`));
        continue;
      }

      const command = index.commands.find((each) => each.span.start === span.start);
      const edit = command?.vcmd === 0xda ? spliceArg(text, command, 0, `$${hex2(number)}`) : null;
      if (!edit) {
        return 'unreachable';
      }

      edits.push(edit);
    }

    const hits = drumHitEdits(this.scan, this.hits);
    if (!hits) {
      return 'unreachable';
    }

    for (const channel of unset) {
      const marker = index.tokens.find(
        (token) => token.kind === 'channel' && textOf(text, token).trim() === `#${channel}`,
      );
      if (!marker) {
        return 'unreachable';
      }

      const gap = /\s/.test(text[marker.end] ?? ' ') ? '' : ' ';
      edits.push(insertAt(marker.end, ` @${numbers.get(0)!}${gap}`));
    }

    const entries: string[] = [];
    const transposed: string[] = [];
    for (const n of used) {
      const entry: InstrumentEntry =
        n < FIRST_PERCUSSION_INSTRUMENT ? melodic[n] : percussion[n - FIRST_PERCUSSION_INSTRUMENT];
      const move = this.moveOf(n)!;
      const total = retuners.get(move.file)!.scale(entry.tuning * 256 + entry.subTuning, 1);
      if (total === null) {
        return 'tuning';
      }

      const envelope = [entry.adsr1, entry.adsr2, entry.gain].map((byte) => `$${hex2(byte)}`);
      const sample = move.to === move.file ? `@${n}` : `"${move.to}"`;
      entries.push([sample, ...envelope, ...tuningText(total)].join(' '));
      // `parser.ts:parseNote` takes a stock instrument's transposition off every letter under it.
      const semitones = DEFAULT_TRANSPOSE[n] ?? 0;
      if (semitones !== 0) {
        transposed.push(`tuning[${numbers.get(n)!}]=${semitones}`);
      }
    }

    return [...edits, ...hits, ...this.addEntries(entries, transposed)];
  }

  /** `entries` at the end of the song's last `#instruments` block, or in one of its own, then `lines`. */
  private addEntries(entries: readonly string[], lines: readonly string[]): (Edit | null)[] {
    const { text } = this.scan;
    const eol = eolOf(text);
    const last = this.lastBlock('#instruments');
    if (last) {
      const { open, close } = last;
      const after = text.slice(close.end, lineEnd(text, close.end)).trim() !== '';
      const tail = lines.length > 0 && after ? eol : '';
      return [
        appendEntry(this.scan, open, close, entries.join(eol + entryIndent(text, open.end))),
        insertAt(close.end, lines.map((line) => eol + line).join('') + tail),
      ];
    }

    const block = ['#instruments', '{', ...entries.map((each) => `\t${each}`), '}', ...lines].join(
      eol,
    );
    const samples = this.lastBlock('#samples');
    return samples
      ? [insertAt(samples.close.end, `${eol}${eol}${block}${eol}`)]
      : [insertAt(this.headerEnd(), `${block}${eol}${eol}`)];
  }

  /** Each copy the moves make, listed last in `#samples` so no other sample's number moves. */
  private listEdits(): (Edit | null)[] {
    const { text } = this.scan;
    const added = this.copies().map((to) => `"${to}"`);
    if (added.length === 0) {
      return [];
    }

    const eol = eolOf(text);
    const block = this.lastBlock('#samples');
    if (block) {
      const entry = added.join(eol + entryIndent(text, block.open.end));
      return [appendEntry(this.scan, block.open, block.close, entry)];
    }

    // A song with no list has `#default`'s (Music.cpp:3064).
    const list = ['#samples', '{', '\t#default', ...added.map((each) => `\t${each}`), '}', '', ''];
    return [insertAt(this.headerEnd(), list.join(eol))];
  }

  /** The `$F3` loads of a moved sample, in either spelling, whose tuning is one byte. */
  private loadEdits(retuners: ReadonlyMap<string, Retuner>): (Edit | null)[] | Refusal {
    const { text, index } = this.scan;
    const edits: (Edit | null)[] = [];
    for (const { address, span } of sourceOrder(this.before.commandMap!)) {
      const at = address - this.setup.aramAddress;
      const move =
        this.data[at] === 0xf3 ? this.moved.get(this.files[this.data[at + 1]]) : undefined;
      if (!move) {
        continue;
      }

      const total = retuners.get(move.file)!.scale(this.data[at + 2] * 256, 256);
      if (total === null) {
        return 'tuning';
      }

      const tuning = total >> 8 === this.data[at + 2] ? null : `$${hex2(total >> 8)}`;
      if (tuning === null && move.to === move.file) {
        continue;
      }

      const load = SAMPLE_LOAD.exec(text.slice(span.start, span.end));
      if (load) {
        const name = move.to === move.file ? load[1] : `"${move.to}"`;
        edits.push(spliceRange(text, span, `(${name}, ${tuning ?? load[2]})`));
        continue;
      }

      const list = [...this.before.sampleList!, ...this.copies()];
      const srcn = move.to === move.file ? null : `$${hex2(list.indexOf(move.to))}`;
      const command = index.commands.find((each) => each.span.start === span.start);
      const edit = command?.vcmd === 0xf3 ? spliceArgs(text, command, [srcn, tuning]) : null;
      if (!edit) {
        return 'unreachable';
      }

      edits.push(edit);
    }

    return edits;
  }

  /** Where a new block goes: above the `#instruments` the song has, or else above the music. */
  private headerEnd(): number {
    const { text, index } = this.scan;
    const at =
      directives(index, text, '#instruments')[0] ??
      firstChannelMarker(index, text) ??
      index.commands[0]?.span;
    return lineStart(text, at?.start ?? text.length);
  }

  /** The last block under `word`, whose entries are the last the compiler reads. */
  private lastBlock(word: string): { open: Token; close: Token } | null {
    const { text, index } = this.scan;
    const found = directives(index, text, word).at(-1);
    return found ? blockAfter(index, text, found) : null;
  }
}

/** A tuning's two bytes, as `#instruments` writes them. */
function tuningText(total: number): [string, string] {
  return [`$${hex2(total >> 8)}`, `$${hex2(total & 0xff)}`];
}

/** The indentation of the entries after a block's `{`. */
function entryIndent(text: string, open: number): string {
  return /^[^\n]*\n([ \t]+)/.exec(text.slice(open))?.[1] ?? '\t';
}
