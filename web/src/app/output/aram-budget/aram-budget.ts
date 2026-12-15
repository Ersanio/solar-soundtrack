/** The Build section's ARAM budget: the bar, and a table row per region. */

import { Component, computed, inject } from '@angular/core';

import { ARAM_SIZE } from '@amk/spc/layout';
import { EditorStore } from '../../state/editor-store';
import { hex4 } from '../../util/format';
import { AramBar, type Group, type Segment } from '../aram-bar/aram-bar';
import { budgetSegments } from '../aram-bar/aram-segments';

/** A budget row as the table renders it: a bar segment plus its text columns. */
interface TableRow extends Segment {
  detail: string;
  range: string;
  size: string;
}

@Component({
  selector: 'amk-aram-budget',
  imports: [AramBar],
  templateUrl: './aram-budget.html',
})
export class AramBudget {
  protected readonly store = inject(EditorStore);

  /**
   * Legend swatches. The bar itself fills via `fill-seg-*` inside the SVG; these
   * are the `bg-seg-*` equivalents for the table, both resolving to the same
   * theme variables in styles.css.
   */
  protected readonly fill: Record<Group, string> = {
    driver: 'bg-seg-driver',
    song: 'bg-seg-song',
    samples: 'bg-seg-samples',
    free: 'bg-seg-free',
    echo: 'bg-seg-echo',
  };

  /**
   * The table's rows: the bar's segments with their text columns.
   *
   * `free` is kept even at zero bytes: "no room left" is precisely what you
   * come to this table to read, and a missing row says it far less clearly.
   */
  protected readonly rows = computed<TableRow[]>(() => {
    const budget = this.store.budget();
    if (!budget) {
      return [];
    }

    return budget.rows
      .filter((row) => row.bytes > 0 || row.key === 'free')
      .map((row) => ({
        group: row.key,
        label: row.label,
        bytes: row.bytes,
        detail: row.detail ?? '',
        range: `$${hex4(row.start)}–$${hex4(row.start + Math.max(row.bytes, 1) - 1)}`,
        size: `0x${hex4(row.bytes)}`,
      }));
  });

  protected readonly segments = computed<Segment[]>(() => budgetSegments(this.store.budget()));

  protected readonly overflowing = computed(() => (this.store.budget()?.overflowBytes ?? 0) > 0);

  /** The status bar's free label, in hex alone like the rest of the table. */
  protected readonly freeLabel = computed(() => {
    const budget = this.store.budget();
    if (!budget) {
      return '';
    }

    if (budget.overflowBytes > 0) {
      return $localize`:@@output.aram.over-by:output.aram.over-by ${hex4(budget.overflowBytes)}:hex:`;
    }

    const percent = ((budget.freeBytes / ARAM_SIZE) * 100).toFixed(0);
    return $localize`:@@output.aram.free:output.aram.free ${hex4(budget.freeBytes)}:hex: ${percent}:percent:`;
  });

  protected readonly notes = computed(() => {
    const notes: string[] = [];
    if (this.overflowing()) {
      notes.push($localize`:@@output.aram.this-will-not-fit-in:output.aram.this-will-not-fit-in`);
    }

    return notes;
  });
}
