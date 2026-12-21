import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';

import { FIRST_PERCUSSION_NOTE } from '@amk/core/hardcoded-tables';
import {
  FIRST_CUSTOM_INSTRUMENT,
  FIRST_PERCUSSION_INSTRUMENT,
  NOISE_FLAG,
} from '@amk/spc/instruments';
import { readLoops } from '@amk/tokens/commands/loops';
import { Audition } from '../../../state/audition';
import { DriverStore } from '../../../state/driver-store';
import { EditorRequests } from '../../../state/editor-requests';
import { EditorStore } from '../../../state/editor-store';
import type { MidiKey } from '../../../state/midi-input';
import { Mixer } from '../../../state/mixer';
import { Playback } from '../../../state/playback';
import { stopAll } from '../../../state/stop-all';
import { CHANNELS } from '../../../state/transport-view';
import { type PlaceContext, isDrum } from '../piano-roll/percussion';
import { isRefusal } from '../piano-roll/refusal';
import { rollCheckpoints } from '../piano-roll/roll-checkpoints';
import { rollClock } from '../piano-roll/roll-clock';
import { eraseCommand, inspectable } from '../piano-roll/roll-command-move';
import { isWrap, wrapEdits, wrapSelection, wrapVerdict } from '../../command-palette/loop-wrap';
import { clipOfRange, clipboard, pastedAt } from '../piano-roll/roll-clipboard';
import { notesInRange, spanOfItems } from '../piano-roll/roll-selection';
import type { Strip } from '../piano-roll/roll-strip';
import type { EditMode, TakeNote } from '../piano-roll/roll-edit';
import type { Mark } from '../piano-roll/roll-marks';
import { rollRecord } from '../piano-roll/roll-record';
import { seedEdits } from '../piano-roll/roll-seed';
import { toggleChordChannel } from '../piano-roll/roll-settings';
import { keyOfCode, writtenOfKey } from '../piano-roll/roll-take';
import { rollTarget } from '../piano-roll/roll-target';
import { songReading, takeEdits } from '../piano-roll/roll-write/take-edits';
import { trackerCamera } from './tracker-camera';
import { midNoteAt } from '../piano-roll/roll-mid-note';
import { type RangeOp, type TrackerKey, rangeEdit, trackerEdit } from './tracker-edit';
import { TrackerGrid } from './tracker-grid/tracker-grid';
import {
  type InstrumentRow,
  instrumentAt,
  instrumentList,
  noteAtRow,
  writableInstrument,
} from './tracker-instruments';
import { TrackerInstruments } from './tracker-instruments/tracker-instruments';
import { TrackerKeys } from './tracker-keys/tracker-keys';
import { gutterOf, laneCounts, loopPasses, matrixOf } from './tracker-loops';
import { TrackerPatterns } from './tracker-patterns/tracker-patterns';
import {
  type RowPlace,
  type TakeCell,
  type TakeRowNote,
  commandText,
  effectSlots,
  effectsOf,
  notesByChannel,
  patternsOf,
  rowAt,
  rowEnd,
  rowTick,
  rowsOf,
  stepRow,
  takeCells,
} from './tracker-rows';
import {
  type TrackerSettings,
  readTrackerSettings,
  writeTrackerSettings,
} from './tracker-settings';
import { TrackerToolbar } from './tracker-toolbar/tracker-toolbar';
import { CommandPalette } from '../../command-palette/command-palette';
import { paletteOpen } from '../../palette-toggle/palette-toggle';
import { HEADER_HEIGHT, ROW_HEIGHT, columnViews, matrixViews, rowViews } from './tracker-view';

/**
 * A key waiting for the compile of the one before it, which its edit is planned
 * against; undo and redo wait in the same line, so they keep their place in it.
 */
type Queued =
  | { kind: 'key'; key: TrackerKey; channel: number; tick: number; end: number }
  | { kind: 'range'; op: RangeOp; channel: number; from: number; end: number }
  | { kind: 'copy'; channel: number; from: number; end: number }
  | { kind: 'wrap'; channel: number; from: number; end: number }
  | { kind: 'paste'; channel: number; notes: readonly TakeNote[] }
  | { kind: 'history'; command: 'undo' | 'redo' };

/** A selected range of rows on one channel: the row it was started from and the row it runs to, as ticks. */
interface RowRange {
  channel: number;
  anchor: number;
  head: number;
}

/** Two places are the same row. */
const samePlace = (a: RowPlace, b: RowPlace): boolean => a.pattern === b.pattern && a.row === b.row;

const sameTakeCell = (a: TakeCell | null, b: TakeCell | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.name === b.name &&
    a.off === b.off &&
    a.sustain === b.sustain &&
    a.blocked === b.blocked);

/** Two takes drawn alike, so a held note growing inside its row redraws nothing. */
const sameTake = (
  a: readonly (readonly (TakeCell | null)[])[] | undefined,
  b: readonly (readonly (TakeCell | null)[])[] | undefined,
): boolean =>
  a === b ||
  (a?.length === b?.length &&
    a !== undefined &&
    b !== undefined &&
    a.every(
      (cells, channel) =>
        cells.length === b[channel].length &&
        cells.every((cell, row) => sameTakeCell(cell, b[channel][row])),
    ));

/** A bar of 4/4, which `PageUp` and `PageDown` move by. */
const BAR_TICKS = 192;

