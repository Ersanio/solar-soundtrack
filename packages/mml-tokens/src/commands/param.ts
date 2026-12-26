/** The vocabulary the inspector describes an argument in: codecs, roles, controls, and builders for a command's parameters. */

import type { Command } from "../tokens";
import { fadeTicksLabel, tempoFadeLabel, ticksLabel } from "./units";

export interface EnumOption {
	value: number;
	label: string;
	/** What picking it does, in a sentence. */
	note?: string;
}

/** How the byte becomes the number a control edits. The write path needs only this. */
export type Codec = "u8" | "s8";

/** What the number is, which is what the readout and the unit are drawn from. */
export type Role =
	| "level"
	| "ticks"
	| "semitones"
	| "rate"
	| "index"
	/** A note length, written as the `n` of `1/n`: the bigger the number the shorter the note. */
	| "denominator"
	| "pan"
	| "channelMask"
	| "srcn"
	| "note"
	| "address"
	| "opaque";

/** Which control to draw. Defaults fall out of the codec and range when unset. */
export type Control = "slider" | "number" | "hex" | "select" | "toggles" | "readonly";

/** One named choice for a {@link Control} of `'select'`. */
export type ParamChoice = EnumOption;

/** What a descriptor needs to know that is not in the command itself. */
export interface ParamContext {
	/** The tempo in force where this command sits, or `null` before any is set. */
	tempo: number | null;
	/** The song's resolved `#samples` list, in SRCN order. */
	samples: readonly EnumOption[];
}

/** One argument of a command, said in what it does. */
export interface ParamDescriptor {
	name: string;
	codec: Codec;
	role: Role;
	control?: Control;
	min?: number;
	max?: number;
	stops?: readonly number[];
	choices?: readonly ParamChoice[];
	/** The consequence the number does not state e.g. "16 ms steps; 2 KiB of ARAM" */
	describe?: (value: number, command: Command, context: ParamContext) => string | null;
	/** This argument decides how many bytes after the command belong to it. */
	structural?: boolean;
}

/** What `resolveCommand` resolves a command to. */
export interface CommandShape {
	params: ParamDescriptor[];
	/** A note about the command as a whole, usually a dialect fork. */
	note?: string;
	/** Escape hatch for commands like $ED $82 with a dynamic payload */
	tail?: string;
}

/** A command's parameters, given the arguments it has and the song around it. */
export type Resolver = (command: Command, context: ParamContext) => CommandShape;

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

/** The ~30 commands whose parameters really are a static list. */
export function fixed(params: ParamDescriptor[], note?: string): Resolver {
	return () => ({ params, note });
}

/** A plain 0-255 byte. */
export function u8(name: string, role: Role, extra: Partial<ParamDescriptor> = {}): ParamDescriptor {
	return { name, codec: "u8", role, ...extra };
}

/** A byte read as -128..127 — echo volumes, feedback, transpose, fine tune. */
export function s8(name: string, role: Role, extra: Partial<ParamDescriptor> = {}): ParamDescriptor {
	return { name, codec: "s8", role, min: -128, max: 127, ...extra };
}

/** A byte that picks a mode, drawn as a select and never dragged, and read out as its choice's own note. */
export function choice(
	name: string,
	choices: readonly ParamChoice[],
	extra: Partial<ParamDescriptor> = {},
): ParamDescriptor {
	return {
		name,
		codec: "u8",
		role: "index",
		control: "select",
		choices,
		describe: (value) => choices.find((option) => option.value === value)?.note ?? null,
		...extra,
	};
}

/** A duration in driver ticks, read out as ticks, note length and seconds. */
export function ticks(name: string, extra: Partial<ParamDescriptor> = {}): ParamDescriptor {
	return {
		name,
		codec: "u8",
		role: "ticks",
		describe: (value, _command, context) => ticksLabel(value, context.tempo),
		...extra,
	};
}

/**
 * The fade duration `$E1` and `$E8` share with `w` and `v`'s comma forms, which
 * compile to exactly those two (`parser.ts:parseFadeableValue`). Shared rather
 * than restated, so the two spellings of one command cannot drift apart.
 *
 * Not folded into {@link ticks}, which leaves out the seconds. A fade over 0 ticks is never run, and
 * `SST0611` says so.
 */
export const DURATION = ticks($localize`:@@inspector.param.over:inspector.param.over`, {
	describe: (value, _command, context) => fadeTicksLabel(value, context.tempo),
});

/**
 * `$EA`'s, whose 0 is no fade-in at all: `main.asm:3302` skips the fade and the vibrato keeps the
 * depth `$DE` gave it.
 */
export const VIBRATO_FADE_DURATION = ticks($localize`:@@inspector.param.over:inspector.param.over`, {
	describe: (value, _command, context) =>
		value === 0
			? $localize`:@@inspector.param.no-fade-in:inspector.param.no-fade-in`
			: fadeTicksLabel(value, context.tempo),
});

/**
 * `$E3`'s, and `t`'s comma form with it (`parser.ts:parseTempo`).
 *
 * Separate from {@link DURATION} for one reason: every other fade leaves the
 * clock alone, so pricing its ticks at the tempo in force is right. A tempo fade
 * *is* the tempo in force, and `units.ts:tempoFadeSeconds` accounts for that.
 */
export const TEMPO_FADE_DURATION = ticks($localize`:@@inspector.param.over:inspector.param.over`, {
	min: 1,
	describe: (value, command, context) => tempoFadeLabel(value, context.tempo, command.args[1]?.value ?? null),
});

/** A byte the inspector has nothing to say about, shown but not interpreted. */
export function raw(name: string): ParamDescriptor {
	return { name, codec: "u8", role: "opaque" };
}
