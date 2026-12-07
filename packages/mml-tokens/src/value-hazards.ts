/** The value hazards: one command whose values compile clean and then do nothing or break the song — a vibrato or tremolo of rate 0, a fade over 0 ticks, a `$F4` or `$FA` sub-command with no handler, a `$FA $7F` preset past the driver's eight or one of the user presets it never built, a pan past the driver's table, `y`'s surround 2, an echo delay past `$0F`, a noise clock or pitch multiplier of 0, a raw `$DA` past either instrument table or the drum table, and an `@19` or `@20`. */

import type { Diagnostic, Severity, Span } from "@amk/core/types";
import { FIRST_CUSTOM_INSTRUMENT, FIRST_PERCUSSION_INSTRUMENT, VCMD } from "@amk/core/hardcoded-tables";
import { dollarHex } from "@amk/core/hex";
import { SST } from "@amk/core/messages/sst";
import { LAST_DRIVER_INSTRUMENT, emittedInstrument } from "./commands/instruments";
import { type Command, type TokenIndex, isFade } from "./tokens";

/** The highest pan `PanValues` holds an entry for (`main.asm:3486`). */
const LAST_PAN = 0x14;

/** The highest delay `ModifyEchoDelay` keeps (`main.asm:2606`). */
const ECHO_DELAY_MASK = 0x0f;

/** `$F4`'s table holds `$00`-`$09`, and `$04`'s entry is `$0000` (`Commands.asm:560-570`). */
const F4_TABLE = 0x0a;
const F4_EMPTY = 0x04;

/** `$FA`'s table holds `$00`-`$06`, and `$05`'s entry is `$0000` (`Commands.asm:1068-1075`). */
const FA_LAST = 0x06;
const FA_EMPTY = 0x05;

/** The hot patches `cmdFA` branches to before it reads its table (`Commands.asm:672-675`). */
const FA_HOT_PATCHES = new Set([0x7f, 0xfe]);

/** `$FA $7F`'s sub-command, and the eight presets `HotPatchPresetTable` holds (`Commands.asm:1044-1064`). */
const HOT_PATCH_PRESET = 0x7f;
const PRESETS = 8;

/**
 * The fades whose counter is tested before it is decremented, so a duration of 0 skips the block:
 * `main.asm:2461` for `$E3`, `:2472` for `$F2`, `:2490` for `$E1`, `:2785` and `:2817` for `$E8` and
 * `$DC`. Not `$EA`, whose 0 means no fade-in, nor `$DD`, which counts a 0 down past zero.
 */
const FADES = new Set<number>([VCMD.PanFade, VCMD.GlobalVolumeFade, VCMD.TempoFade, VCMD.VolumeFade, VCMD.EchoFade]);

/** A vibrato's or tremolo's rate and depth, and which argument holds the depth. */
export interface Wobble {
	kind: "vibrato" | "tremolo";
	rate: number;
	depth: number;
	depthAt: number;
}

/**
 * `$DE` and `$E5` are delay, rate and depth; `p` is rate and depth, or delay, rate and depth
 * (`parser.ts:parseVibrato`). `null` for anything else, and for `#am4`'s `$E5` with the high bit,
 * which loads a sample (`Music.cpp:1820`).
 */
export function wobbleOf(command: Command): Wobble | null {
	const { args } = command;
	if (command.vcmd === VCMD.Vibrato || command.vcmd === VCMD.Tremolo) {
		if (args.length < 3 || (command.vcmd === VCMD.Tremolo && command.target.program === 1 && args[0].value >= 0x80)) {
			return null;
		}

		const kind = command.vcmd === VCMD.Vibrato ? "vibrato" : "tremolo";
		return { kind, rate: args[1].value, depth: args[2].value, depthAt: 2 };
	}

	if (command.vcmd === undefined && command.kind.toLowerCase() === "p" && args.length >= 2) {
		const at = args.length >= 3 ? 1 : 0;
		return { kind: "vibrato", rate: args[at].value, depth: args[at + 1].value, depthAt: at + 1 };
	}

	return null;
}

/** Which argument is a fade's duration: the first, for every fade and every comma form; `null` for anything else. */
export function fadeDurationAt(command: Command): number | null {
	if (command.vcmd !== undefined) {
		return FADES.has(command.vcmd) ? 0 : null;
	}

	return isFade(command.kind, command.args.length, command.target) ? 0 : null;
}