/** How many patterns the list over the toolbar shows before it scrolls. */
const PATTERN_LIST_ROWS = 8;

/**
 * The song as a tracker: rows down, the eight channels across, one pattern at a
 * time.
 *
 * Everything shown is read off the same walk and compile the roll reads —
 * notes off `SongTimeline`, commands off `commandTimeline` and the notes'
 * `definedAt`, loops off `SongTimeline.loops` joined to the text — and every
 * key writes through the roll's own planner (`tracker-edit.ts`), so the two
 * views cannot disagree about the song or about how an edit is spelled.
 */
@Component({
  selector: 'amk-tracker',
  imports: [
    CommandPalette,
    TrackerToolbar,
    TrackerKeys,
    TrackerPatterns,
    TrackerInstruments,
    TrackerGrid,
  ],
  templateUrl: './tracker.html',
  host: {
    class: 'flex min-h-0 min-w-0 flex-col',
    '(window:keydown)': 'onKey($event)',
    '(window:keyup)': 'onKeyUp($event)',
    '(window:blur)': 'releaseKeys()',
  },
})
export class Tracker {
  private readonly editor = inject(EditorStore);
  private readonly requests = inject(EditorRequests);
  private readonly playback = inject(Playback);
  private readonly mixer = inject(Mixer);
  private readonly audition = inject(Audition);
  private readonly drivers = inject(DriverStore);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly paletteOpen = paletteOpen;

  protected readonly settings = signal<TrackerSettings>(readTrackerSettings());
  protected readonly patternsHeight = HEADER_HEIGHT + PATTERN_LIST_ROWS * ROW_HEIGHT;
  private readonly cursor = trackerCamera.cursor;
  protected readonly cursorChannel = computed(() => this.cursor().channel);

  private readonly range = signal<RowRange | null>(null);

  /** The selected rows as song ticks, `[from, end)`. */
  protected readonly picked = computed(() => {
    const range = this.range();
    if (range === null) {
      return null;
    }

    const grid = this.grid();
    const low = rowAt(grid, Math.min(range.anchor, range.head));
    const high = rowAt(grid, Math.max(range.anchor, range.head));
    return { channel: range.channel, from: rowTick(grid, low), end: rowEnd(grid, high) };
  });

  /** The notes the typing keyboard is sounding, by the key holding each. */
  private readonly sounding = new Map<string, number>();

  /** The written note each of those keys is sounding, which lights its piano key. */
  private readonly typedNotes = signal<ReadonlyMap<string, number>>(new Map());

  /** Keys typed faster than their compiles land, written one per compile, in order. */
  private readonly queued = signal<readonly Queued[]>([]);

  /** Why the last key was not written, and the text it was refused against. */
  private readonly refused = signal<{ reason: string; source: string } | null>(null);

  /** What the last paste left out, standing until the next key is written. */
  private readonly notice = signal<string | null>(null);

  private readonly inSync = computed(() => this.editor.compiledText() === this.editor.source());

  /** Nothing is on its way to the document, and the last change to it has compiled. */
  private readonly settled = computed(
    () => this.requests.replace() === null && this.requests.history() === null && this.inSync(),
  );
  private readonly timeline = this.editor.timeline;

  /** The text the commands' spans were read from, which typing can run ahead of. */
  private readonly compiled = computed(() => this.editor.compiledText() ?? this.editor.source());

  // --- the song as rows ------------------------------------------------------

  private readonly grid = computed(() => {
    const { rowTicks, patternRows } = this.settings();
    return patternsOf(
      this.playback.durationTicks(),
      this.timeline()?.loopTick ?? null,
      rowTicks,
      patternRows,
    );
  });

  private readonly notes = computed(() => notesByChannel(this.timeline()?.notes ?? []));

  private readonly effects = computed(() =>
    effectsOf(this.notes(), this.editor.commandTimeline(), this.editor.commandsInForce()),
  );

  private readonly slots = computed(() => effectSlots(this.effects(), this.grid()));

  /** The longest command text each channel writes, which sizes its slots in text mode. */
  private readonly chars = computed(() => {
    const source = this.compiled();
    return this.effects().map((list) =>
      list.reduce((most, each) => Math.max(most, commandText(source, each.command).length), 0),
    );
  });

  /** Read against the compiled text, so the brackets stay put while typing runs ahead of it. */
  private readonly passes = computed(() => {
    const text = this.editor.compiledText();
    const tokens = this.editor.compiledTokens();
    const result = this.editor.result();
    const timeline = this.timeline();
    if (text === null || !tokens || !result || !timeline) {
      return Array.from({ length: CHANNELS }, () => []);
    }

    return loopPasses({
      loops: timeline.loops,
      reading: this.inSync() ? this.editor.loops() : readLoops(text, tokens),
      noteMap: result.noteMap ?? [],
      commandMap: result.commandMap ?? [],
      ticks: this.playback.durationTicks(),
    });
  });

  private readonly lanes = computed(() => laneCounts(this.passes()));

  private readonly noiseInstruments = computed(() => {
    const noisy = new Set<number>();
    (this.timeline()?.customInstruments ?? []).forEach((entry, index) => {
      if ((entry[0] & NOISE_FLAG) !== 0) {
        noisy.add(FIRST_CUSTOM_INSTRUMENT + index);
      }
    });

    return noisy;
  });

