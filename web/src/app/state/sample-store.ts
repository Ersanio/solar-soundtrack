import { Service, computed, effect, inject, signal } from '@angular/core';

import { EMPTY_SAMPLE_NAME, bankSlotName } from '@amk/core/hardcoded-tables';
import {
  type BrrSample,
  blockCount,
  decodeBrr,
  emptySample,
  loopFrame,
  parseBrr,
  peaks,
  validateBrr,
  validateSampleBank,
  validateName,
} from '@amk/spc/brr';
import { brrFile, isBankName, splitBank } from '../editor/resample/bank-split';
import {
  type SampleOriginal,
  type SampleRecord,
  isRecordOf,
  originalPcm,
  sampledRate,
} from '../editor/resample/sample-original';
import { type StoreName, del, loadAll, put, storageFailure } from '../util/idb';
import { readStored, writeStored } from '../util/storage';
import { DriverStore } from './driver-store';

/** The stores of the database that hold the library. */
type LibraryStore = Exclude<StoreName, 'banks'>;

/** Envelope resolution. Wide enough to read, small enough to keep in a signal. */
const WAVEFORM_BUCKETS = 160;

/** Where `solar-soundtrack.samples` keeps the settings that are not file bytes. */
const SETTINGS_KEY = 'solar-soundtrack.samples';

interface StoredSettings {
  optimize?: boolean;
  /** Explicit importance, overriding the driver bundle's defaults. */
  important?: Record<string, boolean>;
  /** The added files {@link SampleStore.reset} leaves. */
  pinned?: string[];
  /** The stored files in the order they were added, which the database sorts by name. */
  order?: string[];
  /** Each bank taken apart on its way in: the file every slot went to, `null` for a blank one. */
  banks?: Record<string, (string | null)[]>;
}

/** One file of the library with what is kept beside it, or its absence: what an undo puts back. */
export interface LibraryEntry {
  name: string;
  /** `null` where the library holds no file of the porter's under the name. */
  bytes: Uint8Array | null;
  record: SampleRecord | null;
}

/** Files put in place of others: what an edit to the song brings with it, and what undoing it puts back. */
export interface LibraryChange {
  before: LibraryEntry[];
  after: LibraryEntry[];
}

export interface SampleFile {
  name: string;
  /** The raw file, its loop header included. */
  bytes: Uint8Array;
  /**
   * `stock` — as shipped in `the driver bundle's samples/`.
   * `override` — a stock name whose bytes the user replaced; revertable.
   * `user` — a name that does not exist in the bundle; deletable.
   */
  source: 'stock' | 'override' | 'user';
  /** Why the file is unusable, or `null`. Invalid files are listed, not dropped. */
  error: string | null;
  /** Of a bundled name: kept in ARAM even when the song never plays it. */
  important: boolean;
  /** Of an added file: left by {@link SampleStore.reset}. */
  pinned: boolean;
  /** What it is resampled from: the file itself where nothing better is kept. `null` for an unusable file. */
  original: SampleOriginal | null;
  /** The factor it stands at, 1 for a file that is its own original. */
  factor: number;
  blocks: number;
  /** `null` where the last block does not set the loop flag, whatever the header says. */
  loopOffset: number | null;
  frames: number;
  /** `WAVEFORM_BUCKETS * 2` min/max pairs in -1..1, for drawing. */
  envelope: Float32Array;
}

/**
 * The sample library: the bundled `.brr` files plus whatever the user has
 * uploaded over or alongside them.
 *
 * The bundle in `packages/spc/assets/driver/` is never written to. A stock name the user
 * replaces gets an *override* stored in IndexedDB, and reverting drops the
 * override rather than restoring anything — so the shipped files stay the
 * source of truth and `spctest` can keep asserting on them.
 *
 * The bundled twenty keep their order and membership no matter what, because
 * `INSTRUMENT_TO_SAMPLE` (`@amk/core`'s `hardcoded-tables.ts`) hardcodes that
 * `@0`-`@29` mean specific SRCNs. Replacing a file's *bytes* changes what `@0`
 * sounds like, which is the point; changing the *list* is `#samples`'s job.
 *
 * A `.bnk` is never kept: it is taken apart into a `.brr` a slot as it arrives, and `banks`
 * remembers which, so a song that names the bank still finds its samples.
 */
