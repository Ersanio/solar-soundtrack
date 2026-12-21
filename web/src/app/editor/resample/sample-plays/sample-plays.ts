import { Component, input, output } from '@angular/core';

import { Button } from '../../../shared/button/button';
import { ButtonGroup } from '../../../shared/button-group/button-group';
import { IconPlay } from '../../../shared/icons/icon-play';
import { IconStop } from '../../../shared/icons/icon-stop';

/**
 * An import row's two buttons: hear the sample as it will be encoded, beside hearing it as the file
 * holds it. Each stops what it started.
 */
@Component({
  selector: 'amk-sample-plays',
  imports: [Button, ButtonGroup, IconPlay, IconStop],
  templateUrl: './sample-plays.html',
  host: { class: 'block shrink-0' },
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
