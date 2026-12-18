/** A tracker module read for a dialog, whatever its format: what it holds or why it cannot be read, and what its samples are called. */

import { ItError, readIt } from '@amk/import/it';
import { ModError, readMod } from '@amk/import/mod';
import { S3mError, readS3m } from '@amk/import/s3m';
import type { TrackerImport } from '@amk/import/tracker';
import { type TrackerFormat, UmxError, isUmx, trackerFormatOf, unwrapUmx } from '@amk/import/umx';
import { XmError, readXm } from '@amk/import/xm';
import { errorMessage } from '../../util/format';
import type { PcmOriginal } from '../resample/sample-original';
import { IT_REFUSALS, MOD_REFUSALS, S3M_REFUSALS, UMX_REFUSALS, XM_REFUSALS } from './import-text';

/** Each format's reader. */
const READERS: Readonly<Record<TrackerFormat, (bytes: Uint8Array) => TrackerImport>> = {
  mod: readMod,
  s3m: readS3m,
  xm: readXm,
  it: readIt,
};

/** What a heading calls each format. */
const FORMAT_NAMES: Readonly<Record<TrackerFormat, string>> = {
  mod: 'MOD',
  s3m: 'S3M',
  xm: 'XM',
  it: 'IT',
};

/** Why a file could not be read, in words. */
function refusalOf(error: unknown): string {
  if (error instanceof ModError) {
    return MOD_REFUSALS[error.code];
  }

  if (error instanceof S3mError) {
    return S3M_REFUSALS[error.code];
  }

  if (error instanceof XmError) {
    return XM_REFUSALS[error.code];
  }

  if (error instanceof ItError) {
    return IT_REFUSALS[error.code];
  }

  if (error instanceof UmxError) {
    return UMX_REFUSALS[error.code];
  }

  return errorMessage(error);
}

/** A module, or why there is none. */
export type ModuleReading = {
  /** The format a heading names: the module's, or `UMX` for a package it could not open. */
  format: string;
} & ({ mod: TrackerImport; refusal: null } | { mod: null; refusal: string });

/** Reads `bytes`, a tracker module or a UMX holding one. */
export function readModule(bytes: Uint8Array): ModuleReading {
  const packaged = isUmx(bytes);
  let format = packaged ? 'UMX' : FORMAT_NAMES[trackerFormatOf(bytes) ?? 'mod'];
  try {
    const inner = packaged ? unwrapUmx(bytes) : { format: trackerFormatOf(bytes) ?? 'mod', bytes };
    format = FORMAT_NAMES[inner.format];
    return { format, mod: READERS[inner.format](inner.bytes), refusal: null };
  } catch (error) {
    return { format, mod: null, refusal: refusalOf(error) };
  }
}

/** The file name, as a sample name can start: no `#`, `;` or `"`, which MML reads (`validateName`). `fallback` where that leaves none. */
export function stemOf(fileName: string, fallback = 'Module'): string {
  const stem = fileName
    .replace(/\.[^.]*$/, '')
    .replace(/[#;"]/g, '')
    .trim();
  return stem === '' ? fallback : stem;
}

/** The `.brr` the module `fileName`'s sample slot `index` is written to. */
export function moduleSampleName(fileName: string, index: number): string {
  return `${stemOf(fileName)} ${String(index).padStart(2, '0')}.brr`;
}

/** Each of the module's samples, by slot less one, as it is kept beside its `.brr`. */
export function moduleOriginals(mod: TrackerImport): PcmOriginal[] {
  return mod.song.samples.map(({ pcm, baseHz, loopStart, loopLength }) => ({
    kind: 'pcm',
    pcm,
    baseHz,
    loopStart,
    loopLength,
  }));
}
