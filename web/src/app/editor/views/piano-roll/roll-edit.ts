import { NOTE_MAX, NOTE_MIN } from '@amk/core/hardcoded-tables';
import type { Command } from '@amk/tokens';
import type { Edit } from '@amk/tokens/edits';
import { isDrum } from './percussion';
import { type Refusal, isRefusal } from './refusal';
import type { ChannelTail, Strip, StripFrame } from './roll-strip';

/**
 * What a gesture on the roll does to a channel: where every note ends up, which
 * ones a push moved, and where two would sound at once.
 *
 * Arithmetic over ticks, and what the roll draws while the pointer is still
 * down. It decides everything about the **music** — which notes there are, on
 * which tick, at which pitch. Turning an accepted plan into splices is
 * `roll-write/`, which decides none of that and everything about the
 * spelling; the two are apart because that is what makes either testable.
 *
 * Nothing here knows about Angular, the DOM or pixels, so `pianorolltest` drives it
 * against a real compile and checks the result by walking it.
 */

/** One note as the plan wants it. */
export interface PlacedNote {
  /** Index into `strip.items`, or -1 for a note being created. */
  from: number;
  startTick: number;
  ticks: number;
  /** The byte the letter and octave alone name. */
  written: number;
  /** `21`-`29` when this is a drum, whose lane is its instrument rather than its pitch. */
  drum: number | null;
  /** An `@` a created pitched note is written behind, which the notes after it keep. */
  instrument?: number;
}

/** Ticks where two notes on one channel would sound at once. */
export interface Clash {
  from: number;
  to: number;
}

/**
 * Ticks a note gives up to one the gesture is placing over it.
 *
 * A run of ticks like a {@link Clash}, but it belongs to a note rather than to
 * the channel, so it carries the row to draw it on: a clash names two notes and
 * is washed down the whole stack, where this names one and is hatched over that
 * note's own bar.
 */
export interface Erased {
  from: number;
  to: number;
  /** The byte the letter and octave alone name, for the row. */
  written: number;
  /** `21`-`29` when the note giving them up is a drum, whose lane is its instrument. */
  drum: number | null;
}

export interface Plan {
  /** Every note the channel would hold, in tick order. */
  notes: readonly PlacedNote[];
  /** The notes the gesture moved itself, drawn as the live bar. */
  touched: readonly PlacedNote[];
  /** The notes a push moved out of the way, or a carve cut down, drawn as striped bars. */
  pushed: readonly PlacedNote[];
  /** Drawn as a red wash on both notes. Empty for a plan that can be committed. */
  clashes: readonly Clash[];
  /** Ticks the notes already there give up, drawn hatched on their own rows. */
  erased: readonly Erased[];
  /** Why nothing will be committed, or `null`. */
  refused: string | null;
}

/** One note of a recorded or pasted take: where it starts, how long it is, and the byte its key names. */
export interface TakeNote {
  startTick: number;
  ticks: number;
  written: number;
  /** `21`-`29` for a drum, whose `@` is the note; absent or `null` is pitched. */
  drum?: number | null;
}

export type Gesture =
  | {
      kind: 'spawn';
      startTick: number;
      ticks: number;
      written: number;
      drum: number | null;
      /** The `@` to write in front of a pitched note; absent writes none. */
      instrument?: number;
    }
  | { kind: 'take'; notes: readonly TakeNote[] }
  | {
      kind: 'move';
      items: readonly number[];
      deltaTicks: number;
      deltaKeys: number;
      /** The change of instrument a drum takes, `@21` to `@29`'s lanes being its rows; absent is none. */
      deltaDrums?: number;
      copy: boolean;
    }
  | { kind: 'stretch'; items: readonly number[]; edge: 'start' | 'end'; deltaTicks: number }
  | { kind: 'delete'; items: readonly number[] }
  | { kind: 'quantize'; items: readonly number[]; snap: number }
  | { kind: 'legato'; items: readonly number[] }
  | { kind: 'glue'; items: readonly number[] };

/**
 * What the roll does when a gesture would make two notes sound at once:
 * `overwrite` takes the ticks off the notes already there, `insert` shifts them
 * aside, `strict` refuses the edit.
 *
 * The porter's setting rather than the gesture's, so a drag and a stretch answer
 * an overlap the same way.
 *
 * The order is the mechanism rather than presentation: the toolbar's `<select>`
 * lists the table itself, and `readSettings` takes its default and its fallback
 * for an unreadable stored value from the first entry.
 */
export const EDIT_MODES = ['overwrite', 'insert', 'strict'] as const;
export type EditMode = (typeof EDIT_MODES)[number];

