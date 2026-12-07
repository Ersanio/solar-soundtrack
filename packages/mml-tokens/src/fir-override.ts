/** The `$F1`/`$F5` override: a `$F5` whose coefficients a later `$F1` loads over. */

import { VCMD } from "@amk/core/hardcoded-tables";
import { SST } from "@amk/core/messages/sst";
import type { Diagnostic } from "@amk/core/types";
import type { Command, TokenIndex, TokenKind } from "./tokens";

/**
 * What may stand between the two without a tick passing: no note, rest, tie, bracket or call. A
 * channel marker is one, since a note under another channel is a note token too.
 */
const TIMELESS = new Set<TokenKind>([
	"comment",
	"channel",
	"hex",
	"hexArg",
	"number",
	"hexNumber",
	"volume",
	"globalVolume",
	"pan",
	"tempo",
	"quantize",
	"instrument",
	"transpose",
	"vibrato",
	"noise",
	"octave",
	"octaveShift",
	"defaultLength",
]);

/** The first `$F1` after this `$F5` in its channel, which loads its own filter over these coefficients. */
export function firOverriddenBy(fir: Command, commands: readonly Command[]): Command | null {
	return (
		commands.find(
			(other) => other.vcmd === VCMD.EchoDelay && other.channel === fir.channel && other.span.start > fir.span.start,
		) ?? null
	);
}

/** Whether the `$F1` runs before a tick has passed, so the coefficients never filter anything. */
export function firNeverHeard(fir: Command, later: Command, index: TokenIndex): boolean {
	return index.tokens.every(
		(token) => token.start < fir.span.end || token.end > later.span.start || TIMELESS.has(token.kind),
	);
}

/**
 * `SST0633`: every `$F5` a later `$F1` on its channel loads over, `never` where nothing sounds
 * between the two and `until` otherwise. Same channel only, as the echo hazards are.
 */
export function firOverrides(index: TokenIndex): Diagnostic[] {
	const diagnostics: Diagnostic[] = [];
	for (const fir of index.commands) {
		if (fir.vcmd !== VCMD.Fir || !fir.complete) {
			continue;
		}

		const later = firOverriddenBy(fir, index.commands);
		if (later === null || later.args.length < 3) {
			continue;
		}

		const line = later.span.line;
		const filter = later.args[2].value;
		diagnostics.push({
			severity: "warning",
			code: "SST0633",
			message: firNeverHeard(fir, later, index) ? SST["0633.never"](line, filter) : SST["0633.until"](line, filter),
			span: { ...fir.span },
		});
	}

	return diagnostics;
}
