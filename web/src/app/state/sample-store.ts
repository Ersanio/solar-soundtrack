import { Service, computed, effect, inject, signal } from '@angular/core';

import { EMPTY_SAMPLE_NAME, bankSlotName } from '@amk/core/hardcoded-tables';
import {
  type BrrSample,
  blockCount,
  decodeBrr,
  emptySample,
  loopFrame,
  parseBrr,
  parseSampleBank,
  peaks,
  validateBrr,
  validateSampleBank,
  validateName,
} from '@amk/spc/brr';
import { clear, del, loadAll, put, storageFailure } from '../util/idb';
import { readStored, writeStored } from '../util/storage';
import { DriverStore } from './driver-store';

/** Envelope resolution. Wide enough to read, small enough to keep in a signal. */
const WAVEFORM_BUCKETS = 160;

/** Where `solar-soundtrack.samples` keeps the settings that are not file bytes. */
const SETTINGS_KEY = 'solar-soundtrack.samples';

interface StoredSettings {
  optimize?: boolean;
  /** Explicit importance, overriding the driver bundle's defaults. */
  important?: Record<string, boolean>;
}

/** A slot as decoded from the bank's bytes, before importance is layered on. */
type DecodedSlot = Omit<SampleSlot, 'important'>;

/** One slot of a `.bnk` bank, as the browser shows it. */
export interface SampleSlot {
  /** Position in the bank, which is also its SRCN once the bank is loaded. */
  index: number;
  /** The resolvable name, `bankSlotName(bank, index)`. */
  name: string;
  /** Length of the BRR data, header-free. Zero for a blank directory entry. */
  bytes: number;
  empty: boolean;
  blocks: number;
  /** `null` where the last block does not set the loop flag, whatever the header says. */
  loopOffset: number | null;
  frames: number;
  envelope: Float32Array;
  important: boolean;
}

export interface SampleFile {
  name: string;
  /**
   * `sample` — one `.brr`, one entry in the sample directory.
   * `bank` — one `.bnk`, which contributes {@link SampleSlot}s instead.
   */
  kind: 'sample' | 'bank';
  /** The raw uploaded file. For a `.brr` that includes the loop header. */
  bytes: Uint8Array;
  /**
   * `stock` — as shipped in `the driver bundle's samples/`.
   * `override` — a stock name whose bytes the user replaced; revertable.
   * `user` — a name that does not exist in the bundle; deletable.
   */
  source: 'stock' | 'override' | 'user';
  /** Why the file is unusable, or `null`. Invalid files are listed, not dropped. */
  error: string | null;
  /** Kept in ARAM even when the song never plays it. Banks defer to their slots. */
  important: boolean;

  // --- kind 'sample' -------------------------------------------------------
  blocks: number;
  /** `null` where the last block does not set the loop flag, whatever the header says. */
  loopOffset: number | null;
  frames: number;
  /** `WAVEFORM_BUCKETS * 2` min/max pairs in -1..1, for drawing. */
  envelope: Float32Array;

  // --- kind 'bank' ---------------------------------------------------------
  /** Directory entries the bank contributes, blanks included. */
  slotCount: number;
  /** How many of those actually hold a sample. */
  usedSlots: number;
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
 */
@Service()
export class SampleStore {
  private readonly drivers = inject(DriverStore);

  /** User bytes by filename. Empty until IndexedDB has been read. */
  private readonly overrides = signal<Map<string, Uint8Array>>(new Map());