export interface EditContext {
  source: string;
  strip: Strip;
  /** `CompileStats.targetAMKVersion` — what the target is able to spell. */
  targetAMKVersion: number;
  /** `CompileStats.songTargetProgram` — 0 AddmusicK, 1 Addmusic 4.05, 2 AddmusicM. */
  songTargetProgram: number;
  /**
   * How long the song plays, in ticks: its shortest channel that has any.
   *
   * `stats.introTicks + stats.loopTicks`, which is the figure `Playback` builds
   * the transport on. Not `SongTimeline.ticks`, which is the same number until a
   * channel emits bytes without occupying a tick — the walk counts that one as
   * used and answers 0, where `Music.cpp:3209` passes over it.
   *
   * A gesture reaching past it is what lengthens the song (see
   * `padChannels`), so it is the line the edit is measured against rather
   * than a limit on where a note may go.
   */
  playableTicks: number;
  /**
   * The tick the song loops back to, or `null` where it has no `/` at all.
   *
   * `stats.introTicks`, which is the **first** `/` in the file — the boundary
   * every other reading of the song's length is split at (`parser.ts:parseIntro`).
   * A channel being opened takes its own `/` from this, so that it re-enters
   * where the rest of the song does.
   */
  introTicks: number | null;
  /**
   * Every channel as somewhere rests can be appended, indexed by channel.
   *
   * `channelTails`, off `stats.channelTicks` — so {@link playableTicks} is the
   * smallest non-zero `ticks` in here, and the two are two readings of one
   * array rather than two arrays. What `padChannels` writes to.
   */
  channels: readonly ChannelTail[];
  /**
   * The frame the plan's ticks are local to. `strip.frames[0]` for the
   * channel's own text; a body frame for a gesture inside a loop, whose
   * splices then land between the brackets.
   */
  frame: StripFrame;
  /**
   * The `'note-state'` commands the walk had in force at a note, by the address
   * of its head — `StripItem.address`, which is how the walk names a note.
   * `null` for a note the pass never reached, where nothing can be said.
   *
   * What `reachesSomething` reads, and the reason no slot table is
   * restated here: the walk has already resolved which command occupies which
   * slot, through one run of bytes however many times the text plays it.
   *
   * Compared by **identity** against `Strip.commands`, so both must come from
   * one scan of one text. Two scans hold the same commands as different objects,
   * every membership test is then false, and the rule silently keeps everything.
   */
  inForce: (address: number) => readonly Command[] | null;
}

export const REFUSE_RANGE = $localize`:@@roll.the-driver-cannot-play-a:roll.the-driver-cannot-play-a`;
export const REFUSE_NO_DRUM = $localize`:@@roll.the-driver-has-no-drum:roll.the-driver-has-no-drum`;
export const REFUSE_ROOM = $localize`:@@roll.there-is-no-room-to:roll.there-is-no-room-to`;
export const REFUSE_SPELL = $localize`:@@roll.that-length-cannot-be-written:roll.that-length-cannot-be-written`;
export const REFUSE_CROWDED = $localize`:@@roll.there-is-something-written-where:roll.there-is-something-written-where`;
export const REFUSE_RAMP = $localize`:@@roll.that-note-is-too-short:roll.that-note-is-too-short`;
export const REFUSE_INSIDE = $localize`:@@roll.there-is-a-command-written:roll.there-is-a-command-written`;
export const REFUSE_CLASH = $localize`:@@roll.two-notes-would-sound-at:roll.two-notes-would-sound-at`;
export const REFUSE_BEND_RIDER = $localize`:@@roll.a-dd-pitch-slide-is:roll.a-dd-pitch-slide-is`;
export const REFUSE_LOOP_WALL = $localize`:@@roll.a-loop-plays-where-that:roll.a-loop-plays-where-that`;
export const REFUSE_SPLIT = $localize`:@@roll.those-notes-are-on-both:roll.those-notes-are-on-both`;
export const REFUSE_REMAP_FED = $localize`:@@roll.that-note-plays-a-drum:roll.that-note-plays-a-drum`;
export const REFUSE_SUB_SPLIT = $localize`:@@roll.a-subloop-has-no-name:roll.a-subloop-has-no-name`;
export const REFUSE_NESTED_LOOP = $localize`:@@roll.that-loop-plays-inside-another:roll.that-loop-plays-inside-another`;
export const REFUSE_LOOP_LEFT_PASS = $localize`:@@roll.only-a-loops-first-pass:roll.only-a-loops-first-pass`;
export const REFUSE_LOOP_LEAD_ROOM = $localize`:@@roll.there-is-nothing-but-music:roll.there-is-nothing-but-music`;
export const REFUSE_LOOP_BODY_ROOM = $localize`:@@roll.there-is-no-rest-at:roll.there-is-no-rest-at`;

/**
 * Why a plan cannot be written out, in the words the roll shows.
 *
 * {@link planGesture} refuses in the plan itself, where the roll can draw the
 * refusal as it happens; `planEdits` has no plan to put one in, and a
 * gesture that fails there is undone with nothing on screen to say why. So it
 * answers this instead — the shape `Strip | Refusal` already has, for the
 * same reason.
 */
export type { Refusal } from './refusal';

export function isEdits(outcome: Edit[] | Refusal): outcome is Edit[] {
  return !isRefusal(outcome);
}

// --- planning ---------------------------------------------------------------

/** The frame's notes as the plan's own objects, tagged with their place in `items`. */
function placedNotes(strip: Strip, frame: StripFrame): PlacedNote[] {
  const notes: PlacedNote[] = [];
  for (let index = frame.from; index < frame.to; index++) {
    const item = strip.items[index];
    if (item.kind === 'note') {
      notes.push({
        from: index,
        startTick: item.startTick,
        ticks: item.ticks,
        written: item.written,
        drum: item.drum?.args[0]?.value ?? null,
      });
    }
  }

  return notes;
}

