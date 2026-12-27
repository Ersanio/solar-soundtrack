/**
 * The samples in the files a porter picks to add to the library: a tracker module's, a `.bnk`
 * bank's, an SPC's, or a `.wav` recording. Each sample is listed once however many times the files hold it, and one the library holds
 * already says so.
 */

import { hex2 } from '@amk/core/hex';
import { SpcError, isSpc } from '@amk/import/spc/file';
import { listSamples } from '@amk/import/spc/sample-list';
import { type StockSampleSet, sampleFileName } from '@amk/import/spc/samples';
import { LOWEST_FACTOR, type TrackerImport, withSong } from '@amk/import/tracker';
import { WavError, isWav, readWav } from '@amk/import/wav';
import { loopFrame, parseBrr, validateBrr, validateName, validateSampleBank } from '@amk/spc/brr';
import { SPC_SAMPLE_RATE } from '@amk/spc/wasm-host';
import { errorMessage } from '../../util/format';
import { SPC_REFUSALS, WAV_REFUSALS } from '../import-dialog/import-text';
import { moduleSampleName, stemOf } from '../import-dialog/file-stem';
import { moduleOriginals, readModule } from '../import-dialog/read-module';
import { brrFile, isBankName, splitBank } from './bank-split';
import {
  BRR_LIMIT,
  type PcmOriginal,
  type SampleOriginal,
  plannedSize,
  sizeStops,
} from './sample-original';

/** A file as it was picked. */
export interface PickedFile {
  name: string;
  bytes: Uint8Array;
}

/** What is read of a library file: what it is resampled from, and how far. */
export interface HeldSample {
  name: string;
  original: SampleOriginal | null;
  factor: number;
  /** Whether it is one of SMW's own, replaced (`override`) or not. */
  source: 'stock' | 'override' | 'user';
}

/** One way a sample can be imported. */
export interface SampleVersion {
  original: SampleOriginal;
  /** The library file that is this already. */
  held: string | null;
  /** The factor it starts at. */
  factor: number;
}

/** A sample of the pick, in the version it starts in. */
export interface SourceSample extends SampleVersion {
  /** The library file it is imported as, which no other sample of the pick has. */
  name: string;
  /** Its slot as its file counts them: decimal in a module, hex in a bank or an SPC, empty for a recording. */
  number: string;
  /** What its module calls it, empty elsewhere. */
  label: string;
  /** Where else the picked files hold it: a slot of the same file, a file and its slot, or a `.wav`. */
  repeats: string[];
  /** The notes struck on it in all of its module's songs, `null` outside one. */
  notes: number | null;
  /** A recording looped where it starts played once, or the other way round; `null` for what has the one version. */
  other: SampleVersion | null;
}

export interface SampleSource {
  /** `null` for the recordings, which are listed together. */
  file: string | null;
  format: string;
  /** Why it gives no samples, or `null`. */
  refusal: string | null;
  /** The samples first found in this file. */
  samples: SourceSample[];
  /** A bank's slots, each the sample it holds, listed here or under another file. `null` for a module. */
  slots: (SourceSample | null)[] | null;
}

/** Blocks of a BRR sample, its two-byte loop header left off. */
const blocks = (bytes: Uint8Array): Uint8Array => bytes.subarray(2);

/** A key two samples alike must share, so few are compared frame by frame. */
function keyOf(original: SampleOriginal): string {
  if (original.kind === 'pcm') {
    return `pcm:${original.pcm.length}:${original.loopStart}:${original.loopLength}`;
  }

  return `brr:${original.bytes.length}:${loopFrame(parseBrr('', original.bytes))}`;
}

/**
 * Whether two samples hold the same audio and loop. The rate is left out, as `copiesOf` leaves it
 * out within a module, and a module's sample is never a `.brr`'s, since the encoding is lossy.
 */
