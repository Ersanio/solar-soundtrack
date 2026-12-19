import { Component, inject, input, output } from '@angular/core';

import { Button } from '../../../../shared/button/button';
import { IconDownload } from '../../../../shared/icons/icon-download';
import { IconLock } from '../../../../shared/icons/icon-lock';
import { IconPin } from '../../../../shared/icons/icon-pin';
import { IconUnlock } from '../../../../shared/icons/icon-unlock';
import { IconUnpin } from '../../../../shared/icons/icon-unpin';
import { Menu } from '../../../../shared/menu/menu';
import { Toggle } from '../../../../shared/toggle/toggle';
import { EditorStore } from '../../../../state/editor-store';
import { Resampler } from '../../../../state/resampler';
import { SampleStore } from '../../../../state/sample-store';
import { downloadBlob } from '../../../../util/format';
import { ResampleSlider } from '../../../resample/resample-slider/resample-slider';
import { sampleStem, sampleWav } from '../../../resample/sample-files';
import { AuditionButton } from '../audition-button/audition-button';
import { SampleWave } from '../sample-wave/sample-wave';
import type { FileRow } from '../sample-rows';

/**
 * One `.brr` of the library.
 *
 * Bundled files and uploads draw the same because they behave the same — a
 * bundled name whose bytes have been replaced is still SRCN 4. What differs is
 * that the porter's own files are resampled in place and can be taken away
 * again: bundled names revert, uploads delete. A bundled file is resampled as a
 * copy, which is a file of the porter's.
 *
 * An attribute on the `<li>`, so the browser's `<ul>` keeps dividing its rows.
 */
@Component({
  selector: 'li[amk-sample-row]',
  imports: [
    AuditionButton,
    Button,
    IconDownload,
    IconLock,
    IconPin,
    IconUnlock,
    IconUnpin,
    Menu,
    ResampleSlider,
    SampleWave,
    Toggle,
  ],
  templateUrl: './sample-row.html',
  host: {
    class: 'outline-accent block px-3 py-2 -outline-offset-2',
    '[class.bg-ink/5]': 'row().used',
    '[class.outline-2]': 'focused()',
  },
})
export class SampleRowView {
  private readonly library = inject(SampleStore);
  private readonly editor = inject(EditorStore);
  protected readonly resampler = inject(Resampler);

  protected readonly text = {
    download: $localize`:@@samples.download.title:samples.download.title`,
  };

  readonly row = input.required<FileRow>();
  /** Its position in the list, which is a stock sample's SRCN. */
  readonly index = input.required<number>();

  /** Whether it is the row asked for from the source, which is outlined. */
  readonly focused = input(false);

  /** The name of a bundled file's copy, once one is made. */
  readonly copied = output<string>();

  protected copyStock(name: string): void {
    const copy = this.resampler.copyStock(name);
    if (copy !== null) {
      this.copied.emit(copy);
    }
  }

  protected onImportant(name: string, important: boolean): void {
    this.library.setImportant(name, important);
  }

  protected onPinned(name: string, pinned: boolean): void {
    this.library.setPinned(name, pinned);
  }

  protected revert(name: string): void {
    this.library.revert(name);
  }

  /** Saves the file as the library holds it, for AddmusicK's own `samples/` folder. */
  protected downloadBrr(name: string, bytes: Uint8Array): void {
    downloadBlob(name, bytes);
  }

  protected downloadWav(name: string, of: 'sample' | 'original'): void {
    const pcm = this.library.pcm(name, this.editor.stockGroup() === 'optimized', of);
    if (pcm) {
      const suffix = of === 'original' ? ' original' : '';
      downloadBlob(`${sampleStem(name)}${suffix}.wav`, sampleWav(pcm));
    }
  }

  protected remove(name: string): void {
    this.library.remove(name);
  }
}
