/**
 * An Impulse Tracker envelope as it plays: a line from node to node, and the nodes it is kept between.
 *
 * What an envelope does next is only decided on a node: held between the sustain loop's until the note
 * is let go, or the loop's, it goes back to the first of them; on its last node it is over. Going back
 * takes no time off, so a loop plays its last node and its first a tick each.
 */

import type { ItEnvelope } from "./file";

/** IT keeps a level to a 65536th. */
const PARTS = 65536;

export class EnvelopeWalk {
	level = 0;
	/** The last node has been played. */
	over = false;
	private node = 0;
	/** Ticks since that node. */
	private since = 0;

	constructor(private readonly envelope: ItEnvelope) {}

	/** Moves on by a tick. */
	step(released: boolean): void {
		if (this.over) {
			return;
		}

		const { points, loop, sustain } = this.envelope;
		const [tick, level] = points[this.node];
		const next = points.at(this.node + 1);
		if (this.since === 0) {
			this.level = level;
			const within = sustain && !released ? sustain : loop;
			if (within && this.node >= within.end) {
				this.node = within.start;
				return;
			}

			if (!next) {
				this.over = true;
				return;
			}
		} else if (next) {
			const perTick = Math.trunc(((next[1] - level) * PARTS) / (next[0] - tick));
			this.level = level + (this.since * perTick) / PARTS;
		}

		this.since++;
		if (next && this.since >= next[0] - tick) {
			this.node++;
			this.since = 0;
		}
	}
}
