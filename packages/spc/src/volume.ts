/** The driver's voice volume: the `VxVOL` pair a note is written at on each side, and the quietest volume that still writes one. */

import type { WalkNote } from "./song-walk-types";

/** `!MasterVolume` as a song starts (`main.asm:2186`). */
const START_MASTER = 0xc0;
/** `!Volume+x` as a song starts (`main.asm:2138`). */
const START_VOLUME = 0xff;
/** `!Pan+x` as a song starts (`main.asm:2135`), the middle of {@link PAN_VALUES}. */
export const PAN_CENTRE = 0x0a;
/** The last entry of {@link PAN_VALUES}, full left. */
const FULL_LEFT = 0x14;

/** `PanValues` (`main.asm:3486-3488`): a side's level at each `y`, the left reading `y` and the right `20 - y`. */
export const PAN_VALUES: readonly number[] = [
	0x00, 0x01, 0x03, 0x07, 0x0d, 0x15, 0x1e, 0x29, 0x34, 0x42, 0x51, 0x5e, 0x67, 0x6e, 0x73, 0x77, 0x7a, 0x7c, 0x7d,
	0x7e, 0x7f,
];

/** The high byte of an eight-by-eight-bit `mul ya`. */
const high = (a: number, b: number): number => (a * b) >> 8;

/** `VxVOL`'s two signed bytes as the driver writes them for a note, before any tremolo dips them. */
export interface SideVolumes {
	left: number;
	right: number;
}

/**
 * `L_124D` then `L_1036` (`main.asm:2830-2910, 3463-3474`): velocity × volume × master volume,
 * squared, then scaled by the pan table per side, plus `$FA $03`'s share of that in eight bits,
 * then negated where the pan's surround bits say. A pan past `$14` reads past the table and is `null`.
 */
export function sideVolumesOf(
	velocity: number,
	volume: number,
	master: number,
	pan: number,
	multiplier: number,
): SideVolumes | null {
	const index = pan & 0x1f;
	if (index > FULL_LEFT) {
		return null;
	}

	const mixed = high(high(velocity, volume), master);
	const base = high(mixed, mixed);
	const side = (at: number, inverted: boolean): number => {
		const panned = high(PAN_VALUES[at], base);
		const boosted = (panned + high(panned, multiplier)) & 0xff;
		const byte = inverted ? -boosted & 0xff : boosted;
		return byte > 0x7f ? byte - 0x100 : byte;
	};

	return {
		left: side(index, (pan & 0x80) !== 0),
		right: side(FULL_LEFT - index, (pan & 0x40) !== 0),
	};
}

/** {@link sideVolumesOf} for a walked note; under a fade the walk holds the fade's target, so this is where the fade arrives. */
export function sideVolumes(note: WalkNote): SideVolumes | null {
	const { state } = note;
	return sideVolumesOf(
		state.velocity,
		state.volume ?? START_VOLUME,
		state.globalVolume ?? START_MASTER,
		state.pan ?? PAN_CENTRE,
		state.volumeMultiplier,
	);
}

/**
 * The lowest volume from `volume` up at which a note at this velocity, master volume and pan writes
 * a side other than 0, or `null` where none does: the squaring rounds a low product to nothing.
 */
export function audibleVolume(velocity: number, volume: number, master: number, pan: number): number | null {
	for (let v = volume; v <= 0xff; v++) {
		const sides = sideVolumesOf(velocity, v, master, pan, 0);
		if (sides !== null && (sides.left !== 0 || sides.right !== 0)) {
			return v;
		}
	}

	return null;
}
