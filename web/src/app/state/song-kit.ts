/**
 * What compiling, assembling and measuring a song takes beside its text, as plain data a worker can be sent.
 *
 * `EditorStore` and `SampleStore` go through the same functions, so a song written on a worker is
 * compiled and assembled exactly as the document is.
 */

import { compiler } from '@amk/compiler';
import type { CompileResult } from '@amk/core/types';
import { type BrrSample, emptySample } from '@amk/spc/brr';
import type { DriverBundle } from '@amk/spc/driver';
import { buildSpc } from '@amk/spc/export';
import { computeSpcLayout } from '@amk/spc/layout';

/** The library's samples as a compiled song's sample list finds them. */
export interface SampleSet {
  /** The bundled samples, which a song that names none is built with. */
  stock: readonly BrrSample[];
  byName: ReadonlyMap<string, BrrSample>;
  /** The `#optimized` copies, for the entries a song took from that group. */
  optimizedByName: ReadonlyMap<string, BrrSample>;
}

/** The compiler's options, as `CompileRequest.options` reads them. */
export interface KitOptions extends Record<string, unknown> {
  sampleNames: readonly string[];
  sampleGroups: Readonly<Record<string, readonly string[]>>;
  importantSamples: readonly string[];
  optimizeSampleUsage: boolean;
}

export interface SongKit {
  driver: DriverBundle;
  options: KitOptions;
  samples: SampleSet;
}

/**
 * Names resolved to samples, in the order given, which is the SRCN assignment. `extra` answers first for
 * any name it holds: a song's own samples, before the library has them.
 *
 * `groups` is the compile's `stats.sampleGroups`: an entry taken from `#optimized` resolves to that
 * group's copy of its name.
 */
export function resolveSamples(
  set: SampleSet,
  names: readonly string[],
  groups: readonly (string | null)[] = [],
  extra: readonly BrrSample[] = [],
): BrrSample[] {
  const extras = new Map(extra.map((sample) => [sample.sampleName, sample]));
  // One a name, since `buildSpc` deduplicates by identity.
  const placeholders = new Map<string, BrrSample>();
  return names.map((name, srcn) => {
    const found =
      extras.get(name) ??
      (groups[srcn] === 'optimized' ? set.optimizedByName.get(name) : undefined) ??
      set.byName.get(name) ??
      placeholders.get(name);
    if (found) {
      return found;
    }

    // An unresolvable name must still occupy its slot. Skipping it would shift every later SRCN down
    // by one and silently rewire the whole directory. The compiler is what reports the name.
    const placeholder = emptySample(name);
    placeholders.set(name, placeholder);
    return placeholder;
  });
}

/**
 * Compiles a text as the document is compiled. `extraNames` are samples it brings that the library does
 * not hold yet, and `at` loads it somewhere other than the driver's slot.
 */
export function compileWith(
  kit: SongKit,
  text: string,
  extraNames: readonly string[] = [],
  at = kit.driver.manifest.localPos,
): { result: CompileResult; aramAddress: number } {
  const options =
    extraNames.length > 0
      ? { ...kit.options, sampleNames: [...kit.options.sampleNames, ...extraNames] }
      : kit.options;
  return { result: compiler.compile({ source: text, aramAddress: at, options }), aramAddress: at };
}

/** The samples a compiled song is built with: its own list's, or the bundled ones where it has none. */
function samplesOf(
  kit: SongKit,
  result: CompileResult,
  extra: readonly BrrSample[],
): readonly BrrSample[] {
  return result.sampleList
    ? resolveSamples(kit.samples, result.sampleList, result.stats?.sampleGroups, extra)
    : kit.samples.stock;
}

/**
 * A playable SPC from a compile, `null` for a failed one. `samples` stands in for the ones its list
 * resolves to. Throws `SpcExportError` where the song does not fit.
 */
export function spcOf(
  kit: SongKit,
  result: CompileResult,
  samples: readonly BrrSample[] = samplesOf(kit, result, []),
): Uint8Array | null {
  if (!result.ok || !result.data) {
    return null;
  }

  return buildSpc({
    songData: result.data,
    driver: kit.driver,
    samples: [...samples],
    tags: result.stats?.tags,
    seconds: result.stats?.tagSeconds,
    echoBufferSize: result.stats?.echoBufferSize,
  }).spc;
}

/** {@link spcOf} with `extra` beside the library. */
export function spcWith(
  kit: SongKit,
  result: CompileResult,
  extra: readonly BrrSample[],
): Uint8Array | null {
  return spcOf(kit, result, samplesOf(kit, result, extra));
}

/**
 * The bytes ARAM has left once a compiled song, its echo buffer and its samples are in: below zero
 * where they do not fit, `null` where there is no song.
 */
export function freeAram(
  kit: SongKit,
  result: CompileResult | null | undefined,
  extra: readonly BrrSample[],
): number | null {
  if (!result?.ok || !result.data) {
    return null;
  }

  return computeSpcLayout(
    kit.driver,
    resolveSamples(kit.samples, result.sampleList ?? [], result.stats?.sampleGroups, extra),
    result.data.length,
    result.stats?.echoBufferSize ?? 0,
  ).freeBytes;
}
