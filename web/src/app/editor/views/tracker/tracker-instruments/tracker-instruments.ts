import {
  Component,
  type ElementRef,
  afterRenderEffect,
  computed,
  input,
  linkedSignal,
  output,
  viewChild,
} from '@angular/core';

import { FIRST_CUSTOM_INSTRUMENT } from '@amk/spc/instruments';
import { type TabDef, Tabs } from '../../../../shared/tabs/tabs';
import type { InstrumentRow } from '../tracker-instruments';
import { HEADER_HEIGHT, ROW_HEIGHT } from '../tracker-view';

/**
 * The song's instruments, beside the pattern list as Furnace keeps them: the
 * one selected is what a typed note is written with, and a press on a custom
 * one opens its `#instruments` entry in the inspector. The rows run down as
 * many columns as the band's height needs, and scroll sideways past its width.
 * Stock instruments and drums are one tab and custom ones the other, and the
 * tab follows the selection.
 */
type InstrumentTab = 'stock' | 'custom';

function tabOf(instrument: number): InstrumentTab {
  return instrument >= FIRST_CUSTOM_INSTRUMENT ? 'custom' : 'stock';
}

@Component({
  selector: 'amk-tracker-instruments',
  imports: [Tabs],
  templateUrl: './tracker-instruments.html',
  host: {
    class:
      'bg-surface flex min-h-0 min-w-0 flex-1 flex-col font-pattern text-[13px] leading-none select-none',
  },
})
export class TrackerInstruments {
  readonly rows = input.required<readonly InstrumentRow[]>();
  readonly selected = input.required<number | null>();

  /** An instrument pressed, and whether it was a double press. */
  readonly picked = output<{ row: InstrumentRow; open: boolean }>();

  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');

  protected readonly headerHeight = HEADER_HEIGHT;

  protected readonly tabs: readonly TabDef<InstrumentTab>[] = [
    { id: 'stock', label: $localize`:@@tracker.instruments.stock:tracker.instruments.stock` },
    { id: 'custom', label: $localize`:@@tracker.instruments.custom:tracker.instruments.custom` },
  ];

  /** The tab on show: the selected instrument's, until a tab is pressed. */
  protected readonly tab = linkedSignal<number | null, InstrumentTab>({
    source: this.selected,
    computation: (selected, previous) =>
      selected === null ? (previous?.value ?? 'stock') : tabOf(selected),
  });

  protected readonly shown = computed(() => {
    const tab = this.tab();
    return this.rows().filter((row) => tabOf(row.number) === tab);
  });
  protected readonly rowTemplate = `repeat(auto-fill, ${ROW_HEIGHT}px)`;

  constructor() {
    // Sanctioned effect: the list scrolled to keep the selected instrument in view.
    afterRenderEffect(() => {
      const index = this.shown().findIndex((row) => row.number === this.selected());
      if (index < 0) {
        return;
      }

      const list = this.list().nativeElement;
      const cell = list.children[index];
      if (!(cell instanceof HTMLElement)) {
        return;
      }

      const left = cell.offsetLeft;
      if (left < list.scrollLeft) {
        list.scrollLeft = left;
      } else if (left + cell.offsetWidth > list.scrollLeft + list.clientWidth) {
        list.scrollLeft = left + cell.offsetWidth - list.clientWidth;
      }
    });
  }
}
