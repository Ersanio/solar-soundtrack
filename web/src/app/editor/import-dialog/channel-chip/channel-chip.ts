import { Component, computed, input } from '@angular/core';

import { CHANNEL_BG, CHANNEL_SCOPE } from '../../../util/channel-palette';

const SHAPE =
  'inline-flex h-5 w-7 shrink-0 items-center justify-center rounded-[3px] font-mono text-[11px] leading-none font-semibold';

/** The channel of the song a row is written to, `#0` in its own colour, or its place left empty while it is on none. */
@Component({
  selector: 'amk-channel-chip',
  template: '{{ label() }}',
  host: { '[class]': 'classes()' },
})
export class ChannelChip {
  readonly channel = input.required<number | null>();

  protected readonly label = computed(() => {
    const channel = this.channel();
    return channel === null ? '' : `#${channel}`;
  });
  protected readonly classes = computed(() => {
    const channel = this.channel();
    return channel === null
      ? SHAPE
      : `${SHAPE} text-(--on-ch) ${CHANNEL_BG[channel]} ${CHANNEL_SCOPE[channel]}`;
  });
}
