import { Component, input, output } from '@angular/core';

import { Check } from '../../../shared/check/check';
import { ChannelChip } from '../channel-chip/channel-chip';

/** A channel of the file, and where the import puts it. */
export interface KeepRow {
  id: number;
  name: string;
  /** How many it plays, or `null` while that is not known. */
  notes: number | null;
  on: boolean;
  /** Whether there is no channel left to keep it on. */
  disabled: boolean;
  channel: number | null;
}

/**
 * The channels of a tracker module or an SPC to keep, four across: each is a tick, a channel, a name
 * and a count, which as rows of a table would be four short words spread over the whole window.
 */
@Component({
  selector: 'amk-keep-grid',
  imports: [ChannelChip, Check],
  templateUrl: './keep-grid.html',
  // One pixel over on the right and under, so the last cells' rules fall outside the grid.
  host: { class: '-mr-px -mb-px grid grid-cols-2 @lg:grid-cols-3 @3xl:grid-cols-4' },
})
export class KeepGrid {
  readonly rows = input.required<readonly KeepRow[]>();
  /** Why a disabled one cannot be kept. */
  readonly full = input('');

  readonly toggled = output<number>();

  protected readonly text = {
    keep: $localize`:@@import.keep.title:import.keep.title`,
    leaveOut: $localize`:@@import.keep.leave-out.title:import.keep.leave-out.title`,
  };
}
