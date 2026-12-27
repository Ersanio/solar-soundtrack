/** The Build section's hex dump of the compiled song data, the notes being played lit in it and each channel's bytes in its colour. */

import { Component, computed, effect, inject, signal } from '@angular/core';

import { Section } from '../../shared/section/section';
import { HEAVY } from '../../shared/toggle/toggle';
import { EditorStore } from '../../state/editor-store';
import { Playback } from '../../state/playback';
import { CHANNEL_BG, CHANNEL_SCOPE, CHANNEL_TEXT } from '../../util/channel-palette';
import { hex4 } from '../../util/format';
import { readStored, writeStored } from '../../util/storage';
import { type DumpMark, type DumpRegion, type DumpRow, dumpRows, markRows } from './dump-rows';
import { songRegions } from './song-regions';

const OPEN_KEY = 'solar-soundtrack.hex-dump';

/** 32 KiB. A note past the last row would play with nothing lit, so it is more than a real song takes. */
const MAX_ROWS = 2048;

/** The pointer table and the instruments. */
const HEADER_CLASS = 'text-accent';
/** A loop several channels call, which is no one channel's. */
const SHARED_CLASS = 'text-ink-muted';

@Component({
  selector: 'amk-hex-dump',
  imports: [Section],
  templateUrl: './hex-dump.html',
})
export class HexDump {
  private readonly store = inject(EditorStore);
  private readonly playback = inject(Playback);

  protected readonly open = signal(readStored(OPEN_KEY) !== 'closed');

  /**
   * A channel's colour is picked for a ground and is thin as small text on a light
   * one, so the bytes are drawn heavier, a lit note's among them, so that it does
   * not change weight as it is lit.
   */
  protected readonly weight = HEAVY;

  protected readonly range = computed(() => {
    const data = this.store.result()?.data;
    const base = this.store.aramAddress();
    if (!data || base === null) {
      return '';
    }

    return `0x${hex4(base)}–0x${hex4(base + data.length - 1)}`;
  });

  /**
   * The header in its ink and the rest in the colour of the channel that
   * plays it, a loop's body by its callers. A body nothing calls is left in the ink.
   */
  private readonly regions = computed<readonly DumpRegion[]>(() => {
    const result = this.store.result();
    const base = this.store.aramAddress();
    if (!result?.data || !result.stats || base === null) {
      return [];
    }

    const { headerSize, channelSizes } = result.stats;
    return [
      { start: 0, end: headerSize, class: HEADER_CLASS },
      ...songRegions(result.data, base, headerSize, channelSizes).map(
        ({ start, end, channels }) => ({
          start,
          end,
          class:
            channels.length === 0
              ? ''
              : channels.length === 1
                ? CHANNEL_TEXT[channels[0]]
                : SHARED_CLASS,
        }),
      ),
    ];
  });

  /** The dump with nothing playing, cut once per compile. */
  private readonly plainRows = computed<readonly DumpRow[]>(() => {
    const data = this.store.result()?.data;
    const base = this.store.aramAddress();
    return data && base !== null ? dumpRows(data, base, this.regions(), MAX_ROWS) : [];
  });

  /** Each sounding note in the colour of the channel playing it; the tooltip names the channel, or all of them. */
  private readonly marks = computed<DumpMark[]>(() =>
    this.playback.playheadBytes().map(({ start, end, voices }) => ({
      start,
      end,
      class: `rounded-xs text-(--on-ch) ${CHANNEL_BG[voices[0]]} ${CHANNEL_SCOPE[voices[0]]}`,
      title: voices
        .map(
          (channel) => $localize`:@@output.build.channel:output.build.channel ${channel}:channel:`,
        )
        .join(', '),
    })),
  );

  protected readonly rows = computed<readonly DumpRow[]>(() => {
    const data = this.store.result()?.data;
    return data ? markRows(this.plainRows(), data, this.regions(), this.marks()) : [];
  });

  protected readonly truncated = computed(() => {
    const length = this.store.result()?.data?.length ?? 0;
    const shown = this.plainRows().length * 16;
    return length > shown ? length - shown : 0;
  });

  constructor() {
    // Sanctioned effect: mirroring the fold preference into localStorage.
    effect(() => writeStored(OPEN_KEY, this.open() ? 'open' : 'closed'));
  }
}
