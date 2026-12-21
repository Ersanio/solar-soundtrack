import {
  Component,
  DestroyRef,
  type ElementRef,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';

import { detectFormat } from '@amk/import/format';
import { isWav } from '@amk/import/wav';
import { ARAM_SIZE } from '@amk/spc/layout';
import { spliceSampleGroup } from '@amk/tokens/edits';
import { Button, buttonClass } from '../../../shared/button/button';
import { IconDownload } from '../../../shared/icons/icon-download';
import { Toggle } from '../../../shared/toggle/toggle';
import { Toolbar } from '../../../shared/toolbar/toolbar';
import { EditorRequests } from '../../../state/editor-requests';
import { EditorStore } from '../../../state/editor-store';
import { Resampler } from '../../../state/resampler';
import { SampleStore } from '../../../state/sample-store';
import { downloadBlob } from '../../../util/format';
import { storedZip } from '../../../util/zip';
import { HistoryButtons } from '../../history-buttons/history-buttons';
import { isBankName } from '../../resample/bank-split';
import { sampleFolders } from '../../resample/sample-files';
import { type PickedFile, isSpcSource, withoutRepeats } from '../../resample/sample-sources';
import { SampleImportDialog } from '../../sample-import-dialog/sample-import-dialog';
import { SampleRowView } from './sample-row/sample-row';
import { type FileRow, fileRow } from './sample-rows';

/**
 * The sample library, as a file browser.
 *
 * Bundled files and uploads are shown in one list because that is how they
 * behave — a bundled name whose bytes have been replaced is still SRCN 4, and
 * pretending otherwise would hide the only thing that matters about it.
 *
 * What a row *is* belongs to `sample-row/`, which edits the library itself. What
 * stays here is the shape of the whole list: the upload, the ARAM figure, what a
 * resampling has to say, and which rows the song plays.
 */
@Component({
  selector: 'amk-sample-browser',
  imports: [
    Button,
    HistoryButtons,
    IconDownload,
    SampleImportDialog,
    SampleRowView,
    Toggle,
    Toolbar,
  ],
  templateUrl: './sample-browser.html',
  host: { class: 'flex min-h-0 min-w-0 flex-col' },
})
export class SampleBrowser {
  protected readonly library = inject(SampleStore);
  protected readonly editor = inject(EditorStore);
  private readonly requests = inject(EditorRequests);
  private readonly resampler = inject(Resampler);

  /** What the last resampling has to say, or why none can be done as the song stands. */
  protected readonly resampleMessage = computed(() => {
    const blocked = this.resampler.blocked();
    return blocked ? { kind: 'refused', text: blocked } : this.resampler.message();
  });

  private readonly importer = viewChild.required(SampleImportDialog);
  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');

  /** A copy just made and not yet shown: it joins the list's end, out of sight of the row it is of. */
  protected readonly copied = signal<string | null>(null);

  /** The file `Ctrl`+click in the source asked for, outlined until the next press in the list. */
  protected readonly focused = signal<string | null>(null);

  constructor() {
    // Sanctioned effect: scrolls to the copy once the library has it and its row is drawn.
    afterRenderEffect(() => {
      const copied = this.copied();
      const at = this.rows().findIndex((row) => row.file.name === copied);
      if (at >= 0) {
        this.list().nativeElement.children[at].scrollIntoView({ block: 'nearest' });
        this.copied.set(null);
      }
    });

    // Sanctioned effect: the same for the row the source asked for, which is also outlined.
    afterRenderEffect(() => {
      const asked = this.requests.revealSample();
      const at = this.rows().findIndex((row) => row.file.name === asked);
      if (at >= 0) {
        this.list().nativeElement.children[at].scrollIntoView({ block: 'center' });
        this.focused.set(asked);
        this.requests.revealSample.set(null);
      }
    });

    // What a resampling said is about the visit it was made on.
    inject(DestroyRef).onDestroy(() => this.resampler.message.set(null));
  }

  protected readonly addClass = buttonClass('default', 'md');

  /** Names rejected on the last upload, shown until the next one. */
  protected readonly rejected = signal<string[]>([]);

  /** The `.brr` files of the last upload left out as the same sample as another of it. */
  protected readonly leftOut = signal<string[]>([]);

  /** What Reset all would put back: every file changed or locked but those the song plays. */
  protected readonly resetCount = computed(() => {
    const keep = this.editor.filesInUse();
    return [...this.library.changed()].filter((name) => !keep.has(name)).length;
  });

  protected readonly freeBytes = computed(() => this.editor.budget()?.freeBytes ?? 0);
  protected readonly overflowing = computed(() => this.freeBytes() < 0);

  /** Adds the `.brr` files picked, and opens the Import dialog on what holds samples. */
  protected async onFiles(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = ''; // allow re-picking the same file
    if (files.length === 0) {
      return;
    }

    const picked = await Promise.all(
      files.map(async (file): Promise<PickedFile> => {
        return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
      }),
    );
    const holders = picked.filter(holdsSamples);
    // One the song or the library goes by the name of is added whatever it repeats.
    const { kept, repeats } = withoutRepeats(
      picked.filter((file) => !holders.includes(file)),
      (name) => this.library.has(name) || this.editor.source().includes(`"${name}"`),
    );
    this.rejected.set(this.library.upload(kept));
    this.leftOut.set(
      repeats.map(
        ({ name, of }) =>
          $localize`:@@samples.left-out:samples.left-out ${name}:name: ${of}:other:`,
      ),
    );
    if (holders.length > 0) {
      this.importer().openWith(holders);
    }
  }

  /** Saves every file of the list, in the optimized copies where those are what it shows. */
  protected downloadAll(): void {
    const optimized = this.usesOptimized();
    const samples = this.rows().map(({ file: { name, bytes } }) => ({
      name,
      bytes,
      sample: this.library.pcm(name, optimized),
      original: this.library.pcm(name, optimized, 'original'),
    }));
    downloadBlob('Solar Soundtrack samples.zip', storedZip(sampleFolders(samples)));
  }

  /**
   * What each row is judged against makes the ARAM figure legible: a sample the song plays is loaded
   * whatever else is true, one it only includes survives just while its lock is closed, and one it
   * never mentions costs nothing either way.
   */
  protected readonly rows = computed<FileRow[]>(() => {
    const used = this.editor.playedFiles();
    const files = this.usesOptimized() ? this.library.optimizedFiles() : this.library.files();
    return files.map((file) => fileRow(file, used));
  });

  /** Lit while the song's `#samples` takes `#optimized`; the rows then show those copies. */
  protected readonly usesOptimized = computed(() => this.editor.stockGroup() === 'optimized');

  /** A song naming both groups, or neither, has no one set for the toggle to switch. */
  protected readonly canSwitchSet = computed(() => {
    const set = this.editor.stockGroup();
    return set === 'default' || set === 'optimized';
  });

  /** Writes the other group into the song's `#samples`, as one undo step. */
  protected switchSet(): void {
    const edits = spliceSampleGroup(
      this.editor.source(),
      this.editor.tokens().tokens,
      this.usesOptimized() ? 'default' : 'optimized',
    );
    this.requests.applyAll(edits, null, true);
  }

  /** What the Import dialog could not add, beside what the pick itself left out. */
  protected keptOut(why: string): void {
    this.leftOut.update((left) => [...left, why]);
  }

  protected readonly freeLabel = computed(() => {
    const free = this.freeBytes();
    if (free < 0) {
      return $localize`:@@samples.over-aram-by-b:samples.over-aram-by-b ${(-free).toLocaleString()}:count:`;
    }

    return $localize`:@@samples.b-free-of:samples.b-free-of ${free.toLocaleString()}:free: ${ARAM_SIZE.toLocaleString()}:size:`;
  });
}

/** Whether a file is a bank, a recording, an SPC or a tracker module, whose samples are chosen in a dialog. */
function holdsSamples({ name, bytes }: PickedFile): boolean {
  if (isBankName(name) || isWav(bytes) || isSpcSource({ name, bytes })) {
    return true;
  }

  const format = name.toLowerCase().endsWith('.brr') ? null : detectFormat(bytes);
  return format !== null && format !== 'midi';
}
