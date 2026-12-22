/**
 * What the palette offers, and what each entry writes.
 *
 * Names are never restated here - they come from `vcmdName` / `LETTER_NAMES` at
 * render time, so an entry follows the dialect for free and cannot drift from
 * the inspector beside it. Neither is arity: an entry carries the argument bytes
 * it wants, and `palettetest` checks that count against `expectedArgs` at every
 * dialect rather than this file claiming one.
 *
 * **The catalogue offers the spelling a person writes.** Thirteen hex commands
 * have no entry because a letter or bracket form writes them - `t144` is `$E2`,
 * `[ ]4` is `$E9`, `(!1,1,24)` is `$FC`. `palettetest`'s `SUPERSEDED` table
 * names every one and proves the claim against the compiler rather than
 * asserting it, so the palette still covers all of `$DA`-`$FE` and a new VCMD
 * still fails the suite until it has a button.
 *
 * The defaults are chosen to be in range, musically neutral and safe to click
 * mid-playback - `$F1`'s feedback is zero and `$F5` is SMW's own filter, because
 * both of those feed `runaway-guard.ts`.
 */

import { VCMD } from '@amk/core/hardcoded-tables';
import { hexBytes } from '@amk/core/hex';
import { type CommandTarget, expectedArgs, LETTER_NAMES, vcmdName } from '@amk/tokens';
import {
  type Availability,
  type PaletteForm,
  type SyntaxForm,
  formAvailability,
} from '@amk/tokens/commands/availability';
import type { CommandGlyph } from './command-icon';
import type { CallVerdict, WrapKind, WrapVerdict } from './loop-wrap';

export type Category = 'notes' | 'volume' | 'pitch' | 'instrument' | 'echo' | 'loops' | 'misc';

/**
 * Offsets inside a snippet, not into the document - deliberately not `Span`,
 * which carries a line number this side of the insert cannot know.
 */
export interface TextRange {
  start: number;
  end: number;
}

/** What the bar can open: a category of the catalogue, or the porter's own pick from all of them. */
export type Shelf = Category | 'favorites';

export interface CategoryDef<Id extends Shelf = Category> {
  id: Id;
  label: string;
  icon: CommandGlyph;
}

export const CATEGORIES: readonly CategoryDef[] = [
  {
    id: 'notes',
    label: $localize`:@@palette.category.notes:palette.category.notes`,
    icon: 'beamed',
  },
  {
    id: 'volume',
    label: $localize`:@@palette.category.volume:palette.category.volume`,
    icon: 'speaker',
  },
  {
    id: 'pitch',
    label: $localize`:@@palette.category.pitch:palette.category.pitch`,
    icon: 'pitchLevels',
  },
  {
    id: 'instrument',
    label: $localize`:@@palette.category.instrument:palette.category.instrument`,
    icon: 'keys',
  },
  {
    id: 'echo',
    label: $localize`:@@palette.category.echo:palette.category.echo`,
    icon: 'echoRings',
  },
  {
    id: 'loops',
    label: $localize`:@@palette.category.loops:palette.category.loops`,
    icon: 'cycle',
  },
  { id: 'misc', label: $localize`:@@palette.category.misc:palette.category.misc`, icon: 'more' },
];

/** Every shelf on the bar, the porter's own first. */
export const SHELVES: readonly CategoryDef<Shelf>[] = [
  {
    id: 'favorites',
    label: $localize`:@@palette.category.favorites:palette.category.favorites`,
    icon: 'star',
  },
  ...CATEGORIES,
];

/** What a command is called on a plate joined to the one before it, whose name says the rest. */
const JOINED = {
  ticks: $localize`:@@palette.joined.ticks:palette.joined.ticks`,
  down: $localize`:@@palette.joined.down:palette.joined.down`,
  up: $localize`:@@palette.joined.up:palette.joined.up`,
  fade: $localize`:@@palette.joined.fade:palette.joined.fade`,
  off: $localize`:@@palette.joined.off:palette.joined.off`,
  global: $localize`:@@palette.joined.global:palette.joined.global`,
  fineTune: $localize`:@@palette.joined.fine-tune:palette.joined.fine-tune`,
  release: $localize`:@@palette.joined.release:palette.joined.release`,
  delay: $localize`:@@palette.joined.delay:palette.joined.delay`,
  subloop: $localize`:@@palette.joined.subloop:palette.joined.subloop`,
  call: $localize`:@@palette.joined.call:palette.joined.call`,
  reset: $localize`:@@palette.joined.reset:palette.joined.reset`,
};