  protected readonly placeContext = computed<PlaceContext>(() => {
    const written = new Map<number, number>();
    for (const [address, entry] of this.editor.notesByAddress()) {
      written.set(address, entry.written);
    }

    return { noisy: this.noiseInstruments(), written };
  });

  // --- where the eye is ------------------------------------------------------

  private readonly tempo = computed(() => {
    const driver = this.playback.driver();
    return driver && driver.tempo > 0 ? driver.tempo - 1 : 0;
  });

  private readonly clock = rollClock({
    running: computed(() => this.playback.isPlaying() && !this.playback.isScrubbing()),
    anchor: this.playback.songTicks,
    clock: this.editor.clock,
    tempo: this.tempo,
    pass: this.playback.durationTicks,
  });

  /** Where the transport is: the play row's tick while playing, else where play starts from. */
  private transportTick(): number {
    return this.playback.isPlaying() && !this.playback.isScrubbing()
      ? this.clock.tick()
      : this.playback.position();
  }

  // --- recording ---------------------------------------------------------------

  /**
   * Recording from a MIDI keyboard or the computer's, as the roll records
   * (`roll-record.ts`): from the cursor's row, snapped to rows, written over
   * what is there. Idle, a MIDI key is typed in at the cursor as `Z` is.
   */
  protected readonly record = rollRecord({
    editChannel: this.cursorChannel,
    pickChannel: (channel) => this.pickChannel(channel),
    chordChannels: computed(() => this.settings().chordChannels),
    keySounds: computed(() => this.settings().keySounds),
    playSong: computed(() => this.settings().playSong),
    snap: computed(() => this.settings().rowTicks),
    editMode: signal<EditMode>('overwrite'),
    timeline: this.timeline,
    transportTick: () => this.transportTick(),
    idleKey: (event) => this.midiKey(event),
  });

  protected readonly recording = computed(() => this.record.phase() !== 'idle');

  // --- the piano keys ----------------------------------------------------------

  protected readonly songNotes = computed(() => this.timeline()?.notes ?? []);

  /** The play tick the keys light from, while the editor shows the text that is playing. */
  protected readonly keysPlayTick = computed(() =>
    this.playback.isPlaying() && !this.playback.isScrubbing() && this.inSync()
      ? this.clock.tick()
      : null,
  );

  /** Typed, MIDI and recorded keys held down, as written notes, with the channel each sounds on. */
  protected readonly heldKeys = computed<ReadonlyMap<number, number>>(() => {
    const channel = this.cursorChannel();
    const keys = new Map<number, number>();
    for (const written of [...this.typedNotes().values(), ...this.record.heldKeys()]) {
      keys.set(written, channel);
    }

    for (const note of this.record.liveNotes()) {
      keys.set(note.written, note.channel);
    }

    return keys;
  });

  /** The computer keys down in a take, by code, as the MIDI key each was played as. */
  private readonly typed = new Map<string, number>();

  // --- where the eye is, continued -------------------------------------------

  /** The row playing, or while stopped the one play starts from; in a take, the record pointer's. */
  protected readonly playPlace = computed(
    () => rowAt(this.grid(), this.record.tick() ?? this.transportTick()),
    { equal: samePlace },
  );

  private readonly cursorPlace = computed(() => rowAt(this.grid(), this.cursor().tick), {
    equal: samePlace,
  });

  /** Following the song while Follow is on, and a take whatever it says. */
  protected readonly following = computed(
    () => this.recording() || (this.settings().follow && this.playback.isPlaying()),
  );

  /** The pattern on show: the playing one while following, else the cursor's. */
  protected readonly shownPattern = computed(() =>
    this.following() ? this.playPlace().pattern : this.cursorPlace().pattern,
  );

  protected readonly gridCursor = computed(() => {
    const place = this.cursorPlace();
    return place.pattern === this.shownPattern()
      ? { channel: this.cursor().channel, row: place.row }
      : null;
  });

  protected readonly gridPlayRow = computed(() => {
    const place = this.playPlace();
    return place.pattern === this.shownPattern() ? place.row : null;
  });

  /** Where a piano key sounds: the cursor's row. */
  protected readonly cursorRowTick = computed(() => rowTick(this.grid(), this.cursorPlace()));

  // --- instruments -------------------------------------------------------------

  protected readonly instruments = computed(() => {
    const result = this.editor.result();
    const samples = this.drivers.driver()?.samples;
    return instrumentList({
      played: new Set(
        (this.timeline()?.notes ?? []).flatMap((note) =>
          note.state.instrument === null ? [] : [note.state.instrument],
        ),
      ),
      definitions: this.editor.tokens().instruments,
      sampleName: (srcn) => result?.sampleList?.[srcn] ?? samples?.[srcn]?.sampleName ?? null,
    });
  });

  /** The instrument of the note on the cursor's row, which selects it. */
  private readonly cursorInstrument = computed(() => {
    const grid = this.grid();
    const place = this.cursorPlace();
    const note = noteAtRow(
      this.notes()[this.cursor().channel] ?? [],
      rowTick(grid, place),
      rowEnd(grid, place),
    );
    return note?.state.instrument ?? null;
  });

  /** The instrument a typed note is written with: the cursor's note's, until one is picked. */
  protected readonly selectedInstrument = linkedSignal<number | null, number | null>({
    source: this.cursorInstrument,
    computation: (now, previous) => now ?? previous?.value ?? null,
  });

