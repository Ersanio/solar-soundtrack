import { Component, input, output } from '@angular/core';

import { Button } from '../../../shared/button/button';

/**
 * An import row's two buttons: hear the sample as it will be encoded, over hearing it as the file
 * holds it. Each stops what it started.
 */
@Component({
  selector: 'amk-sample-plays',
  imports: [Button],
  templateUrl: './sample-plays.html',
  host: { class: 'flex shrink-0 flex-col gap-1' },
})
export class SamplePlays {
  readonly sounding = input.required<boolean>();
  readonly soundingOriginal = input.required<boolean>();
  /** Whether there is an encoded sample to hear. */
  readonly playable = input(true);
  readonly sampleTitle = input.required<string>();
  readonly originalTitle = input.required<string>();

  readonly sample = output();
  readonly original = output();

  protected readonly text = {
    stop: $localize`:@@import.mod.sample.stop.title:import.mod.sample.stop.title`,
  };
}