/** What every entry says regardless of how it is spelled. */
interface Described {
  category: Category;
  icon: CommandGlyph;
  /**
   * One sentence, for someone who reads music rather than `Music.cpp`: what you
   * would *hear*, with no byte counts, argument names or AddmusicK jargon. It is
   * the whole of the hover text and the whole of the line under the strip.
   */
  blurb: string;
  /**
   * What its plate says where it is joined to the entry before it, in one housing: `Fade` beside
   * Volume, where its whole name would say Volume again. The readout says the name in full, and an
   * entry without one opens a housing of its own.
   */
  joined?: string;
  /**
   * In the catalogue, but never a button.
   *
   * The table answers two questions: what can I add, and what is this. Only
   * the first is a palette — {@link glyphOf} reads the same rows backwards to
   * name and draw a command already written in a song, and the coverage check
   * in `palettetest` counts them. A byte the driver does not implement has to
   * stay here for those and must not be offered, so it is withheld rather than
   * deleted; {@link OFFERED} is what the two strips read.
   *
   * It carries no {@link HexEntry.caveat}: nothing can hover a button that is
   * not drawn, so the warning is the diagnostic's alone. `palettetest` holds
   * every withheld entry to raising one.
   */
  withheld?: true;
}

interface HexEntry extends Described {
  kind: 'hex';
  vcmd: number;
  /** The bytes after the command byte, in order. */
  args: readonly number[];
  /**
   * What to know before writing the byte, said where it is read first.
   *
   * `availability` answers to AddmusicK, and `palettetest` holds it to that: a
   * `caution` has to produce a warning and an `ok` has to compile silently.
   * Neither fits a byte that compiles clean and jumps the SPC into the direct
   * page, nor one the dialect rewrites without a word, so those are said here.
   *
   * Only what `@amk/tokens/command-hazards` also raises, and `palettetest`
   * checks the two both ways round: a caveat with no diagnostic behind it, or a
   * diagnostic no button warns of, fails there. This is the sentence read before
   * the byte is written and `SST0600`, `SST0602` and `SST0700` the one read after, so it costs
   * the button nothing: a caveat does not colour it.
   */
  caveat?: (target: CommandTarget) => string | undefined;
  /**
   * A name for the button, where `VCMD_NAMES`' is not one.
   *
   * It calls both `$EF` and `$F1` "echo parameters", which is true - they are
   * two halves of one setting - and on a button that does not show the byte
   * leaves two identical labels, so these two say which half they are instead.
   */
  label?: string;
  /**
   * Distinguishes two buttons that write the same byte, and is required of them.
   *
   * `$ED` is the only one: its first argument's top bit picks ADSR or GAIN, two
   * envelopes that share nothing but an opcode, and one button that wrote
   * whichever the default happened to be was a button for neither.
   */
  id?: string;
}

/**
 * An entry that puts brackets round the notes the porter picked out rather than
 * dropping its snippet at a point. `loop-wrap.ts` is what it writes and why.
 *
 * {@link LetterEntry.snippet} stays the standalone spelling — it is what
 * `palettetest` compiles the entry as, and it is the same construct a wrap
 * writes with its body left out.
 */
interface Wrapping {
  wraps?: WrapKind;
}

/**
 * An entry that plays a body the song has already declared, so what it writes
 * depends on what stands above the caret rather than only on the dialect.
 * `loop-wrap.ts`'s `callVerdict` is that reading.
 *
 * A flag rather than a kind: there is one construct to write, `(n)m`, and the
 * number in it is the answer rather than a choice the button makes.
 */
interface Calling {
  calls?: true;
}

interface LetterEntry extends Described, Wrapping, Calling {
  kind: 'letter';
  /** The letter, which is also its key into `LETTER_NAMES` and `LETTER_PARAMS`. */
  id: string;
  snippet: string;
  /**
   * A name for the button, where `LETTER_NAMES`' is not one — as
   * {@link HexEntry.label} is for a byte.
   *
   * `[` is the only one. It writes both brackets, so "loop start" names half of
   * what the button does, and there is no `]` button beside it for the other
   * half to belong to.
   */
  label?: string;
  /**
   * The VCMD this spelling compiles to, where it compiles to one.
   *
   * Thirteen bytes have no button because a letter or bracket writes them, and
   * this is that claim - `palettetest` compiles both spellings and compares the
   * output byte for byte rather than taking it on trust. It is also how a
   * command read back out of a song finds its glyph: the roll meets `$E7` and
   * has to draw `v`'s speaker.
   */
  writes?: number;
}