  // --- view models -------------------------------------------------------------

  private readonly rows = computed(() =>
    rowsOf({
      grid: this.grid(),
      pattern: this.shownPattern(),
      notes: this.notes(),
      effects: this.effects(),
      context: this.placeContext(),
    }),
  );

  protected readonly columns = computed(() =>
    columnViews({
      slots: this.slots(),
      lanes: this.lanes(),
      chars: this.chars(),
      asText: this.settings().commandsAsText,
      used: this.timeline()?.used ?? [],
      mixer: this.mixer.channels(),
      silenced: this.mixer.silenced(),
      cursor: this.cursor().channel,
    }),
  );

  /** The take in flight over the pattern on show, or nothing while there is none. */
  private readonly take = computed(
    () => {
      const done = this.record.doneNotes();
      const live = this.record.liveNotes();
      if (done.length === 0 && live.length === 0) {
        return undefined;
      }

      const notes = Array.from({ length: CHANNELS }, (): TakeRowNote[] => []);
      for (const note of done) {
        notes[note.channel].push({ ...note, held: false });
      }

      for (const note of live) {
        notes[note.channel].push({ ...note, held: true });
      }

      return takeCells(this.grid(), this.shownPattern(), notes);
    },
    { equal: sameTake },
  );

  protected readonly rowViews = computed(() => {
    const grid = this.grid();
    const pattern = this.shownPattern();
    const lanes = this.lanes();
    return rowViews({
      rows: this.rows(),
      gutters: this.passes().map((list, channel) => gutterOf(grid, pattern, list, lanes[channel])),
      columns: this.columns(),
      slots: this.slots(),
      source: this.compiled(),
      take: this.take(),
    });
  });

  protected readonly matrix = computed(() =>
    matrixViews(this.grid(), matrixOf(this.grid(), this.passes(), this.notes())),
  );

  protected readonly crowded = computed(() =>
    this.rows().some((row) => row.cells.some((cell) => cell.crowded > 0)),
  );

  // --- editing -----------------------------------------------------------------

  private readonly target = rollTarget({
    hovered: signal<Mark | null>(null),
    editChannel: computed(() => {
      const head = this.queued()[0];
      return head !== undefined && 'channel' in head ? head.channel : this.cursor().channel;
    }),
    timeline: this.timeline,
  });

  protected readonly editRefusal = this.target.editRefusal;

  /** The last refusal, standing until the document moves under it. */
  protected readonly keyRefusal = computed(() => {
    const refused = this.refused();
    return refused?.source === this.editor.source() ? refused.reason : this.notice();
  });

  /** The notes the range holds on the channel's strip, earliest first. */
  private readonly rangeItems = computed(() => {
    const picked = this.picked();
    const strip = this.target.strip();
    if (picked === null || strip?.channel !== picked.channel) {
      return [];
    }

    const first = (index: number): number => strip.items[index].instances[0]?.tick ?? 0;
    return [...notesInRange(strip, picked.from, picked.end - 1)].sort(
      (a, b) => first(a) - first(b),
    );
  });

  /** The run of text the range's notes cover, which the command palette's loop buttons wrap. */
  private readonly selectedRun = computed(() => {
    const strip = this.target.strip();
    return strip ? spanOfItems(strip, this.rangeItems()) : null;
  });

  /** The command the caret is on, while the tracker draws it and it has not been let go. */
  private readonly inspectedCommand = computed(() => {
    const command = this.editor.commandAtCaret();
    return command !== null &&
      inspectable(command) &&
      this.requests.dismissed() !== this.editor.caret()
      ? command
      : null;
  });

  /** The cursor's row inside a held note on its channel, while nothing else has hold of the palette. */
  private readonly midNote = computed(() => {
    const strip = this.target.strip();
    if (strip === null || !this.settled() || this.range() !== null || this.recording()) {
      return null;
    }

    return strip.channel === this.cursor().channel
      ? midNoteAt(strip, this.editor.source(), this.cursorRowTick(), this.target.targetAMKVersion())
      : null;
  });

  constructor() {
    // Sanctioned effect: the settings mirrored into storage.
    effect(() => writeTrackerSettings(this.settings()));

    // Sanctioned effect: the queue of keys written into the document, the next
    // one each time the last one's compile lands, against the strip it made.
    effect(() => {
      const head = this.queued()[0];
      if (head === undefined || !this.settled()) {
        return;
      }

      untracked(() => {
        this.perform(head);
        this.queued.update((list) => list.slice(1));
      });
    });

    // Sanctioned effect: the first rest a song with no playable music needs,
    // written once when the tracker opens on one, as the roll does
    // (`roll-seed.ts`), so there is a channel to type into.
    let decided = false;
    effect(() => {
      const source = this.editor.source();
      const result = this.editor.result();
      if (decided || result === null || this.editor.compiledText() !== source) {
        return;
      }

      decided = true;
      untracked(() => {
        const edits = seedEdits(source, result, this.editor.tokens());
        if (edits) {
          this.requests.applyAll(edits);
        }
      });
    });

    // The note previewer kept ready where a key would sound: the pattern on
    // show, the cursor's row, and a take's pointer.
    rollCheckpoints({
      keyTick: this.record.keyTick,
      viewTick: computed(() => this.grid().patterns[this.shownPattern()]?.start ?? 0),
      playTick: computed(() => this.cursor().tick),
      follow: this.following,
      editChannel: this.cursorChannel,
      phase: this.record.phase,
    });

    // Sanctioned effect: the range mirrored into the mailbox, as the roll's
    // selection is, so the command palette's loop buttons wrap it; and, where none
    // of its notes is being inspected, its first, for that palette to open on.
    effect(() => {
      const run = this.selectedRun();
      const strip = this.target.strip();
      const items = this.rangeItems();
      untracked(() => {
        this.requests.selectedRun.set(run);
        this.askAboutRange(strip, items);
      });
    });

    // Sanctioned effect: where the cursor sits inside a held note, mirrored into
    // the mailbox, so the command palette writes on the cursor's row.
    effect(() => {
      const landing = this.midNote();
      untracked(() => this.requests.midNote.set(landing));
    });

    this.destroyRef.onDestroy(() => {
      this.requests.selectedRun.set(null);
      this.requests.midNote.set(null);
      this.requests.inspectingLoop.set(null);
      this.releaseKeys();
    });
  }

