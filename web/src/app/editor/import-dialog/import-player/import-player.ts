import { Component, ElementRef, afterRenderEffect, input, viewChild } from '@angular/core';

import { Button } from '../../../shared/button/button';
import { ButtonGroup } from '../../../shared/button-group/button-group';
import { IconPause } from '../../../shared/icons/icon-pause';
import { IconPlay } from '../../../shared/icons/icon-play';
import { IconStop } from '../../../shared/icons/icon-stop';
import type { ImportPreview } from '../import-preview';

/**
 * The transport over every song Import dialog: Play and Stop, the seek bar and the clock, in the top
 * bar's own shapes. Play takes the focus as the dialog opens, or as soon as there is a song, since
 * hearing it comes first, and the clock keeps its width while there is nothing to play.
 */
@Component({
  selector: 'amk-import-player',
  imports: [Button, ButtonGroup, IconPause, IconPlay, IconStop],
  templateUrl: './import-player.html',
  host: { class: 'flex items-center gap-2' },
})
export class ImportPlayer {
  readonly player = input.required<ImportPreview>();
  /** Whether there is a song to play. */
  readonly ready = input.required<boolean>();

  protected readonly text = {
    play: $localize`:@@import.preview.play.title:import.preview.play.title`,
    pause: $localize`:@@import.preview.pause.title:import.preview.pause.title`,
  };
  protected readonly NO_CLOCK = '-:-- / -:--';

  private readonly play = viewChild.required<string, ElementRef<HTMLButtonElement>>('play', {
    read: ElementRef,
  });

  constructor() {
    // Sanctioned effect: hands the focus on from where a dialog with nothing to play opened it, and
    // leaves it alone once the porter has moved it.
    afterRenderEffect(() => {
      if (this.ready() && document.activeElement?.hasAttribute('autofocus')) {
        this.play().nativeElement.focus();
      }
    });
  }

  protected onScrub(event: Event): void {
    this.player().scrubTo(Number((event.target as HTMLInputElement).value));
  }
}
