/**
 * What a library sample is resampled from, and the `.brr` it makes at a factor: an import's PCM, or
 * the bytes of a `.brr` that arrived on its own.
 */

import { LOWEST_FACTOR, type SampleShape, planSample, plannedFrames } from '@amk/import/tracker';
import {
  BRR_BLOCK_SAMPLES,
  blockCount,
  decodeBrr,
  loopFrame,
  parseBrr,
  validateBrr,
} from '@amk/spc/brr';
import { brrDataBytes, encodeBrrWithHeadroom } from '@amk/spc/brr-encode';
import { SPC_SAMPLE_RATE } from '@amk/spc/wasm-host';

/** The frames an import read, and the rate they play at on the module's reference note. */
export interface PcmOriginal {
  kind: 'pcm';
  pcm: Int16Array;
  baseHz: number;
  /** In frames; `loopLength` 0 means the sample plays once. */
  loopStart: number;
  loopLength: number;
}

/** A whole `.brr` file, its loop header included. */
export interface BrrOriginal {
  kind: 'brr';
  bytes: Uint8Array;
}

export type SampleOriginal = PcmOriginal | BrrOriginal;

/** A tuning a retune rounded: the two bytes written, and the value they stand for (`retune.ts`). */
export interface ExactTuning {
  written: number;
  exact: number;
}

/** What the library keeps beside a resampled `.brr`. A file with none is its own original. */
export interface SampleRecord {
  original: SampleOriginal;
  /** The factor the `.brr` was asked for at, above 0 and at most 1. */
  factor: number;
  tunings: readonly ExactTuning[];
}

/** The `.brr` header's length, which takes no ARAM. */
const HEADER_BYTES = 2;

/** The most BRR a sample may come to: its loop is a 16-bit offset, and no more would fit ARAM. */
export const BRR_LIMIT = 0xffff;

/** `original`'s length and loop, without decoding it. */
function shapeOf(original: SampleOriginal): SampleShape {
  if (original.kind === 'pcm') {
    return original;
  }

  const sample = parseBrr('', original.bytes);
  const length = blockCount(sample) * BRR_BLOCK_SAMPLES;
  const loop = loopFrame(sample);
  return {
    pcm: { length },
    loopStart: loop ?? 0,
    loopLength: loop === null ? 0 : length - loop,
  };
}

/** The bytes `original` takes in ARAM at `factor`, and the factor its loop's rounding leaves it at. */
export function plannedSize(
  original: SampleOriginal,
  factor: number,
): { bytes: number; factor: number } {
  return sizeOf(original, shapeOf(original), factor);
}

function sizeOf(
  original: SampleOriginal,
  shape: SampleShape,
  factor: number,
): { bytes: number; factor: number } {
  const plan = plannedFrames(shape, Math.min(1, factor));
  const bytes = brrDataBytes(plan.frames, plan.loops);
  if (original.kind === 'brr') {
    // The silent block a one-shot ends on is in the original already, so a factor near 1 could cost
    // a lossy encoding and save nothing.
    const whole = original.bytes.length - HEADER_BYTES;
    if (factor >= 1 || bytes >= whole) {
      return { bytes: whole, factor: 1 };
    }
  }

  return { bytes, factor: plan.factor };
}

/**
 * The frames `original` plays, its loop, and the rate they play at. What a module holds past a loop's
 * end is never heard, and is left out.
 */
export function originalPcm(original: SampleOriginal): {
  pcm: Int16Array;
  loopFrame: number | null;
  rate: number;
} {
  if (original.kind === 'pcm') {
    const { pcm, baseHz, loopStart, loopLength } = original;
    return loopLength > 0
      ? { pcm: pcm.subarray(0, loopStart + loopLength), loopFrame: loopStart, rate: baseHz }
      : { pcm, loopFrame: null, rate: baseHz };
  }

  const sample = parseBrr('', original.bytes);
  return { pcm: decodeBrr(sample), loopFrame: loopFrame(sample), rate: SPC_SAMPLE_RATE };
}

/** `original` as a `.brr` file at `factor`: its own bytes where it is a `.brr` resampling would not shrink. */
export function resampled(original: SampleOriginal, factor: number): Uint8Array {
  if (original.kind === 'brr' && plannedSize(original, factor).factor === 1) {
    return original.bytes;
  }

  const { pcm } = originalPcm(original);
  const plan = planSample({ ...shapeOf(original), pcm }, Math.min(1, factor));
  return encodeBrrWithHeadroom(plan.pcm, plan.loopStart).bytes;
}

/** The rate the `.brr` made at `factor` plays at for the original's pitch. */
export function sampledRate(original: SampleOriginal, factor: number): number {
  const rate = original.kind === 'pcm' ? original.baseHz : SPC_SAMPLE_RATE;
  return rate * plannedSize(original, factor).factor;
}