function byTick(a: PlacedNote, b: PlacedNote): number {
  return a.startTick - b.startTick || a.from - b.from;
}

/** Where two notes would sound at once, which MML has no way to say. */
function clashesIn(notes: readonly PlacedNote[]): Clash[] {
  const sorted = [...notes].sort(byTick);
  const clashes: Clash[] = [];
  for (let at = 1; at < sorted.length; at++) {
    const previous = sorted[at - 1];
    const overlap = previous.startTick + previous.ticks - sorted[at].startTick;
    if (overlap > 0) {
      clashes.push({ from: sorted[at].startTick, to: sorted[at].startTick + overlap });
    }
  }

  return clashes;
}

/** A pitched note has to land where the driver can play it. */
function inRange(written: number): boolean {
  return written >= NOTE_MIN && written < NOTE_MAX;
}

/**
 * Shoves the notes after `anchor` out of its way, all in one direction.
 *
 * The direction is the caller's and never changes inside the cascade. Deciding
 * it per neighbour — by which half of each one the overlap lands on — does not
 * terminate: A shoves B right, B shoves C right, C shoves B left, and round it
 * goes. Fixed, every shove moves a note strictly away from the anchor over a
 * finite ordered set, so each is touched at most once and the cascade is at most
 * one pass. Each gesture names its own: a stretch pushes the way its edge is
 * being pulled, a move the way it is being dragged, and a note drawn or
 * quantized pushes right, since the room is there and tick 0 is not far off.
 *
 * `null` when a leftward cascade runs out of room before tick 0: there is
 * nothing there to give, and compressing somebody else's note is not what the
 * gesture asked for.
 *
 * A note in `fixed` is one the gesture is placing itself. The cascade stops at
 * it rather than shoving it back, and `clashesIn` reports the overlap that is
 * left — a push with no way through refuses rather than fighting the drag.
 */
function push(
  notes: readonly PlacedNote[],
  anchor: PlacedNote,
  direction: 1 | -1,
  fixed?: ReadonlySet<PlacedNote>,
): { notes: PlacedNote[]; pushed: PlacedNote[] } | null {
  const order = [...notes].sort(byTick);
  const at = order.indexOf(anchor);
  const pushed: PlacedNote[] = [];
  if (at < 0) {
    return { notes: order, pushed };
  }

  if (direction === 1) {
    let edge = anchor.startTick + anchor.ticks;
    for (let i = at + 1; i < order.length; i++) {
      if (order[i].startTick >= edge || fixed?.has(order[i])) {
        break;
      }

      order[i] = { ...order[i], startTick: edge };
      pushed.push(order[i]);
      edge = order[i].startTick + order[i].ticks;
    }
  } else {
    let edge = anchor.startTick;
    for (let i = at - 1; i >= 0; i--) {
      if (order[i].startTick + order[i].ticks <= edge || fixed?.has(order[i])) {
        break;
      }

      const startTick = edge - order[i].ticks;
      if (startTick < 0) {
        return null;
      }

      order[i] = { ...order[i], startTick };
      pushed.push(order[i]);
      edge = startTick;
    }
  }

  return { notes: order, pushed };
}

/**
 * Every anchor's cascade, one after another.
 *
 * The anchors are taken in the cascade's own direction — furthest along it
 * first — so a later one cannot re-disturb what an earlier one settled. They are
 * their own `fixed` set at every call site, which is what keeps a selection from
 * shoving itself: one note of it would otherwise move the next.
 *
 * A note shoved twice is reported once, at where it finished, since the striped
 * bars are drawn from this and two rects for one note would sit at both
 * positions.
 */
function pushFrom(
  notes: readonly PlacedNote[],
  anchors: readonly PlacedNote[],
  direction: 1 | -1,
  fixed: ReadonlySet<PlacedNote>,
): { notes: PlacedNote[]; pushed: PlacedNote[] } | null {
  const order = [...anchors].sort((a, b) =>
    direction === 1 ? b.startTick - a.startTick : a.startTick - b.startTick,
  );

  let held: readonly PlacedNote[] = notes;
  const pushed = new Map<number, PlacedNote>();
  for (const anchor of order) {
    const shoved = push(held, anchor, direction, fixed);
    if (!shoved) {
      return null;
    }

    held = shoved.notes;
    for (const note of shoved.pushed) {
      pushed.set(note.from, note);
    }
  }

  return { notes: [...held], pushed: [...pushed.values()] };
}

/**
 * The ticks a placed note covers, taken out of the notes already there.
 *
 * The overwrite answer to an overlap, and the mirror of {@link push}: where a
 * push moves what is in the way and needs somewhere to move it to, this takes
 * the overlapping ticks off it and leaves everything else exactly where it was
 * written. It cannot run out of room, so it has no refusal of its own.
 *
 * A note the gesture is placing itself is in `placed` and is never carved, which
 * is {@link push}'s `fixed` set by another name: a selection cannot eat its own
 * notes, and two placed notes overlapping each other is left for `clashesIn` to
 * report rather than becoming a third outcome.
 *
 * A note comes out of it in none, one or more pieces. **The first piece keeps
 * `from`**, so it starts where the note started and `rewriteNote` shortens
 * that unit in place; the rest are born notes at the same pitch. That is what
 * makes a note the gesture landed inside survive as a head *and* a tail rather
 * than losing everything past the cut.
 *
 * Pitch has no say in it. A channel plays one note at a time, so a note in the
 * way is in the way whatever row it is drawn on.
 */
