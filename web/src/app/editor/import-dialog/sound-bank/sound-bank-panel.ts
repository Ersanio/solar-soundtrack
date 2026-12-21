import { Component, computed, inject, model, signal } from '@angular/core';

import { BankError } from '@amk/import/bank';
import { Button, buttonClass } from '../../../shared/button/button';
import { Check } from '../../../shared/check/check';
import { Setting } from '../../../shared/setting/setting';
import { SoundBankStore } from '../../../state/sound-bank-store';
import { errorMessage } from '../../../util/format';
import { BANK_REFUSALS } from '../import-text';
import { bankLocation } from './bank-location';

/**
 * The Import dialog's sound bank: loading a `.dls` or `.sf2`, with where the porter's system keeps
 * one, and once there is one, whether and how the song is played on it.
 *
 * Nothing is bundled or fetched: a bank's samples are its maker's, so its copyright is shown as the
 * file gives it and the porter is told that a song carries the samples it plays.
 */
@Component({
  selector: 'amk-sound-bank-panel',
  imports: [Button, Check, Setting],
  templateUrl: './sound-bank-panel.html',
  host: { class: 'flex flex-col gap-2' },
})
export class SoundBankPanel {
  protected readonly store = inject(SoundBankStore);

  /** Whether the song takes AddmusicK's `#optimized` stock samples. */
  readonly optimized = model.required<boolean>();

  protected readonly text = {
    all: $localize`:@@import.bank.each.all:import.bank.each.all`,
    windows: $localize`:@@import.bank.location.windows:import.bank.location.windows`,
    macos: $localize`:@@import.bank.location.macos:import.bank.location.macos`,
    copy: $localize`:@@import.bank.copy-path:import.bank.copy-path`,
    copied: $localize`:@@import.bank.copied:import.bank.copied`,
  };
  protected readonly pickClass = `${buttonClass('default', 'sm')} cursor-pointer`;
  protected readonly location = bankLocation(navigator.platform);

  protected readonly refusal = signal<string | null>(null);
  protected readonly copied = signal(false);

  /** The bank's own name, or its file's where it gives none. */
  protected readonly name = computed(() => {
    const name = this.store.bank()?.name?.trim() ?? '';
    return name === '' ? this.store.fileName() : name;
  });
  protected readonly copyright = computed(() => this.store.bank()?.copyright?.trim() ?? '');
  protected readonly eachOptions = this.store.samplesEach.map((value) => ({
    value,
    label: value === 0 ? this.text.all : String(value),
  }));

  protected async onFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      return;
    }

    this.refusal.set(null);
    try {
      await this.store.load(file.name, new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      this.refusal.set(
        error instanceof BankError ? BANK_REFUSALS[error.code] : errorMessage(error),
      );
    } finally {
      // So picking the same file again is a change.
      input.value = '';
    }
  }

  protected async copyPath(path: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(path);
      this.copied.set(true);
    } catch {
      /* The path is on screen to be selected. */
    }
  }

  protected setEach(event: Event): void {
    this.store.each.set(Number((event.target as HTMLSelectElement).value));
  }

  protected forget(): void {
    this.refusal.set(null);
    this.store.forget();
  }
}
