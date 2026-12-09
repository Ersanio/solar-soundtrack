/**
 * The tracker: `tracker-rows.ts`, `tracker-loops.ts` and `tracker-edit.ts`,
 * read and driven the way the tracker view reads and drives them.
 *
 * A song is cut into patterns and rows and each cell is held to what the walk
 * played there. A key is checked the way `pianorolltest` checks a gesture: by
 * **compiling what it wrote and walking it**, the channel held to the notes the
 * key asked for and every other channel to the notes it played before.
 *
 *   npm run trackertest
 */

// First, so every module after it finds $localize and the English.

import "../localize";
import { runSections } from "../harness";

// In this order: each section runs as its module is evaluated.
await runSections([
	["patterns", () => import("./patterns")],
	["cells", () => import("./cells")],
	["loops", () => import("./loops")],
	["edits", () => import("./edits")],
	["mid-note", () => import("./mid-note")],
	["instruments", () => import("./instruments")],
	["selection", () => import("./selection")],
	["settings", () => import("./settings")],
]);