@Service()
export class SampleStore {
  private readonly drivers = inject(DriverStore);

  /** User bytes by filename. Empty until IndexedDB has been read. */
  private readonly overrides = signal<Map<string, Uint8Array>>(new Map());

  /** What each resampled file is resampled from. A file missing here is its own original. */
  private readonly records = signal<ReadonlyMap<string, SampleRecord>>(new Map());

  /** The files each bank was taken apart into, by slot. */
  private readonly banks = signal<ReadonlyMap<string, readonly (string | null)[]>>(new Map());

  /** Set once the initial read finishes, so the persisting effect can't race it. */
  private readonly hydrated = signal(false);

  /** The order the last session left the files in, until {@link hydrate} has put them back in it. */
  private storedOrder: readonly string[] = [];

  /** Why samples will not survive a reload, or `null`. */
  readonly storageError = signal<string | null>(null);

  /** The bundled samples, in manifest order: `#default`'s copies. */
  readonly stock = computed<BrrSample[]>(() => this.drivers.driver()?.samples ?? []);

  /** The same names' `#optimized` copies, which a song gets by naming that group. */
  private readonly optimizedStock = computed<BrrSample[]>(
    () => this.drivers.driver()?.optimizedSamples ?? [],
  );

  /** Named sample groups from the driver manifest — `#default` and friends. */
  readonly groups = computed<Readonly<Record<string, readonly string[]>>>(
    () => this.drivers.driver()?.manifest.sampleGroups ?? {},
  );

  // --- optimisation and importance -----------------------------------------

  /** Replace samples the song never plays with `EMPTY.brr`. */
  readonly optimize = signal(true);

  /** Importance the user set explicitly, overriding the bundle's defaults. */
  private readonly importantOverrides = signal<ReadonlyMap<string, boolean>>(new Map());

  /** The added files a reset leaves. */
  private readonly pinned = signal<ReadonlySet<string>>(new Set());

  /**
   * Samples the driver bundle ships as important — the `!`-marked names from
   * AddmusicK's `Addmusic_sample groups.txt`.
   */
  private readonly defaultImportant = computed(
    () => new Set(this.drivers.driver()?.manifest.importantSamples ?? []),
  );

  /** Whether a sample survives optimisation even when the song never plays it. */
  isImportant(name: string): boolean {
    return this.importantOverrides().get(name) ?? this.defaultImportant().has(name);
  }

  /** Every name currently marked important, for the compiler's options. */
  readonly importantSamples = computed<readonly string[]>(() => {
    const names = new Set(this.defaultImportant());
    for (const [name, important] of this.importantOverrides()) {
      if (important) {
        names.add(name);
      } else {
        names.delete(name);
      }
    }

    return [...names];
  });

  setPinned(name: string, pinned: boolean): void {
    this.pinned.update((before) => {
      const now = new Set(before);
      if (pinned) {
        now.add(name);
      } else {
        now.delete(name);
      }

      return now;
    });
  }

  /**
   * Locks a bundled name, or unlocks it. An added file has no lock: AddmusicK loads whatever a song
   * names itself in `#samples` (Music.cpp:2726).
   */
  setImportant(name: string, important: boolean): void {
    const next = new Map(this.importantOverrides());
    // Storing the bundle's own answer would pin it, so a later manifest change
    // would not reach a sample the user never actually touched.
    if (important === this.defaultImportant().has(name)) {
      next.delete(name);
    } else {
      next.set(name, important);
    }

    this.importantOverrides.set(next);
  }

  /**
   * Every file in the library, sorted with the bundled set first in its own
   * order and user uploads after, in the order they were added.
   *
   * Everything here is derived from bytes, and every entry costs a `decodeBrr`
   * plus a `peaks` pass. Importance is layered on by {@link files} instead of
   * being read in here, because it is a checkbox: folding it in would make one
   * tick re-decode the whole library.
   */
  private readonly described = computed<SampleFile[]>(() => this.describeLibrary(this.stock()));

