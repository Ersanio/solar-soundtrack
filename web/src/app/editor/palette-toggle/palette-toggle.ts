import { Component, signal } from '@angular/core';

import { Toggle } from '../../shared/toggle/toggle';
import { readStored, writeStored } from '../../util/storage';

const OPEN_KEY = 'solar-soundtrack.palette';

const open = signal(readStored(OPEN_KEY) !== 'closed');

/** Whether the command palette is showing: one answer for every view, so switching tabs keeps it. */
export const paletteOpen = open.asReadonly();

/**
 * The toolbar's switch for the command palette, beside undo and redo in the
 * source, the piano roll and the tracker.
 *
 * Apart from the palette, which the views take out of the page when it is
 * closed, and from `HistoryButtons`, which the Samples page has too.
 */
@Component({
  selector: 'amk-palette-toggle',
  imports: [Toggle],
  templateUrl: './palette-toggle.html',
  host: { class: 'contents' },
})
export class PaletteToggle {
  protected readonly text = {
    show: $localize`:@@palette.toggle.show.title:palette.toggle.show.title`,
    hide: $localize`:@@palette.toggle.hide.title:palette.toggle.hide.title`,
  };

  protected readonly open = paletteOpen;

  protected toggle(): void {
    open.update((each) => !each);
    writeStored(OPEN_KEY, open() ? 'open' : 'closed');
  }
}