/** A sample as it stands in a file: what it is made from, and how far it is resampled. */
export interface Standing {
  original: SampleOriginal;
  factor: number;
}

/**
 * How much faster `to` is to be played than `from` for the pitch they were recorded at to stay.
 *
 * A `.brr` does not say what rate it was recorded at, so between one and a recording it is taken to
 * hold the recording frame for frame, as a converter writes it unless told otherwise.
 */
export function rateRatio(from: Standing, to: Standing): number {
  const recorded =
    from.original.kind === 'pcm' && to.original.kind === 'pcm'
      ? to.original.baseHz / from.original.baseHz
      : 1;
  const made = ({ original, factor }: Standing): number => plannedSize(original, factor).factor;
  return recorded * (made(to) / made(from));
}

/** One size a sample can be resampled to, and the highest factor that makes it. */
export interface SizeStop {
  factor: number;
  bytes: number;
}

/**
 * Every size `original` can be resampled to, smallest first, up to {@link BRR_LIMIT}.
 *
 * A one-shot has one for each block. A loop must come to whole blocks, and the sample before it is
 * resampled by whatever that makes the factor, so a looped sample's sizes are further apart. One that
 * lays the same loop out twice is left out: it is larger and sounds no better.
 */
export function sizeStops(original: SampleOriginal): readonly SizeStop[] {
  const shape = shapeOf(original);
  const factors = [LOWEST_FACTOR, 1];
  if (shape.loopLength > 0) {
    // Just over the factor that makes whole blocks exactly, which a rounding error could put under it.
    const over = (BRR_BLOCK_SAMPLES / shape.loopLength) * (1 + 1e-9);
    for (let blocks = 1; blocks * over < 1; blocks++) {
      factors.push(blocks * over);
    }

    // A loop shorter than a block is laid end to end until it fills one (`plannedFrames`).
    for (let repeats = 2; over / repeats >= LOWEST_FACTOR; repeats++) {
      factors.push(over / repeats);
    }
  } else {
    const most = Math.ceil(Math.min(shape.pcm.length / BRR_BLOCK_SAMPLES, BRR_LIMIT));
    for (let blocks = 1; blocks < most; blocks++) {
      factors.push((blocks * BRR_BLOCK_SAMPLES - 0.5) / shape.pcm.length);
    }
  }

  const highest = new Map<number, number>();
  for (const factor of factors) {
    const { bytes } = sizeOf(original, shape, factor);
    const offered = factor === LOWEST_FACTOR || bytes <= BRR_LIMIT;
    if (factor >= LOWEST_FACTOR && factor <= 1 && offered) {
      highest.set(bytes, Math.max(factor, highest.get(bytes) ?? 0));
    }
  }

  return [...highest]
    .map(([bytes, factor]) => ({ factor, bytes }))
    .sort((a, b) => a.bytes - b.bytes);
}

/** The stop a sample resampled by `factor` stands on: the largest it is no smaller than. */
export function stopAt(
  original: SampleOriginal,
  stops: readonly SizeStop[],
  factor: number,
): SizeStop {
  const { bytes } = plannedSize(original, factor);
  return stops.filter((stop) => stop.bytes <= bytes).at(-1) ?? stops[0];
}

/** Whether `value`, read back from storage, is a record whose factor makes a file as long as `bytes`. */
export function isRecordOf(value: unknown, bytes: Uint8Array): value is SampleRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const { original, factor, tunings } = value as Partial<SampleRecord>;
  if (typeof factor !== 'number' || !(factor > 0) || factor > 1 || !Array.isArray(tunings)) {
    return false;
  }

  if (!tunings.every((t: Partial<ExactTuning>) => t.written! >= 0 && t.exact! > 0)) {
    return false;
  }

  // The length is checked because the file and its record are two writes: a session closed between
  // them leaves a factor that is not the file's, and a retune from it would be out of tune.
  return (
    isOriginal(original) && plannedSize(original, factor).bytes === bytes.length - HEADER_BYTES
  );
}

function isOriginal(value: unknown): value is SampleOriginal {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const each = value as Record<keyof PcmOriginal | keyof BrrOriginal, unknown>;
  if (each.kind === 'brr') {
    return each.bytes instanceof Uint8Array && validateBrr(each.bytes) === null;
  }

  return (
    each.kind === 'pcm' &&
    each.pcm instanceof Int16Array &&
    typeof each.baseHz === 'number' &&
    each.baseHz > 0 &&
    Number.isInteger(each.loopStart) &&
    Number.isInteger(each.loopLength) &&
    (each.loopStart as number) + (each.loopLength as number) <= each.pcm.length
  );
}
