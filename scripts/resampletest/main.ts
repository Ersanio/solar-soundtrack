/**
 * Samples resampled after they are in: what a file is resampled from, the song retuned with it, a stock
 * instrument given an entry of its own, banks taken apart, recordings read, the samples of picked files, and the ARAM left over filled.
 *
 * A rewritten song is compiled, walked and held to the pitch, envelope and sample every note had,
 * each read here from the driver's tables rather than through the comparison the rewrite proves itself with.
 *
 *   npm run resampletest
 */

// First, so every module after it finds $localize and the English.

import "../localize";
import { runSections } from "../harness";

// In this order: each section runs as its module is evaluated.
await runSections([
	["originals", () => import("./originals")],
	["retune", () => import("./retune")],
	["stock", () => import("./stock")],
	["banks", () => import("./banks")],
	["wav", () => import("./wav")],
	["sources", () => import("./sources")],
	["fill", () => import("./fill")],
]);
