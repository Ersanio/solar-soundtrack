/**
 * How long each hit of a kit is heard, for `channels.ts` to tell when its channel is free.
 *
 * The file does not say: a kit's note is a trigger, its key-off a few ticks behind it whatever it
 * struck. So a hit rings for as long as the sound it is played on does — the sound bank's, measured
 * (`bank/ring.ts`), or the stock drum's — and no further than the writer lets it (`hitEnd`).
 */

import { regionHz } from "../bank/model";
import { heardSeconds } from "../bank/ring";
import type { Span } from "../mml/channels";
import { type BankOptions, drumRegion } from "./bank-voices";
import { clockOf } from "./clock";
import { type DrumSound, stockRing } from "./gm";
import { type Part, type PartNote, hitEnd } from "./parts";
import { type Performance, quarterTicks } from "./performance";

/** What decides the sound a kit's hit is played on. */
export interface DrumSounds {
	/** The sound bank the song is on, or `null`, and the drum keys left off it. */
	bank: Pick<BankOptions, "bank" | "stockDrums"> | null;
	/** The porter's sound for a drum key in place of `GM_DRUMS`'. */
	drums: ReadonlyMap<number, DrumSound>;
}

/** The hits of each kit part of `parts` with the time each is heard; a melodic part as it is. */
export function drumRings(
	parts: readonly Part[],
	performance: Performance,
	{ bank, drums }: DrumSounds,
): { notes: readonly Span[]; drums: boolean }[] {
	const quarter = quarterTicks(performance);
	const clock = clockOf(performance);
	const kits = parts.filter((part) => part.drums);
	const written = (part: Part, i: number): number => hitEnd(part.notes, i, quarter);
	const id = (note: PartNote): string => `${note.program}:${note.key}`;

	// Each sound is measured once, over the longest the writer lets a hit on it ring.
	const longest = new Map<string, number>();
	for (const part of kits) {
		part.notes.forEach((note, i) => {
			const time = clock.seconds(note.start, written(part, i));
			longest.set(id(note), Math.max(longest.get(id(note)) ?? 0, time));
		});
	}

	const heard = new Map<string, number>();
	const ring = (note: PartNote): number => {
		let seconds = heard.get(id(note));
		if (seconds === undefined) {
			const region = bank && drumRegion(bank, note)?.region;
			const sound = drums.get(note.key) ?? note.drum;
			seconds = region
				? heardSeconds(
						bank.bank.samples[region.sample],
						regionHz(bank.bank, region, (note.key - region.root) * region.keyScale),
						region.envelope,
						note.key,
						longest.get(id(note)) ?? 0,
					)
				: sound
					? stockRing(sound)
					: Infinity;
			heard.set(id(note), seconds);
		}

		return seconds;
	};

	return parts.map((part) =>
		part.drums
			? {
					drums: true,
					notes: part.notes.map((note, i) => ({
						start: note.start,
						end: Math.min(written(part, i), clock.after(note.start, ring(note))),
					})),
				}
			: { drums: false, notes: part.notes },
	);
}