export function sameSample(a: SampleOriginal, b: SampleOriginal): boolean {
  if (keyOf(a) !== keyOf(b)) {
    return false;
  }

  if (a.kind === 'pcm' && b.kind === 'pcm') {
    return a.pcm.every((frame, i) => frame === b.pcm[i]);
  }

  return (
    a.kind === 'brr' &&
    b.kind === 'brr' &&
    blocks(a.bytes).every((byte, i) => byte === blocks(b.bytes)[i])
  );
}

/** Samples found by what they hold. */
class Found<T> {
  private readonly byKey = new Map<string, { original: SampleOriginal; value: T }[]>();

  add(original: SampleOriginal, value: T): void {
    const key = keyOf(original);
    this.byKey.set(key, [...(this.byKey.get(key) ?? []), { original, value }]);
  }

  all(original: SampleOriginal): T[] {
    return (this.byKey.get(keyOf(original)) ?? [])
      .filter((each) => sameSample(each.original, original))
      .map((each) => each.value);
  }
}

/** A sample of one file before the others are looked at. */
interface Candidate {
  name: string;
  number: string;
  label: string;
  original: SampleOriginal;
  /** A recording the other way: looped, or played once. */
  other: SampleOriginal | null;
  /** Its place in its file, and those of its copies there. */
  places: string[];
  notes: number | null;
}

/** What one file holds, or all the recordings together. */
interface Read {
  file: string | null;
  format: string;
  refusal: string | null;
  candidates: Candidate[];
  /** A bank's slots, by candidate name. */
  slots: (string | null)[] | null;
}

/** `name`, or the next of `name (2).brr`, `name (3).brr`… that `taken` does not have. */
function freeName(name: string, taken: ReadonlySet<string>): string {
  const stem = name.replace(/\.brr$/i, '');
  let free = name;
  for (let n = 2; taken.has(free); n++) {
    free = `${stem} (${n}).brr`;
  }

  return free;
}

/** The notes each sample slot's row stands for, over every song the module holds. */
function notesOf(mod: TrackerImport): Map<number, number> {
  const notes = new Map<number, number>();
  for (const i of mod.songs.keys()) {
    const { samples } = i === mod.chosen ? mod : withSong(mod, i);
    for (const { index, notes: struck } of samples) {
      notes.set(index, (notes.get(index) ?? 0) + struck);
    }
  }

  return notes;
}

const noSamples = (): string => $localize`:@@samples.import.no-samples:samples.import.no-samples`;

function moduleSource({ name: file, bytes }: PickedFile, taken: ReadonlySet<string>): Read {
  const { format, mod, refusal } = readModule(bytes);
  if (!mod) {
    return { file, format, refusal, candidates: [], slots: null };
  }

  const originals = moduleOriginals(mod);
  const notes = notesOf(mod);
  const candidates = mod.samples.map(({ index, name, copies }) => ({
    name: freeName(moduleSampleName(file, index), taken),
    number: String(index),
    label: name,
    original: originals[index - 1],
    other: null,
    places: [index, ...copies].map(String),
    notes: notes.get(index) ?? 0,
  }));
  const none = candidates.length > 0 ? null : noSamples();
  return { file, format, refusal: none, candidates, slots: null };
}

function bankSource({ name: file, bytes }: PickedFile, taken: ReadonlySet<string>): Read {
  const format = 'BNK';
  const refusal = validateName(file) ?? validateSampleBank(bytes);
  if (refusal !== null) {
    return { file, format, refusal, candidates: [], slots: [] };
  }

  const { files, slots } = splitBank(file, bytes, (name) => !taken.has(name));
  const candidates = files.map(({ name, bytes: brr, slot }): Candidate => ({
    name,
    number: hex2(slot),
    label: '',
    original: { kind: 'brr', bytes: brr },
    other: null,
    places: [hex2(slot)],
    notes: null,
  }));
  const none = candidates.length > 0 ? null : noSamples();
  return { file, format, refusal: none, candidates, slots };
}

