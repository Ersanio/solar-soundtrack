/** Raising a song's most resampled samples into the ARAM it has left. */

import { LOWEST_FACTOR } from '@amk/import/tracker';

/** A sample as it stands, and what it would take at another factor. */
export interface Raisable {
  factor: number;
  /** The highest factor it may be set to. */
  highest: number;
  bytesAt: (factor: number) => number;
}

/** The factor `sample` has once everything under `level` is raised to it. */
export function raisedTo(sample: Raisable, level: number): number {
  return Math.max(sample.factor, Math.min(level, sample.highest));
}

/**
 * The highest level, to a thousandth, that every sample under it can be raised to with all of them
 * in `room` bytes, or `null` where they do not fit as they stand. The most resampled are raised
 * first and none is lowered.
 */
export function fillLevel(samples: readonly Raisable[], room: number): number | null {
  const fits = (level: number): boolean =>
    samples.reduce((sum, each) => sum + each.bytesAt(raisedTo(each, level)), 0) <= room;
  let low = Math.round(LOWEST_FACTOR * 1000);
  if (!fits(low / 1000)) {
    return null;
  }

  let high = 1000;
  if (fits(1)) {
    return 1;
  }

  // Over whole thousandths, so the level answered is one that was measured: a loop's rounding makes
  // the size step, and a level rounded afterwards could land on the other side of one.
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (fits(mid / 1000)) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return low / 1000;
}
