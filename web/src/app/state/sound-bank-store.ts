import { Service, computed, effect, signal } from '@angular/core';

import { type SoundBank, readSoundBank } from '@amk/import/bank';
import { del, loadAll, put, storageFailure } from '../util/idb';
import { readStored, writeStored } from '../util/storage';

const SETTINGS_KEY = 'solar-soundtrack.sound-bank';
/** The one bank kept. */
const RECORD = 'bank';

/** How many of an instrument's samples a song may take; `0` for every one its notes fall on. */
const SAMPLES_EACH = [1, 2, 3, 0] as const;

interface StoredBank {
  fileName: string;
  bytes: Uint8Array;
}

function isStoredBank(value: unknown): value is StoredBank {
  const { fileName, bytes } = (value ?? {}) as Partial<StoredBank>;
  return typeof fileName === 'string' && bytes instanceof Uint8Array;
}

function readSettings(): { on: boolean; each: number } {
  try {
    const { on, each } = JSON.parse(readStored(SETTINGS_KEY) ?? '{}') as Record<string, unknown>;
    return { on: on !== false, each: SAMPLES_EACH.find((count) => count === each) ?? 1 };
  } catch {
    return { on: true, each: 1 };
  }
}

/**
 * The sound bank a MIDI file is imported on: a `.dls` or `.sf2` the porter loaded from their own
 * disk, kept in this browser until they forget it, and whether imports play on it.
 *
 * A bank can be tens of megabytes, so the stored one is read back when an Import dialog first opens
 * rather than at startup.
 */
@Service()
export class SoundBankStore {
  private readonly loaded = signal<{ fileName: string; bank: SoundBank } | null>(null);
  private reading: Promise<void> | null = null;
  /** Set by a load or a forget, which a stored bank read back after it must not undo. */
  private settled = false;

  readonly samplesEach = SAMPLES_EACH;

  /** Whether the stored bank, if there is one, has been read back. */
  readonly ready = signal(false);
  /** Why the bank will not survive a reload, or `null`. */
  readonly storageError = signal<string | null>(null);

  private readonly settings = readSettings();
  /** Whether imports play on the bank while there is one. */
  readonly on = signal(this.settings.on);
  /** The most samples an instrument takes, one of {@link samplesEach}. */
  readonly each = signal(this.settings.each);

  readonly bank = computed(() => this.loaded()?.bank ?? null);
  readonly fileName = computed(() => this.loaded()?.fileName ?? '');
  /** The bank to write a song on: none while it is switched off. */
  readonly active = computed(() => (this.on() ? this.bank() : null));

  constructor() {
    // Sanctioned effect: mirrors the two settings into storage.
    effect(() => writeStored(SETTINGS_KEY, JSON.stringify({ on: this.on(), each: this.each() })));
  }

  /** Reads the stored bank back, once. */
  hydrate(): Promise<void> {
    this.reading ??= this.readBack();
    return this.reading;
  }

  private async readBack(): Promise<void> {
    const stored = (await loadAll('banks')).get(RECORD);
    if (!this.settled && isStoredBank(stored)) {
      try {
        this.loaded.set({ fileName: stored.fileName, bank: readSoundBank(stored.bytes) });
      } catch {
        /* What is stored is no bank; the porter can load one again. */
      }
    }

    this.ready.set(true);
  }

  /**
   * Takes `bytes` as the bank and switches imports onto it. Throws `BankError` for a file that is
   * none, which leaves the last one in place.
   */
  async load(fileName: string, bytes: Uint8Array): Promise<void> {
    const bank = readSoundBank(bytes);
    this.settled = true;
    this.loaded.set({ fileName, bank });
    this.on.set(true);
    const kept = await put('banks', RECORD, { fileName, bytes } satisfies StoredBank);
    this.storageError.set(kept ? null : storageFailure());
  }

  forget(): void {
    this.settled = true;
    this.loaded.set(null);
    this.storageError.set(null);
    void del('banks', RECORD);
  }
}
