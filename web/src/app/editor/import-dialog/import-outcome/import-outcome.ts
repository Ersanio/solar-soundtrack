import { Component, booleanAttribute, input } from '@angular/core';

/** Beside the Import button, what pressing it does, or why it cannot be pressed. */
@Component({
  selector: 'amk-import-outcome',
  templateUrl: './import-outcome.html',
  host: { class: 'mr-auto min-w-0 flex-1 basis-72 text-xs leading-snug max-sm:basis-full' },
})
export class ImportOutcome {
  /** A fault in the song as written. */
  readonly error = input<string | null>(null);
  /** What the porter does, or waits for, before there is a song to import. */
  readonly blocked = input<string | null>(null);
  /** The samples the import adds to the library, and how many of them take a file's place there. */
  readonly samples = input(0);
  readonly replacing = input(0);
  /** Whether each of them is kept with what it was resampled from. */
  readonly originals = input(false, { transform: booleanAttribute });

  protected readonly text = {
    originals: $localize`:@@import.outcome.originals.title:import.outcome.originals.title`,
  };
}