  /** {@link described} with the stock rows' `#optimized` copies, for a song that names that group. */
  private readonly describedOptimized = computed<SampleFile[]>(() =>
    this.describeLibrary(this.optimizedStock()),
  );

  private describeLibrary(stock: readonly BrrSample[]): SampleFile[] {
    const overrides = this.overrides();
    const stockNames = new Set(stock.map((sample) => sample.sampleName));

    const out: SampleFile[] = [];

    for (const sample of stock) {
      const override = overrides.get(sample.sampleName);
      out.push(
        override
          ? this.describe(sample.sampleName, override, 'override')
          : this.describeParsed(sample.sampleName, brrFile(sample), sample, 'stock'),
      );
    }

    const extra = [...overrides.keys()].filter((name) => !stockNames.has(name));
    for (const name of extra) {
      out.push(this.describe(name, overrides.get(name)!, 'user'));
    }

    return out;
  }

  /** {@link described}, with each row's current lock or pin. */
  readonly files = computed<SampleFile[]>(() => this.withMarks(this.described()));

  /** {@link files} with the stock rows' `#optimized` copies. */
  readonly optimizedFiles = computed<SampleFile[]>(() => this.withMarks(this.describedOptimized()));

  private withMarks(files: readonly SampleFile[]): SampleFile[] {
    const pinned = this.pinned();
    return files.map((file) => ({
      ...file,
      important: file.source !== 'user' && this.isImportant(file.name),
      pinned: file.source === 'user' && pinned.has(file.name),
    }));
  }

  /** Filenames that are safe to reference from MML, in library order. */
  readonly names = computed(() =>
    this.files()
      .filter((file) => file.error === null)
      .map((file) => file.name),
  );

  /**
   * {@link names}, and what a song may also name though the library lists no such file: a bank taken
   * apart into its samples, and the `EMPTY.brr` AddmusicK ships (globals.cpp:589).
   */
  readonly compilerNames = computed(() => [
    ...this.names(),
    EMPTY_SAMPLE_NAME,
    ...this.splitBanks().keys(),
  ]);

  /**
   * The banks with a sample of the porter's still in the library, or with none but bundled ones, and
   * the file each slot went to.
   */
  readonly splitBanks = computed<ReadonlyMap<string, readonly (string | null)[]>>(() => {
    const files = this.overrides();
    const stock = new Set(this.stock().map((sample) => sample.sampleName));
    return new Map(
      [...this.banks()].filter(
        ([, slots]) =>
          slots.some((name) => name && files.has(name)) ||
          slots.every((name) => name === null || stock.has(name)),
      ),
    );
  });

  /** The file behind each of the compiler's names for a bank's slots. */
  private readonly bankAliases = computed<ReadonlyMap<string, string>>(() => {
    const out = new Map<string, string>();
    for (const [bank, slots] of this.splitBanks()) {
      for (const [slot, file] of slots.entries()) {
        if (file !== null) {
          out.set(bankSlotName(bank, slot), file);
        }
      }
    }

    return out;
  });

  /** The library file a compiled name stands for: the one a bank's slot went to, or the name itself. */
  fileOf(name: string): string {
    return this.bankAliases().get(name) ?? name;
  }

  /**
   * The library file to show for a name written in a song, or `null` for one it does not have. A
   * bank has no file of its own, so its name answers with the first of its samples.
   */
  rowOf(name: string): string | null {
    const held = (file: string | null) => file !== null && this.has(file);
    return [this.fileOf(name), ...(this.splitBanks().get(name) ?? [])].find(held) ?? null;
  }

  /** Names {@link reset} can put back: the added files not pinned, and the bundled ones whose bytes or lock differ. */
  readonly changed = computed<ReadonlySet<string>>(() => {
    const defaults = this.defaultImportant();
    return new Set(
      this.files()
        .filter(({ name, source, important, pinned }) =>
          source === 'user' ? !pinned : source === 'override' || important !== defaults.has(name),
        )
        .map(({ name }) => name),
    );
  });