function carve(
  notes: readonly PlacedNote[],
  placed: ReadonlySet<PlacedNote>,
): { notes: PlacedNote[]; pushed: PlacedNote[]; erased: Erased[] } {
  const cuts = [...placed]
    .map((note) => ({ from: note.startTick, to: note.startTick + note.ticks }))
    .sort((a, b) => a.from - b.from);

  const kept: PlacedNote[] = [];
  const pushed: PlacedNote[] = [];
  const erased: Erased[] = [];

  for (const note of notes) {
    if (placed.has(note)) {
      kept.push(note);
      continue;
    }

    const end = note.startTick + note.ticks;
    const pieces: PlacedNote[] = [];
    let at = note.startTick;
    for (const cut of cuts) {
      if (cut.to <= at || cut.from >= end) {
        continue;
      }

      if (cut.from > at) {
        pieces.push({ ...note, from: -1, startTick: at, ticks: cut.from - at });
      }

      erased.push({
        from: Math.max(at, cut.from),
        to: Math.min(end, cut.to),
        written: note.written,
        drum: note.drum,
      });
      at = Math.max(at, cut.to);
    }

    if (at === note.startTick) {
      kept.push(note); // Nothing reached it.
      continue;
    }

    if (at < end) {
      pieces.push({ ...note, from: -1, startTick: at, ticks: end - at });
    }

    if (pieces.length > 0) {
      pieces[0] = { ...pieces[0], from: note.from };
    }

    kept.push(...pieces);
    pushed.push(...pieces);
  }

  return { notes: kept, pushed, erased };
}

/**
 * A plan with nothing on screen, for the refusals that have nothing to put there.
 *
 * A refusal that still knows where its notes were going keeps them in `touched`,
 * so the bar stays under the pointer until it is let go. This is for the ones
 * that cannot: a pitch off the driver's range has no lane, so `rowOfPlaced`
 * answers -1 and there is nowhere to draw it.
 */
const NOTHING: Omit<Plan, 'refused'> = {
  notes: [],
  touched: [],
  pushed: [],
  clashes: [],
  erased: [],
};

/**
 * A gesture whose notes are where it wants them, answered under one mode.
 *
 * The one place the three modes are told apart, so drawing, dragging,
 * quantizing and stretching cannot drift into answering an overlap differently
 * — which is the promise the setting makes. A gesture brings what it alone
 * knows: which way a push should send what is in the way, and which notes are
 * its own selection, whose shoving is the gesture moving itself rather than a
 * neighbour being moved aside.
 *
 * `direction` is read by `insert` alone. Neither of the others has one: strict
 * moves nothing, and a carve takes the ticks wherever the placed note landed on
 * them.
 */
function resolved(
  notes: readonly PlacedNote[],
  touched: readonly PlacedNote[],
  mode: EditMode,
  direction: 1 | -1,
  chosen: ReadonlySet<number>,
): Plan {
  const placed = new Set(touched);
  switch (mode) {
    case 'strict': {
      const sorted = [...notes].sort(byTick);
      return {
        notes: sorted,
        touched,
        pushed: [],
        clashes: clashesIn(sorted),
        erased: [],
        refused: null,
      };
    }

    case 'overwrite': {
      const carved = carve(notes, placed);
      const settled = carved.notes.sort(byTick);
      return {
        notes: settled,
        touched,
        pushed: carved.pushed,
        clashes: clashesIn(settled),
        erased: carved.erased,
        refused: null,
      };
    }

    case 'insert': {
      const sorted = [...notes].sort(byTick);
      const shoved = pushFrom(sorted, touched, direction, placed);
      if (!shoved) {
        return {
          notes: sorted,
          touched,
          pushed: [],
          clashes: clashesIn(sorted),
          erased: [],
          refused: REFUSE_ROOM,
        };
      }

      const settled = shoved.notes.sort(byTick);
      return {
        notes: settled,
        touched,
        // A note of the selection shoved by another of it is the gesture moving
        // itself, and is already drawn as a live bar.
        pushed: shoved.pushed.filter((each) => !chosen.has(each.from)),
        clashes: clashesIn(settled),
        erased: [],
        refused: null,
      };
    }
  }
}

/**
 * A gesture answered inside one frame, guarded by what that frame holds.
 *
 * `frame` defaults to the root, which is the whole story on a channel with no
 * loops. A gesture naming items on both sides of a bracket has no one frame to
 * be local to and refuses; one touching a note fed by a drum loaded before its
 * `[` refuses too, since rewriting that note would move the remap's consumption
 * onto the next; and a plan whose notes land on a construct's ticks — a loop is
 * a wall nothing may enter — keeps its bars and turns red.
 */
