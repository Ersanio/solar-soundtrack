/** The command palette: a button per catalogue entry, which writes that command in front of the selected note, or at the caret. */

import {
  booleanAttribute,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';

import { VCMD } from '@amk/core/hardcoded-tables';
import type { Command } from '@amk/tokens';
import { loopAt } from '@amk/tokens/commands/loops';
import { channelsBeginAt, hasDialectMarker, songTarget } from '@amk/tokens/dialect';
import { insertAt, padAround } from '@amk/tokens/edits';
import { BUTTON_BASE, BUTTON_SIZES } from '../../shared/button/button';
import { ButtonGroup } from '../../shared/button-group/button-group';
import { Toggle } from '../../shared/toggle/toggle';
import { EditorRequests, type MidNote } from '../../state/editor-requests';
import { EditorStore } from '../../state/editor-store';
import { unitStartBefore } from '../views/piano-roll/roll-strip';
import { midNoteBendEdit, midNoteEdit } from '../views/piano-roll/roll-mid-note';
import {
  CATEGORIES,
  type CaretPlace,
  type Category,
  OFFERED,
  type ResolvedEntry,
  resolveEntry,
} from './catalog';
import { CommandIcon } from './command-icon';
import {
  callEdits,
  callSelection,
  callVerdict,
  isCall,
  isWrap,
  wrapEdits,
  wrapSelection,
  wrapVerdict,
} from './loop-wrap';
import { midNoteEffect } from './mid-note';
import { definedEntries, passesOf, passOf } from './note-aim';
import { readStored, writeStored } from '../../util/storage';

type Filter = Category | 'all';

const FILTER_KEY = 'solar-soundtrack.palette-filter';

/** Every value {@link Filter} can take, for reading one back out of storage. */
const FILTERS: readonly Filter[] = ['all', ...CATEGORIES.map((category) => category.id)];

/** The stored category, or the one the palette opens on when there is none. */
function readFilter(): Filter {
  const stored = readStored(FILTER_KEY);
  return FILTERS.find((filter) => filter === stored) ?? 'notes';
}

/** One category for every view's palette, so switching tabs keeps it. */
const sharedFilter = signal<Filter>(readFilter());

/**
 * A `$F4` or `$FA` written on the note greys nothing: their sub-commands are
 * nine switches through one byte, so a second one is a different effect rather
 * than a duplicate — the walk files them all in one slot for the same reason.
 */
const MANY_EFFECTS = new Set<number>([VCMD.Toggles, VCMD.Settings]);

/** The categories too long to share a line with another under All. */
const WIDE = new Set<Category>(['notes', 'volume', 'pitch']);

/**
 * A raised plate with a glyph beside the name: an `sm` button, its label
 * muted until the pointer is over it, so a strip of thirty is quieter than one
 * toolbar button, and a dead one still legible, since its name is how its reason is found. A plate on purpose, where the category segments above it are
 * raised only when selected: each of these acts on the song, and the segments
 * only choose which of them are shown.
 *
 * Nothing here is tinted for a hazard. What a command does to a song is the
 * editor's to report once the text exists — a `caution` is a warning AddmusicK
 * itself prints, and the three `caveat` bytes are `SST0600`, `SST0602` and `SST0700`
 * (`@amk/tokens/command-hazards`) — so a colour here would be a second, dimmer
 * copy of a finding already in Problems.
 *
 * `caution` still keeps the button live: AddmusicK compiles those, and a control
 * that refused what the real tool accepts would be the compiler being permissive
 * in the other direction.
 */
const PLATE = `${BUTTON_BASE} ${BUTTON_SIZES.sm} plate disabled:opacity-55!`;
const ENTRY_CLASS = `${PLATE} text-ink-muted hover:not-disabled:text-ink`;

/** A command the note already sets, which its plate opens: in full ink, with a light in its corner. */
const DEFINED_CLASS = `${PLATE} text-ink`;

/**
 * Whether the button is dead, from either of the two conditions that kill it.
 *
 * `availability` is AddmusicK's opinion of the command; `wrap` and `call` are
 * the palette's own — there is nothing selected for the brackets to go round,
 * the two levels are already spent, or no loop is written above the caret to
 * play again. All of them grey the button and none speaks for the others, so the
 * test is here rather than in `resolveEntry`.
 */
export function entryBlocked(entry: ResolvedEntry): boolean {
  if (entry.availability.state === 'blocked') {
    return true;
  }

  if (entry.wraps !== undefined && (entry.wrap === undefined || !isWrap(entry.wrap))) {
    return true;
  }

  return entry.calls !== undefined && (entry.call === undefined || !isCall(entry.call));
}

/** One plate: the entry, what it says, and what a click does. */
type Button = ResolvedEntry & {
  category: Category;
  /** Its name, or the shorter one it has beside its family's first. */
  face: string;
  disabled: boolean;
  /**
   * The palette's own refusal, for a view with no note to write in front of or a
   * place in a held note that cannot take the command.
   */
  reason: string | null;
  /** The command itself, where the aimed note already sets it: a click opens it instead. */
  command: Command | null;
};

/** What a click writes, as the song will have it. */
function writtenText(entry: ResolvedEntry): string {
  if (entry.wrap !== undefined && isWrap(entry.wrap)) {
    return `${entry.wrap.open.trim()} ${entry.wrap.close.trim()}`;
  }

  return entry.call !== undefined && isCall(entry.call) ? entry.call.text.trim() : entry.text;
}

/** Why a dead button is dead, the compiler's reason first; `null` for one that acts. */
function refusal(entry: Button): string | null {
  if (entry.availability.state === 'blocked') {
    return entry.availability.reason;
  }

  return entry.wrap !== undefined && !isWrap(entry.wrap)
    ? entry.wrap.refused
    : entry.call !== undefined && !isCall(entry.call)
      ? entry.call.refused
      : entry.reason;
}

/**
 * Why a button is dead inside a held note or rest: the place cannot take a
 * command, or this one would only reach the next note or would break the one
 * held. A `$DD` has a place of its own, after a tie piece.
 */
function midNoteReason(entry: ResolvedEntry, landing: MidNote): string | null {
  const plays = midNoteEffect(entry);
  if (plays === 'bend') {
    return landing.bend === null
      ? $localize`:@@palette.mid-note.breaks:palette.mid-note.breaks`
      : landing.bend.refused;
  }

  if (landing.refused !== null) {
    return landing.refused;
  }

  switch (plays) {
    case 'now':
      return null;
    case 'next-note':
      // In a rest the next note is the first to hear anything, so nothing is lost.
      return landing.rest
        ? null
        : $localize`:@@palette.mid-note.next-note:palette.mid-note.next-note`;
    case 'breaks':
      return $localize`:@@palette.mid-note.breaks:palette.mid-note.breaks`;
  }
}

/**
 * The command palette: every hex and letter command, one click from the note
 * being inspected.
 *
 * It sits under each writing view's toolbar — the source, the piano roll and the
 * tracker — and aims at the note the inspector is showing. Text lands in front of
 * that note's unit, before its own leading `o` and drum `@`, through `applyAll`,
 * so the roll keeps its tab and the insert is one undo step; `$DD` alone goes
 * *after* the note, whose read-ahead is what arms it. A command the note already
 * puts in force keeps its place, lit, and opens in the inspector as its chip
 * there does, so the strip is the same shape for every note.
 *
 * The line beside the categories says where a click goes until the pointer is on
 * a button, and then what that one writes and does, or why it cannot.
 *
 * Where the tracker's cursor sits inside a held note, a command lands on its row
 * instead: the note split there into a head and a `^`, the command between
 * (`EditorRequests.midNote`), and a `$DD` after a tie piece starting there.
 * Only a command the held voice hears at once is offered there (`mid-note.ts`).
 *
 * With no note selected the source's palette types at the caret, and the roll's
 * and the tracker's grey out, having no caret of their own to write at.
 *
 * The two bracket forms go round a run rather than landing beside one note: the
 * roll's or the tracker's selection where there is one, the document's otherwise,
 * and with nothing selected they are greyed. See `loop-wrap.ts`.
 *
 * Inserting is deliberately only half the job. The defaults are chosen to be
 * sane, not right, and the command inspector picks the new command up the moment
 * it lands — which is why the first argument is left selected.
 */
@Component({
  selector: 'amk-command-palette',
  imports: [ButtonGroup, CommandIcon, Toggle],
  templateUrl: './command-palette.html',
  host: {
    class: 'border-edge bg-raised flex max-h-1/2 shrink-0 flex-col gap-2 border-b px-2 py-1.5',
  },
})
export class CommandPalette {
  private readonly store = inject(EditorStore);

  private readonly requests = inject(EditorRequests);

  /** Whether a click with no note selected types at the source's caret. */
  readonly atCaret = input(false, { transform: booleanAttribute });

  protected readonly CATEGORIES = CATEGORIES;

  /**
   * One category rather than all 59 buttons: the whole catalogue is eight rows
   * tall, which is a third of the editor on a laptop, and "All" is one click
   * away for the times that is what you want.
   */
  protected readonly filter = sharedFilter;

  /**
   * The dialect the song compiles as, off the undebounced scan, so editing the
   * `#amk` line re-reads the palette on the keystroke rather than a compile
   * later.
   *
   * The whole file, not the text above the caret: `preprocess.ts` resolves the
   * markers before the parser runs, so a `#amk 2` on the last line governs a
   * command written on the first.
   *
   * The custom `equal` keeps that cheap: `songTarget` returns a fresh object per
   * scan, and without it every keystroke retyped the whole button list.
   */
  protected readonly target = computed(() => songTarget(this.store.tokens()), {
    equal: (a, b) => a.program === b.program && a.amkVersion === b.amkVersion,
  });

  /**
   * The note the inspector is showing, and the pass of it: the inspector's own
   * gating — dismissed, an `#instruments` entry, a remote call or a loop at the
   * caret all stand it down — and a note the walk played, since a rest or a
   * stale compile has nothing to say what it already carries.
   */
  private readonly aim = computed<{
    note: Command;
    defined: ReadonlyMap<string, Command>;
    bends: boolean;
  } | null>(() => {
    const caret = this.store.caret();
    if (
      this.requests.dismissed() === caret ||
      this.store.instrumentAtCaret() ||
      this.store.remoteAtCaret() ||
      loopAt(this.store.loops(), caret)
    ) {
      return null;
    }

    const note = this.store.commandAtCaret();
    if (note?.noteLength === undefined) {
      return null;
    }

    const song = this.store.timeline();
    const passes = passesOf(
      song,
      this.store.compiledText(),
      this.store.source(),
      this.store.notesByAddress(),
      note,
    );
    const pass = passOf(passes, this.requests.inspecting());
    if (pass === null) {
      return null;
    }

    return {
      note,
      defined: definedEntries(pass, song?.notes ?? [], this.store.commandsInForce()),
      bends: pass.bendFrom !== null,
    };
  });

  /**
   * The tracker's cursor inside a held note, which a command is written at in
   * place of the aimed note's head: the note split there, the command before
   * its `^`. Only while it was planned on the text as it stands.
   */
  private readonly midNote = computed(() => {
    const landing = this.requests.midNote();
    return landing?.source === this.store.source() ? landing : null;
  });

  /**
   * Where a command lands without a bracket: the head of the aimed note's unit,
   * or the caret when there is none.
   */
  private readonly landing = computed(() => {
    const aim = this.aim();
    return aim
      ? unitStartBefore(this.store.source(), this.store.tokens().commands, aim.note).start
      : this.store.caret();
  });

  /**
   * What the two bracket forms would put round the notes picked out: the roll's
   * or the tracker's selection where there is one — the run a whole group of
   * notes covers, which the caret cannot say — and the document's otherwise.
   */
  private readonly wrap = computed(() => {
    const source = this.store.source();
    const index = this.store.tokens();
    const reading = this.store.loops();
    const picked = this.requests.selectedRun() ?? this.store.selection();
    const run = picked.end > picked.start ? picked : null;
    const ask = (want: 'loop' | 'subloop') => wrapVerdict({ source, index, reading, run, want });

    return { loop: ask('loop'), subloop: ask('subloop') };
  });

  /** What a call written where it lands would play, or why there is nothing to. */
  private readonly call = computed(() =>
    callVerdict({
      source: this.store.source(),
      index: this.store.tokens(),
      reading: this.store.loops(),
      caret: this.landing(),
    }),
  );

  /** Whether that landing is above the first `#0`-`#7`, which two entries turn on. */
  private readonly place = computed<CaretPlace>(() => {
    const first = channelsBeginAt(this.store.tokens());
    const at = this.midNote()?.span.start ?? this.aim()?.note.span.start ?? this.store.caret();
    return {
      beforeChannels: first === null || at <= first,
      wrap: this.wrap(),
      call: this.call(),
    };
  });

  /** `#amk 4`, `#am4`, `#amm` — what the gating below is answering for. */
  protected readonly dialect = computed(() => {
    const target = this.target();
    if (target.program === 1) {
      return '#am4';
    }

    return target.program === 2 ? '#amm' : `#amk ${target.amkVersion}`;
  });

  /**
   * Whether that dialect was declared or assumed. A song with no marker at all
   * is an error in AddmusicK (AMK0002) but scans as `#amk 4`, so saying which
   * of the two this is keeps the chip from looking like a fact.
   */
  protected readonly assumed = computed(
    () => !hasDialectMarker(this.store.tokens(), this.store.source()),
  );

  /**
   * The button the pointer or keyboard focus is on, by key, which the line beside
   * the categories reads out as it stands after each edit. A native `title` takes
   * about a second to appear, and a palette read by waiting is a palette nobody
   * reads.
   */
  protected readonly hovered = signal<string | null>(null);

  /**
   * What a command writes, is called and does, or why its button is dead. The
   * reason replaces the blurb rather than following it, mattering more than what
   * the command would have done; a caveat is the other way round, since the
   * command still does what the blurb says. The one colour is a dead button's.
   */
  protected readonly readout = computed(() => {
    const key = this.hovered();
    const entry = this.buttons().find((each) => each.key === key);
    if (entry === undefined) {
      return null;
    }

    if (entry.command !== null) {
      const { start, end } = entry.command.span;
      return {
        code: this.store.source().slice(start, end).replace(/\s+/g, ' '),
        label: entry.label,
        text: $localize`:@@palette.already-on-this-note:palette.already-on-this-note`,
        refused: false,
      };
    }

    const refused = refusal(entry);
    const said = refused ?? entry.availability.reason ?? entry.blurb;
    return {
      code: writtenText(entry),
      label: entry.label,
      text: entry.caveat ? `${said} ${entry.caveat}` : said,
      refused: refused !== null,
    };
  });

  /** Whether nothing here can be written at all, for want of a note or a place in one. */
  protected readonly unavailable = computed(() => {
    const midNote = this.midNote();
    return midNote ? midNote.refused !== null : this.aim() === null && !this.atCaret();
  });

  /** The note a command goes in front of, as written; `null` where it goes anywhere else. */
  protected readonly landingNote = computed(() => {
    const aim = this.midNote() ? null : this.aim();
    return aim === null
      ? null
      : this.store.source().slice(aim.note.span.start, aim.note.span.end).replace(/\s+/g, ' ');
  });

  /** Where a command goes when that is not in front of a note, or why it goes nowhere. */
  protected readonly landingText = computed(() => {
    const midNote = this.midNote();
    if (midNote) {
      return (
        midNote.refused ??
        (midNote.rest
          ? $localize`:@@palette.goes.in-rest:palette.goes.in-rest`
          : $localize`:@@palette.goes.in-note:palette.goes.in-note`)
      );
    }

    return this.atCaret()
      ? $localize`:@@palette.goes.caret:palette.goes.caret`
      : $localize`:@@palette.pick-a-note:palette.pick-a-note`;
  });

  /**
   * Whether notes are picked out that a loop would go round, wherever the other
   * commands go. Inside a held note there is no such place: a bracket breaks it.
   */
  protected readonly wraps = computed(() => this.midNote() === null && isWrap(this.wrap().loop));

  /** The dialect the buttons answer for, and that it is a guess where the song names none. */
  protected readonly dialectText = computed(() =>
    this.assumed()
      ? $localize`:@@palette.dialect.assumed:palette.dialect.assumed ${this.dialect()}:dialect:`
      : $localize`:@@palette.dialect.declared:palette.dialect.declared ${this.dialect()}:dialect:`,
  );

  protected readonly entryClass = ENTRY_CLASS;
  protected readonly definedClass = DEFINED_CLASS;

  /**
   * The buttons, with whether each is dead and the palette's own reason resolved.
   *
   * A view model rather than calls in the template: those run once per button on
   * every change-detection pass, and the palette draws the whole catalogue when
   * its filter is `all`.
   */
  private readonly buttons = computed<readonly Button[]>(() => {
    const target = this.target();
    const place = this.place();
    const filter = this.filter();
    const aim = this.aim();
    const midNote = this.midNote();
    const unaimed = aim === null && !this.atCaret();

    return OFFERED.filter((entry) => filter === 'all' || entry.category === filter).map((entry) => {
      const resolved = resolveEntry(entry, target, place);
      const many = resolved.vcmd !== undefined && MANY_EFFECTS.has(resolved.vcmd);
      const command = midNote || many ? null : (aim?.defined.get(resolved.key) ?? null);
      const reason = midNote
        ? midNoteReason(resolved, midNote)
        : resolved.wraps !== undefined || command !== null
          ? null
          : unaimed
            ? $localize`:@@palette.pick-a-note:palette.pick-a-note`
            : resolved.vcmd === VCMD.PitchBend && aim?.bends
              ? $localize`:@@palette.already-slides:palette.already-slides`
              : null;

      return {
        ...resolved,
        category: entry.category,
        face: resolved.joined ?? resolved.label,
        command,
        disabled: command === null && (reason !== null || entryBlocked(resolved)),
        reason,
      };
    });
  });

  /**
   * The plates as they stand: joined into families, and under All a row to a
   * category, named, where one category's own tab names it already.
   */
  protected readonly rows = computed(() => {
    const all = this.filter() === 'all';
    return CATEGORIES.map(({ id, label }) => {
      const families: Button[][] = [];
      for (const button of this.buttons().filter((each) => each.category === id)) {
        if (button.joined === undefined || families.length === 0) {
          families.push([button]);
        } else {
          families[families.length - 1].push(button);
        }
      }

      return { id, label: all ? label : null, wide: !all || WIDE.has(id), families };
    }).filter((row) => row.families.length > 0);
  });

  /** The category chips, likewise — `All` is one of them rather than a special case. */
  protected readonly chips = computed<{ id: Filter; label: string; selected: boolean }[]>(() => {
    const filter = this.filter();
    return [
      { id: 'all', label: $localize`:@@palette.all:palette.all`, selected: filter === 'all' },
      ...CATEGORIES.map((category) => ({
        id: category.id,
        label: category.label,
        selected: filter === category.id,
      })),
    ];
  });

  constructor() {
    // Sanctioned effect: mirroring a view preference into localStorage.
    effect(() => writeStored(FILTER_KEY, this.filter()));
  }

  /**
   * Writes the command, or opens the one the note already sets: the quiet reveal
   * its chip in the inspector makes, so the roll and the tracker keep their tab.
   */
  protected press(button: Button): void {
    if (button.command === null) {
      this.insert(button);
      return;
    }

    this.requests.reveal.set({ span: { ...button.command.span }, show: this.atCaret() });
  }

  /**
   * A bracket form goes round the selection as one splice at each end, so
   * everything between them survives as written and the pair is one undo step.
   * A call is written at its landing, the label it names read off the song.
   * Anything else goes in front of the aimed note — `$DD` after it — or, with no
   * note, at the caret through `insert`, which lands wherever the view says the
   * caret is. Each leaves its first argument selected, which is what retargets
   * the inspector onto the new command.
   */
  private insert(button: Button): void {
    const midNote = this.midNote();
    if (midNote !== null) {
      this.insertMidNote(button, midNote);
      return;
    }

    if (button.wrap !== undefined && isWrap(button.wrap)) {
      this.requests.applyAll(wrapEdits(button.wrap), wrapSelection(button.wrap));
      return;
    }

    if (button.call !== undefined && isCall(button.call)) {
      const at = this.landing();
      this.requests.applyAll(callEdits(button.call, at), callSelection(button.call, at));
      return;
    }

    const aim = this.aim();
    if (aim === null) {
      this.requests.insert(button.text, button.select);
      return;
    }

    const source = this.store.source();
    const { start: at, line } =
      button.vcmd === VCMD.PitchBend
        ? { start: aim.note.span.end, line: aim.note.span.line }
        : unitStartBefore(source, this.store.tokens().commands, aim.note);

    // MML is whitespace-separated, so pad where the neighbouring character is not.
    const { before, after } = padAround(source, at);
    const edit = insertAt(at, `${before}${button.text}${after}`, line);
    if (!edit) {
      return;
    }

    const base = at + before.length;
    this.requests.applyAll(
      [edit],
      {
        anchor: base + (button.select?.start ?? button.text.length),
        head: base + (button.select?.end ?? button.text.length),
      },
      false,
      // The source brings itself forward focused, as typing at the caret does;
      // the roll and the tracker keep their tab.
      this.atCaret(),
    );
  }

  /**
   * A command written inside a held note: the segment the row falls in
   * rewritten as its head, the command, and a `^` for the rest of it, or, on
   * the boundary of two segments, the command in front of the `^`. A `$DD`
   * follows a tie piece starting on the row instead.
   */
  private insertMidNote(button: Button, landing: MidNote): void {
    const source = this.store.source();
    const written =
      button.vcmd === VCMD.PitchBend
        ? landing.bend && midNoteBendEdit(source, landing.bend, button.text)
        : midNoteEdit(source, landing, button.text);
    if (written === null) {
      return;
    }

    const base = written.at;
    this.requests.applyAll(
      [written.edit],
      {
        anchor: base + (button.select?.start ?? button.text.length),
        head: base + (button.select?.end ?? button.text.length),
      },
      false,
      false,
    );
  }
}