interface SyntaxEntry extends Described, Wrapping, Calling {
  kind: 'syntax';
  id: string;
  /** As {@link LetterEntry.writes}. */
  writes?: number;
  /** Said in full, since no name table has a word for a spelling. */
  label: string;
  snippet: string;
  /** Which version rule governs it, or `null` when no dialect gates the form. */
  syntax: SyntaxForm | null;
  /**
   * The arguments to write as raw hex where the dialect refuses the spelling.
   *
   * Nothing here states arity: `expectedArgs` does, and its answer is also the
   * test for whether the fallback applies at all, since a byte that takes a
   * different number of arguments under a dialect is a different command there.
   */
  fallback?: readonly number[];
  /**
   * The command byte {@link fallback} writes, where {@link writes} is not it.
   *
   * `(!!n)` and `(!n,` are both `$FC`, and only one spelling may claim a byte -
   * `byWrites` and `palettetest` both read that claim, and the call is what a
   * `$FC` in a song usually is.
   */
  fallbackOf?: number;
  /**
   * Where in the song it is legal, when that is not everywhere. The two remote
   * forms are the only entries with an opinion, and it is `parseOpenParen`'s:
   * a definition has to precede every channel, and the reset form is a call, so
   * it has to follow one.
   */
  context?: 'before-channels' | 'channel';
}

type Entry = HexEntry | LetterEntry | SyntaxEntry;

const hex = (
  vcmd: number,
  args: readonly number[],
  rest: Omit<HexEntry, 'kind' | 'vcmd' | 'args'>,
): HexEntry => ({ kind: 'hex', vcmd, args, ...rest });

const letter = (
  id: string,
  snippet: string,
  rest: Described & { writes?: number; wraps?: WrapKind; label?: string },
): LetterEntry => ({
  kind: 'letter',
  id,
  snippet,
  ...rest,
});

/**
 * The catalogue, in the order the buttons appear.
 *
 * `$E5`'s first byte stays under `$80` and `$ED`'s outside `$80`-`$83` so that
 * under `#am4` neither default quietly becomes the sample-load or HFD form
 * (`parser.ts:parseHexCommand`, `parseHFDHex`).
 */