  /**
   * Name → sample, rebuilt only when a file actually changes.
   *
   * The identity of these objects is load-bearing: `computeSpcLayout` and
   * `buildSpc` both deduplicate by reference, so a name listed twice must
   * resolve to the *same* object or its bytes get written into ARAM twice and
   * the budget over-counts. Holding them in a `computed` gives that for free.
   */
  private readonly byName = computed<ReadonlyMap<string, BrrSample>>(() => {
    const map = new Map<string, BrrSample>();
    const overrides = this.overrides();

    for (const sample of this.stock()) {
      if (!overrides.has(sample.sampleName)) {
        map.set(sample.sampleName, sample);
      }
    }

    for (const [name, bytes] of overrides) {
      if (validateBrr(bytes) === null) {
        map.set(name, parseBrr(name, bytes));
      }
    }

    // The sample itself rather than a copy, for the identity above.
    for (const [alias, file] of this.bankAliases()) {
      const sample = map.get(file);
      if (sample) {
        map.set(alias, sample);
      }
    }

    // The compiler names this for every slot its optimisation pass emptied. It is
    // not a library file and never appears in `files()`; one shared instance
    // means `buildSpc` stores its zero bytes once however many slots point at it.
    map.set(EMPTY_SAMPLE_NAME, emptySample(EMPTY_SAMPLE_NAME));
    return map;
  });

  /**
   * The `#optimized` copies by name, for the entries a song took from that group. A replaced
   * stock name is left out, so the porter's bytes stand behind it in either group.
   */
  private readonly optimizedByName = computed<ReadonlyMap<string, BrrSample>>(() => {
    const overrides = this.overrides();
    return new Map(
      this.optimizedStock()
        .filter((sample) => !overrides.has(sample.sampleName))
        .map((sample) => [sample.sampleName, sample]),
    );
  });

  /**
   * Resolves names to samples, in the order given — that order is the SRCN
   * assignment. Unknown or invalid names are skipped; the compiler is what
   * reports them, since only it knows where in the source they came from.
   *
   * `groups` is the compile's `stats.sampleGroups`: an entry taken from `#optimized` resolves to
   * that group's copy of its name.
   */
  resolve(names: readonly string[], groups: readonly (string | null)[] = []): BrrSample[] {
    const map = this.byName();
    const optimized = this.optimizedByName();
    const out: BrrSample[] = [];
    for (const [srcn, name] of names.entries()) {
      // An unresolvable name must still occupy its slot. Skipping it would shift
      // every later SRCN down by one and silently rewire the whole directory —
      // the song would play the wrong samples rather than miss one. The compiler
      // is what reports the name; here it just has to not corrupt the indexing.
      out.push(
        (groups[srcn] === 'optimized' ? optimized.get(name) : undefined) ??
          map.get(name) ??
          this.placeholder(name),
      );
    }

    return out;
  }

  /**
   * A zero-length stand-in for a name the library cannot resolve.
   *
   * Memoised for the same reason the real samples are: `buildSpc` deduplicates
   * by object identity, so one instance per name keeps repeated slots cheap.
   */
  private readonly placeholders = new Map<string, BrrSample>();

  private placeholder(name: string): BrrSample {
    let sample = this.placeholders.get(name);
    if (!sample) {
      sample = emptySample(name);
      this.placeholders.set(name, sample);
    }

    return sample;
  }