export function planGesture(
  strip: Strip,
  gesture: Gesture,
  mode: EditMode,
  frame: StripFrame = strip.frames[0],
): Plan {
  const named = 'items' in gesture ? gesture.items : [];
  if (named.some((index) => index < frame.from || index >= frame.to)) {
    return { ...NOTHING, refused: REFUSE_SPLIT };
  }

  if (named.some((index) => strip.items[index]?.remapFed)) {
    return { ...NOTHING, notes: placedNotes(strip, frame), refused: REFUSE_REMAP_FED };
  }

  return guarded(resolvedGesture(strip, frame, gesture, mode), strip, frame);
}

/** One frame of a gesture, and what the gesture does there. */
export interface FramePlan {
  frame: StripFrame;
  plan: Plan;
}

/**
 * Whether a gesture may be planned frame by frame and committed as one step.
 *
 * The test is that it moves no note in time. A frame's ticks are its own — a
 * body's first note is at 0 however many times and wherever the body plays — so
 * a gesture that changes a tick has one frame's layout to answer to, and
 * {@link planGesture} turns it away as {@link REFUSE_SPLIT}. One that changes
 * only the row a note is on, or takes it away, leaves every frame's layout
 * exactly as it was, and frames are disjoint text, so the pieces cannot overlap.
 *
 * On the ticks alone and not on `copy` as well: a copy that moves nothing lands
 * on top of its own original and clashes wherever it is planned, and no gesture
 * the roll makes produces one.
 */
export function spansFrames(gesture: Gesture): boolean {
  return gesture.kind === 'delete' || (gesture.kind === 'move' && gesture.deltaTicks === 0);
}

/**
 * A gesture as one plan per frame it names an item in, the held frame first.
 *
 * One entry for everything {@link spansFrames} turns down, so a drag sideways
 * over a selection spanning brackets stays one plan over one frame and is
 * refused there in the same words. The held frame is kept even where the gesture
 * names nothing in it — a body whose whole text is another body has no notes of
 * its own — because the readers that price a body-length change ask for entry 0
 * by name.
 */
export function planFrames(
  strip: Strip,
  gesture: Gesture,
  mode: EditMode,
  held = 0,
): readonly FramePlan[] {
  const home = strip.frames[held] ?? strip.frames[0];
  const named = 'items' in gesture ? gesture.items : [];
  const frameOf = (index: number): number => strip.items[index]?.frame ?? 0;
  // `spansFrames` states the rule and is not a type predicate, so the two kinds
  // it admits are named again for the narrowing the spread below needs.
  if (
    !spansFrames(gesture) ||
    (gesture.kind !== 'delete' && gesture.kind !== 'move') ||
    named.every((index) => strip.frames[frameOf(index)] === home)
  ) {
    return [{ frame: home, plan: planGesture(strip, gesture, mode, home) }];
  }

  const homeAt = strip.frames.indexOf(home);
  const share = new Map<number, number[]>([[homeAt, []]]);
  for (const index of named) {
    const which = frameOf(index);
    share.set(which, [...(share.get(which) ?? []), index]);
  }

  return [...share.entries()]
    .sort(([a], [b]) => (a === homeAt ? -1 : b === homeAt ? 1 : a - b))
    .map(([which, items]) => {
      const frame = strip.frames[which];
      return { frame, plan: planGesture(strip, { ...gesture, items }, mode, frame) };
    });
}

/** The wall and remap checks every arm's plan goes through on its way out. */
function guarded(plan: Plan, strip: Strip, frame: StripFrame): Plan {
  if (plan.refused !== null) {
    return plan;
  }

  const overlaps = (note: PlacedNote, from: number, ticks: number): boolean =>
    note.startTick < from + ticks && note.startTick + note.ticks > from;

  for (let index = frame.from; index < frame.to; index++) {
    const item = strip.items[index];
    if (item.kind === 'construct') {
      if (plan.notes.some((note) => overlaps(note, item.startTick, item.ticks))) {
        return { ...plan, refused: REFUSE_LOOP_WALL };
      }
    } else if (
      item.remapFed &&
      plan.touched.some((note) => overlaps(note, item.startTick, item.ticks))
    ) {
      return { ...plan, refused: REFUSE_REMAP_FED };
    }
  }

  return plan;
}