export const ENTRIES: readonly Entry[] = [
  // ─── Notes and timing ───────────────────────────────────────────────────
  letter('l', 'l8', {
    category: 'notes',
    icon: 'note',
    blurb: $localize`:@@palette.the-default-length-notes-take:palette.the-default-length-notes-take`,
  }),
  {
    kind: 'syntax',
    category: 'notes',
    id: 'l=',
    icon: 'noteTicks',
    label: $localize`:@@palette.default-length-in-ticks:palette.default-length-in-ticks`,
    joined: JOINED.ticks,
    blurb: $localize`:@@palette.sets-the-default-note-length:palette.sets-the-default-note-length`,
    snippet: 'l=48',
    syntax: 'exactLength',
  },
  letter('o', 'o4', {
    category: 'notes',
    icon: 'octave',
    blurb: $localize`:@@palette.which-octave-the-notes-after:palette.which-octave-the-notes-after`,
  }),
  letter('<', '<', {
    category: 'notes',
    icon: 'octaveDown',
    joined: JOINED.down,
    blurb: $localize`:@@palette.drops-everything-after-it-by:palette.drops-everything-after-it-by`,
  }),
  letter('>', '>', {
    category: 'notes',
    icon: 'octaveUp',
    joined: JOINED.up,
    blurb: $localize`:@@palette.lifts-everything-after-it-by:palette.lifts-everything-after-it-by`,
  }),
  letter('q', 'q7f', {
    category: 'notes',
    icon: 'staccato',
    blurb: $localize`:@@palette.how-much-of-each-note:palette.how-much-of-each-note`,
  }),
  letter('t', 't48', {
    category: 'notes',
    writes: VCMD.Tempo,
    icon: 'metronome',
    blurb: $localize`:@@palette.how-fast-the-song-plays:palette.how-fast-the-song-plays`,
  }),
  {
    kind: 'syntax',
    category: 'notes',
    id: 't,',
    writes: VCMD.TempoFade,
    icon: 'metronomeFade',
    label: $localize`:@@palette.tempo-fade:palette.tempo-fade`,
    joined: JOINED.fade,
    blurb: $localize`:@@palette.slides-the-tempo-to-a:palette.slides-the-tempo-to-a`,
    snippet: 't18,144',
    syntax: 'fade',
    fallback: [0x12, 0x90],
  },

  // ─── Volume and pan ─────────────────────────────────────────────────────
  letter('v', 'v200', {
    category: 'volume',
    writes: VCMD.Volume,
    icon: 'speaker',
    blurb: $localize`:@@palette.how-loud-this-channel-plays:palette.how-loud-this-channel-plays`,
  }),
  {
    kind: 'syntax',
    category: 'volume',
    id: 'v,',
    writes: VCMD.VolumeFade,
    icon: 'hairpin',
    label: $localize`:@@palette.volume-fade:palette.volume-fade`,
    joined: JOINED.fade,
    blurb: $localize`:@@palette.slides-this-channels-volume-over:palette.slides-this-channels-volume-over`,
    snippet: 'v18,200',
    syntax: 'fade',
    fallback: [0x12, 0xc8],
  },
  letter('w', 'w200', {
    category: 'volume',
    writes: VCMD.GlobalVolume,
    icon: 'speakerMaster',
    blurb: $localize`:@@palette.how-loud-the-whole-song:palette.how-loud-the-whole-song`,
  }),
  {
    kind: 'syntax',
    category: 'volume',
    id: 'w,',
    writes: VCMD.GlobalVolumeFade,
    icon: 'hairpinMaster',
    label: $localize`:@@palette.global-volume-fade:palette.global-volume-fade`,
    joined: JOINED.fade,
    blurb: $localize`:@@palette.slides-the-whole-song-louder:palette.slides-the-whole-song-louder`,
    snippet: 'w18,200',
    syntax: 'fade',
    fallback: [0x12, 0xc8],
  },
  letter('y', 'y10', {
    category: 'volume',
    writes: VCMD.Pan,
    icon: 'pan',
    blurb: $localize`:@@palette.set-the-channels-sound-position:palette.set-the-channels-sound-position`,
  }),
  hex(VCMD.PanFade, [0x18, 0x0a], {
    category: 'volume',
    icon: 'panFade',
    joined: JOINED.fade,
    blurb: $localize`:@@palette.slides-this-channels-sound-position:palette.slides-this-channels-sound-position`,
  }),
  hex(VCMD.Tremolo, [0x00, 0x12, 0x08], {
    category: 'volume',
    icon: 'tremolo',
    blurb: $localize`:@@palette.a-steady-wobble-in-volume:palette.a-steady-wobble-in-volume`,
  }),
  hex(VCMD.TremoloOff, [], {
    category: 'volume',
    icon: 'tremoloOff',
    joined: JOINED.off,
    blurb: $localize`:@@palette.stops-the-volume-wobble:palette.stops-the-volume-wobble`,
  }),

  // ─── Pitch ──────────────────────────────────────────────────────────────
  letter('h', 'h0', {
    category: 'pitch',
    icon: 'sharp',
    blurb: $localize`:@@palette.shifts-every-note-written-after:palette.shifts-every-note-written-after`,
  }),
  hex(VCMD.GlobalTranspose, [0x00], {
    category: 'pitch',
    icon: 'sharpMaster',
    joined: JOINED.global,
    blurb: $localize`:@@palette.shifts-the-pitch-up-or:palette.shifts-the-pitch-up-or`,
    // `parser.ts:parseHexCommand` (Music.cpp:1863) — Addmusic 4.05 stored one
    // more than was written, and AddmusicK reproduces it in silence. Below
    // `$F2`, so the non-native warning never covers it either; SST0700 does.
    caveat: (target) =>
      target.program === 1
        ? $localize`:@@palette.under-am4-the-compiler-adds:palette.under-am4-the-compiler-adds`
        : undefined,
  }),
  hex(VCMD.FineTune, [0x00], {
    category: 'pitch',
    icon: 'tuningFork',
    joined: JOINED.fineTune,
    blurb: $localize`:@@palette.nudges-the-pitch-by-a:palette.nudges-the-pitch-by-a`,
  }),
  letter('p', 'p12,8', {
    category: 'pitch',
    writes: VCMD.Vibrato,
    icon: 'wave',
    blurb: $localize`:@@palette.a-steady-wobble-in-pitch:palette.a-steady-wobble-in-pitch`,
  }),
  hex(VCMD.VibratoFade, [0x18], {
    category: 'pitch',
    icon: 'waveFade',
    joined: JOINED.fade,
    blurb: $localize`:@@palette.eases-the-vibrato-in-or:palette.eases-the-vibrato-in-or`,
  }),
  hex(VCMD.VibratoOff, [], {
    category: 'pitch',
    icon: 'waveOff',
    joined: JOINED.off,
    blurb: $localize`:@@palette.stops-the-pitch-wobble:palette.stops-the-pitch-wobble`,
  }),
  hex(VCMD.PitchBend, [0x00, 0x18, 0xa4], {
    category: 'pitch',
    icon: 'slide',
    blurb: $localize`:@@palette.slides-smoothly-from-the-note:palette.slides-smoothly-from-the-note`,
    // main.asm:3256-3287 — the per-tick read-ahead peeks for $DD and swallows
    // all four bytes, and its dispatch slot is $0000 for anything the command
    // loop reaches first. SST0602 is the same fact about a written one.
    caveat: () => $localize`:@@palette.write-it-directly-after-a:palette.write-it-directly-after-a`,
  }),
  hex(VCMD.PitchEnvelopeAttack, [0x00, 0x18, 0x02], {
    category: 'pitch',
    icon: 'envelopeUp',
    blurb: $localize`:@@palette.starts-with-the-specified-semitones:palette.starts-with-the-specified-semitones`,
  }),
  hex(VCMD.PitchEnvelopeRelease, [0x00, 0x18, 0x02], {
    category: 'pitch',
    icon: 'envelopeDown',
    joined: JOINED.release,
    blurb: $localize`:@@palette.starts-with-the-note-that:palette.starts-with-the-note-that`,
  }),
  hex(VCMD.PitchEnvelopeOff, [], {
    category: 'pitch',
    icon: 'envelopeOff',
    joined: JOINED.off,
    blurb: $localize`:@@palette.stops-the-pitch-bends-through:palette.stops-the-pitch-bends-through`,
  }),
  hex(VCMD.Arpeggio, [0x02, 0x06, 0xa4, 0xa7], {
    category: 'pitch',
    icon: 'arpeggio',
    blurb: $localize`:@@palette.cycles-quickly-through-a-set:palette.cycles-quickly-through-a-set`,
  }),

  // ─── Instrument ─────────────────────────────────────────────────────────
  letter('@', '@0', {
    category: 'instrument',
    writes: VCMD.Instrument,
    icon: 'keys',
    blurb: $localize`:@@palette.which-instrument-this-channel-plays:palette.which-instrument-this-channel-plays`,
  }),
  letter('n', 'n10', {
    category: 'instrument',
    writes: VCMD.Noise,
    icon: 'noise',
    blurb: $localize`:@@palette.swaps-the-instrument-for-white:palette.swaps-the-instrument-for-white`,
  }),
  hex(VCMD.Adsr, [0x3f, 0x4d], {
    id: 'adsr',
    category: 'instrument',
    icon: 'adsr',
    label: 'ADSR',
    blurb: $localize`:@@palette.how-a-note-swells-and:palette.how-a-note-swells-and`,
  }),
  hex(VCMD.Adsr, [0x8e, 0x7f], {
    id: 'gain',
    category: 'instrument',
    icon: 'gain',
    label: 'GAIN',
    joined: 'GAIN',
    blurb: $localize`:@@palette.drives-the-notes-loudness-directly:palette.drives-the-notes-loudness-directly`,
  }),
  hex(VCMD.SampleLoad, [0x00, 0x04], {
    category: 'instrument',
    icon: 'sample',
    blurb: $localize`:@@palette.swaps-the-sample-and-coarse:palette.swaps-the-sample-and-coarse`,
  }),

  // ─── Echo ───────────────────────────────────────────────────────────────
  hex(VCMD.EchoVolume, [0xff, 0x28, 0x28], {
    category: 'echo',
    icon: 'echo',
    label: $localize`:@@palette.echo-channels-volume:palette.echo-channels-volume`,
    blurb: $localize`:@@palette.adds-a-reverb-effect-for:palette.adds-a-reverb-effect-for`,
  }),
  hex(VCMD.EchoDelay, [0x02, 0x00, 0x00], {
    category: 'echo',
    icon: 'echoDelay',
    label: $localize`:@@palette.echo-delay-feedback:palette.echo-delay-feedback`,
    joined: JOINED.delay,
    blurb: $localize`:@@palette.how-far-behind-the-echo:palette.how-far-behind-the-echo`,
  }),
  hex(VCMD.EchoFade, [0x18, 0x28, 0x28], {
    category: 'echo',
    icon: 'echoFade',
    joined: JOINED.fade,
    blurb: $localize`:@@palette.fades-the-echo-to-the:palette.fades-the-echo-to-the`,
  }),
  hex(VCMD.EchoOff, [], {
    category: 'echo',
    icon: 'echoOff',
    joined: JOINED.off,
    blurb: $localize`:@@palette.turns-the-echo-off:palette.turns-the-echo-off`,
  }),
  hex(VCMD.Fir, [0xff, 0x08, 0x17, 0x24, 0x24, 0x17, 0x08, 0xff], {
    category: 'echo',
    icon: 'filter',
    blurb: $localize`:@@palette.shapes-the-tone-of-the:palette.shapes-the-tone-of-the`,
  }),

  // ─── Loops ──────────────────────────────────────────────────────────────
  // The two bracket forms go round the notes the porter picked out rather than
  // landing at a point, so both are greyed until something is selected.
  //
  // There is no `]` button: a wrap writes both brackets, so there is no lone
  // closing one left to write.
  letter('[', '[ ]2', {
    category: 'loops',
    writes: VCMD.CallLoop,
    wraps: 'loop',
    label: $localize`:@@palette.label.loop:palette.label.loop`,
    icon: 'repeatStart',
    blurb: $localize`:@@palette.repeats-the-notes-you-have:palette.repeats-the-notes-you-have`,
  }),
  {
    kind: 'syntax',
    category: 'loops',
    id: '[[',
    writes: VCMD.Subloop,
    wraps: 'subloop',
    icon: 'repeatNested',
    label: $localize`:@@palette.label.subloop:palette.label.subloop`,
    joined: JOINED.subloop,
    blurb: $localize`:@@palette.repeats-the-selected-notes-inside:palette.repeats-the-selected-notes-inside`,
    snippet: '[[ ]]2',
    syntax: null,
  },
  // A call names the body it plays, so what it writes depends on what the song
  // has declared above the caret rather than only on the dialect — `loop-wrap.ts`
  // again, and the same shape as the two wraps beside it.
  //
  // There is no `*` button. `*` takes `prevLoop`, the last `[` opened
  // (`parser.ts:parseStarLoop`), so what it plays is decided by where it is
  // written and by nothing a porter can see or point at — which is the one thing
  // a piano roll cannot draw a handle for. A `*` already in a song still reads
  // and still edits; the inspector's **Recalls** field is where it gets a name.
  {
    kind: 'syntax',
    category: 'loops',
    id: '(n)',
    calls: true,
    icon: 'replay',
    label: $localize`:@@palette.loop-call:palette.loop-call`,
    joined: JOINED.call,
    blurb: $localize`:@@palette.plays-a-loop-you-have:palette.plays-a-loop-you-have`,
    snippet: '(0)2',
    syntax: null,
  },
  {
    kind: 'syntax',
    category: 'loops',
    id: '(!n)',
    icon: 'triggerDefine',
    label: $localize`:@@palette.remote-code:palette.remote-code`,
    blurb: $localize`:@@palette.writes-a-command-snippet-the:palette.writes-a-command-snippet-the`,
    snippet: '(!1)[$F4 $09]',
    syntax: 'remoteLoop',
    context: 'before-channels',
  },
  {
    kind: 'syntax',
    category: 'loops',
    id: '(!n,',
    writes: VCMD.RemoteCode,
    icon: 'trigger',
    label: $localize`:@@palette.remote-code-call:palette.remote-code-call`,
    joined: JOINED.call,
    blurb: $localize`:@@palette.arms-a-remote-snippet-from:palette.arms-a-remote-snippet-from`,
    snippet: '(!1,1,24)',
    syntax: 'remoteLoop',
    context: 'channel',
  },
  {
    kind: 'syntax',
    category: 'loops',
    id: '(!!n)',
    icon: 'triggerOff',
    label: $localize`:@@palette.remote-code-reset:palette.remote-code-reset`,
    joined: JOINED.reset,
    blurb: $localize`:@@palette.cancels-a-remote-snippet-so:palette.cancels-a-remote-snippet-so`,
    snippet: '(!!1)',
    syntax: 'remoteReset',
    // Event type `$07`, the non-key-on slot, which is what `(!!1)` above emits —
    // `$00` for 0 and `$08` for -1 are the other two (`parser.ts:parseRemoteCall`).
    // The byte is the call's, so `writes` stays on `(!n,` and this names it.
    fallbackOf: VCMD.RemoteCode,
    fallback: [0x00, 0x00, 0x07, 0x00],
    context: 'channel',
  },

  hex(VCMD.Toggles, [0x01], {
    category: 'misc',
    icon: 'toggle',
    label: $localize`:@@palette.label.toggles:palette.label.toggles`,
    blurb: $localize`:@@palette.nine-on-off-switches-legato:palette.nine-on-off-switches-legato`,
  }),
  hex(VCMD.Settings, [0x00, 0x00], {
    category: 'misc',
    icon: 'sliders',
    label: $localize`:@@palette.driver-settings:palette.driver-settings`,
    blurb: $localize`:@@palette.eight-settings-that-each-take:palette.eight-settings-that-each-take`,
  }),
  hex(VCMD.DspWrite, [0x0c, 0x7f], {
    category: 'misc',
    icon: 'chip',
    blurb: $localize`:@@palette.writes-a-value-straight-into:palette.writes-a-value-straight-into`,
  }),
  hex(VCMD.WriteByte, [0x00, 0x00, 0x00], {
    category: 'misc',
    icon: 'chipWrite',
    blurb: $localize`:@@palette.addmusicms-command-for-writing-a:palette.addmusicms-command-for-writing-a`,
    // Commands.asm:633 — the body is commented out, so the label collapses onto
    // cmdF9 and the dispatch slot is $0000 (main.bin @ $13A6). AddmusicK
    // compiles it without a word, and SST0600 is what says so. Offering the
    // button as well would be handing a porter a command that cannot work; the
    // row stays for `glyphOf`, so one already written is still named and drawn.
    withheld: true,
  }),
  hex(VCMD.DataSend, [0x00, 0x00], {
    category: 'misc',
    icon: 'chipSend',
    blurb: $localize`:@@palette.sends-two-bytes-to-the:palette.sends-two-bytes-to-the`,
  }),
];

