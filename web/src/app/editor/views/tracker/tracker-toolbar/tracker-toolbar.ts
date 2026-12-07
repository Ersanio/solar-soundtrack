import { Component, input, output } from '@angular/core';

import { TICKS_PER_WHOLE } from '@amk/core/hardcoded-tables';
import { Toggle } from '../../../../shared/toggle/toggle';
import { Toolbar } from '../../../../shared/toolbar/toolbar';
import { HistoryButtons } from '../../../history-buttons/history-buttons';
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
  imports: [HistoryButtons, Toggle, Toolbar],
  templateUrl: './tracker-toolbar.html',
  host: { class: 'contents' },
})
export class TrackerToolbar {
  readonly settings = input.required<TrackerSettings>();
  /** Why the cursor's channel cannot be edited, or null. */
  readonly editRefusal = input.required<string | null>();
  /** Why the last key was not written, or null. */
  readonly keyRefusal = input.required<string | null>();
  /** Some row of the pattern on show holds more than one note on a channel. */
  readonly crowded = input.required<boolean>();

  readonly changed = output<Partial<TrackerSettings>>();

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

  protected flip(name: 'follow' | 'commandsAsText' | 'showPatterns' | 'keySounds'): void {
    this.changed.emit({ [name]: !this.settings()[name] });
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
