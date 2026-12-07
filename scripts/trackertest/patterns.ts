/** `trackertest`: a song cut into patterns, and moving through their rows. */

import "../localize";
import {
	type PatternGrid,
	patternsOf,
	rowAt,
	rowEnd,
	rowTick,
	stepRow,
} from "../../web/src/app/editor/views/tracker/tracker-rows";
import { check, section } from "../harness";

function shape(grid: PatternGrid): string {
	return grid.patterns.map((pattern) => `${pattern.start}-${pattern.end}/${pattern.rows}@${pattern.first}`).join(" ");
}

function expectShape(name: string, grid: PatternGrid, want: string, loopPattern: number | null): void {
	check(name, shape(grid) === want, `want ${want}\n        got  ${shape(grid)}`);
	check(`${name}: the loop pattern`, grid.loopPattern === loopPattern, String(grid.loopPattern));
}

section("patterns");

// Sixteen rows of twelve ticks is 192 to a pattern. The last pattern is whole
// and past the end, so there is always a row to type a note on after the song.
expectShape("a song two patterns long", patternsOf(384, null, 12, 16), "0-192/16@0 192-384/16@16 384-576/16@32", null);
expectShape("a song ending inside a pattern", patternsOf(300, null, 12, 16), "0-192/16@0 192-384/16@16", null);
expectShape("an empty song is one empty pattern", patternsOf(0, null, 12, 16), "0-192/16@0", null);

// The loop point opens a pattern, so the intro's last one is cut short, its rows
// rounded up to hold the tick before the loop.
expectShape("the loop point opens a pattern", patternsOf(384, 100, 12, 16), "0-100/9@0 100-292/16@9 292-484/16@25", 1);
expectShape(
	"a loop to the start is the first pattern",
	patternsOf(384, 0, 12, 16),
	"0-192/16@0 192-384/16@16 384-576/16@32",
	0,
);
expectShape(
	"a loop to the end is no loop",
	patternsOf(384, 384, 12, 16),
	"0-192/16@0 192-384/16@16 384-576/16@32",
	null,
);

section("rows");

const looped = patternsOf(384, 100, 12, 16);
const place = (tick: number): string => {
	const at = rowAt(looped, tick);
	return `${at.pattern}:${at.row}`;
};

check("a tick in the intro's last row", place(99) === "0:8", place(99));
check("the loop tick is the next pattern's first row", place(100) === "1:0", place(100));
check("a tick inside a pattern", place(150) === "1:4", place(150));
check("a tick before the song is the first row", place(-5) === "0:0", place(-5));
check("a tick past the grid is the last row", place(10_000) === "2:15", place(10_000));

check("a row's tick counts from its pattern", rowTick(looped, { pattern: 1, row: 4 }) === 148);
check("the short row ends at the loop point", rowEnd(looped, { pattern: 0, row: 8 }) === 100);
check("a whole row ends a row on", rowEnd(looped, { pattern: 1, row: 4 }) === 160);

const step = (from: { pattern: number; row: number }, steps: number): string => {
	const to = stepRow(looped, from, steps);
	return `${to.pattern}:${to.row}`;
};

check("a step down crosses into the next pattern", step({ pattern: 0, row: 8 }, 1) === "1:0");
check("a step up crosses back", step({ pattern: 1, row: 0 }, -1) === "0:8");
check("a long step crosses two patterns", step({ pattern: 0, row: 0 }, 30) === "2:5");
check("a step past the first row stops there", step({ pattern: 0, row: 2 }, -10) === "0:0");
check("a step past the last row stops there", step({ pattern: 2, row: 10 }, 99) === "2:15");