  private askAboutRange(strip: Strip | null, items: readonly number[]): void {
    if (strip === null || items.length === 0 || !this.inSync()) {
      return;
    }

    const asked = this.requests.inspecting();
    if (asked !== null && items.some((index) => strip.items[index].address === asked.address)) {
      return;
    }

    const note = strip.items[items[0]];
    const span = this.editor.notesByAddress().get(note.address)?.span;
    if (span) {
      this.requests.inspecting.set({ address: note.address, tick: note.instances[0]?.tick ?? 0 });
      this.requests.reveal.set({ span: { ...span }, show: false });
    }
  }

  /** Record's Arm: a take from the cursor's row, or from the playing row while following. */
  protected armRecording(): void {
    this.grab();
    this.record.arm(this.cursor().tick);
  }

  protected toggleChordChannel(channel: number): void {
    this.settings.update((now) => toggleChordChannel(now, channel));
  }

  protected change(settings: Partial<TrackerSettings>): void {
    this.settings.update((now) => ({ ...now, ...settings }));
  }

  /** A press on a cell: the cursor moved there, and with `Shift` the range run out to it. */
  protected moveTo(to: { channel: number; tick: number; extend: boolean }): void {
    const grid = this.grid();
    const from = this.cursor();
    const tick = rowTick(grid, rowAt(grid, to.tick));
    this.cursor.set({ channel: to.channel, tick });
    this.extendTo(to.extend && to.channel === from.channel ? from.tick : null, tick);
  }

  /**
   * The range run out to `tick` on the cursor's channel, from where it started
   * or else from `anchor`; a `null` anchor drops it.
   */
  private extendTo(anchor: number | null, tick: number): void {
    if (anchor === null) {
      this.range.set(null);
      return;
    }

    const channel = this.cursor().channel;
    this.range.update((now) =>
      now?.channel === channel ? { ...now, head: tick } : { channel, anchor, head: tick },
    );
  }

  protected pickChannel(channel: number): void {
    this.cursor.update((now) => ({ ...now, channel }));
  }

  /** `Ctrl` on a channel's header solos it, as the roll's chips do, where the song has it. */
  protected isolate(channel: number): void {
    if (this.mixer.channels().some((state) => state.index === channel)) {
      this.mixer.toggleSolo(channel);
    }
  }

  protected viewPattern(picked: { pattern: number; channel: number | null }): void {
    const pattern = this.grid().patterns[picked.pattern];
    if (!pattern) {
      return;
    }

    this.stopFollowing();
    this.cursor.update((now) => ({
      channel: picked.channel ?? now.channel,
      tick: pattern.start,
    }));
  }

  protected stopFollowing(): void {
    if (this.following()) {
      this.change({ follow: false });
    }
  }

  /**
   * A key that moves the cursor while the view follows the song takes hold of
   * the row playing first, so the cursor starts where the eye is.
   */
  private grab(): void {
    if (this.following()) {
      this.cursor.update((now) => ({ ...now, tick: rowTick(this.grid(), this.playPlace()) }));
      this.change({ follow: false });
    }
  }

  private place(place: RowPlace, channel = this.cursor().channel): void {
    this.cursor.set({ channel, tick: rowTick(this.grid(), place) });
  }

  protected onKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (
      event.isComposing ||
      (target?.closest('input, textarea, select, dialog, .cm-editor') ?? null) !== null
    ) {
      return;
    }

    if (this.recording()) {
      this.recordingKey(event);
      return;
    }

    const control = event.ctrlKey || event.metaKey;

    // Space is the transport, as it is in the roll (`roll-shortcuts.ts`).
    if (event.key === ' ' && !control && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (event.repeat) {
        return;
      }

      if (this.playback.isPlaying() || this.audition.previewing()) {
        stopAll(this.playback, this.audition);
      } else if (this.editor.canCompile()) {
        void this.playback.toggle();
      }

      return;
    }

    // A command picked in a cell owns Delete, as one picked in the roll does.
    const inspected = this.inspectedCommand();
    if (inspected !== null && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault();
      if (!event.repeat && this.settled() && this.queued().length === 0) {
        const edit = eraseCommand(this.editor.source(), inspected);
        this.requests.applyAll(edit ? [edit] : null, null, true);
      }

      return;
    }

