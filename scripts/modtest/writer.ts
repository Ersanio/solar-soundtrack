/** `modtest`: the song the tracker Import dialog's worker writes — Auto samples filling what ARAM has left, one at a factor of the porter's, one on a library file, and passes looped, from copies of what it is sent. */

import { readMod } from "@amk/import/mod";
import { type Choice, TrackerWriter } from "../../web/src/app/state/import-writer/tracker";
import { check, section } from "../harness";
import { kitOf, writtenAlike } from "../import-writers";
import { type Cell, C2, driver, modBytes, pattern, pluck, square } from "./support";

const kit = kitOf(driver);
const hit = (sample: number): Cell => ({ period: C2, sample });
const mod = readMod(
	modBytes({
		// The second is far more than ARAM holds.
		samples: [{ pcm: square(32, 8), loopStart: 0, loopLength: 32 }, { pcm: pluck(120_000) }],
		orders: [0, 0, 0, 0],
		patterns: [
			pattern(Array.from({ length: 16 }, (_, i) => [i * 4, i % 2, hit(1 + (i % 2))] as [number, number, Cell])),
		],
	}),
);
const source = { mod, fileName: "song.mod" };
const CHOICES = {
	keep: mod.suggested,
	samples: new Map<number, Choice>(),
	separation: 0.5,
	loop: "song" as const,
	optimized: false,
	loopRepeats: true,
	share: false,
};

section("writer: a module on Auto");
{
	const { written, writer } = writtenAlike("auto", TrackerWriter, kit, source, CHOICES);
	const free = written.candidate.free ?? -1;
	const used = written.brrs.reduce((sum, brr) => sum + brr.size, 0);
	check("the song fits", written.candidate.song !== null && free >= 0, `${free} bytes free`);
	check("its samples fill what is left", written.autoFactor < 1 && free < used / 20, `${free} free of ${used} used`);
	check(
		"each is named after the file and its slot",
		written.brrs.map((b) => b.name).join() === "song 01.brr,song 02.brr",
	);
	check("its repeated passes are looped", written.saved > 0, `${written.saved}`);
	check(
		"and not where the porter would rather not",
		writer.write(kit, { ...CHOICES, loopRepeats: false }).saved === 0 &&
			writer.write(kit, CHOICES).text === written.text,
	);
}

section("writer: samples the porter chose for");
{
	const [name] = driver.manifest.sampleGroups["default"] ?? [];
	const samples = new Map<number, Choice>([
		[1, { library: name, semitones: 0 }],
		[2, 0.25],
	]);
	const { written } = writtenAlike("chosen", TrackerWriter, kit, source, { ...CHOICES, samples });
	check(
		"a library file is not encoded",
		written.brrs.map((b) => b.index).join() === "2" && written.replacements.has(1),
	);
	check("a factor of the porter's stands", Math.abs(written.brrs[0].factor - 0.25) < 0.01, `${written.brrs[0].factor}`);

	const gone = new Map<number, Choice>([[1, { library: "gone.brr", semitones: 0 }]]);
	const { written: auto } = writtenAlike("missing file", TrackerWriter, kit, source, { ...CHOICES, samples: gone });
	check("a sample on a file no longer there is on Auto", auto.brrs.length === 2 && auto.replacements.size === 0);
	const dropped = new Map<number, Choice>([
		[1, "drop" as const],
		[2, "drop" as const],
	]);
	const silent = new TrackerWriter(source).write(kit, { ...CHOICES, samples: dropped });
	check("with every sample dropped there is no song", !silent.sounds && silent.candidate.song === null);
}