/** `$F4` or `$FA` naming a slot of `$0000` (`empty`) or one past the end of its table (`past`). */
export function deadSubcommand(command: Command): "empty" | "past" | null {
	const sub = command.args[0]?.value;
	if (sub === undefined) {
		return null;
	}

	if (command.vcmd === VCMD.Toggles) {
		// `cmdF4`'s `asl` drops the high bit, so `$84` is `$04` (`Commands.asm:556-558`).
		const slot = sub & 0x7f;
		return slot === F4_EMPTY ? "empty" : slot >= F4_TABLE ? "past" : null;
	}

	// `#amm` refuses `$FA` (AMK0156), `#amk 1` rewrites `$FA $05` as remote code and `#amk 2` and up
	// refuse it (AMK0157), so only `#am4` sends its `$05` to the driver.
	if (command.vcmd !== VCMD.Settings || command.target.program === 2 || FA_HOT_PATCHES.has(sub)) {
		return null;
	}

	if (sub === FA_EMPTY) {
		return command.target.amkVersion === 0 ? "empty" : null;
	}

	return sub > FA_LAST ? "past" : null;
}

/**
 * The value `y`'s two surround arguments compile to, from AddmusicK's own arithmetic: a 2 on the
 * left is shifted off the byte, and a 2 on the right lands on the left's bit (`parser.ts:1763-1782`).
 */
export function surroundAsCompiled(left: number, right: number): { left: number; right: number } {
	const bits = ((left << 7) | (right << 6)) & 0xff;
	return { left: (bits >> 7) & 1, right: (bits >> 6) & 1 };
}

/** `$DA` from here up is the percussion table, not a custom instrument (`Commands.asm:110-113`). */
const FIRST_PERCUSSION_BYTE = 0x80;

/**
 * The bytes that land in `PercussionTable`: `SetupPercInstrument` indexes it at the byte less `$CF`,
 * and it holds nine entries (`Commands.asm:31-37`). Stated here, since this package cannot reach
 * `@amk/spc/instruments`.
 */
const FIRST_DRUM_BYTE = 0xcf;
const DRUMS = 9;

/** The noise clock `ModifyNoise` keeps (`main.asm:2554-2555`). */
function noiseClock(value: number): number {
	return value & 0x1f;
}

/**
 * Every command whose written values the driver does nothing with or reads past a table with.
 *
 * Judged once each command is complete, as `echoHazards` judges, so a value being typed does not
 * flash a finding through the middle of writing it.
 */