    if (event.key === 'Escape') {
      if (inspected !== null) {
        this.requests.dismissed.set(this.editor.caret());
      } else if (this.range() !== null) {
        this.range.set(null);
      } else {
        this.requests.inspecting.set(null);
        this.requests.inspectingLoop.set(null);
        this.requests.dismissed.set(this.editor.caret());
      }

      return;
    }

    const pressed = event.key.toLowerCase();
    if (control && (pressed === 'z' || pressed === 'y')) {
      event.preventDefault();
      this.enqueue({
        kind: 'history',
        command: pressed === 'y' || event.shiftKey ? 'redo' : 'undo',
      });
      return;
    }

    if (this.rangeKey(event, control, pressed)) {
      event.preventDefault();
      return;
    }

    if (this.navigate(event, control)) {
      event.preventDefault();
      return;
    }

    if (control || event.altKey) {
      return;
    }

    let key: TrackerKey | null = null;
    if (event.code === 'Digit1') {
      key = { kind: 'off' };
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      key = { kind: 'clear' };
    } else {
      const typed = keyOfCode(event.code);
      const written =
        typed === null ? null : writtenOfKey(typed + (this.settings().octave - 4) * 12);
      if (written !== null) {
        key = { kind: 'note', written };
      }
    }

    if (key === null) {
      return;
    }

    event.preventDefault();
    if (event.repeat) {
      return;
    }

    this.range.set(null);
    if (key.kind === 'note') {
      this.enterNote(key.written, event.code);
      return;
    }