function resolvedGesture(strip: Strip, frame: StripFrame, gesture: Gesture, mode: EditMode): Plan {
  switch (gesture.kind) {
    case 'spawn': {
      if (gesture.drum === null && !inRange(gesture.written)) {
        return { ...NOTHING, refused: REFUSE_RANGE };
      }

      const born: PlacedNote = {
        from: -1,
        startTick: gesture.startTick,
        ticks: gesture.ticks,
        written: gesture.written,
        drum: gesture.drum,
        ...(gesture.drum === null && gesture.instrument !== undefined
          ? { instrument: gesture.instrument }
          : {}),
      };
      const notes = [...placedNotes(strip, frame), born].sort(byTick);
      // A drawn note is put where the pointer is, so whatever was already there
      // moves later rather than earlier.
      return resolved(notes, [born], mode, 1, new Set());
    }

    case 'take': {
      if (gesture.notes.some((note) => (note.drum ?? null) === null && !inRange(note.written))) {
        return { ...NOTHING, refused: REFUSE_RANGE };
      }

      // A spawn of many: every note is the gesture's own, so none shoves or
      // carves another, and two of them overlapping is a clash.
      const born: PlacedNote[] = gesture.notes.map((note) => ({
        startTick: note.startTick,
        ticks: note.ticks,
        written: note.written,
        from: -1,
        drum: note.drum ?? null,
      }));
      const notes = [...placedNotes(strip, frame), ...born].sort(byTick);
      return resolved(notes, born, mode, 1, new Set());
    }

    case 'move': {
      const chosen = new Set(gesture.items);
      const notes: PlacedNote[] = [];
      const touched: PlacedNote[] = [];

      for (const note of placedNotes(strip, frame)) {
        if (!chosen.has(note.from)) {
          notes.push(note);
          continue;
        }

        // A drum's lane is its instrument, so a vertical drag moves it between
        // lanes rather than repitching it — the letter has no say in the byte.
        const written = note.drum === null ? note.written + gesture.deltaKeys : note.written;
        if (note.drum === null && !inRange(written)) {
          return { ...NOTHING, notes: placedNotes(strip, frame), refused: REFUSE_RANGE };
        }

        const drum = note.drum === null ? null : note.drum + (gesture.deltaDrums ?? 0);
        if (drum !== null && !isDrum(drum)) {
          return { ...NOTHING, notes: placedNotes(strip, frame), refused: REFUSE_NO_DRUM };
        }

        const moved: PlacedNote = {
          from: gesture.copy ? -1 : note.from,
          startTick: Math.max(0, note.startTick + gesture.deltaTicks),
          ticks: note.ticks,
          written,
          drum,
        };

        touched.push(moved);
        notes.push(moved);
        if (gesture.copy) {
          notes.push(note);
        }
      }

      // The way the porter is dragging: a note shoved aside carries on in the
      // same direction, and a drag straight up or down has no other way to send
      // it. A copy dropped on its own original pushes that original, which is
      // the same rule seen from the other side — and under a carve, eats it.
      const direction = gesture.deltaTicks < 0 ? -1 : 1;
      return resolved(notes.sort(byTick), touched, mode, direction, chosen);
    }

    case 'stretch': {
      const chosen = new Set(gesture.items);
      let notes = placedNotes(strip, frame);
      const touched: PlacedNote[] = [];
      const pushed: PlacedNote[] = [];
      const direction = gesture.edge === 'end' ? 1 : -1;

      for (const index of gesture.items) {
        const note = notes.find((each) => each.from === index);
        if (!note) {
          continue;
        }

        const start =
          gesture.edge === 'start' ? note.startTick + gesture.deltaTicks : note.startTick;
        const end =
          gesture.edge === 'end'
            ? note.startTick + note.ticks + gesture.deltaTicks
            : note.startTick + note.ticks;
        if (start < 0 || end - start < 1) {
          return {
            ...NOTHING,
            notes,
            clashes: [{ from: Math.max(0, start), to: end }],
            erased: [],
            refused: null,
          };
        }

        const stretched: PlacedNote = { ...note, startTick: start, ticks: end - start };
        notes = notes.map((each) => (each === note ? stretched : each));
        touched.push(stretched);

        // Only the push happens per edge. A carve waits until every edge in the
        // selection has been pulled, or the first note stretched would eat one
        // this same gesture is about to move — it is not in `touched` yet, so
        // nothing would hold it back.
        if (mode !== 'insert') {
          continue;
        }

        const shoved = push(notes, stretched, direction);
        if (!shoved) {
          return {
            notes,
            touched,
            pushed: [],
            clashes: clashesIn(notes),
            erased: [],
            refused: REFUSE_ROOM,
          };
        }

        notes = shoved.notes;
        pushed.push(...shoved.pushed.filter((each) => !chosen.has(each.from)));
      }

      // Insert has already pushed, once per edge, and carries the notes it
      // moved; asking again would find nothing left to shove and lose them.
      if (mode === 'insert') {
        const sorted = [...notes].sort(byTick);
        return {
          notes: sorted,
          touched,
          pushed,
          clashes: clashesIn(sorted),
          erased: [],
          refused: null,
        };
      }

      return resolved(notes, touched, mode, direction, chosen);
    }

    case 'delete': {
      const gone = new Set(gesture.items);
      const notes = placedNotes(strip, frame).filter((note) => !gone.has(note.from));
      return { notes, touched: [], pushed: [], clashes: [], erased: [], refused: null };
    }

    case 'quantize': {
      const chosen = new Set(gesture.items);
      const snap = Math.max(1, gesture.snap);
      const notes = placedNotes(strip, frame)
        .map((note) =>
          chosen.has(note.from)
            ? { ...note, startTick: Math.round(note.startTick / snap) * snap }
            : note,
        )
        .sort(byTick);
      const touched = notes.filter((note) => chosen.has(note.from));
      // Rightwards whichever way a note was pulled. A tidy-up that shoved its
      // neighbours toward tick 0 would run out of room in the first bar, and the
      // direction has to be one for the whole cascade either way.
      return resolved(notes, touched, mode, 1, chosen);
    }

    case 'legato': {
      const chosen = new Set(gesture.items);
      const sorted = placedNotes(strip, frame).sort(byTick);
      const notes = sorted.map((note, at) => {
        const next = sorted[at + 1];
        return chosen.has(note.from) && next && next.startTick > note.startTick
          ? { ...note, ticks: next.startTick - note.startTick }
          : note;
      });
      return {
        notes,
        touched: notes.filter((note) => chosen.has(note.from)),
        pushed: [],
        clashes: clashesIn(notes),
        erased: [],
        refused: null,
      };
    }

    case 'glue': {
      const chosen = new Set(gesture.items);
      const notes: PlacedNote[] = [];
      const touched: PlacedNote[] = [];
      for (const note of placedNotes(strip, frame).sort(byTick)) {
        const held = notes[notes.length - 1];
        if (
          held &&
          chosen.has(note.from) &&
          chosen.has(held.from) &&
          held.startTick + held.ticks === note.startTick
        ) {
          const grown = { ...held, ticks: note.startTick + note.ticks - held.startTick };
          notes[notes.length - 1] = grown;
          touched[touched.length - 1] = grown;
          continue;
        }

        notes.push(note);
        if (chosen.has(note.from)) {
          touched.push(note);
        }
      }

      return { notes, touched, pushed: [], clashes: [], erased: [], refused: null };
    }
  }
}

