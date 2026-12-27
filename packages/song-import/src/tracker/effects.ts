/**
 * What the trackers' effects have in common, whatever a format's units: values held in a range or
 * moved toward another, a command's remembered parameter, a pattern loop, a retrigger's change of
 * volume, and a vibrato's swing in semitones.
 */

export const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

/** `value` moved toward `target` by `step`, never past it. */
export function approach(value: number, target: number, step: number): number {
	return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}

/** How far a vibrato of `by` period units either way carries `period`, in semitones. */
export function periodSwing(period: number, by: number): number {
	return (12 * Math.log2((period + by) / Math.max(1, period - by))) / 2;
}

/** The parameters a channel's commands last had: one written as 0 plays the last again. */
export class Memory<Slot> {
	private readonly held = new Map<Slot, number>();

	/** The parameter `slot` plays with when the pattern says `given`. */
	recall(slot: Slot, given = 0): number {
		if (given === 0) {
			return this.held.get(slot) ?? 0;
		}

		this.held.set(slot, given);
		return given;
	}
}

/** The rows a pattern loop repeats, and how many times it still goes back. */
export class PatternLoop {
	start = 0;
	private left = 0;

	/** Whether rows are being repeated, so coming back to one is not yet the song's loop. */
	get running(): boolean {
		return this.left > 0;
	}

	/** The loop's end, reached: the row to go back to, or `null` once it has gone back `times` times. */
	back(times: number): number | null {
		this.left = this.running ? this.left - 1 : times;
		return this.running ? this.start : null;
	}
}

/**
 * The volume a retrigger strikes a note again at. The sixteen changes are the same in every format: 1-5
 * take 1, 2, 4, 8 or 16 away and 9-D add it, 6 and 7 leave two thirds and a half, E and F give half as much
 * again and double. Only the arithmetic of `twoThirds` differs.
 */
export function retriggered(
	volume: number,
	change: number,
	loudest: number,
	twoThirds: (volume: number) => number,
): number {
	const louder = change >= 8;
	const kind = change & 7;
	if (kind === 0) {
		return volume;
	}

	if (kind <= 5) {
		const step = 2 ** (kind - 1);
		return clamp(louder ? volume + step : volume - step, 0, loudest);
	}

	if (kind === 6) {
		return clamp(louder ? Math.floor(volume * 1.5) : twoThirds(volume), 0, loudest);
	}

	return clamp(louder ? volume * 2 : Math.floor(volume / 2), 0, loudest);
}
