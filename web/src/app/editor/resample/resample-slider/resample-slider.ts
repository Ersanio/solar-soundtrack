import { Component, booleanAttribute, computed, input, linkedSignal, output } from '@angular/core';

import { Slider } from '../../../shared/slider/slider';
import { type SampleOriginal, plannedSize, sizeStops, stopAt } from '../sample-original';

/**
 * How much of its original a sample keeps, in percent, with the ARAM it takes at that. It stops at
 * each size the sample can come to, and nowhere between two of them.
 */
@Component({
  selector: 'amk-resample-slider',
  imports: [Slider],
  templateUrl: './resample-slider.html',
  host: { class: 'block' },
})
export class ResampleSlider {
  readonly original = input.required<SampleOriginal>();
  readonly factor = input.required<number>();
  readonly disabled = input(false);
  /** On one line, for a row of a table whose column names it. */
  readonly inline = input(false, { transform: booleanAttribute });

  /** The factor chosen, once the slider is let go of. */
  readonly commit = output<number>();

  private readonly sizes = computed(() => sizeStops(this.original()));
  protected readonly stops = computed(() => this.sizes().map((size) => size.factor));
  protected readonly standing = computed(
    () => stopAt(this.original(), this.sizes(), this.factor()).factor,
  );

  /** The factor being dragged over, or `null`. */
  protected readonly dragged = linkedSignal<number, number | null>({
    source: () => this.factor(),
    computation: () => null,
  });

  protected readonly readout = computed(() => {
    const { bytes, factor } = plannedSize(this.original(), this.dragged() ?? this.factor());
    const percent = Math.round(Math.min(1, factor) * 100);
    return $localize`:@@samples.resample.readout:samples.resample.readout ${percent}:percent: ${bytes.toLocaleString()}:bytes:`;
  });

  protected onCommit(factor: number): void {
    this.dragged.set(null);
    this.commit.emit(factor);
  }
}