/**
 * The entries a palette offers, which is every one the driver can actually run.
 *
 * {@link ENTRIES} is the whole catalogue and stays that way: `glyphOf` reads it
 * backwards to name a command already in a song, and `palettetest` counts it to
 * prove every VCMD is covered. This is the half a porter is offered, and the two
 * strips read it rather than filtering for themselves, so a byte cannot be
 * withheld from one and offered by the other.
 */
export const OFFERED: readonly Entry[] = ENTRIES.filter((entry) => entry.withheld !== true);
/** One button, resolved against the dialect in force where it would land. */
/**
 * An entry's name for itself, the same in every dialect. It is stored, for a favorite.
 *
 * Two buttons can write one byte — `$ED`'s ADSR and GAIN do — so the byte alone is not a key.
 */
export function entryKey(entry: Entry): string {
  if (entry.kind !== 'hex') {
    return `text:${entry.id}`;
  }

  return entry.id === undefined ? `hex:${entry.vcmd}` : `hex:${entry.vcmd}:${entry.id}`;
}

/** What the bar has a button for, by key. */
export const OFFERED_BY_KEY: ReadonlyMap<string, Entry> = new Map(
  OFFERED.map((entry) => [entryKey(entry), entry]),
);

export interface ResolvedEntry {
  key: string;
  /** The byte it writes, for a hex entry. `palettetest` counts coverage off this. */
  vcmd?: number;
  /** {@link LetterEntry.writes} - the byte a spelled form compiles to. */
  writes?: number;
  icon: CommandGlyph;
  label: string;
  blurb: string;
  /** {@link Described.joined}. */
  joined?: string;
  /** Exactly what gets inserted. */
  text: string;
  /** Which slice of `text` to leave selected - the first argument. */
  select: TextRange | null;
  availability: Availability;
  /**
   * A warning {@link availability} cannot carry, because it answers to the
   * compiler and this does not - what the driver does with the byte, or a
   * rewrite the dialect makes without a word. {@link HexEntry.caveat}.
   *
   * `command-hazards.ts` carries the same fact once there is text to raise it
   * against; this is the half that can speak before there is any.
   */
  caveat?: string;
  /** Where in the song this is legal, which is `'anywhere'` for all but two. */
  where: 'anywhere' | 'before-channels' | 'channel';
  /** Which construct this entry asks for, for the two that wrap a selection. */
  wraps?: WrapKind;
  /**
   * What a click would put round the selection, or why it cannot - `undefined`
   * for every entry that does not wrap, and for a caller that supplied no
   * selection at all.
   *
   * Deliberately not folded into {@link availability}, which answers to
   * AddmusicK: "nothing is selected" is the palette's own condition and no
   * compile of the snippet could confirm or refute it. `entryBlocked` is where
   * the two meet.
   */
  wrap?: WrapVerdict;
  /** As {@link ResolvedEntry.wraps}, for the one entry that calls a body. */
  calls?: true;
  /** What a click would call, or why there is nothing to. */
  call?: CallVerdict;
}

