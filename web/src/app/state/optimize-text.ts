/** The optimizer run on a text as the editor compiles it, with the samples it brings beside the library's. */

import {
  type ExistingLoops,
  type OptimizeMode,
  type OptimizeResult,
  optimizeSong,
} from '@amk/optimize/optimize';
import { type SongKit, compileWith } from './song-kit';

/** `text` optimized in `mode`. */
export function optimizeText(
  kit: SongKit,
  text: string,
  mode: OptimizeMode,
  extraSamples: readonly string[] = [],
  existingLoops: ExistingLoops = 'keep',
): OptimizeResult {
  return optimizeSong(text, {
    mode,
    existingLoops,
    aramAddress: kit.driver.manifest.localPos,
    compile: (source, at) => compileWith(kit, source, extraSamples, at).result,
  });
}
