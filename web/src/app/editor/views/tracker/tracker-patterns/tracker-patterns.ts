import { Component, input, output } from '@angular/core';

import { CHANNELS } from '../../../../state/transport-view';
import { CHANNEL_TEXT } from '../../../../util/channel-palette';
import { HEADER_HEIGHT, type MatrixRowView, ROW_HEIGHT } from '../tracker-view';

/**
 * The song's patterns, one row each, in FamiTracker's manner: which pattern is
 * on show and which is playing, where the song loops back to, and on each
 * channel the loop playing at the pattern's start or a dot where it only plays
 * notes. A press views the pattern; a press on a channel's cell puts the cursor
 * on that channel too.
 */
@Component({
  selector: 'amk-tracker-patterns',
  templateUrl: './tracker-patterns.html',
  host: {
    class:
      'border-edge bg-surface flex min-h-0 shrink-0 flex-col overflow-auto border-r font-pattern text-[13px] leading-none select-none',
  },
})
export class TrackerPatterns {
  readonly rows = input.required<readonly MatrixRowView[]>();
  /** The pattern the grid is showing. */
  readonly shown = input.required<number>();
  /** The pattern playing, or the one play starts in. */
  readonly playing = input.required<number | null>();

  readonly picked = output<{ pattern: number; channel: number | null }>();

  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly headerHeight = HEADER_HEIGHT;
  protected readonly channels = Array.from({ length: CHANNELS }, (_, channel) => ({
    channel,
    class: CHANNEL_TEXT[channel],
  }));

  protected press(pattern: number, channel: number | null, event: Event): void {
    event.stopPropagation();
    this.picked.emit({ pattern, channel });
  }
}
