/**
 * SPC import: `@amk/import/spc` reading an `.spc`, recognising its sound program, decoding an
 * AddmusicK song back to the text that made it, and rebuilding any other from a trace of the DSP.
 *
 * Every SPC is built in memory from a song Solar compiles, so there are no binary fixtures; real
 * files are copyrighted and stay outside the repository, read only by the `fixtures` section from
 * the folder `SOLAR_SPC_FIXTURES` names. The oracle of a decode is the compiler: the text written
 * compiles back to the song's bytes exactly. The oracle of a rebuild is the emulator: the import is
 * played and held to the original note by note.
 *
 *   npm run spcimporttest
 */

// First, so every module after it finds $localize and the English.

import "../localize";
import { runSections } from "../harness";

// In this order: each section runs as its module is evaluated.
await runSections([
	["reader", () => import("./reader")],
	["recognise", () => import("./recognise")],
	["decode", () => import("./decode")],
	["samples", () => import("./samples")],
	["observe", () => import("./observe")],
	["rhythm", () => import("./rhythm")],
	["beat", () => import("./beat")],
	["voices", () => import("./voices")],
	["catch-all", () => import("./catch-all")],
	["compare", () => import("./compare")],
	["engine", () => import("./engine")],
	["writer", () => import("./writer")],
	["fixtures", () => import("./fixtures")],
]);
