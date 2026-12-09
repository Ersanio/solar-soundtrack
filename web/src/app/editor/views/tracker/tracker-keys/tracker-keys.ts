import {
  Component,
  type ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';

import { FIRST_PERCUSSION_NOTE, NOTE_MIN } from '@amk/core/hardcoded-tables';
import { FIRST_PERCUSSION_INSTRUMENT } from '@amk/spc/instruments';
import type { WalkNote } from '@amk/spc/song-walk';
import { Audition } from '../../../../state/audition';
import { DriverStore } from '../../../../state/driver-store';
import { Mixer } from '../../../../state/mixer';
import { clamp } from '../../../../util/math';
import { type PlaceContext, isDrum, rollShape } from '../../piano-roll/percussion';
import { RollKeys } from '../../piano-roll/roll-keys/roll-keys';
import { laneStack } from '../../piano-roll/roll-layout';
import { type LitRows, heldRowsAt } from '../../piano-roll/roll-marks';
import { KEY_WIDTH } from '../../piano-roll/roll-metrics';
import { HEADER_HEIGHT, ROW_HEIGHT } from '../tracker-view';

/**
 * The piano roll's key column down the tracker's left: a press sounds the key
 * on the cursor's channel at the cursor's row, and writes nothing.
 */
@Component({
  selector: 'amk-tracker-keys',
  imports: [RollKeys],
  templateUrl: './tracker-keys.html',
  host: {
    class: 'border-edge bg-surface flex min-h-0 shrink-0 flex-col border-r select-none',
  },
})
export class TrackerKeys {
  private readonly audition = inject(Audition);
  private readonly drivers = inject(DriverStore);
  private readonly mixer = inject(Mixer);

  readonly notes = input.required<readonly WalkNote[]>();
  readonly context = input.required<PlaceContext>();
  /** The channel a press sounds on. */
  readonly channel = input.required<number>();
  /** The tick a press sounds at. */
  readonly tick = input.required<number>();
  /** The song's tick while it plays and the editor shows what is playing, else `null`. */
  readonly playTick = input.required<number | null>();
  /** Written notes held on the typing or a MIDI keyboard, with the channel each sounds on. */
  readonly heldKeys = input.required<ReadonlyMap<number, number>>();
  /** The octave `Z` plays, scrolled into view as it changes. */
  readonly octave = input.required<number>();
  /** The instrument a press is heard on, or `null` for the one in force; a drum sounds itself on every key. */
  readonly instrument = input.required<number | null>();

  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');

  protected readonly keyWidth = KEY_WIDTH;
  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly headerHeight = HEADER_HEIGHT;
  protected readonly labelSize = clamp(ROW_HEIGHT - 4, 7, 11);

  private readonly drumNotes = computed(() => {
    const notes = new Map<number, number>();
    (this.drivers.instruments()?.percussion ?? []).forEach((entry, index) => {
      if (entry.note !== undefined) {
        notes.set(FIRST_PERCUSSION_INSTRUMENT + index, entry.note);
      }
    });

    return notes;
  });

  private readonly stack = computed(() => {
    const shape = rollShape(this.notes(), this.context());
    return laneStack({
      lowestKey: shape.lowestKey,
      highestKey: shape.highestKey,
      usedDrums: shape.usedDrums,
      usesNoise: shape.usesNoise,
      all: true,
      drumNotes: this.drumNotes(),
    });
  });

  protected readonly lanes = computed(() => this.stack().lanes);
  protected readonly height = computed(() => this.lanes().length * ROW_HEIGHT);

  private readonly audible = computed(
    () => new Map(this.mixer.channels().map((c) => [c.index, c.audible])),
  );

  private readonly pressedRow = signal<number | null>(null);

  /** The pressed row while its note is on its way or sounding, as the roll's `pressedKey`. */
  protected readonly pressedKey = computed(() =>
    this.audition.previewing() ? this.pressedRow() : null,
  );

  protected readonly held = computed<LitRows>(() => {
    const stack = this.stack();
    const tick = this.playTick();
    const rows =
      tick === null
        ? new Map<number, number | null>()
        : heldRowsAt({
            notes: this.notes(),
            stack,
            context: this.context(),
            tick,
            audible: this.audible(),
          });
    for (const [written, channel] of this.heldKeys()) {
      const row = stack.rowOfKey.get(written - NOTE_MIN);
      if (row !== undefined) {
        rows.set(row, channel);
      }
    }

    const pressed = this.pressedKey();
    if (pressed !== null) {
      rows.set(pressed, this.channel());
    }

    return rows;
  });

  constructor() {
    // Sanctioned effect: the scroller, centred on the octave `Z` plays.
    afterRenderEffect(() => {
      const octave = this.octave();
      untracked(() => {
        const row = this.stack().rowOfKey.get((octave - 1) * 12);
        if (row === undefined) {
          return;
        }

        const element = this.scroller().nativeElement;
        element.scrollTop = (row + 0.5) * ROW_HEIGHT - element.clientHeight / 2;
      });
    });
  }

  /** A key pressed, sounded as the roll sounds one (`PianoRoll.onKeyPress`). */
  protected press(row: number): void {
    const lane = this.lanes()[row];
    if (!lane || this.audition.notePending()) {
      return;
    }

    const instrument = this.instrument();
    const drum = lane.kind === 'drum' ? lane.index : isDrum(instrument) ? instrument : null;
    const note =
      drum !== null
        ? FIRST_PERCUSSION_NOTE + (drum - FIRST_PERCUSSION_INSTRUMENT)
        : lane.kind === 'key'
          ? NOTE_MIN + lane.index
          : null;
    if (note === null) {
      return;
    }

    this.audition.playNote({
      channel: this.channel(),
      tick: this.tick(),
      note,
      ...(drum === null && instrument !== null ? { instrument } : {}),
    });
    this.pressedRow.set(this.audition.notePending() ? row : null);
  }
}
