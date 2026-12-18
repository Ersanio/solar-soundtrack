/** Tunings that follow a resampled sample: each scaled with the rate, and the value its rounding lost kept. */

import type { ExactTuning } from './sample-original';

/** Cents a rounded tuning may be out before it is worth saying. */
const HEARD_CENTS = 5;

/**
 * Scales the tunings of one sample, in the order the song writes them.
 *
 * Two bytes hold few enough values that a low factor rounds away most of a tuning, and going back up
 * would scale the rounding with it. So each is scaled from the value it stood for when it was written,
 * matched by what is written now: one the porter has changed since matches nothing and is taken as it is.
 */
export class Retuner {
  /** What every tuning scaled so far is written as, for the sample's record. */
  readonly tunings: ExactTuning[] = [];
  private worstCents = 0;
  private readonly left: ExactTuning[];

  constructor(
    private readonly ratio: number,
    known: readonly ExactTuning[],
  ) {
    this.left = [...known];
  }

  /** The total to write in place of `written`, a multiple of `step`, or `null` where two bytes cannot hold it. */
  scale(written: number, step: 1 | 256): number | null {
    const at = this.left.findIndex((each) => each.written === written);
    const exact = at >= 0 ? this.left.splice(at, 1)[0].exact : written;
    const wanted = exact * this.ratio;
    // A ratio of 1 is the untuned proof, which must keep what is written however it was rounded.
    const total =
      this.ratio === 1 || written === 0
        ? written
        : Math.max(step, Math.round(wanted / step) * step);
    if (total > 0xffff) {
      return null;
    }

    this.tunings.push({ written: total, exact: written === 0 ? 0 : wanted });
    if (total > 0 && this.ratio !== 1) {
      this.worstCents = Math.max(this.worstCents, Math.abs(1200 * Math.log2(total / wanted)));
    }

    return total;
  }

  /** How many cents out the worst of them is, where that can be heard. */
  heardCents(): number | null {
    return this.worstCents >= HEARD_CENTS ? Math.round(this.worstCents) : null;
  }
}