    this.grab();
    const place = this.cursorPlace();
    this.write(key, place);
    this.place(stepRow(this.grid(), place, this.settings().step));
  }

  /** A note typed in at the cursor, heard where it lands, and the cursor stepped on. */
  private enterNote(written: number, sound: string): void {
    this.grab();
    const place = this.cursorPlace();
    const instrument = this.selectedInstrument();
    this.write({ kind: 'note', written, instrument }, place);
    if (!this.playback.isPlaying()) {
      this.releaseKey(sound);
      const handle = this.audition.holdNote({
        channel: this.cursor().channel,
        tick: rowTick(this.grid(), place),
        ...this.sounded(written, instrument),
        quiet: true,
      });
      if (handle !== null) {
        this.sounding.set(sound, handle);
        this.typedNotes.update((now) => new Map(now).set(sound, written));
      }
    }

    this.place(stepRow(this.grid(), place, this.settings().step));
  }

  /**
   * What a key on the selected instrument is heard as: a drum's own byte
   * whatever key is pressed, else the key on that instrument.
   */
  private sounded(
    written: number,
    instrument: number | null,
  ): { note: number; instrument?: number } {
    if (instrument === null) {
      return { note: written };
    }

    return isDrum(instrument)
      ? { note: FIRST_PERCUSSION_NOTE + (instrument - FIRST_PERCUSSION_INSTRUMENT) }
      : { note: written, instrument };
  }

  /** An instrument picked in the list: selected, and a custom one opened in the inspector, or the source on a double press. */
  protected pickInstrument(picked: { row: InstrumentRow; open: boolean }): void {
    this.selectedInstrument.set(picked.row.number);
    const custom = picked.row.custom;
    if (custom !== null) {
      this.requests.reveal.set({ span: { ...custom.span }, show: picked.open });
    }
  }

  /** A MIDI key while nothing is being recorded: typed in at the cursor, at its own pitch. */
  private midiKey(event: MidiKey): void {
    const sound = `midi:${event.key}`;
    if (!event.down) {
      this.releaseKey(sound);
      return;
    }

    const written = writtenOfKey(event.key);
    if (written !== null) {
      this.enterNote(written, sound);
    }
  }

  /**
   * A key while a take is armed or running. The piano keys play into it, in the
   * toolbar's Octave; Space and Escape end it; nothing else edits or moves the
   * song it is being timed against.
   */
  private recordingKey(event: KeyboardEvent): void {
    const typed = event.ctrlKey || event.metaKey || event.altKey ? null : keyOfCode(event.code);
    if (typed !== null) {
      event.preventDefault();
      if (!event.repeat && !this.typed.has(event.code)) {
        const key = typed + (this.settings().octave - 4) * 12;
        this.typed.set(event.code, key);
        this.record.key({ down: true, key, at: event.timeStamp });
      }

      return;
    }

    if (event.key === ' ' || event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) {
        this.record.stop();
      }
    }
  }

  protected onKeyUp(event: KeyboardEvent): void {
    const key = this.typed.get(event.code);
    if (key !== undefined) {
      this.typed.delete(event.code);
      this.record.key({ down: false, key, at: event.timeStamp });
    }

    this.releaseKey(event.code);
  }

  /** Every key let go at once, for when their own key-ups cannot be counted on. */
  protected releaseKeys(): void {
    for (const key of this.typed.values()) {
      this.record.key({ down: false, key, at: performance.now() });
    }

    this.typed.clear();
    for (const code of [...this.sounding.keys()]) {
      this.releaseKey(code);
    }
  }

  private releaseKey(code: string): void {
    const handle = this.sounding.get(code);
    if (handle !== undefined) {
      this.sounding.delete(code);
      this.audition.releaseNote(handle);
      this.typedNotes.update((now) => {
        const next = new Map(now);
        next.delete(code);
        return next;
      });
    }
  }

  /** The cursor keys, and `Ctrl` with the vertical ones to transpose. Answers whether it was one. */
  private navigate(event: KeyboardEvent, control: boolean): boolean {
    const grid = this.grid();
    const { channel } = this.cursor();
    const bar = Math.max(1, BAR_TICKS / grid.rowTicks);

    if (control && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const sign = event.key === 'ArrowUp' ? 1 : -1;
      this.grab();
      this.write({ kind: 'transpose', keys: sign * (event.shiftKey ? 12 : 1) }, this.cursorPlace());

      return true;
    }

    let to: RowPlace | null = null;
    let toChannel = channel;
    const place = this.cursorPlace();
    switch (event.key) {
      case 'ArrowUp':
        to = stepRow(grid, place, -1);
        break;
      case 'ArrowDown':
        to = stepRow(grid, place, 1);
        break;
      case 'PageUp':
        to = control
          ? { pattern: Math.max(0, place.pattern - 1), row: 0 }
          : stepRow(grid, place, -bar);
        break;
      case 'PageDown':
        to = control
          ? { pattern: Math.min(grid.patterns.length - 1, place.pattern + 1), row: 0 }
          : stepRow(grid, place, bar);
        break;
      case 'Home':
        to = { pattern: place.pattern, row: 0 };
        break;
      case 'End':
        to = { pattern: place.pattern, row: grid.patterns[place.pattern].rows - 1 };
        break;
      case 'ArrowLeft':
        toChannel = Math.max(0, channel - 1);
        break;
      case 'ArrowRight':
        toChannel = Math.min(CHANNELS - 1, channel + 1);
        break;
      case 'Tab':
        toChannel = (channel + (event.shiftKey ? CHANNELS - 1 : 1)) % CHANNELS;
        break;
      default:
        return false;
    }

    this.grab();
    this.place(to ?? this.cursorPlace(), toChannel);
    this.extendTo(event.shiftKey && to !== null ? rowTick(grid, place) : null, this.cursor().tick);
    return true;
  }

  /**
   * The keys that act on a selection, as the roll's do (`roll-shortcuts.ts`):
   * on the range where there is one, and `Ctrl`+`A` and `Ctrl`+`V` where
   * there is not. Answers whether it was one.
   */
  private rangeKey(event: KeyboardEvent, control: boolean, pressed: string): boolean {
    const grid = this.grid();
    const channel = this.cursor().channel;
    if (control && !event.altKey && pressed === 'a') {
      const last = grid.patterns.length - 1;
      this.range.set({
        channel,
        anchor: 0,
        head: rowTick(grid, { pattern: last, row: grid.patterns[last].rows - 1 }),
      });
      return true;
    }

    if (control && !event.altKey && pressed === 'v') {
      const clip = clipboard();
      if (clip !== null && !event.repeat) {
        this.grab();
        const tick = this.cursor().tick;
        this.enqueue({ kind: 'paste', channel, notes: pastedAt(clip, tick) });
        this.range.set({
          channel,
          anchor: tick,
          head: rowTick(grid, rowAt(grid, tick + Math.max(1, clip.ticks) - 1)),
        });
      }

      return clip !== null;
    }

    const picked = this.picked();
    if (picked === null) {
      return false;
    }

    const op = this.rangeOp(event, control, pressed);
    if (op === null) {
      return false;
    }

    if (
      event.repeat &&
      (op === 'cut' || op === 'wrap' || (typeof op !== 'string' && op.kind !== 'transpose'))
    ) {
      return true;
    }

    const span = { channel: picked.channel, from: picked.from, end: picked.end };
    if (op === 'wrap') {
      this.enqueue({ kind: 'wrap', ...span });
      return true;
    }

    if (op === 'copy' || op === 'cut') {
      this.enqueue({ kind: 'copy', ...span });
      if (op === 'cut') {
        this.enqueue({ kind: 'range', op: { kind: 'delete' }, ...span });
      }

      return true;
    }

    this.enqueue({ kind: 'range', op, ...span });
    if (op.kind === 'duplicate') {
      // The copy is the next thing to duplicate, so the keys chain.
      this.range.update(
        (now) => now && { ...now, anchor: now.anchor + op.ticks, head: now.head + op.ticks },
      );
    }

    return true;
  }

  private rangeOp(
    event: KeyboardEvent,
    control: boolean,
    pressed: string,
  ): RangeOp | 'copy' | 'cut' | 'wrap' | null {
    if (control && event.altKey) {
      return null;
    }

    if (!control && !event.altKey && (event.key === 'Delete' || event.key === 'Backspace')) {
      return { kind: 'delete' };
    }

    if (control && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const sign = event.key === 'ArrowUp' ? 1 : -1;
      return { kind: 'transpose', keys: sign * (event.shiftKey ? 12 : 1) };
    }

    if (event.altKey && !event.shiftKey) {
      if (event.code === 'KeyQ') {
        return { kind: 'quantize', snap: this.grid().rowTicks };
      }

      return event.code === 'KeyL' ? { kind: 'legato' } : null;
    }

    if (!control || event.shiftKey) {
      return null;
    }

    switch (pressed) {
      case 'c':
        return 'copy';
      case 'x':
        return 'cut';
      case 'j':
        return { kind: 'glue' };
      case 'l':
        return 'wrap';
      case 'b':
        return { kind: 'duplicate', ticks: BAR_TICKS };
      default:
        return null;
    }
  }

  /** A key on the cursor's row and channel, written now if nothing is on its way, else queued. */
  private write(key: TrackerKey, place: RowPlace): void {
    const grid = this.grid();
    this.enqueue({
      kind: 'key',
      key,
      channel: this.cursor().channel,
      tick: rowTick(grid, place),
      end: rowEnd(grid, place),
    });
  }

  private enqueue(entry: Queued): void {
    if (this.queued().length === 0 && this.settled()) {
      this.perform(entry);
    } else {
      this.queued.update((list) => [...list, entry]);
    }
  }

  /** One queued entry, against the document as it stands: a key through the roll's planner, as one undo step. */
  private perform(entry: Queued): void {
    this.notice.set(null);
    if (entry.kind === 'history') {
      this.requests.history.set(entry.command);
      return;
    }

    if (entry.kind === 'paste') {
      this.paste(entry);
      return;
    }

    // The strip is the channel at the head of the queue, which is this entry's.
    const strip = this.target.strip();
    if (strip?.channel !== entry.channel) {
      return;
    }

    if (entry.kind === 'wrap') {
      this.wrapRows(strip, entry);
      return;
    }

    if (entry.kind === 'copy') {
      clipboard.set(
        clipOfRange(strip, entry.from, entry.end) ?? { notes: [], ticks: entry.end - entry.from },
      );
      return;
    }

    const context = {
      source: this.editor.source(),
      targetAMKVersion: this.target.targetAMKVersion(),
      songTargetProgram: this.target.songTargetProgram(),
      playableTicks: this.target.playableTicks(),
      introTicks: this.target.introTicks(),
      channels: this.target.channelTails(),
      inForce: this.target.inForceAt(),
    };

    let outcome;
    if (entry.kind === 'range') {
      outcome = rangeEdit({ strip, context, from: entry.from, end: entry.end, op: entry.op });
    } else {
      const key = this.instrumentKey(entry);
      if (key === null) {
        return;
      }

      outcome = trackerEdit({ strip, context, tick: entry.tick, end: entry.end, key });
    }

    if (outcome === null) {
      this.refused.set(null);
      return;
    }

    if (isRefusal(outcome)) {
      this.refused.set({ reason: outcome.refused, source: this.editor.source() });
      return;
    }

    this.refused.set(null);
    this.requests.applyAll(outcome);
  }

  /** `Ctrl`+`L`: the range's notes wrapped in a loop, as the command palette's loop button does. */
  private wrapRows(strip: Strip, entry: Queued & { kind: 'wrap' }): void {
    const source = this.editor.source();
    const verdict = wrapVerdict({
      source,
      index: this.editor.tokens(),
      reading: this.editor.loops(),
      run: spanOfItems(strip, notesInRange(strip, entry.from, entry.end - 1)),
      want: 'loop',
    });
    if (!isWrap(verdict)) {
      this.refused.set({ reason: verdict.refused, source });
      return;
    }

    this.refused.set(null);
    this.requests.applyAll(wrapEdits(verdict), wrapSelection(verdict));
  }

  /** Copied notes written over the rows from the cursor's, as a recorded take is: notes on a loop are left out. */
  private paste(entry: Queued & { kind: 'paste' }): void {
    if (entry.notes.length === 0) {
      return;
    }

    const read = (text: string) => {
      const compiled = this.editor.compileText(text);
      return compiled ? songReading(text, compiled.result, compiled.aramAddress) : null;
    };

    const outcome = takeEdits(
      this.editor.source(),
      [{ channel: entry.channel, notes: entry.notes }],
      'overwrite',
      read,
    );
    if ('refused' in outcome) {
      this.refused.set({ reason: outcome.refused, source: this.editor.source() });
      return;
    }

    this.requests.applyAll(outcome.edit ? [outcome.edit] : null);
    const dropped = outcome.dropped;
    this.refused.set(null);
    this.notice.set(
      dropped === 0
        ? null
        : dropped === 1
          ? $localize`:@@tracker.paste.on-a-loop.one:tracker.paste.on-a-loop.one`
          : $localize`:@@tracker.paste.on-a-loop.other:tracker.paste.on-a-loop.other ${dropped}:count:`,
    );
  }

  /**
   * A note key with the instrument it is to be written with, against the
   * compile it is planned on: a drum always, any other only where it is not
   * already in force on the row. `null` where that instrument has no `@`.
   */
  private instrumentKey(entry: Queued & { kind: 'key' }): TrackerKey | null {
    const key = entry.key;
    if (key.kind !== 'note' || key.instrument === undefined || key.instrument === null) {
      return key;
    }

    const want = key.instrument;
    if (!writableInstrument(want)) {
      this.refused.set({
        reason: $localize`:@@tracker.instrument-not-written:tracker.instrument-not-written ${want}:instrument:`,
        source: this.editor.source(),
      });
      return null;
    }

    const inForce = instrumentAt(
      this.notes()[entry.channel] ?? [],
      this.effects()[entry.channel] ?? [],
      entry.tick,
      entry.end,
    );
    return { ...key, instrument: isDrum(want) || want !== inForce ? want : null };
  }
}
