import { Component, computed, input, output, viewChild } from '@angular/core';

import { TICKS_PER_WHOLE } from '@amk/core/hardcoded-tables';
import { IconRecord } from '../../../../shared/icons/icon-record';
import { IconRecording } from '../../../../shared/icons/icon-recording';
import { Toggle } from '../../../../shared/toggle/toggle';
import { Toolbar } from '../../../../shared/toolbar/toolbar';
import { HistoryButtons } from '../../../history-buttons/history-buttons';
import { PaletteToggle } from '../../../palette-toggle/palette-toggle';
import { type RecordPhase, recordStatus } from '../../piano-roll/roll-record';
import { RollRecordDialog } from '../../piano-roll/roll-record-dialog/roll-record-dialog';
import {
  OCTAVE_MAX,
  OCTAVE_MIN,
  PATTERN_ROWS,
  ROW_TICKS,
  STEP_MAX,
  type TrackerSettings,
} from '../tracker-settings';

const FIELD =
  'bg-inset border-edge text-ink h-7 cursor-pointer rounded-md border px-1.5 font-mono text-xs tabular-nums';

/**
 * The tracker's own controls. The row length is offered as the MML length one
 * row is worth — `l16` is twelve ticks — since that is the unit a porter already
 * reads the song in.
 */
@Component({
  selector: 'amk-tracker-toolbar',
  imports: [
    HistoryButtons,
    IconRecord,
    IconRecording,
    PaletteToggle,
    RollRecordDialog,
    Toggle,
    Toolbar,
  ],
  templateUrl: './tracker-toolbar.html',
  host: { class: 'contents' },
})
export class TrackerToolbar {
  private readonly recordDialog = viewChild.required(RollRecordDialog);

  readonly settings = input.required<TrackerSettings>();
  /** Why the cursor's channel cannot be edited, or null. */
  readonly editRefusal = input.required<string | null>();
  /** Why the last key was not written, or null. */
  readonly keyRefusal = input.required<string | null>();
  /** Some row of the pattern on show holds more than one note on a channel. */
  readonly crowded = input.required<boolean>();
  readonly recordPhase = input.required<RecordPhase>();
  /** How many notes the take in flight holds. */
  readonly recordNotes = input.required<number>();
  /** Why the last recording did not start or was not written whole, or null. */
  readonly recordMessage = input.required<string | null>();
  /** The cursor's channel, which a take is always recorded on. */
  readonly editChannel = input.required<number>();
  /** Every channel a take is spread over, the cursor's included. */
  readonly recordChannels = input.required<readonly number[]>();

  readonly changed = output<Partial<TrackerSettings>>();
  /** The dialog's Arm, which arms a recording. */
  readonly recordArm = output();
  /** Record pressed while armed or recording, which ends the take. */
  readonly recordStop = output();
  readonly chordChannelToggle = output<number>();

  /** What a recording is doing, said only while there is one. */
  protected readonly recordStatus = computed(() =>
    recordStatus(this.recordPhase(), this.recordNotes()),
  );

  protected readonly field = FIELD;
  protected readonly rowLengths = ROW_TICKS.map((ticks) => ({
    ticks,
    label: `l${TICKS_PER_WHOLE / ticks}`,
  }));
  protected readonly rowTicks = ROW_TICKS;
  protected readonly patternRows = PATTERN_ROWS;
  protected readonly octaves = Array.from(
    { length: OCTAVE_MAX - OCTAVE_MIN + 1 },
    (_, at) => OCTAVE_MIN + at,
  );
  /** As the MML writes them, which the typing keyboard's `Z` plays. */
  protected readonly octaveLabels = this.octaves.map((octave) => ({ octave, label: `o${octave}` }));
  protected readonly steps = Array.from({ length: STEP_MAX + 1 }, (_, at) => at);

  protected flip(name: 'follow' | 'commandsAsText'): void {
    this.changed.emit({ [name]: !this.settings()[name] });
  }

  /** Idle, Record asks for the settings before it arms; otherwise it stops. */
  protected pressRecord(): void {
    if (this.recordPhase() === 'idle') {
      this.recordDialog().open();
    } else {
      this.recordStop.emit();
    }
  }

  /** A number off one of the `<select>`s, kept only where the list offers it. */
  protected pick(
    name: 'rowTicks' | 'patternRows' | 'octave' | 'step',
    allowed: readonly number[],
    event: Event,
  ): void {
    const value = Number.parseInt((event.target as HTMLSelectElement).value, 10);
    if (allowed.includes(value)) {
      this.changed.emit({ [name]: value });
    }
  }
}
