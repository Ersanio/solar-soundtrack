import { Component, ElementRef, afterRenderEffect, inject, input, output } from '@angular/core';

import { CHANNELS } from '../../../../state/transport-view';
import { CHANNEL_TEXT } from '../../../../util/channel-palette';
import { HEADER_HEIGHT, type MatrixRowView, ROW_HEIGHT, TAG_WIDTH } from '../tracker-view';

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
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly rows = input.required<readonly MatrixRowView[]>();
  /** The pattern the grid is showing. */
  readonly shown = input.required<number>();
  /** The pattern playing, or the one play starts in. */
  readonly playing = input.required<number | null>();

  readonly picked = output<{ pattern: number; channel: number | null }>();

  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly headerHeight = HEADER_HEIGHT;
  protected readonly tagWidth = TAG_WIDTH;
  protected readonly channels = Array.from({ length: CHANNELS }, (_, channel) => ({
    channel,
    class: CHANNEL_TEXT[channel],
  }));

  constructor() {
    // Sanctioned effect: the list scrolled to keep the pattern on show in view.
    afterRenderEffect(() => {
      const top = HEADER_HEIGHT + this.shown() * ROW_HEIGHT;
      const element = this.host.nativeElement;
      if (top - HEADER_HEIGHT < element.scrollTop) {
        element.scrollTop = top - HEADER_HEIGHT;
      } else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) {
        element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
      }
    });
  }

  protected press(pattern: number, channel: number | null, event: Event): void {
    event.stopPropagation();
    this.picked.emit({ pattern, channel });
  }
}