  constructor() {
    this.loadSettings();
    void this.hydrate();

    // Sanctioned effect: mirroring signal state into external storage, as
    // `editor-store.ts` does for the draft. Gated on `hydrated` so the initial
    // empty map is never written back over a populated database.
    effect(() => {
      this.overrides();
      this.records();
      if (!this.hydrated()) {
        return;
      }

      this.saving = this.saving.then(() => this.persist());
    });

    // Sanctioned effect: the same, for the settings. These are small JSON and go
    // to localStorage beside `solar-soundtrack.draft`; IndexedDB stays the store
    // for bytes.
    effect(() => {
      const settings: StoredSettings = {
        optimize: this.optimize(),
        important: Object.fromEntries(this.importantOverrides()),
        pinned: [...this.pinned()],
        // Until the files are read back there is only the last session's order to write.
        order: this.hydrated() ? [...this.overrides().keys()] : [...this.storedOrder],
        banks: Object.fromEntries([...this.banks()].map(([bank, slots]) => [bank, [...slots]])),
      };
      // A refusal is silent here: `storageError` already says persistence is
      // unavailable, and the library still works for this session.
      writeStored(SETTINGS_KEY, JSON.stringify(settings));
    });
  }

  private loadSettings(): void {
    let stored: StoredSettings | null;
    try {
      const raw = readStored(SETTINGS_KEY);
      stored = raw ? (JSON.parse(raw) as StoredSettings) : null;
    } catch {
      stored = null; // Not ours, or not JSON; the defaults are fine.
    }

    if (!stored) {
      return;
    }

    if (typeof stored.optimize === 'boolean') {
      this.optimize.set(stored.optimize);
    }

    if (stored.important) {
      const overrides = new Map<string, boolean>();
      for (const [name, important] of Object.entries(stored.important)) {
        if (typeof important === 'boolean') {
          overrides.set(name, important);
        }
      }

      this.importantOverrides.set(overrides);
    }

    if (Array.isArray(stored.pinned)) {
      this.pinned.set(new Set(stored.pinned.filter((name) => typeof name === 'string')));
    }

    if (Array.isArray(stored.order)) {
      this.storedOrder = stored.order.filter((name) => typeof name === 'string');
    }

    if (stored.banks) {
      this.banks.set(
        new Map(Object.entries(stored.banks).filter(([, slots]) => isSlotList(slots))),
      );
    }
  }

  private async hydrate(): Promise<void> {
    const stored = new Map<string, Uint8Array>();
    const place = new Map(this.storedOrder.map((name, at) => [name, at]));
    // One the order does not know is older than it, so it comes first.
    const inOrder = [...(await loadAll('samples'))].sort(
      ([a], [b]) => (place.get(a) ?? -1) - (place.get(b) ?? -1),
    );
    for (const [name, value] of inOrder) {
      // A database written by a future version, or partially written, should not reach the BRR
      // parser as something that isn't bytes.
      if (value instanceof Uint8Array) {
        stored.set(name, value);
      }
    }

    const records = new Map<string, SampleRecord>();
    for (const [name, value] of await loadAll('originals')) {
      const bytes = stored.get(name);
      if (bytes && isRecordOf(value, bytes)) {
        records.set(name, value);
      }
    }

    this.saved = { samples: new Map(stored), originals: new Map(records) };
    this.splitStored(stored);
    if (stored.size > 0) {
      // Merged, not replaced: a file uploaded while the read was in flight wins.
      const current = this.overrides();
      this.records.update(
        (now) => new Map([...[...records].filter(([name]) => !current.has(name)), ...now]),
      );
      this.overrides.set(new Map([...stored, ...current]));
    }

    this.hydrated.set(true);
    this.storageError.set(storageFailure());
  }

  /** Takes apart the banks among the files read back. */
  private splitStored(stored: Map<string, Uint8Array>): void {
    for (const [bank, bytes] of [...stored]) {
      if (!isBankName(bank) || validateSampleBank(bytes) !== null) {
        continue;
      }

      const { files, slots } = splitBank(bank, bytes, (name) => !stored.has(name));
      for (const file of files) {
        stored.set(file.name, file.bytes);
      }

      this.banks.update((banks) => new Map(banks).set(bank, slots));
      stored.delete(bank);
    }
  }

  /** What each store holds, by the values last written to it. */
  private saved: Record<LibraryStore, Map<string, unknown>> = {
    samples: new Map(),
    originals: new Map(),
  };

  /** The save in flight. Each one waits for the last, so two can never interleave. */
  private saving: Promise<void> = Promise.resolve();