/**
 * Where each voice's shift steps up by one more `delta` while a body-length edit
 * is held: a mark moves by `delta` times the boundaries at or before its tick.
 * Stable from the press — only the delta changes per move, so the buckets built
 * over these hold still and one transform slides them.
 */
export type ShiftBoundaries = ReadonlyMap<number, readonly number[]>;

/**
 * The boundaries a body-length change of `edge` steps at.
 *
 * A change lands **once per pass**, and where in the pass it lands is the whole
 * of it. A stretch, or a resize from the box's right end, puts the ticks at the
 * body's tail, so everything from a pass **end** onward has taken one more step.
 * A resize from the left end puts them at the body's head, so the step is at
 * each pass **start** — and `held`, the grabbed occurrence's own first pass, is
 * no step at all, its construct having been pulled back by exactly that delta.
 *
 * Which is why a voice that plays the same body without a construct of its own
 * moved — another channel, or a second occurrence later on this one — keeps
 * every one of its pass starts: nothing gave those ticks back there.
 *
 * Here rather than in `roll-gesture.ts` because it is the piece of the resize no
 * walk can check: the notes on the grabbed channel look right under either list,
 * and a harness cannot drive an Angular composable.
 */
export function shiftBoundariesFor(
  frame: StripFrame,
  edge: 'start' | 'end',
  held: { channel: number; tick: number } | null,
): ShiftBoundaries {
  const boundaries = new Map<number, number[]>();
  for (const run of frame.runs) {
    const steps = boundaries.get(run.channel) ?? [];
    for (const pass of run.passes) {
      const at = edge === 'end' ? pass.tick + pass.ticks : pass.tick;
      if (edge === 'start' && held !== null && held.channel === run.channel && held.tick === at) {
        continue;
      }

      steps.push(at);
    }

    boundaries.set(run.channel, steps);
  }

  for (const steps of boundaries.values()) {
    steps.sort((a, b) => a - b);
  }

  return boundaries;
}

/** One pass of a frame, and how many of its own voice's passes come first. */
export interface FramePass {
  channel: number;
  /** The pass's start in the compiled song. */
  tick: number;
  ticks: number;
  ordinal: number;
}

/**
 * A frame's passes in tick order, each counting the passes its **own voice**
 * plays in front of it — how many deltas its start has already taken when the
 * body's length changes.
 *
 * Per voice, because each voice's music shifts by its own passes alone; in tick
 * order, because a voice that plays the body from two constructs is two runs,
 * and the second one's passes are the third and fourth that voice plays rather
 * than its first and second again. One entry at 0 for the root, which has no
 * runs and no passes to count.
 */
export function framePasses(frame: StripFrame): readonly FramePass[] {
  const flat = frame.runs
    .flatMap((run) =>
      run.passes.map((pass) => ({ channel: run.channel, tick: pass.tick, ticks: pass.ticks })),
    )
    .sort((a, b) => a.tick - b.tick);

  const seen = new Map<number, number>();
  return flat.map((pass) => {
    const ordinal = seen.get(pass.channel) ?? 0;
    seen.set(pass.channel, ordinal + 1);
    return { ...pass, ordinal };
  });
}

/**
 * The frame a press on empty grid belongs to: the deepest body whose pass holds
 * the tick, else the root. `base` is that pass's own start, which is what turns
 * a song tick into the frame's local one.
 *
 * This channel's own passes, as `firstPassOn` and `passesAt` read them: a frame
 * carries every voice's runs of its body, and a tick another voice
 * plays that body over is a tick this one is somewhere else entirely — writing
 * there would put the note in a body this press is nowhere near.
 *
 * Here rather than in `roll-gesture.ts` because it is the piece of a draw no
 * walk can check: the text a splice lands in is a fact about the frame it was
 * given, and a harness cannot drive an Angular composable.
 */
