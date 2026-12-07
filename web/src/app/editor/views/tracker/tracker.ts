import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';

import { FIRST_CUSTOM_INSTRUMENT, NOISE_FLAG } from '@amk/spc/instruments';
import { readLoops } from '@amk/tokens/commands/loops';
import { Audition } from '../../../state/audition';
import { EditorRequests } from '../../../state/editor-requests';
import { EditorStore } from '../../../state/editor-store';
import { Mixer } from '../../../state/mixer';
import { Playback } from '../../../state/playback';
import { stopAll } from '../../../state/stop-all';
import { CHANNELS } from '../../../state/transport-view';
import type { PlaceContext } from '../piano-roll/percussion';
import { isRefusal } from '../piano-roll/refusal';
import { rollClock } from '../piano-roll/roll-clock';
import { eraseCommand, inspectable } from '../piano-roll/roll-command-move';
import type { Mark } from '../piano-roll/roll-marks';
import { seedEdits } from '../piano-roll/roll-seed';
import { keyOfCode, writtenOfKey } from '../piano-roll/roll-take';
import { rollTarget } from '../piano-roll/roll-target';
import { trackerCamera } from './tracker-camera';
import { type TrackerKey, trackerEdit } from './tracker-edit';
import { TrackerGrid } from './tracker-grid/tracker-grid';
import { gutterOf, laneCounts, loopPasses, matrixOf } from './tracker-loops';
import { TrackerPatterns } from './tracker-patterns/tracker-patterns';
import {
  type RowPlace,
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
} from './tracker-rows';
import {
  type TrackerSettings,
  readTrackerSettings,
  writeTrackerSettings,
} from './tracker-settings';
import { TrackerToolbar } from './tracker-toolbar/tracker-toolbar';
import { columnViews, matrixViews, rowViews } from './tracker-view';

/**
 * A key waiting for the compile of the one before it, which its edit is planned
 * against; undo and redo wait in the same line, so they keep their place in it.
 */
type Queued =
  | { kind: 'key'; key: TrackerKey; channel: number; tick: number; end: number }
  | { kind: 'history'; command: 'undo' | 'redo' };

/** Two places are the same row. */
const samePlace = (a: RowPlace, b: RowPlace): boolean => a.pattern === b.pattern && a.row === b.row;

/** A bar of 4/4, which `PageUp` and `PageDown` move by. */
const BAR_TICKS = 192;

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
  imports: [TrackerToolbar, TrackerPatterns, TrackerGrid],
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
  private readonly destroyRef = inject(DestroyRef);

  protected readonly settings = signal<TrackerSettings>(readTrackerSettings());
  private readonly cursor = trackerCamera.cursor;

  /** The notes the typing keyboard is sounding, by the key holding each. */
  private readonly sounding = new Map<string, number>();

  /** Keys typed faster than their compiles land, written one per compile, in order. */
  private readonly queued = signal<readonly Queued[]>([]);

  /** Why the last key was not written, and the text it was refused against. */
  private readonly refused = signal<{ reason: string; source: string } | null>(null);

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

  private readonly placeContext = computed<PlaceContext>(() => {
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

  /** The row playing, or while stopped the one play starts from. */
  protected readonly playPlace = computed(
    () => {
      const tick =
        this.playback.isPlaying() && !this.playback.isScrubbing()
          ? this.clock.tick()
          : this.playback.position();
      return rowAt(this.grid(), tick);
    },
    { equal: samePlace },
  );

  private readonly cursorPlace = computed(() => rowAt(this.grid(), this.cursor().tick), {
    equal: samePlace,
  });

  protected readonly following = computed(
    () => this.settings().follow && this.playback.isPlaying(),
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
      return head?.kind === 'key' ? head.channel : this.cursor().channel;
    }),
    timeline: this.timeline,
  });

  protected readonly editRefusal = this.target.editRefusal;

  /** The last refusal, standing until the document moves under it. */
  protected readonly keyRefusal = computed(() => {
    const refused = this.refused();
    return refused?.source === this.editor.source() ? refused.reason : null;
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

    this.destroyRef.onDestroy(() => {
      this.requests.inspectingLoop.set(null);
      this.releaseKeys();
    });
  }

  protected change(settings: Partial<TrackerSettings>): void {
    this.settings.update((now) => ({ ...now, ...settings }));
  }

  protected moveTo(to: { channel: number; tick: number }): void {
    const grid = this.grid();
    this.cursor.set({ channel: to.channel, tick: rowTick(grid, rowAt(grid, to.tick)) });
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

    this.grab();
    const place = this.cursorPlace();
    this.write(key, place);
    if (key.kind === 'note' && this.settings().keySounds && !this.playback.isPlaying()) {
      this.releaseKey(event.code);
      const handle = this.audition.holdNote({
        channel: this.cursor().channel,
        tick: rowTick(this.grid(), place),
        note: key.written,
        quiet: true,
      });
      if (handle !== null) {
        this.sounding.set(event.code, handle);
      }
    }

    this.place(stepRow(this.grid(), place, this.settings().step));
  }

  protected onKeyUp(event: KeyboardEvent): void {
    this.releaseKey(event.code);
  }

  protected releaseKeys(): void {
    for (const code of [...this.sounding.keys()]) {
      this.releaseKey(code);
    }
  }

  private releaseKey(code: string): void {
    const handle = this.sounding.get(code);
    if (handle !== undefined) {
      this.sounding.delete(code);
      this.audition.releaseNote(handle);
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
    return true;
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
    if (entry.kind === 'history') {
      this.requests.history.set(entry.command);
      return;
    }

    // The strip is the channel at the head of the queue, which is this entry's.
    const strip = this.target.strip();
    if (strip?.channel !== entry.channel) {
      return;
    }

    const outcome = trackerEdit({
      strip,
      context: {
        source: this.editor.source(),
        targetAMKVersion: this.target.targetAMKVersion(),
        songTargetProgram: this.target.songTargetProgram(),
        playableTicks: this.target.playableTicks(),
        introTicks: this.target.introTicks(),
        channels: this.target.channelTails(),
        inForce: this.target.inForceAt(),
      },
      tick: entry.tick,
      end: entry.end,
      key: entry.key,
    });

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
}
