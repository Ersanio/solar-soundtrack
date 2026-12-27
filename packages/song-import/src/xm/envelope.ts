/**
 * An FT2 envelope as it plays: a line from point to point, a tick at a time.
 *
 * FT2 walks one with a clock and the point it is heading for. The clock reaching that point's tick is
 * what moves it on, and what a sustain point holds, a loop turns back and a key off lets go all follow
 * from that. An envelope whose first point is not on tick 0 is silent until it.
 *
 * A note can go on to another instrument without starting its envelopes again, and the walk then
 * carries on along that one's. The clock may be past the point it heads for there, so the level can run
 * off either end, where it stays; and the point may be one the new envelope does not have.
 */

import { clamp } from "../tracker/effects";
import type { XmEnvelope } from "./file";

const LOUDEST = 64;

/** The clock is sixteen bits, and starts a tick before 0. */
const wrapped = (tick: number): number => tick & 0xffff;

export class EnvelopeWalk {
	private clock = wrapped(-1);
	private heading = 0;
	/** The level and what it moves by, in 256ths. */
	private level = 0;
	private slope = 0;

	/** One tick of `envelope`: its level, 0 to 64. */
	step(envelope: XmEnvelope, released: boolean): number {
		this.clock = wrapped(this.clock + 1);
		if (this.clock === envelope.points[this.heading]?.[0]) {
			this.arrive(envelope, released);
		} else {
			this.level += this.slope;
			if (this.level < 0 || this.level >= (LOUDEST + 1) * 256) {
				this.slope = 0;
			}
		}

		return clamp(this.level / 256, 0, LOUDEST);
	}

	/** At a key off, a point already reached is reached again, which lets go of one that was held. */
	release(envelope: XmEnvelope): void {
		const tick = envelope.points[this.heading]?.[0] ?? 0;
		if (this.clock >= tick) {
			this.clock = wrapped(tick - 1);
		}
	}

	private arrive({ points, sustain, loop }: XmEnvelope, released: boolean): void {
		let point = this.heading;
		// A loop whose end is also the sustain point is left at a key off.
		if (point === loop?.end && !(released && point === sustain)) {
			point = loop.start;
			this.clock = points[point][0];
		}

		const [tick, level] = points[point];
		this.level = level * 256;
		this.slope = 0;
		const next = points[point + 1];
		if (next && (released || point !== sustain)) {
			this.heading = point + 1;
			const ticks = next[0] - tick;
			this.slope = ticks > 0 ? Math.trunc(((next[1] - level) * 256) / ticks) : 0;
		}
	}
}
