/** What the import harnesses hold the Import dialogs' writers with: a kit of the bundled library, and one write made from the originals and from copies as a worker is sent them. */

import { isDeepStrictEqual } from "node:util";
import { EMPTY_SAMPLE_NAME } from "@amk/core/hardcoded-tables";
import { emptySample } from "@amk/spc/brr";
import type { DriverBundle } from "@amk/spc/driver";
import type { SongKit } from "../web/src/app/state/song-kit";
import { check } from "./harness";

/** The editor's kit with nothing of the porter's in the library. */
export function kitOf(driver: DriverBundle): SongKit {
	const names = driver.samples.map((sample) => sample.sampleName);
	return {
		driver,
		options: {
			sampleNames: [...names, EMPTY_SAMPLE_NAME],
			sampleGroups: driver.manifest.sampleGroups,
			importantSamples: driver.manifest.importantSamples ?? [],
			optimizeSampleUsage: true,
		},
		samples: {
			stock: driver.samples,
			byName: new Map([
				...driver.samples.map((sample) => [sample.sampleName, sample] as const),
				[EMPTY_SAMPLE_NAME, emptySample(EMPTY_SAMPLE_NAME)] as const,
			]),
			optimizedByName: new Map(driver.optimizedSamples.map((sample) => [sample.sampleName, sample])),
		},
	};
}

interface Writer<C, W> {
	write(kit: SongKit, choices: C): W;
}

/**
 * Writes `choices` from `source`, and again with everything cloned as a message to and from a worker
 * clones it, and checks the two alike. Returns the song and the writer that wrote it.
 */
export function writtenAlike<S, C, W>(
	name: string,
	Kind: new (source: S) => Writer<C, W>,
	kit: SongKit,
	source: S,
	choices: C,
): { written: W; writer: Writer<C, W> } {
	const writer = new Kind(source);
	const written = writer.write(kit, choices);
	const sent = structuredClone({ kit, source, choices });
	const received = structuredClone(new Kind(sent.source).write(sent.kit, sent.choices));
	check(`${name}: the same song from what a worker is sent`, isDeepStrictEqual(received, written));
	return { written, writer };
}
