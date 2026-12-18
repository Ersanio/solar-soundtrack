/** The ARAM a song has left, spent on its most resampled samples. */

import { type Raisable, fillLevel, raisedTo } from "../../web/src/app/editor/resample/fill";
import { plannedSize } from "../../web/src/app/editor/resample/sample-original";
import { check, section } from "../harness";
import { brr } from "./support";

const raisable = (blocks: number, factor: number, loop: number | null = null, highest = 1): Raisable => {
	const original = { kind: "brr", bytes: brr(blocks, loop) } as const;
	return { factor, highest, bytesAt: (each) => plannedSize(original, each).bytes };
};

const total = (samples: readonly Raisable[], level: number): number =>
	samples.reduce((sum, each) => sum + each.bytesAt(raisedTo(each, level)), 0);

section("Fill");
{
	const samples = [raisable(400, 0.2), raisable(300, 0.6, 37), raisable(500, 0.9), raisable(120, 0.1, 5)];
	const least = total(samples, 0);
	const most = total(samples, 1);
	for (let room = least; room <= most + 500; room += 333) {
		const level = fillLevel(samples, room);
		check(`${room}: fits`, level !== null && total(samples, level) <= room, `${level}`);
		check(
			`${room}: lowers nothing`,
			samples.every((each) => raisedTo(each, level ?? 0) >= each.factor),
		);
		check(
			`${room}: another thousandth would not fit`,
			level === 1 || total(samples, (level ?? 0) + 0.001) > room,
			`${level}`,
		);
	}

	check("what does not fit as it stands is not filled", fillLevel(samples, least - 1) === null);
	check("room for everything is everything", fillLevel(samples, most) === 1);
	const capped = [raisable(400, 0.2, null, 0.5)];
	check("a sample stops at its highest", raisedTo(capped[0], fillLevel(capped, 1e6) ?? 0) === 0.5);
	check("no samples are full already", fillLevel([], 0) === 1);
}
