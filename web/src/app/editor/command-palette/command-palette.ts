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
import { definedEntryKeys, passesOf, passOf } from './note-aim';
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
 * toolbar button. A plate on purpose, where the category segments above it are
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
export const ENTRY_CLASS = `${BUTTON_BASE} ${BUTTON_SIZES.sm} plate text-ink-muted hover:not-disabled:text-ink`;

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

/**
 * The line under the strip: what a command is called, and what it does — or, for
 * a button that is dead, why. `reason` is the palette's own refusal, for a command
 * the selected note already has or a view with no note to write in front of.
 */
export function entryReadout(
  entry: ResolvedEntry | null,
  reason: string | null = null,
): { label: string; text: string; muted: boolean } | null {
  if (!entry) {
    return null;
  }

  const refused =
    entry.wrap !== undefined && !isWrap(entry.wrap)
      ? entry.wrap.refused
      : entry.call !== undefined && !isCall(entry.call)
        ? entry.call.refused
        : null;
  // The reason a button is greyed out matters more than what it would have
  // done, so it replaces the blurb rather than following it. A caveat is the
  // other way round: the command still does what the blurb says.
  const said = entry.availability.reason ?? refused ?? reason ?? entry.blurb;
  return {
    label: entry.label,
    text: entry.caveat ? `${said} ${entry.caveat}` : said,
    // The one thing left that wears a colour here, and it says only that the
    // button will not act — which the greyed face already shows and the porter
    // can therefore check. Off what the readout holds rather than `entryBlocked`,
    // which is also true when no selection was offered at all.
    muted: entry.availability.state !== 'blocked' && refused === null && reason === null,
  };
}

type Button = ResolvedEntry & {
  category: Category;
  /** Its name, or the shorter one it has beside its family's first. */
  face: string;
  disabled: boolean;
  reason: string | null;
};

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
 * puts in force is greyed out rather than hidden, so the strip stays the same
 * shape and the line under it says why.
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
    keys: ReadonlySet<string>;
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
      keys: definedEntryKeys(pass, song?.notes ?? [], this.store.commandsInForce()),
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
   * The button the pointer or keyboard focus is on, which the line under the
   * strip reads out. A native `title` takes about a second to appear, and a
   * palette read by waiting is a palette nobody reads.
   */
  protected readonly hovered = signal<Button | null>(null);

  /** What the line under the strip says right now. */
  protected readonly readout = computed(() => {
    const hovered = this.hovered();
    return entryReadout(hovered, hovered?.reason ?? null);
  });

  protected readonly entryClass = ENTRY_CLASS;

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
      const reason = midNote
        ? midNoteReason(resolved, midNote)
        : resolved.wraps !== undefined
          ? null
          : unaimed
            ? $localize`:@@palette.pick-a-note:palette.pick-a-note`
            : aim === null
              ? null
              : resolved.vcmd === VCMD.PitchBend
                ? aim.bends
                  ? $localize`:@@palette.already-slides:palette.already-slides`
                  : null
                : !(resolved.vcmd !== undefined && MANY_EFFECTS.has(resolved.vcmd)) &&
                    aim.keys.has(resolved.key)
                  ? $localize`:@@palette.already-on-this-note:palette.already-on-this-note`
                  : null;

      return {
        ...resolved,
        category: entry.category,
        face: resolved.joined ?? resolved.label,
        disabled: reason !== null || entryBlocked(resolved),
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
   * A bracket form goes round the selection as one splice at each end, so
   * everything between them survives as written and the pair is one undo step.
   * A call is written at its landing, the label it names read off the song.
   * Anything else goes in front of the aimed note — `$DD` after it — or, with no
   * note, at the caret through `insert`, which lands wherever the view says the
   * caret is. Each leaves its first argument selected, which is what retargets
   * the inspector onto the new command.
   */
  protected insert(button: Button): void {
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