export function valueHazards(index: TokenIndex): Diagnostic[] {
	const diagnostics: Diagnostic[] = [];
	const raise = (severity: Severity, code: string, message: string, span: Span): void => {
		diagnostics.push({ severity, code, message, span: { ...span } });
	};

	// An entry's `n` and `@` are gathered as commands too; the entry is judged as a whole below.
	const inEntry = (at: number): boolean =>
		index.instruments.some((entry) => entry.span.start <= at && at < entry.span.end);

	for (const command of index.commands) {
		if (!command.complete || inEntry(command.span.start)) {
			continue;
		}

		const { args, span } = command;

		// The phase is reset at every key-on (`main.asm:453-458`) and a rate of 0 never moves it off
		// 0, where both offsets are nothing (`main.asm:3450-3460` for the tremolo).
		const wobble = wobbleOf(command);
		if (wobble !== null && wobble.rate === 0 && wobble.depth !== 0) {
			raise("warning", "SST0610", wobble.kind === "vibrato" ? SST["0610.vibrato"]() : SST["0610.tremolo"](), span);
		}

		const fade = fadeDurationAt(command);
		if (fade !== null && args[fade]?.value === 0) {
			raise("warning", "SST0611", SST["0611"](), span);
		}

		const dead = deadSubcommand(command);
		if (dead !== null && command.vcmd !== undefined) {
			const name = dollarHex(command.vcmd);
			const sub = dollarHex(args[0].value);
			raise(
				"severe",
				"SST0601",
				dead === "empty"
					? SST["0601.empty"](name, sub)
					: SST["0601.past"](name, sub, dollarHex(command.vcmd === VCMD.Toggles ? F4_TABLE - 1 : FA_LAST)),
				span,
			);
		}

		// `HotPatchPresetVCMD`'s `asl` drops the high bit, and the branch to user presets above it is
		// commented out (`Commands.asm:684-700`).
		if (
			command.vcmd === VCMD.Settings &&
			command.target.program !== 2 &&
			args[0].value === HOT_PATCH_PRESET &&
			args.length >= 2
		) {
			const preset = args[1].value;
			const slot = preset & 0x7f;
			if (slot >= PRESETS) {
				raise("severe", "SST0601", SST["0601.preset-past"](dollarHex(preset)), span);
			} else if (preset !== slot) {
				raise("severe", "SST0601", SST["0601.preset-user"](dollarHex(preset), dollarHex(slot)), span);
			}
		}

		if (command.vcmd === VCMD.Pan && (args[0].value & 0x1f) > LAST_PAN) {
			raise("severe", "SST0613", SST["0613.pan"](dollarHex(args[0].value & 0x1f)), span);
		}

		if (command.vcmd === VCMD.PanFade && args[1].value > LAST_PAN) {
			raise("severe", "SST0613", SST["0613.fade"](dollarHex(args[1].value)), span);
		}

		if (command.vcmd === undefined && command.kind.toLowerCase() === "y" && args.length === 3) {
			if (args[1].value === 2) {
				raise("warning", "SST0701", SST["0701.left"](), span);
			}

			if (args[2].value === 2) {
				raise("warning", "SST0701", SST["0701.right"](), span);
			}
		}

		if (command.vcmd === VCMD.EchoDelay && args[0].value > ECHO_DELAY_MASK) {
			const written = args[0].value;
			raise(
				"warning",
				"SST0634",
				SST["0634"](dollarHex(written), dollarHex(written & ECHO_DELAY_MASK), written * 2),
				span,
			);
		}

		const noise = command.vcmd === VCMD.Noise || (command.vcmd === undefined && command.kind.toLowerCase() === "n");
		if (noise && noiseClock(args[0].value) === 0) {
			raise("severe", "SST0612", SST["0612.noise"](), span);
		}

		// `#am4`'s `$E5` with the high bit is a `$F3` in disguise (`Music.cpp:1820`).
		const sampleLoad =
			command.vcmd === VCMD.SampleLoad ||
			(command.vcmd === VCMD.Tremolo && command.target.program === 1 && args[0].value >= 0x80);
		if (sampleLoad && args[1]?.value === 0) {
			raise("severe", "SST0612", SST["0612.multiplier"](dollarHex(command.vcmd ?? 0)), span);
		}

		// An `@` or `@@` past the song's instruments is AMK0092; a raw `$DA` is checked by nobody.
		const emitted = emittedInstrument(command);
		if (command.vcmd === VCMD.Instrument && emitted !== null) {
			const byte = dollarHex(args[0].value);
			const defined = index.instruments.length;
			if (emitted > LAST_DRIVER_INSTRUMENT && emitted < FIRST_CUSTOM_INSTRUMENT) {
				raise("severe", "SST0614", SST["0614.past-table"](byte), span);
			} else if (emitted >= FIRST_CUSTOM_INSTRUMENT + defined && emitted < FIRST_PERCUSSION_BYTE) {
				raise(
					"severe",
					"SST0614",
					defined === 0
						? SST["0614.undefined-none"](byte, emitted)
						: SST["0614.undefined"](byte, emitted, FIRST_CUSTOM_INSTRUMENT + defined - 1),
					span,
				);
			} else if (
				emitted >= FIRST_PERCUSSION_BYTE &&
				(emitted < FIRST_DRUM_BYTE || emitted >= FIRST_DRUM_BYTE + DRUMS)
			) {
				raise("severe", "SST0614", SST["0614.past-drums"](byte), span);
			}
		}

		const written = args[0]?.value ?? -1;
		if (command.kind === "@" && emitted === null && written >= 0 && written < FIRST_PERCUSSION_INSTRUMENT) {
			raise("warning", "SST0704", SST["0704"](written), span);
		}
	}

	for (const entry of index.instruments) {
		if (!entry.complete) {
			continue;
		}

		if (entry.sample.form === "noise") {
			if (noiseClock(entry.sample.clock) === 0) {
				raise("severe", "SST0612", SST["0612.entry-noise"](entry.number), entry.sampleSpan);
			}

			continue;
		}

		const [tuning, fraction] = [entry.bytes[3], entry.bytes[4]];
		if (tuning.value === 0 && fraction.value === 0) {
			raise("severe", "SST0612", SST["0612.entry-tuning"](entry.number), {
				start: tuning.span.start,
				end: fraction.span.end,
				line: tuning.span.line,
			});
		}
	}

	return diagnostics;
}