/**
 * Where in the song the caret is, for the two entries that care.
 *
 * `null` when the song has no channel at all, which reads as "before" - that is
 * what the parser will make of it too, since `channelDefined` is still false.
 */
export interface CaretPlace {
  beforeChannels: boolean;
  /**
   * What the two bracket forms would write round what is selected now.
   *
   * Both answers rather than one, because which of the two a click lands on is
   * decided by where the run is: asked for a loop inside a loop, `loop-wrap.ts`
   * offers the subloop. Absent where the caller has no selection to offer.
   */
  wrap?: { loop: WrapVerdict; subloop: WrapVerdict };
  /**
   * What a call written here would play. Absent where the caller has no caret to
   * answer for — the roll's palette aims at a note and supplies its start.
   */
  call?: CallVerdict;
}

/** The position rule, which stacks on top of the dialect one. */
function placeAvailability(entry: SyntaxEntry, place: CaretPlace): Availability | null {
  if (entry.context === 'before-channels' && !place.beforeChannels) {
    return {
      state: 'blocked',
      reason: $localize`:@@palette.remote-code-has-to-be:palette.remote-code-has-to-be`,
    };
  }

  if (entry.context === 'channel' && place.beforeChannels) {
    return {
      state: 'blocked',
      reason: $localize`:@@palette.the-reset-form-is-a:palette.the-reset-form-is-a`,
    };
  }

  return null;
}

