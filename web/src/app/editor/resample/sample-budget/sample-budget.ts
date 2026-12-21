import { Component, computed, input } from '@angular/core';

const kilobytes = (bytes: number): string => (bytes / 1024).toFixed(1);

/** A bar of the ARAM a song's own samples take against what it has for them, in the colour the ARAM meter gives samples. */
@Component({
  selector: 'amk-sample-budget',
  templateUrl: './sample-budget.html',
  host: { class: 'flex items-center gap-2' },
})
export class SampleBudget {
  /** In bytes, as {@link available} is. */
  readonly used = input.required<number>();
  readonly available = input.required<number>();

  protected readonly over = computed(() => this.used() > this.available());
  protected readonly percent = computed(() =>
    this.over() ? 100 : (100 * this.used()) / Math.max(1, this.available()),
  );
  protected readonly usedLabel = computed(() => kilobytes(this.used()));
  protected readonly availableLabel = computed(() => kilobytes(Math.max(0, this.available())));
}
