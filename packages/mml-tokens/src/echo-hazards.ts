/** The echo hazards: every runaway echo in the document, one diagnostic per command that causes one, and every `$F5` the DSP's own sums can wrap on. */

import { VCMD } from "@amk/core/hardcoded-tables";
import type { Command } from "./tokens";
import type { Diagnostic } from "@amk/core/types";
import { FIR_PRESETS, FIR_TAPS, type FirTaps, echoStability, firHeadroom, signedByte } from "@amk/spc/fir";
import { hex2 } from "@amk/core/hex";
import { SST } from "@amk/core/messages/sst";

/**
 * Diagnostics for an echo that compounds instead of decaying.
 *
 * The FIR sits inside the feedback loop, so repeat *k* comes back at
 * `(EFB/128 · |H(f)|)^k` — and once that reaches 1 the echo builds on itself.
 */

/** Runaway echo through custom `$F5` coefficients. */
const CODE_FIR = "SST0630";

/** Runaway echo through one of `$F1`'s two built-in tables. */
const CODE_BUILT_IN = "SST0631";

/** A `$F5` whose coefficients can wrap the DSP's own arithmetic. */
const CODE_HEADROOM = "SST0632";

/** The index of the tap the DSP adds after the wrap (Anomie's S-DSP document, "FFCx"). */
const LAST_TAP = FIR_TAPS - 1;

/**
 * The coefficients `$F1`'s third argument loads, or `null` for anything else.
 * `main.asm:3507` — filter 0 is Super Mario World's low-pass, filter 1 is flat.
 */
export function builtInTaps(which: number): FirTaps | null {
	if (which !== 0 && which !== 1) {
		return null;
	}

	return FIR_PRESETS.find((preset) => preset.id === (which === 0 ? "classic" : "flat"))?.taps ?? null;
}

/**
 * The echo feedback in effect where `command` sits — the nearest preceding `$F1`'s second argument.
 *
 * `0` when there is none, which is also the answer that disables every runaway check below: no
 * feedback, no loop, nothing to compound. Same channel only, for the reason given on
 * {@link echoHazards}.
 */
export function feedbackBefore(command: Command, commands: readonly Command[]): number {
	return echoDelayBefore(command, commands)?.args[1].value ?? 0;
}

/** The `$F1` whose feedback {@link feedbackBefore} reads, or `null` where there is none. */
export function echoDelayBefore(command: Command, commands: readonly Command[]): Command | null {
	let found: Command | null = null;
	for (const other of commands) {
		if (other.span.start >= command.span.start) {
			break;
		}

		if (other.channel !== command.channel) {
			continue;
		}

		if (other.vcmd === VCMD.EchoDelay && other.args.length >= 2) {
			found = other;
		}
	}

	return found;
}

/** What taps 0-6 may sum to without wrapping, unless every one of them is negative (`firHeadroom`). */
const TAP_LIMIT = 128;

/**
 * Super Mario World's own filter sums to 135 and wraps only on a loud echo in phase, so a sum up to
 * there is not worth a warning; past it, it is.
 */
const SMW_SUM = firHeadroom(builtInTaps(0) ?? []).sum;

/** `SST0632` for one complete `$F5`: the first seven taps' sum, and the last tap at `$80`. */
function headroomHazards(command: Command, taps: FirTaps): Diagnostic[] {
	const headroom = firHeadroom(taps);
	const found: Diagnostic[] = [];
	if (headroom.mayWrap && headroom.sum > SMW_SUM) {
		found.push({
			severity: "warning",
			code: CODE_HEADROOM,
			message: SST["0632.sum"](headroom.sum),
			span: { ...command.span },
		});
	} else if (headroom.mayWrap && headroom.sum <= TAP_LIMIT) {
		found.push({
			severity: "warning",
			code: CODE_HEADROOM,
			message: SST["0632.negative"](),
			span: { ...command.span },
		});
	}

	if (headroom.lastTapWraps) {
		const last = command.args[LAST_TAP].span;
		found.push({ severity: "warning", code: CODE_HEADROOM, message: SST["0632.last"](), span: { ...last } });
	}

	return found;
}

/** What the echo is running on at some point in a channel. */
interface EchoState {
	taps: FirTaps | null;
	feedback: number;
}

/** Every runaway echo in the document, one diagnostic per command that causes one. */
export function echoHazards(commands: readonly Command[]): Diagnostic[] {
	const diagnostics: Diagnostic[] = [];
	const states = new Map<number, EchoState>();

	for (const command of commands) {
		// Half-typed is not yet wrong: judging a `$F5` on the three bytes written so far would flash a
		// warning through the middle of writing a perfectly good one.
		if (!command.complete) {
			continue;
		}

		if (command.vcmd !== VCMD.EchoDelay && command.vcmd !== VCMD.Fir) {
			continue;
		}

		const key = command.channel;
		const state = states.get(key) ?? { taps: null, feedback: 0 };
		states.set(key, state);

		if (command.vcmd === VCMD.EchoDelay) {
			state.feedback = command.args[1].value;
			state.taps = builtInTaps(command.args[2].value);
		} else {
			state.taps = Array.from({ length: FIR_TAPS }, (_, i) => signedByte(command.args[i].value));
			diagnostics.push(...headroomHazards(command, state.taps));
		}

		if (!state.taps || !echoStability(state.taps, state.feedback).runaway) {
			continue;
		}

		diagnostics.push({
			severity: "severe",
			code: command.vcmd === VCMD.EchoDelay ? CODE_BUILT_IN : CODE_FIR,
			message: describe(command, state.feedback),
			span: { ...command.span },
		});
	}

	return diagnostics;
}

/** Cause, effect, and the way out, in one line. Says what the song will do and nothing more. */
function describe(command: Command, feedback: number): string {
	if (command.vcmd === VCMD.EchoDelay) {
		const which = command.args[2].value;
		// Filter 1 is flat and peaks below unity, so it cannot be the one at fault; only filter 0 ever
		// reaches here, and swapping to the other one is a fix on its own.
		return which === 0 ? SST["0631.filter-zero"](hex2(feedback)) : SST["0631"](hex2(feedback), which);
	}

	return SST["0630"](hex2(feedback));
}