/** The dialect rule for a spelling that has one; every letter parses everywhere. */
function formFor(entry: LetterEntry | SyntaxEntry): PaletteForm | null {
  if (entry.kind === 'letter') {
    return { kind: 'letter', letter: entry.id };
  }

  return entry.syntax === null ? null : { kind: 'syntax', id: entry.syntax };
}

const AVAILABLE: Availability = { state: 'ok', reason: null };

/**
 * The raw-hex spelling of a form the dialect will not take as written.
 *
 * Offered only where the byte is still *this* command there, which is
 * `expectedArgs` agreeing with the count the fallback writes: `#amk 1`'s `$FC`
 * is remote gain and takes two arguments, so `(!!n)` has nothing to fall back to
 * and stays blocked. Asking `expectedArgs` rather than restating the dialect
 * rules keeps the fork in the one place `tokentest` already pins it.
 *
 * The swap says nothing about itself. A porter asked for a volume fade and gets
 * one; which of the two spellings their dialect takes is the palette's problem,
 * and `palettetest` compiles both to prove they are the same command. What the
 * button still reports is what AddmusicK will *say* about the bytes, which is
 * the byte's own availability rather than the refused spelling's — `$FC` carries
 * AMK0211 at `#amk 2` and the non-native warning under the legacy programs.
 */