/** Whether a file is an SPC, or named as one. */
export const isSpcSource = ({ name, bytes }: PickedFile): boolean =>
  isSpc(bytes) || name.toLowerCase().endsWith('.spc');

/** SMW's own samples as the library holds them, which an SPC's are recognised by. */
function stockSet(library: readonly HeldSample[]): StockSampleSet {
  return {
    group: 'default',
    samples: library.flatMap(({ name, original, source }) => {
      if (source !== 'stock' || original?.kind !== 'brr') {
        return [];
      }

      const { data, loopOffset } = parseBrr(name, original.bytes);
      return [{ name, data, loopOffset }];
    }),
  };
}

function spcSource(
  { name: file, bytes }: PickedFile,
  taken: ReadonlySet<string>,
  stock: StockSampleSet,
): Read {
  const read = { file, format: 'SPC', slots: null };
  try {
    const candidates = listSamples(bytes, stock).map(({ srcn, data, loopOffset }): Candidate => ({
      name: freeName(sampleFileName(stemOf(file, 'SPC'), srcn), taken),
      number: hex2(srcn),
      label: '',
      original: { kind: 'brr', bytes: brrFile({ sampleName: '', data, loopOffset }) },
      other: null,
      places: [hex2(srcn)],
      notes: null,
    }));
    return { ...read, refusal: candidates.length > 0 ? null : noSamples(), candidates };
  } catch (error) {
    const refusal = error instanceof SpcError ? SPC_REFUSALS[error.code] : errorMessage(error);
    return { ...read, refusal, candidates: [] };
  }
}

/** A recording as it plays once, and looped: where its file saves a loop, or else from end to end. */
function wavCandidate({ name: file, bytes }: PickedFile, taken: ReadonlySet<string>): Candidate {
  const { pcm, rate: baseHz, looped } = readWav(bytes);
  const once: PcmOriginal = { kind: 'pcm', pcm, baseHz, loopStart: 0, loopLength: 0 };
  const loop: PcmOriginal = { ...once, loopLength: pcm.length, ...looped };
  return {
    name: freeName(`${stemOf(file, 'Sample')}.brr`, taken),
    number: '',
    label: '',
    original: looped ? loop : once,
    other: looped ? once : loop,
    places: [file],
    notes: null,
  };
}

/** Why a recording gives no sample, or `null`. */
function wavRefusal({ original, other }: Candidate): string | null {
  return [original, other].some(
    (each) => each && plannedSize(each, LOWEST_FACTOR).bytes > BRR_LIMIT,
  )
    ? $localize`:@@import.refuse.wav.too-long:import.refuse.wav.too-long`
    : null;
}

/** The recordings under one heading, and each that gives no sample under its own. */
function wavSources(files: readonly PickedFile[], taken: ReadonlySet<string>): Read[] {
  const names = new Set(taken);
  const read = { format: 'WAV', refusal: null, slots: null };
  const candidates: Candidate[] = [];
  const refused: Read[] = [];
  for (const file of files) {
    let refusal: string | null;
    try {
      const candidate = wavCandidate(file, names);
      refusal = wavRefusal(candidate);
      if (refusal === null) {
        names.add(candidate.name);
        candidates.push(candidate);
      }
    } catch (error) {
      refusal = error instanceof WavError ? WAV_REFUSALS[error.code] : errorMessage(error);
    }

    if (refusal !== null) {
      refused.push({ ...read, file: file.name, refusal, candidates: [] });
    }
  }

  return candidates.length > 0 ? [{ ...read, file: null, candidates }, ...refused] : refused;
}

/** The largest factor worth starting at: past the rate the console plays at, a recording only takes more ARAM. */
function startFactor(original: SampleOriginal, recording: boolean): number {
  const most = sizeStops(original).at(-1)!.factor;
  return recording && original.kind === 'pcm'
    ? Math.min(most, SPC_SAMPLE_RATE / original.baseHz)
    : most;
}

/**
 * Reads every picked file, in order, against the files the library holds. The recordings come where
 * the first of them was picked.
 */