export function frameAt(strip: Strip, tick: number): { frame: number; base: number } {
  let found = { frame: 0, base: 0 };
  let depth = Number.POSITIVE_INFINITY;
  strip.frames.forEach((frame, at) => {
    if (frame.body < 0) {
      return;
    }

    for (const run of frame.runs) {
      if (run.channel !== strip.channel) {
        continue;
      }

      for (const pass of run.passes) {
        if (tick >= pass.tick && tick < pass.tick + pass.ticks && frame.ticks < depth) {
          found = { frame: at, base: pass.tick };
          depth = frame.ticks;
        }
      }
    }
  });

  return found;
}

/**
 * The rows one body's notes span once a gesture's plan lands.
 *
 * By body, as {@link StripFrame.body} names it, so every box of that body takes
 * the same answer — the declaration's and every recall's, on every voice.
 */
export interface BodyRows {
  body: number;
  low: number;
  high: number;
}

/** Where a body-length change puts one pass of the body it changes. */
export interface PassShift {
  /**
   * The body being changed, as {@link StripFrame.body} names it.
   *
   * Carried rather than left to the caller, because a pass is not named by its
   * tick alone: a loop that plays inside another begins where the outer one
   * does, and the two boxes drawn at that tick take different answers.
   */
  body: number;
  channel: number;
  /** The pass's start in the compiled song, which is a loop box's own `tick`. */
  tick: number;
  /** Its length, for telling a box that **holds** this pass from one that abuts it. */
  ticks: number;
  /** Deltas its start has already taken. Its own length gains one more. */
  steps: number;
}

/**
 * The same change as {@link shiftBoundariesFor}, answered for the changed body's
 * **own passes** rather than for the marks standing in them.
 *
 * {@link ShiftBoundaries} answers a tick, and a pass's edges are the boundaries
 * themselves — the one place that rule is discontinuous. Counting pass ends at
 * or before each edge happens to be right for a tail change: pass `j` begins `j`
 * deltas along and ends `j + 1` along, which is what the count gives. A head
 * change is not so lucky. The construct is pulled back by one delta, so pass `j`
 * begins `j - 1` along and ends `j` along, where the count says `j` and `j + 1`
 * — every box a delta too far right. No function of the tick alone can mend it
 * either: a box in front of the construct and the construct's own first box both
 * sit at or below the first pass's start and want different answers.
 *
 * So the pass is asked for by name. `held` is the grabbed occurrence, as it is
 * above, and its whole **voice** takes the pull-back: `resizeLoop` gives the
 * delta back on that one channel and refuses a grabbed pass that is not its
 * first, so no voice takes it twice and none takes half of it.
 *
 * In deltas rather than ticks, as `shiftBoundariesFor` is in ticks rather than
 * pixels: what a step is worth is what changes per pointer move, and what the
 * passes are is fixed from the press.
 *
 * Beside `shiftBoundariesFor` for its reason: this is the half of a resize no
 * walk can catch, since the notes are right under either answer and only the
 * box is wrong.
 */
export function passShiftsFor(
  frame: StripFrame,
  edge: 'start' | 'end',
  held: { channel: number; tick: number } | null,
): readonly PassShift[] {
  return framePasses(frame).map(({ channel, tick, ticks, ordinal }) => {
    const lead = edge === 'start' && held !== null && held.channel === channel ? -1 : 0;
    return { body: frame.body, channel, tick, ticks, steps: ordinal + lead };
  });
}

/**
 * Where the plan leaves each note it was given, by the strip index it came in
 * as — its place among the frame's notes once the commit is written.
 *
 * Text order and tick order at once, a channel being one voice, and it is what
 * a rewrite leaves alone: `planEdits` writes the survivors and the born notes
 * in this order, so entry `n` here is the frame's `n`th note in the text the
 * commit produces. A note the plan does not carry is absent, which is a
 * deletion, a glue's swallowed half and a carve that took the whole of one.
 *
 * The one thing an edit cannot move, which is why the roll carries a selection
 * on it: a strip index moves the moment an item is added or removed, a tick
 * moves for every note after a length change, and an address moves for every
 * byte written before it. Here rather than in `roll-gesture.ts` because it is a
 * statement about the write, and only a harness driving a real compile can
 * check it.
 */
export function plannedOrdinals(plan: Plan): ReadonlyMap<number, number> {
  const places = new Map<number, number>();
  plan.notes.forEach((note, at) => {
    if (note.from >= 0) {
      places.set(note.from, at);
    }
  });

  return places;
}

/**
 * The ticks the frame will occupy once the plan is written — what prices a
 * body-length change, whose every pass and every note after the loop move by
 * its difference against `frame.ticks`.
 *
 * The commit's own layout, restated over ticks: a tail keeps the frame's length
 * (`realiseRegion`), so the frame only ever grows, and only where a note now
 * reaches past its end. Shortening a body is the box's right-end resize.
 */
export function plannedFrameTicks(strip: Strip, frame: StripFrame, plan: Plan): number {
  let last = frame.ticks;
  for (const note of plan.notes) {
    last = Math.max(last, note.startTick + note.ticks);
  }

  for (let index = frame.from; index < frame.to; index++) {
    const item = strip.items[index];
    if (item.kind === 'construct') {
      last = Math.max(last, item.startTick + item.ticks);
    }
  }

  return last;
}