  /** Set once the initial read finishes, so the persisting effect can't race it. */
  private readonly hydrated = signal(false);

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
   * order and user uploads after, alphabetically.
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
          : this.describeParsed(sample.sampleName, rebuild(sample), sample, 'stock'),
      );
    }

    const extra = [...overrides.keys()].filter((name) => !stockNames.has(name)).sort();
    for (const name of extra) {
      out.push(this.describe(name, overrides.get(name)!, 'user'));
    }

    return out;
  }

  /** {@link described}, with each row's current importance. */
  readonly files = computed<SampleFile[]>(() => this.withImportance(this.described()));

  /** {@link files} with the stock rows' `#optimized` copies. */
  readonly optimizedFiles = computed<SampleFile[]>(() =>
    this.withImportance(this.describedOptimized()),
  );

  private withImportance(files: readonly SampleFile[]): SampleFile[] {
    return files.map((file) => ({
      ...file,
      // A bank has no importance of its own; each slot carries one, so the row
      // reports whether *any* slot is pinned rather than inventing an answer.
      important:
        file.kind === 'bank'
          ? this.decodedSlots(file.name).some((slot) => this.isImportant(slot.name))
          : this.isImportant(file.name),
    }));
  }

  /** Filenames that are safe to reference from MML, in library order. */
  readonly names = computed(() =>
    this.files()
      .filter((file) => file.error === null)
      .map((file) => file.name),
  );

  /** Names whose bytes or lock differ from the bundle — what `resetAll` puts back. */
  readonly resetCount = computed(() => {
    const names = new Set(this.overrides().keys());
    const defaults = this.defaultImportant();
    for (const [name, important] of this.importantOverrides()) {
      if (important !== defaults.has(name)) {
        names.add(name);
      }
    }

    return names.size;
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
      if (isBank(name)) {
        // A bank is one file but 64 resolvable names, so every slot goes in.
        if (validateSampleBank(bytes) === null) {
          for (const slot of parseSampleBank(bytes, (index) => bankSlotName(name, index))) {
            map.set(slot.sampleName, slot);
          }
        }

        continue;
      }

      if (validateBrr(bytes) === null) {
        map.set(name, parseBrr(name, bytes));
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
  }

  private async hydrate(): Promise<void> {
    const stored = await loadAll();
    if (stored.size > 0) {
      // Merged, not replaced: a file uploaded while the read was in flight wins.
      this.overrides.update((current) => new Map([...stored, ...current]));
    }

    this.hydrated.set(true);
    this.storageError.set(storageFailure());
  }

  /** The save in flight. Each one waits for the last, so two can never interleave. */
  private saving: Promise<void> = Promise.resolve();

  /**
   * Writes the library as it stands when this save's turn comes.
   *
   * A save is a clear and then a put per file, so two running at once could
   * leave a file behind that the later one had dropped. Run in turn, and each
   * reading the latest map, the last save to run is always the latest library.
   */
  private async persist(): Promise<void> {
    await clear();
    for (const [name, bytes] of this.overrides()) {
      await put(name, bytes);
    }

    this.storageError.set(storageFailure());
  }

  /**
   * Adds or replaces files. Rejected names are reported; bad *contents* are
   * kept so the browser can show why, since "I uploaded it and it vanished" is
   * worse than a row with an error on it.
   */
  async upload(files: readonly File[]): Promise<string[]> {
    const rejected: string[] = [];
    const next = new Map(this.overrides());

    for (const file of files) {
      const problem = validateName(file.name) ?? extensionProblem(file.name);
      if (problem) {
        rejected.push(problem);
        continue;
      }

      next.set(file.name, new Uint8Array(await file.arrayBuffer()));
    }

    this.overrides.set(next);
    return rejected;
  }

  /** Adds or replaces files the app made itself, such as an import's samples, by name. */
  add(files: readonly { name: string; bytes: Uint8Array }[]): void {
    const next = new Map(this.overrides());
    for (const file of files) {
      next.set(file.name, file.bytes);
    }

    this.overrides.set(next);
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

  /** Removes a user-uploaded file. No-op for bundled names — use `revert`. */
  remove(name: string): void {
    if (this.stock().some((sample) => sample.sampleName === name)) {
      return;
    }

    this.drop(name);
  }

  private drop(name: string): void {
    const next = new Map(this.overrides());
    if (!next.delete(name)) {
      return;
    }

    this.overrides.set(next);
    void del(name);
  }

  /** Restores the bundled library exactly, importance included. */
  resetAll(): void {
    this.overrides.set(new Map());
    this.importantOverrides.set(new Map());
  }

  private describe(name: string, bytes: Uint8Array, source: SampleFile['source']): SampleFile {
    if (isBank(name)) {
      return this.describeBank(name, bytes, source);
    }

    const error = validateBrr(bytes);
    if (error) {
      return { ...blank(name, bytes, source), kind: 'sample', error };
    }

    return this.describeParsed(name, bytes, parseBrr(name, bytes), source);
  }

  private describeBank(name: string, bytes: Uint8Array, source: SampleFile['source']): SampleFile {
    const error = validateSampleBank(bytes);
    if (error) {
      return { ...blank(name, bytes, source), kind: 'bank', error };
    }

    const slots = this.decodedSlots(name);
    return {
      ...blank(name, bytes, source),
      kind: 'bank',
      error: null,
      slotCount: slots.length,
      usedSlots: slots.filter((slot) => !slot.empty).length,
    };
  }

  /**
   * The decoded slots of an uploaded bank, keyed by the bank's own bytes.
   *
   * The cache covers the decode, not just the parse. A bank holds up to 64
   * samples, and `decodeBrr` plus `peaks` on all of them is far too much to
   * repeat: `bankSlots` is called once per rendered row, so without this the
   * whole bank is decoded again on every pass — and during playback the
   * transport pushes a new position ten times a second.
   *
   * Importance is deliberately not in here. It is a boolean the user toggles,
   * and folding it in would make one checkbox invalidate every waveform.
   */
  private readonly slotCache = new Map<
    string,
    { bytes: Uint8Array; rows: readonly DecodedSlot[] }
  >();

  private decodedSlots(name: string): readonly DecodedSlot[] {
    const bytes = this.overrides().get(name);
    if (!bytes || validateSampleBank(bytes) !== null) {
      return [];
    }

    const cached = this.slotCache.get(name);
    if (cached?.bytes === bytes) {
      return cached.rows;
    }

    const rows = parseSampleBank(bytes, (index) => bankSlotName(name, index)).map((slot, index) => {
      const pcm = decodeBrr(slot);
      return {
        index,
        name: slot.sampleName,
        bytes: slot.data.length,
        empty: slot.data.length === 0,
        blocks: blockCount(slot),
        loopOffset: loopFrame(slot) === null ? null : slot.loopOffset,
        frames: pcm.length,
        envelope: peaks(pcm, WAVEFORM_BUCKETS),
      };
    });

    this.slotCache.set(name, { bytes, rows });
    return rows;
  }

  /** The slots of an uploaded bank, waveforms included, importance layered on. */
  bankSlots(name: string): SampleSlot[] {
    return this.decodedSlots(name).map((row) => ({
      ...row,
      important: this.isImportant(row.name),
    }));
  }

  private describeParsed(
    name: string,
    bytes: Uint8Array,
    sample: BrrSample,
    source: SampleFile['source'],
  ): SampleFile {
    const pcm = decodeBrr(sample);
    return {
      ...blank(name, bytes, source),
      kind: 'sample',
      error: null,
      blocks: blockCount(sample),
      loopOffset: loopFrame(sample) === null ? null : sample.loopOffset,
      frames: pcm.length,
      envelope: peaks(pcm, WAVEFORM_BUCKETS),
    };
  }

  /** Decoded PCM and its loop frame for auditioning. Not cached — it is one click, not a render loop. */
  pcm(name: string, optimized = false): { pcm: Int16Array; loopFrame: number | null } | null {
    const sample =
      (optimized ? this.optimizedByName().get(name) : undefined) ?? this.byName().get(name);
    return sample ? { pcm: decodeBrr(sample), loopFrame: loopFrame(sample) } : null;
  }
}

/** A row with every field at its zero value, for the variants to fill in. */
function blank(name: string, bytes: Uint8Array, source: SampleFile['source']): SampleFile {
  return {
    name,
    kind: 'sample',
    bytes,
    source,
    error: null,
    important: false,
    blocks: 0,
    loopOffset: null,
    frames: 0,
    envelope: new Float32Array(0),
    slotCount: 0,
    usedSlots: 0,
  };
}

const isBank = (name: string): boolean => name.toLowerCase().endsWith('.bnk');

/**
 * Why a filename's extension is unusable, or `null`.
 *
 * `#samples` accepts only `.brr` and `.bnk` (`Music.cpp:2723-2728`), so anything
 * else is worth refusing at upload rather than letting it sit in the library as a
 * file no song can reference.
 */
function extensionProblem(name: string): string | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.brr') || lower.endsWith('.bnk')) {
    return null;
  }

  return $localize`:@@status.is-neither-a-brr-sample:status.is-neither-a-brr-sample ${name}:name:`;
}

/**
 * Reassembles the `.brr` file a bundled sample came from.
 *
 * `loadDriver` throws the raw bytes away and keeps only the parsed form, but
 * the browser wants one uniform "here are the bytes" shape for every row, and
 * the file is just the 2-byte loop header followed by the block data.
 */
function rebuild(sample: BrrSample): Uint8Array {
  const raw = new Uint8Array(sample.data.length + 2);
  raw[0] = sample.loopOffset & 0xff;
  raw[1] = (sample.loopOffset >> 8) & 0xff;
  raw.set(sample.data, 2);
  return raw;
}
