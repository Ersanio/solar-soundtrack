import { Component, computed, input } from '@angular/core';

import { CHANNEL_BG, CHANNEL_SCOPE } from '../../../util/channel-palette';

const CHANNELS = 8;
const SHAPE =
  'inline-flex h-4.5 w-4.5 items-center justify-center rounded-[3px] font-mono text-[10px] leading-none font-semibold';
const FREE = 'border-edge text-ink-muted border border-dashed';

/**
 * AddmusicK's eight channels, the ones the import fills in their own colours and the rest empty, so
 * the limit is seen filling up beside the list that fills it. Each names what is on it.
 */
@Component({
  selector: 'amk-channel-slots',
  templateUrl: './channel-slots.html',
  host: { class: 'flex items-center gap-2' },
})
export class ChannelSlots {
  /** What is on each channel the song uses, by the channel's number. */
  readonly names = input.required<ReadonlyMap<number, readonly string[]>>();

  protected readonly used = computed(() => this.names().size);
  protected readonly slots = computed(() =>
    Array.from({ length: CHANNELS }, (_, channel) => {
      const names = this.names().get(channel);
      return {
        channel,
        classes: names
          ? `${SHAPE} text-(--on-ch) ${CHANNEL_BG[channel]} ${CHANNEL_SCOPE[channel]}`
          : `${SHAPE} ${FREE}`,
        title: names
          ? `#${channel}: ${names.join(', ')}`
          : $localize`:@@import.slots.free.title:import.slots.free.title ${channel}:channel:`,
      };
    }),
  );
}