export function readSources(
  files: readonly PickedFile[],
  library: readonly HeldSample[],
): SampleSource[] {
  const held = new Found<HeldSample>();
  for (const each of library) {
    if (each.original) {
      held.add(each.original, each);
    }
  }

  const standing = new Map(library.map((each) => [each.name, each]));
  const bundled = library.filter(({ source }) => source !== 'user').map(({ name }) => name);
  const listed = new Found<{ read: Read; sample: SourceSample }>();
  const taken = new Set<string>();
  const stock = stockSet(library);
  const recordings = files.filter(({ bytes }) => isWav(bytes));

  const version = (original: SampleOriginal, name: string, read: Read): SampleVersion => {
    const alike = held.all(original).filter(
      // A bank's slot plays at 100%, so a file resampled since stands in for it only under its own name.
      (each) =>
        !read.slots || each.name === name || plannedSize(original, each.factor).factor === 1,
    );
    const own = standing.get(name);
    const start = startFactor(original, read.format === 'WAV');
    return {
      original,
      held: (alike.find((each) => each.name === name) ?? alike.at(0))?.name ?? null,
      // A file of the same name keeps its factor, where it is one this sample's can be held to.
      factor:
        own?.original?.kind === original.kind
          ? Math.min(own.factor, sizeStops(original).at(-1)!.factor)
          : start,
    };
  };

  const listing = (read: Read): SampleSource => {
    const samples: SourceSample[] = [];
    const byName = new Map<string, SourceSample>();
    for (const { name, number, label, original, other, places, notes } of read.candidates) {
      taken.add(name);
      const first = listed.all(original).at(0);
      if (first) {
        const { file } = read;
        first.sample.repeats.push(
          ...(first.read === read || file === null ? places : places.map((at) => `${file} ${at}`)),
        );
        byName.set(name, first.sample);
        continue;
      }

      const asRead = version(original, name, read);
      const turned = other && version(other, name, read);
      // The library may hold it looped the other way.
      const swap = asRead.held === null && turned !== null && turned.held !== null;
      const sample: SourceSample = {
        ...(swap ? turned : asRead),
        other: swap ? asRead : turned,
        name,
        number,
        label,
        repeats: places.slice(1),
        notes,
      };
      listed.add(original, { read, sample });
      byName.set(name, sample);
      samples.push(sample);
    }

    return {
      file: read.file,
      format: read.format,
      refusal: read.refusal,
      samples,
      slots: read.slots?.map((name) => (name === null ? null : (byName.get(name) ?? null))) ?? null,
    };
  };

  return files.flatMap((file) => {
    if (!recordings.includes(file)) {
      if (isBankName(file.name)) {
        return [listing(bankSource(file, taken))];
      }

      return [
        listing(isSpcSource(file) ? spcSource(file, taken, stock) : moduleSource(file, taken)),
      ];
    }

    return file === recordings[0]
      ? wavSources(recordings, new Set([...taken, ...bundled])).map(listing)
      : [];
  });
}

/**
 * The `.brr` files of `files` to add, and those left out as the same sample as one before them.
 * `needed` keeps a file whatever it repeats, where something goes by its name.
 */
export function withoutRepeats(
  files: readonly PickedFile[],
  needed: (name: string) => boolean,
): { kept: PickedFile[]; repeats: { name: string; of: string }[] } {
  const found = new Found<string>();
  const kept: PickedFile[] = [];
  const repeats: { name: string; of: string }[] = [];
  for (const file of files) {
    if (validateBrr(file.bytes) !== null) {
      kept.push(file);
      continue;
    }

    const original: SampleOriginal = { kind: 'brr', bytes: file.bytes };
    const of = found.all(original).at(0);
    if (of !== undefined && !needed(file.name)) {
      repeats.push({ name: file.name, of });
      continue;
    }

    found.add(original, file.name);
    kept.push(file);
  }

  return { kept, repeats };
}
