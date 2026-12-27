import { Component, booleanAttribute, computed, effect, input, signal } from '@angular/core';

/** What an import is waiting for, and how far it is, 0 to 1, or `null` where that cannot be told. */
export interface Working {
  label: string;
  fraction: number | null;
}

/** How long work goes on before it is told of, so a change that is quick to write does not flicker. */
const UNTOLD_MS = 150;

/** Beside the Import button, what pressing it does, or why it cannot be pressed, over a bar of the work under way. */
@Component({
  selector: 'amk-import-outcome',
  templateUrl: './import-outcome.html',
  host: { class: 'mr-auto min-w-0 flex-1 basis-72 text-xs leading-snug max-sm:basis-full' },
})
export class ImportOutcome {
  /** A fault in the song as written. */
  readonly error = input<string | null>(null);
  /** What the porter does before there is a song to import. */
  readonly blocked = input<string | null>(null);
  readonly working = input<Working | null>(null);
  /** The samples the import adds to the library, and how many of them take a file's place there. */
  readonly samples = input(0);
  readonly replacing = input(0);
  /** Whether each of them is kept with what it was resampled from. */
  readonly originals = input(false, { transform: booleanAttribute });

  protected readonly text = {
    originals: $localize`:@@import.outcome.originals.title:import.outcome.originals.title`,
  };

  private readonly busy = computed(() => this.working() !== null);
  /** Whether the work has gone on for {@link UNTOLD_MS}. */
  private readonly due = signal(false);
  protected readonly told = computed(() => (this.due() ? this.working() : null));

  constructor() {
    // Sanctioned effect: a timer, over whether there is work and not over how far it is.
    effect((onCleanup) => {
      if (!this.busy()) {
        this.due.set(false);
        return;
      }

      const timer = setTimeout(() => this.due.set(true), UNTOLD_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }
}