function substitute(
  entry: SyntaxEntry,
  target: CommandTarget,
): { vcmd: number; text: string; availability: Availability } | null {
  const vcmd = entry.fallbackOf ?? entry.writes;
  if (entry.fallback === undefined || vcmd === undefined) {
    return null;
  }

  const args = entry.fallback.map((value) => ({ value }));
  if (expectedArgs(vcmd, args, target) !== entry.fallback.length) {
    return null;
  }

  return {
    vcmd,
    text: hexBytes([vcmd, ...entry.fallback]),
    availability: formAvailability({ kind: 'hex', vcmd }, target),
  };
}

export function resolveEntry(
  entry: Entry,
  target: CommandTarget,
  place: CaretPlace,
): ResolvedEntry {
  if (entry.kind !== 'hex') {
    const form = formFor(entry);
    const dialect = form === null ? AVAILABLE : formAvailability(form, target);
    // A spelling this dialect refuses becomes the bytes it would have compiled
    // to, where those bytes still mean the same command here.
    const swap =
      entry.kind === 'syntax' && dialect.state === 'blocked' ? substitute(entry, target) : null;
    const reached = swap?.availability ?? dialect;
    // The dialect rule is reported first when both bite: being on `#amk 1` is
    // the more basic reason, and moving the caret would not fix it.
    const availability =
      reached.state !== 'blocked' && entry.kind === 'syntax'
        ? (placeAvailability(entry, place) ?? reached)
        : reached;
    const label = capitalise(
      entry.kind === 'syntax' ? entry.label : (entry.label ?? LETTER_NAMES[entry.id] ?? entry.id),
    );
    const text = swap?.text ?? entry.snippet;
    const wrap = entry.wraps === undefined ? undefined : place.wrap?.[entry.wraps];
    const call = entry.calls === undefined ? undefined : place.call;

    return {
      key: entryKey(entry),
      vcmd: swap?.vcmd,
      writes: entry.writes,
      icon: entry.icon,
      label,
      // A loop asked for inside a loop comes back as the subloop, and the line
      // under the strip is where that is said - the button keeps its name, as it
      // does for the hex a dialect swaps a spelling for.
      blurb:
        wrap !== undefined && 'kind' in wrap && wrap.kind !== entry.wraps
          ? INSTEAD[wrap.kind]
          : entry.blurb,
      joined: entry.joined,
      text,
      select: swap ? FIRST_HEX_ARG : firstNumberSpan(entry.snippet),
      availability,
      where: entry.kind === 'syntax' ? (entry.context ?? 'anywhere') : 'anywhere',
      wraps: entry.wraps,
      wrap,
      calls: entry.calls,
      call,
    };
  }

  const availability = formAvailability({ kind: 'hex', vcmd: entry.vcmd }, target);
  const named = vcmdName(
    entry.vcmd,
    entry.args.map((value) => ({ value })),
    target,
  );
  const label = capitalise(entry.label ?? named);

  return {
    key: entryKey(entry),
    vcmd: entry.vcmd,
    icon: entry.icon,
    label,
    blurb: entry.blurb,
    joined: entry.joined,
    text: hexBytes([entry.vcmd, ...entry.args]),
    select: entry.args.length > 0 ? FIRST_HEX_ARG : null,
    availability,
    caveat: entry.caveat?.(target),
    where: 'anywhere',
  };
}

/** What the readout says where a wrap lands on the other construct. */
const INSTEAD: Readonly<Record<WrapKind, string>> = {
  loop: $localize`:@@palette.inside-a-subloop-this-makes:palette.inside-a-subloop-this-makes`,
  subloop: $localize`:@@palette.inside-a-loop-this-makes:palette.inside-a-loop-this-makes`,
};

/** The two digits of a hex snippet's first argument: `$XX ` then its own `$`. */
const FIRST_HEX_ARG: TextRange = { start: 5, end: 7 };

/** The digits of the first argument - the run every letter form puts it in. */
function firstNumberSpan(snippet: string): TextRange | null {
  const found = /[0-9a-fA-F]+/.exec(snippet);
  return found ? { start: found.index, end: found.index + found[0].length } : null;
}

/**
 * `VCMD_NAMES` and `LETTER_NAMES` are lower case, which suits running prose in
 * the inspector and not a button. Applied once here so the button face and the
 * readout under the strip cannot disagree about it.
 */
function capitalise(label: string): string {
  return label.charAt(0).toUpperCase() + label.slice(1);
}