  /**
   * Writes the library as it stands when this save's turn comes: what changed since the last one,
   * since an import's originals run to megabytes and a slider changes one sample.
   */
  private async persist(): Promise<void> {
    await this.mirror('samples', this.overrides());
    await this.mirror('originals', this.records());
    this.storageError.set(storageFailure());
  }

  private async mirror(store: LibraryStore, now: ReadonlyMap<string, unknown>): Promise<void> {
    const saved = this.saved[store];
    for (const name of [...saved.keys()]) {
      if (!now.has(name)) {
        saved.delete(name);
        await del(store, name);
      }
    }

    for (const [name, value] of now) {
      if (saved.get(name) !== value) {
        saved.set(name, value);
        await put(store, name, value);
      }
    }
  }

  /**
   * Adds or replaces `.brr` files. Rejected names are reported; bad *contents* are
   * kept so the browser can show why, since "I uploaded it and it vanished" is
   * worse than a row with an error on it.
   */
  upload(files: readonly { name: string; bytes: Uint8Array }[]): string[] {
    const problems = files.map(({ name }) => validateName(name) ?? extensionProblem(name));
    this.add(files.filter((_, i) => problems[i] === null));
    return problems.filter((problem) => problem !== null);
  }

  /**
   * Remembers which file each slot of `bank` went to, `null` for a blank one. `undefined` is a slot
   * whose sample was not taken, which stays with the file it went to before, if any.
   */
  addBank(bank: string, slots: readonly (string | null | undefined)[]): void {
    const before = this.banks().get(bank);
    const now = slots.map((file, slot) => (file === undefined ? (before?.[slot] ?? null) : file));
    this.banks.update((banks) => new Map(banks).set(bank, now));
  }

  /** Adds or replaces files by name, an import's with what each is resampled from. */
  add(files: readonly { name: string; bytes: Uint8Array; record?: SampleRecord }[]): void {
    this.restore(files.map(({ name, bytes, record }) => ({ name, bytes, record: record ?? null })));
  }

  /** The porter's file under `name` as it stands, for {@link restore} to put back. */
  entry(name: string): LibraryEntry {
    return {
      name,
      bytes: this.overrides().get(name) ?? null,
      record: this.records().get(name) ?? null,
    };
  }

  /** Sets every entry's file and record, or takes away what an entry says is not there. */
  restore(entries: readonly LibraryEntry[]): void {
    const files = new Map(this.overrides());
    const records = new Map(this.records());
    for (const { name, bytes, record } of entries) {
      if (bytes === null) {
        files.delete(name);
      } else {
        files.set(name, bytes);
      }

      if (bytes === null || record === null) {
        records.delete(name);
      } else {
        records.set(name, record);
      }
    }

    this.overrides.set(files);
    this.records.set(records);
  }

  /** Makes `change`, unless a file it names has been changed by something else since. */
  swap(change: LibraryChange): void {
    const untouched = change.before.every((entry) => {
      const now = this.entry(entry.name);
      return now.bytes === entry.bytes && now.record === entry.record;
    });
    if (untouched) {
      this.restore(change.after);
    }
  }

  /** Whether the library holds a file of this name. */
  has(name: string): boolean {
    return this.overrides().has(name) || this.stock().some((sample) => sample.sampleName === name);
  }

  /**
   * {@link resolve}, with `extra` answering for any name it holds: a candidate song's own samples,
   * before they are added to the library.
   */
  resolveWith(
    names: readonly string[],
    extra: readonly BrrSample[],
    groups: readonly (string | null)[] = [],
  ): BrrSample[] {
    const extras = new Map(extra.map((sample) => [sample.sampleName, sample]));
    const resolved = this.resolve(names, groups);
    return resolved.map((sample, i) => extras.get(names[i]) ?? sample);
  }

  /** Drops an override, restoring the bundled file. No-op for user files. */
  revert(name: string): void {
    if (!this.stock().some((sample) => sample.sampleName === name)) {
      return;
    }

    this.drop(name);
    // Back to the manifest's `importantSamples` answer for this name.
    this.setImportant(name, this.defaultImportant().has(name));
  }

  /** Removes a user-uploaded file, and its pin. No-op for bundled names — use `revert`. */
  remove(name: string): void {
    if (this.stock().some((sample) => sample.sampleName === name)) {
      return;
    }

    this.drop(name);
    this.setPinned(name, false);
  }

  private drop(name: string): void {
    if (this.overrides().has(name)) {
      this.restore([{ name, bytes: null, record: null }]);
    }
  }

  /** Restores the bundled library, locks included, but for the pinned files and those of `inUse`, which stay as they are. */
  reset(inUse: ReadonlySet<string>): void {
    const pinned = this.files().filter((file) => file.pinned);
    const keep = new Set([...inUse, ...pinned.map(({ name }) => name)]);
    const kept = <T>(entries: ReadonlyMap<string, T>): Map<string, T> =>
      new Map([...entries].filter(([name]) => keep.has(name)));
    this.overrides.update(kept);
    this.records.update(kept);
    this.importantOverrides.update(kept);
    this.banks.update(
      (banks) =>
        new Map([...banks].filter(([, slots]) => slots.some((name) => name && keep.has(name)))),
    );
  }

  private describe(name: string, bytes: Uint8Array, source: SampleFile['source']): SampleFile {
    const error = isBankName(name) ? validateSampleBank(bytes) : validateBrr(bytes);
    if (error) {
      return { ...blank(name, bytes, source), error };
    }

    return this.describeParsed(name, bytes, parseBrr(name, bytes), source);
  }

  private describeParsed(
    name: string,
    bytes: Uint8Array,
    sample: BrrSample,
    source: SampleFile['source'],
  ): SampleFile {
    const pcm = decodeBrr(sample);
    const record = source === 'stock' ? undefined : this.records().get(name);
    return {
      ...blank(name, bytes, source),
      original: record?.original ?? { kind: 'brr', bytes },
      factor: record?.factor ?? 1,
      blocks: blockCount(sample),
      loopOffset: loopFrame(sample) === null ? null : sample.loopOffset,
      frames: pcm.length,
      envelope: peaks(pcm, WAVEFORM_BUCKETS),
    };
  }

  /**
   * Decoded PCM, its loop frame and the rate it plays at for its original's pitch, of the sample or
   * of its original. Not cached — it is one click, not a render loop.
   */
  pcm(
    name: string,
    optimized = false,
    of: 'sample' | 'original' = 'sample',
  ): { pcm: Int16Array; loopFrame: number | null; rate: number } | null {
    const files = optimized ? this.describedOptimized() : this.described();
    const file = files.find((each) => each.name === name);
    if (!file?.original) {
      return null;
    }

    if (of === 'original') {
      return originalPcm(file.original);
    }

    const sample = parseBrr(name, file.bytes);
    return {
      pcm: decodeBrr(sample),
      loopFrame: loopFrame(sample),
      rate: sampledRate(file.original, file.factor),
    };
  }
}

/** A row with every field at its zero value, for the variants to fill in. */
function blank(name: string, bytes: Uint8Array, source: SampleFile['source']): SampleFile {
  return {
    name,
    bytes,
    source,
    error: null,
    important: false,
    pinned: false,
    original: null,
    factor: 1,
    blocks: 0,
    loopOffset: null,
    frames: 0,
    envelope: new Float32Array(0),
  };
}

/** Whether a stored bank's slots are a list of file names and blanks. */
const isSlotList = (value: unknown): value is (string | null)[] =>
  Array.isArray(value) && value.every((each) => each === null || typeof each === 'string');

/**
 * Why a filename's extension is unusable, or `null`.
 *
 * `#samples` accepts only `.brr` and `.bnk` (`Music.cpp:2723-2728`), and a bank is taken apart
 * before it gets here, so anything else is worth refusing at upload rather than letting it sit in
 * the library as a file no song can reference.
 */
function extensionProblem(name: string): string | null {
  return name.toLowerCase().endsWith('.brr')
    ? null
    : $localize`:@@status.is-neither-a-brr-sample:status.is-neither-a-brr-sample ${name}:name:`;
}
