/**
 * A resumable scanner over MML source.
 *
 * A line-oriented stepper carrying a small copyable state, which is the shape
 * CodeMirror's `StreamLanguage` wants; {@link tokenize} is one wrapper over it and
 * the editor's `mmlLanguage` is the other. Two properties are load-bearing and
 * `tokentest` checks both: {@link step} never looks behind its own `at` or at
 * another line, and {@link copyState} is a real copy.
 *
 * Deliberately not routed through the compiler — its spans are offsets into
 * preprocessed text, and the editor needs offsets into what was typed. CLAUDE.md
 * has where this mirrors `parser.ts`, and the three places it cannot.
 */

import type { Span } from "@amk/core/types";
import {
	FIRST_CUSTOM_INSTRUMENT,
	FIRST_VCMD,
	HEX_LENGTHS,
	INSTRUMENT_TO_SAMPLE,
	LAST_VCMD,
	TICKS_PER_WHOLE,
	VCMD,
} from "@amk/core/hardcoded-tables";

export type TokenKind =
	| "comment"
	| "directive"
	| "channel"
	| "note"
	| "rest"
	| "tie"
	| "octave"
	| "octaveShift"
	| "defaultLength"
	| "instrument"
	| "volume"
	| "globalVolume"
	| "pan"
	| "tempo"
	| "quantize"
	| "transpose"
	| "vibrato"
	| "noise"
	| "loopStart"
	| "loopEnd"
	| "loopCall"
	| "label"
	| "remote"
	| "replacement"
	| "string"
	| "hex"
	| "hexArg"
	| "hexNote"
	| "number"
	| "hexNumber"
	| "operator"
	| "unknown";

/**
 * `TokenKind` to the `@lezer/highlight` tag that should colour it.
 *
 * Named rather than imported: `@amk/tokens` runs under plain Node in the
 * harnesses and must not depend on CodeMirror. The editor resolves these
 * against `tags` when it builds the `tokenTable`.
 */
export const TOKEN_TAGS: Readonly<Record<TokenKind, string>> = {
	comment: "comment",
	directive: "meta",
	channel: "labelName",
	note: "literal",
	rest: "literal",
	tie: "literal",
	octave: "variableName",
	octaveShift: "variableName",
	defaultLength: "variableName",
	instrument: "variableName",
	volume: "variableName",
	globalVolume: "variableName",
	pan: "variableName",
	tempo: "variableName",
	quantize: "variableName",
	transpose: "variableName",
	vibrato: "variableName",
	noise: "variableName",
	loopStart: "bracket",
	loopEnd: "bracket",
	loopCall: "operator",
	label: "bracket",
	remote: "bracket",
	replacement: "string",
	string: "string",
	hex: "keyword",
	hexArg: "integer",
	// `$DD`'s last parameter written as a note. It wears the argument colour and
	// not the note one because it is the command's third byte and plays nothing.
	hexNote: "integer",
	number: "number",
	hexNumber: "number",
	operator: "operator",
	unknown: "invalid",
};

/** Human-readable names for the VCMDs, used in hover text and the command inspector. */
export const VCMD_NAMES: Readonly<Record<number, string>> = {
	[VCMD.Instrument]: $localize`:@@command.name.set-instrument:command.name.set-instrument`,
	[VCMD.Pan]: $localize`:@@command.name.pan:command.name.pan`,
	[VCMD.PanFade]: $localize`:@@command.name.pan-fade:command.name.pan-fade`,
	[VCMD.PitchBend]: $localize`:@@command.name.pitch-bend:command.name.pitch-bend`,
	[VCMD.Vibrato]: $localize`:@@command.name.vibrato:command.name.vibrato`,
	[VCMD.VibratoOff]: $localize`:@@command.name.vibrato-off:command.name.vibrato-off`,
	[VCMD.GlobalVolume]: $localize`:@@command.name.global-volume:command.name.global-volume`,
	[VCMD.GlobalVolumeFade]: $localize`:@@command.name.global-volume-fade:command.name.global-volume-fade`,
	[VCMD.Tempo]: $localize`:@@command.name.tempo:command.name.tempo`,
	[VCMD.TempoFade]: $localize`:@@command.name.tempo-fade:command.name.tempo-fade`,
	[VCMD.GlobalTranspose]: $localize`:@@command.name.global-transpose:command.name.global-transpose`,
	[VCMD.Tremolo]: $localize`:@@command.name.tremolo:command.name.tremolo`,
	[VCMD.Subloop]: $localize`:@@command.name.subloop:command.name.subloop`,
	[VCMD.Volume]: $localize`:@@command.name.volume:command.name.volume`,
	[VCMD.VolumeFade]: $localize`:@@command.name.volume-fade:command.name.volume-fade`,
	[VCMD.CallLoop]: $localize`:@@command.name.call-loop:command.name.call-loop`,
	[VCMD.VibratoFade]: $localize`:@@command.name.vibrato-fade:command.name.vibrato-fade`,
	[VCMD.PitchEnvelopeRelease]: $localize`:@@command.name.pitch-envelope-release:command.name.pitch-envelope-release`,
	[VCMD.PitchEnvelopeAttack]: $localize`:@@command.name.pitch-envelope-attack:command.name.pitch-envelope-attack`,
	[VCMD.Adsr]: $localize`:@@command.name.adsr-gain:command.name.adsr-gain`,
	[VCMD.FineTune]: $localize`:@@command.name.fine-tune:command.name.fine-tune`,
	[VCMD.EchoVolume]: $localize`:@@command.name.echo-parameters:command.name.echo-parameters`,
	[VCMD.EchoOff]: $localize`:@@command.name.echo-off:command.name.echo-off`,
	[VCMD.EchoDelay]: $localize`:@@command.name.echo-parameters:command.name.echo-parameters`,
	[VCMD.EchoFade]: $localize`:@@command.name.echo-fade:command.name.echo-fade`,
	[VCMD.SampleLoad]: $localize`:@@command.name.sample-load:command.name.sample-load`,
	[VCMD.Toggles]: $localize`:@@command.name.misc:command.name.misc`,
	[VCMD.Fir]: $localize`:@@command.name.fir-filter:command.name.fir-filter`,
	[VCMD.DspWrite]: $localize`:@@command.name.dsp-write:command.name.dsp-write`,
	[VCMD.WriteByte]: $localize`:@@command.name.write-byte:command.name.write-byte`,
	[VCMD.Noise]: $localize`:@@command.name.noise:command.name.noise`,
	[VCMD.DataSend]: $localize`:@@command.name.data-send:command.name.data-send`,
	[VCMD.Settings]: $localize`:@@command.name.misc:command.name.misc`,
	[VCMD.Arpeggio]: $localize`:@@command.name.arpeggio:command.name.arpeggio`,
	[VCMD.RemoteCode]: $localize`:@@command.name.remote-code:command.name.remote-code`,
	[VCMD.TremoloOff]: $localize`:@@command.name.tremolo-off:command.name.tremolo-off`,
	[VCMD.PitchEnvelopeOff]: $localize`:@@command.name.pitch-envelope-off:command.name.pitch-envelope-off`,
};

/** Human names for the single-letter commands, to match {@link VCMD_NAMES}. */
export const LETTER_NAMES: Readonly<Record<string, string>> = {
	t: $localize`:@@command.name.tempo:command.name.tempo`,
	v: $localize`:@@command.name.volume:command.name.volume`,
	w: $localize`:@@command.name.global-volume:command.name.global-volume`,
	y: $localize`:@@command.name.pan:command.name.pan`,
	q: $localize`:@@command.name.quantization:command.name.quantization`,
	l: $localize`:@@command.name.default-length:command.name.default-length`,
	o: $localize`:@@command.name.octave:command.name.octave`,
	"@": $localize`:@@command.name.instrument:command.name.instrument`,
	h: $localize`:@@command.name.transpose:command.name.transpose`,
	n: $localize`:@@command.name.noise:command.name.noise`,
	p: $localize`:@@command.name.vibrato:command.name.vibrato`,
	"<": $localize`:@@command.name.octave-down:command.name.octave-down`,
	">": $localize`:@@command.name.octave-up:command.name.octave-up`,
	"[": $localize`:@@command.name.loop-start:command.name.loop-start`,
	"]": $localize`:@@command.name.loop-end:command.name.loop-end`,
	"*": $localize`:@@command.name.loop-call:command.name.loop-call`,
};

/**
 * The fade each of `t`, `v` and `w` becomes when given a second argument.
 *
 * `parser.ts:parseFadeableValue` and `parseTempo` compile the comma form to
 * `$E3` / `$E8` / `$E1`, so it is named as {@link VCMD_NAMES} names those —
 * otherwise `w30,200` and the `$E1 $1E $C8` it produces read as two different
 * commands in the inspector and the hover.
 */
const LETTER_FADE_NAMES: Readonly<Record<string, string>> = {
	t: $localize`:@@command.name.tempo-fade:command.name.tempo-fade`,
	v: $localize`:@@command.name.volume-fade:command.name.volume-fade`,
	w: $localize`:@@command.name.global-volume-fade:command.name.global-volume-fade`,
};

/**
 * Whether a second argument makes this letter a fade under the dialect it was
 * written for.
 *
 * `parseFadeableValue` (`parser.ts:1685`) and `parseTempo` (`:1782`) look for
 * the comma only at `#amk 3` and above; below it `t18,144` is `t18`, and the
 * rest is reported character by character (AMK0100). Naming it a fade anywhere
 * else would put the word on the roll, the hover and the inspector for a song
 * where no fade happens.
 */
export function isFade(letter: string, argCount: number, target: CommandTarget): boolean {
	return (
		argCount >= 2 &&
		target.program === 0 &&
		target.amkVersion >= 3 &&
		LETTER_FADE_NAMES[letter.toLowerCase()] !== undefined
	);
}

/** Which `TokenKind` a command letter introduces. */
export const LETTER_KINDS: Readonly<Record<string, TokenKind>> = {
	t: "tempo",
	v: "volume",
	w: "globalVolume",
	y: "pan",
	q: "quantize",
	l: "defaultLength",
	o: "octave",
	"@": "instrument",
	h: "transpose",
	n: "noise",
	p: "vibrato",
};

/** Letters whose argument `parser.ts` reads with `getHex` rather than `getInt`. */
export const HEX_ARG_LETTERS = new Set(["q", "n"]);

/** One `"find=value"` definition — `parser.ts:parseReplacementDirective`. */
export interface Replacement {
	find: string;
	value: string;
}

/** The replacements in scope at one point in the document. */
export interface ReplacementTable {
	readonly entries: readonly Replacement[];
	readonly byFirstChar: ReadonlyMap<string, readonly Replacement[]>;
}

/** `parser.ts:parseReplacementDirective` — a repeated `find` overwrites, as `Map.set` does. */
function withReplacement(table: ReplacementTable, find: string, value: string): ReplacementTable {
	const entries = table.entries.filter((entry) => entry.find !== find).concat({ find, value });
	const byFirstChar = new Map<string, Replacement[]>();
	for (const entry of entries) {
		const bucket = byFirstChar.get(entry.find[0]);
		if (bucket) {
			bucket.push(entry);
		} else {
			byFirstChar.set(entry.find[0], [entry]);
		}
	}

	for (const bucket of byFirstChar.values()) {
		bucket.sort((a, b) => b.find.length - a.find.length);
	}

	return { entries, byFirstChar };
}

/**
 * The longest definition matching at `at`, or `null`.
 *
 * A bare `startsWith` with no word boundary, because `parser.ts:doReplacement` has none:
 * `"e=$EF"` really does replace every `e` in the song. It looks like a bug and
 * is not one.
 */
function matchReplacement(line: string, at: number, table: ReplacementTable): Replacement | null {
	const bucket = table.byFirstChar.get(line[at]);
	if (!bucket) {
		return null;
	}

	for (const entry of bucket) {
		if (line.startsWith(entry.find, at)) {
			return entry;
		}
	}

	return null;
}

/**
 * The dialect in force where a command was written, in the parser's vocabulary
 * (`parser.ts:targetAMKVersion`/`songTargetProgram`, `applyTarget` in `parser.ts`). The scanner
 * carries the same two numbers flat in {@link ScanState}; this is the gathered,
 * per-command form the inspector dispatches on.
 */
export interface CommandTarget {
	/** 0 = AddmusicK, 1 = Addmusic 4.05 (`#am4`), 2 = AddmusicM (`#amm`). */
	readonly program: number;
	/** The `#amk` version; 0 for the legacy programs. */
	readonly amkVersion: number;
}

/** What the parser assumes before any marker (`parser.ts:targetAMKVersion`/`songTargetProgram`). */
export const DEFAULT_TARGET: CommandTarget = { program: 0, amkVersion: 4 };

/**
 * Everything the scanner must carry across a line boundary.
 *
 * Flat and small on purpose: CodeMirror copies it once per line, and anything
 * here that were a reference into the document would break that. The one
 * compound field, {@link ReplacementTable}, is safe precisely because it is
 * never mutated — sharing it is sharing a value, not aliasing the document.
 */
export interface ScanState {
	/** Arguments still expected, mirroring the parser's own `hexLeft`. */
	hexLeft: number;
	/** The `$XX` those arguments belong to; `0` when none is open. */
	currentHex: number;
	/**
	 * Second byte, tracked for `$FA` as `parser.ts:parseHexCommand` does — and, under
	 * `#am4`, for `$ED`, whose sub-byte picks the HFD form (`parser.ts:parseHFDHex`).
	 */
	currentHexSub: number;
	/**
	 * `$FB` takes its length from the byte after it (`parser.ts:parseHexCommand`), so
	 * that one byte has to be recognised as a count rather than an argument.
	 */
	awaitingArpCount: boolean;
	/**
	 * `$DD`'s last parameter may be a note rather than a byte, and none has been
	 * met yet.
	 *
	 * `parser.ts:parseHexCommand` (Music.cpp:2012-2042) settles this with a
	 * lookahead from the second argument, over spaces, newlines, `o<int>`, `<`
	 * and `>`. A resumable scanner cannot look ahead — `step` may not read
	 * another line — so the question is deferred: raised where the parser's
	 * lookahead begins, and answered by the token that arrives. `step` clears it
	 * by default, which *is* the rule: the parser's loop ends at anything it does
	 * not name, so only the arms it names put the flag back.
	 */
	ddTarget: boolean;
	/**
	 * An `o` inside that lookahead has been read and its digits have not.
	 *
	 * One-shot in {@link hexArgNext}'s mould, and consumed above the whitespace
	 * arm for the same reason: `getInt` skips no spaces (`parser.ts:getInt`), so
	 * `o5` carries the lookahead on where `o 5` and a bare `5` end it. Set only
	 * where the digits are the next character, which is what keeps it inside one
	 * line — the one piece of this that would otherwise be an approximation.
	 */
	ddTargetOctave: boolean;
	/**
	 * Inside a remote code call or reset, `(!` up to its `)`.
	 *
	 * `parseRemoteCall` reads its third argument with `getHex` (`parser.ts:2414-2416`,
	 * Music.cpp:1090-1094), so a `$E0` there is a wait of 224 ticks and not a VCMD;
	 * read as one, it would open a command that is not there and take the next real
	 * `$xx` in the song as its argument. Cleared by default in {@link ddTarget}'s
	 * mould: the call is a sign, digits, commas, a `$` byte or a length, and the
	 * `skipSpaces` between them, which crosses lines — so only those arms put it
	 * back, and a `(!1, 3` left unclosed ends at the first token that is none of them.
	 */
	remoteCall: boolean;
	/** Inside a `"…"` run, which may span lines. */
	inString: boolean;
	/** Open `[` brackets, for future bracket matching. */
	loopDepth: number;
	/** The definitions in scope here. Shared by reference; never mutated. */
	replacements: ReplacementTable;
	/**
	 * The next token is the `"` of a sample load, not a replacement directive.
	 *
	 * `parser.ts:parseOpenParen` sends a `("` straight to `parseSampleLoad`, which reads
	 * the name itself, so that quote never reaches the `"` arm of the dispatch
	 * and never defines anything. Carried as a one-shot flag set by `(` because
	 * `step` may not look behind its own `at` to find the paren.
	 */
	sampleName: boolean;
	/**
	 * The next token is a hex argument — see {@link HEX_ARG_LETTERS}.
	 *
	 * One-shot, like {@link sampleName}, but consumed *after* the replacement
	 * arm rather than before it: `getHex` opens with `doReplacement`
	 * (`parser.ts`), so `nx` with `"x=1F"` really does read `$1F`. Letting
	 * the flag survive into the expansion is what reproduces that. It is cleared
	 * by whatever token comes next whether or not that token is a hex digit,
	 * which reproduces the other half: `getHex` skips no spaces, so `n 1F` fails.
	 */
	hexArgNext: boolean;
	/**
	 * The next number may carry a leading `-`.
	 *
	 * `h` is the one letter command whose argument goes through
	 * `getIntWithNegative` (Music.cpp:2310), so `h-3` is one argument of -3.
	 * Without this the minus scans as its own unknown token and the inspector
	 * reads `h` as taking no argument at all.
	 */
	signedArgNext: boolean;
	/**
	 * The next `$` value is `#pad`'s, and is read at any length.
	 *
	 * `parsePadDefinition` uses `getHex(true)` (Music.cpp:2762), so `#pad $1FF0`
	 * is one four-digit number. {@link scanHex} otherwise stops at two digits,
	 * which would read `$DA0` as the VCMD `$DA` plus a stray `0` — opening a
	 * command that is not there and swallowing the next real one as its argument.
	 */
	padArgNext: boolean;
	/**
	 * The next bare word is a directive's argument, not music.
	 *
	 * `#option smwvtable` reaches `matchWord` through the parser's own
	 * `skipSpaces` (`parser.ts:parseOptionDirective`), which crosses line breaks — so without
	 * this the argument would scan as `s`, `m`, a global volume, a volume, two
	 * notes… Set for the directives whose argument is a bare word — `#option`,
	 * and the preprocessor's `#define`/`#undef`/`#ifdef`/`#ifndef`/`#if`
	 * (`preprocess.ts:getArgument`) — and consumed by the next non-whitespace token,
	 * word or not, so it cannot leak onto later music.
	 */
	directiveWord: boolean;
	/**
	 * `#instruments` has been seen and the block's `{` has not.
	 *
	 * Not a one-shot: the brace is usually on the following line.
	 */
	pendingInstruments: boolean;
	/**
	 * Between an `#instruments` block's braces.
	 *
	 * Load-bearing, not cosmetic. An instrument's ADSR and GAIN bytes land in
	 * `$DA`-`$FE` — `$FE $6A $B8` is the commonest setting in the stock table —
	 * so without this the block's second byte opens a VCMD and swallows the rest
	 * of the entry as its arguments.
	 */
	inInstruments: boolean;
	/**
	 * The target program in force at this point, in the parser's vocabulary
	 * (`parser.ts:songTargetProgram`): 0 = AddmusicK, 1 = Addmusic 4.05 (`#am4`),
	 * 2 = AddmusicM (`#amm`).
	 *
	 * Positional, where the compiler's is final: `preprocess.ts` resolves the
	 * markers before the parser runs, so the file's *last* effective marker
	 * governs the whole song — but a resumable scanner can only apply a marker
	 * from its line down. Well-formed songs put the marker before any music,
	 * where the two agree; the mid-file divergence is pinned in `tokentest`.
	 */
	songTargetProgram: number;
	/**
	 * The `#amk` version; 0 under `#am4`/`#amm`, and 4 before any marker, both
	 * matching the parser (`parser.ts:targetAMKVersion`, `applyTarget` in `parser.ts`).
	 */
	targetAMKVersion: number;
	/**
	 * A `#amk` directive was seen and its version number has not.
	 *
	 * One-shot in the {@link directiveWord} mould: the number is a separate
	 * token, reached through whitespace. It also survives a line break, which
	 * `preprocess.ts`'s newline-bounded argument read does not — an accepted
	 * approximation pinned in `tokentest`, since a real `#amk` with its number
	 * on the next line fails AMK0401 and compiles nothing.
	 */
	awaitingAmkVersion: boolean;
	/**
	 * The next `$xx` is the sub-byte of an `#am4` `$ED` — `parseHFDHex`
	 * (`parser.ts`, Music.cpp:1466): `$80` writes a DSP register, `$81`
	 * tunes, `$82` uploads a block, `$83` is an error, and anything else is a
	 * plain ADSR command. One-shot like {@link awaitingArpCount}, because the
	 * sub-byte picks how many arguments follow.
	 */
	awaitingHfdSub: boolean;
	/**
	 * High byte of an `$ED $82` upload's 16-bit data count, held from the third
	 * header argument until the fourth extends the run by count+1 data bytes
	 * (`parser.ts:parseHFDHex`).
	 */
	hfdCountHi: number;
}

export function startState(): ScanState {
	return {
		hexLeft: 0,
		currentHex: 0,
		currentHexSub: 0,
		awaitingArpCount: false,
		ddTarget: false,
		ddTargetOctave: false,
		remoteCall: false,
		inString: false,
		loopDepth: 0,
		replacements: { entries: [], byFirstChar: new Map() },
		sampleName: false,
		hexArgNext: false,
		signedArgNext: false,
		padArgNext: false,
		directiveWord: false,
		pendingInstruments: false,
		inInstruments: false,
		songTargetProgram: DEFAULT_TARGET.program,
		targetAMKVersion: DEFAULT_TARGET.amkVersion,
		awaitingAmkVersion: false,
		awaitingHfdSub: false,
		hfdCountHi: 0,
	};
}

export function copyState(state: ScanState): ScanState {
	return { ...state };
}

/** A token from inside an expansion, which has no source text of its own. */
export interface ExpandedToken {
	kind: TokenKind;
	text: string;
}

export interface StepResult {
	/** `null` for whitespace, which carries no highlight and is not a token. */
	kind: TokenKind | null;
	/** Offset just past the token. Always greater than the `at` passed in. */
	end: number;
	/**
	 * Present only on a `"replacement"` token: what the macro stands for.
	 *
	 * Positions are gone by design. The text came from a definition somewhere
	 * else entirely, so the caller stamps every one of these with the use site's
	 * span — the collapse `doReplacement` performs on `origins` in `parser.ts`.
	 */
	expansion?: ExpandedToken[];
}

/** Nested expansions. Small: a chain this long is already pathological. */
const MAX_EXPANSION_DEPTH = 8;
/**
 * Characters one top-level {@link step} may expand, across the whole tree.
 *
 * The backstop against branching blowup — `"g=g g"` doubles at every level, so
 * a depth cap alone bounds nothing. Budgeting total characters makes the worst
 * case per call flat, which is what a per-keystroke scan needs.
 */
const MAX_EXPANSION_CHARS = 1024;

const isSpace = (c: string): boolean => c === " " || c === "\t" || c === "\r" || c === "\v" || c === "\f";
const isDigit = (c: string): boolean => c >= "0" && c <= "9";
const isAlpha = (c: string): boolean => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
const isHexDigit = (c: string): boolean => isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
/**
 * A character a directive's bare-word argument may contain. Wider than
 * {@link isAlpha} because `#option amk109hotpatch` carries digits and a
 * preprocessor define is conventionally named `!like_this`.
 */
const isWordChar = (c: string): boolean => isAlpha(c) || isDigit(c) || c === "_" || c === "!";

/**
 * Directives whose first argument is a bare word rather than a number, a `$`
 * value or a string — `#option`'s keyword (`parser.ts:parseOptionDirective`) and the
 * preprocessor's define names (`preprocess.ts:getArgument`). They set
 * {@link ScanState.directiveWord} so the word is not scanned as music.
 */
const WORD_ARG_DIRECTIVES = new Set(["#option", "#define", "#undef", "#ifdef", "#ifndef", "#if"]);

/**
 * The three directives followed by a `{ }` block (`parser.ts:parseSpecialDirective`). Their
 * brace is consumed by the block parser and never reaches `parseTripletOpen`, so
 * `gather` has to tell it apart from a triplet's.
 */
const BLOCK_DIRECTIVES = new Set(["#spc", "#samples", "#instruments"]);

/** `tuning[30]=5,-3` past its `t`, which alone takes either case (`parser.ts:parseT`). */
const TUNING_DIRECTIVE = /^uning\[\d+\]\s*=(?:\s*[+-]?\d+\s*,)*\s*[+-]?\d+/;

/** Notes, rests and ties — the `parser.ts:scan` arm of the dispatch. */
const isNoteLetter = (c: string): boolean =>
	c === "c" || c === "d" || c === "e" || c === "f" || c === "g" || c === "a" || c === "b";

/**
 * Consumes one token from `line` starting at `at`, advancing `state`.
 *
 * Always makes progress: the fallback consumes a single character as `unknown`,
 * so no caller can spin. `at` must be less than `line.length`.
 */
export function step(line: string, at: number, state: ScanState): StepResult {
	return stepInner(line, at, state, [], { chars: MAX_EXPANSION_CHARS });
}

/**
 * @param active `find` strings currently being expanded, so a definition cannot
 *   re-enter itself. This is what stops `"zz=zz $00"` and the mutually
 *   recursive `"p1=p2"` / `"p2=p1"` dead in their tracks; the budget alone
 *   would only stop them slowly.
 * @param budget Characters left to expand, shared across the whole tree.
 */
function stepInner(
	line: string,
	at: number,
	state: ScanState,
	active: string[],
	budget: { chars: number },
): StepResult {
	const c = line[at];

	// Read-and-clear, unconditionally and first, so the flag can never outlive
	// the single token after the `(` that set it.
	const sampleName = state.sampleName;
	state.sampleName = false;

	// The same, and for a stronger reason: the parser's lookahead ends at
	// anything it does not name (`parser.ts:parseHexCommand`), so clearing by
	// default *is* the rule. Only the arms below put it back, which leaves `|`,
	// `{`, a marker, a bracket, a string, a replacement and every arm added
	// later ending the run without having to say so.
	const ddTarget = state.ddTarget;
	const ddOctave = state.ddTargetOctave;
	state.ddTarget = false;
	state.ddTargetOctave = false;

	// See `ScanState.remoteCall`: read and cleared here, put back by the arms below
	// that a remote call is made of.
	const remoteCall = state.remoteCall;
	state.remoteCall = false;

	// A string may run past the end of a line, so it is checked before anything
	// else can claim the character.
	if (state.inString) {
		return scanString(line, at, state, sampleName);
	}

	// `doReplacement` sits at the top of the dispatch loop (`parser.ts:scan`),
	// ahead of the whitespace and `"` arms alike, so a replacement may match on
	// the opening quote of a directive. A sample load is the one exception:
	// `parseSampleLoad` walks past `("` itself without expanding anything.
	if (!sampleName && state.replacements.entries.length > 0) {
		const hit = matchReplacement(line, at, state.replacements);
		if (hit && !active.includes(hit.find)) {
			const expansion: ExpandedToken[] = [];
			active.push(hit.find);
			scanExpansion(hit.value, state, expansion, active, budget);
			active.pop();
			// `find` is non-empty by construction, so this still advances.
			return { kind: "replacement", end: at + hit.find.length, expansion };
		}
	}

	if (state.signedArgNext) {
		state.signedArgNext = false;
		// `getIntWithNegative` takes a sign then digits, and no dotted tail, so
		// this is deliberately not `scanNumber`.
		if (c === "-" && isDigit(line[at + 1])) {
			let end = at + 1;
			while (end < line.length && isDigit(line[end])) {
				end++;
			}

			return { kind: "number", end };
		}
	}

	// Deliberately below the replacement arm; see `ScanState.hexArgNext`.
	if (state.hexArgNext) {
		state.hexArgNext = false;
		if (isHexDigit(c)) {
			let end = at;
			// `getHex` stops at two digits (`parser.ts`).
			while (end < line.length && end - at < 2 && isHexDigit(line[end])) {
				end++;
			}

			return { kind: "hexNumber", end };
		}
	}

	// Deliberately above the whitespace arm; see `ScanState.ddTargetOctave`. Not
	// `scanNumber` either, in the `signedArgNext` arm's mould: `getInt` reads
	// digits and stops, where a dotted tail ends the parser's lookahead.
	if (ddOctave && isDigit(c)) {
		let end = at;
		while (end < line.length && isDigit(line[end])) {
			end++;
		}

		state.ddTarget = ddTarget;
		return { kind: "number", end };
	}

	if (isSpace(c)) {
		let end = at + 1;
		while (end < line.length && isSpace(line[end])) {
			end++;
		}

		// `skipSpaces` opens each pass of the lookahead (`parser.ts:parseHexCommand`),
		// and it crosses newlines — which is the whole reason the flag is deferred.
		state.ddTarget = ddTarget;
		state.remoteCall = remoteCall;
		return { kind: null, end };
	}

	// Below the whitespace arm on purpose: the argument is separated from its
	// directive by spaces — or a line break, since the parser reaches it through
	// its newline-crossing `skipSpaces` — and none of that may consume the flag.
	// Any other token does, word or not, so it never leaks onto later music.
	if (state.directiveWord) {
		state.directiveWord = false;
		if (isWordChar(c)) {
			let end = at;
			while (end < line.length && isWordChar(line[end])) {
				end++;
			}

			return { kind: "directive", end };
		}
	}

	// `#amk`'s version argument — preprocess.ts:preprocess — read here because it
	// is a separate token. Guarded the way preprocess guards it: once `#am4` or
	// `#amm` has been seen (`version < 0` there, a non-zero program here), a
	// later `#amk` is ignored. `#amk=1` (preprocess.ts:preprocess) arrives as the
	// number token `=1`, which `scanNumber` already reads. Falls through so the
	// token still scans as the plain number it is.
	if (state.awaitingAmkVersion) {
		state.awaitingAmkVersion = false;
		if (isDigit(c) || (c === "=" && isDigit(line[at + 1]))) {
			let digit = c === "=" ? at + 1 : at;
			let version = 0;
			while (digit < line.length && isDigit(line[digit])) {
				version = version * 10 + (line.charCodeAt(digit) - 0x30);
				digit++;
			}

			if (state.songTargetProgram === 0) {
				state.targetAMKVersion = version;
			}
		}
	}

	// Music.cpp:433 — under `#am4`, an unfinished `$E6` met by anything that is
	// not a hex byte is not unfinished at all: it is a one-byte Tremolo Off, and
	// AddmusicK rewrites the emitted byte to `$FD` and clears `hexLeft`. Left
	// standing, the count makes the next real command scan as `$E6`'s argument
	// and vanish from the gathered list.
	if (state.hexLeft !== 0 && state.currentHex === VCMD.Subloop && state.songTargetProgram === 1 && c !== "$") {
		state.hexLeft = 0;
		state.currentHex = 0;
	}

	// `parser.ts:scan` reports a stray character inside an unfinished hex command
	// and then dispatches it anyway — `hexLeft` is left standing rather than the
	// character being skipped. That is deliberately not special-cased here: the
	// compiler already raises AMK0155, and letting the character take its normal
	// arm is what lets `|` clear a half-written run (`parser.ts:scan`), and what
	// colours the note in `$F5 $7F c4` as a note.

	switch (c) {
		case ";": {
			// `preprocess.ts` strips these before the parser sees them, so the
			// parser only ever meets AddmusicM comments — but they are comments in
			// the source either way, and the source is what is being scanned.
			//
			// Transparent to a `$DD` lookahead for that same reason: what the
			// parser reads there is text a comment has already been taken out of.
			state.ddTarget = ddTarget;
			state.remoteCall = remoteCall;
			return { kind: "comment", end: line.length };
		}

		case "$":
			// `scanHex` reads the flag back to keep the byte an argument.
			state.remoteCall = remoteCall;
			return scanHex(line, at, state);

		case '"':
			return scanString(line, at, state, sampleName);

		case "#":
			return scanHash(line, at, state);

		case "|":
			// `parser.ts:scan` — a bar line abandons any half-written hex command.
			state.hexLeft = 0;
			state.currentHex = 0;
			state.awaitingArpCount = false;
			state.awaitingHfdSub = false;
			return { kind: "operator", end: at + 1 };

		case "[":
			state.loopDepth++;
			return { kind: "loopStart", end: at + 1 };

		case "]":
			if (state.loopDepth > 0) {
				state.loopDepth--;
			}

			return { kind: "loopEnd", end: at + 1 };

		case "*":
			return { kind: "loopCall", end: at + 1 };

		// `(` opens either a label loop or a sample load (`parser.ts:parseOpenParen`). Both
		// are left to tokenise from their parts, so `("kick.brr", $02)` colours
		// its name as a string and its tuning as a number without this having to
		// know which form it is looking at.
		case "(":
			// The one thing the two forms must be told apart for: `parser.ts:parseOpenParen`
			// tests exactly this character, and a sample name is not a definition.
			state.sampleName = line[at + 1] === '"';
			// `(@5, $02)` loads instrument 5's *sample* (`parser.ts:parseSampleLoad`); the `@`
			// is part of that command and not an instrument change, so it is taken
			// here rather than left to open one.
			if (line[at + 1] === "@") {
				return { kind: "label", end: at + 2 };
			}

			// `parser.ts:parseLabelLoop` tests the character after the `(` for `!`
			// with nothing skipped (Music.cpp:1007).
			state.remoteCall = line[at + 1] === "!";
			return { kind: "label", end: at + 1 };

		// `parser.ts:parseInstrument` — a second `@` is the "direct" form, which forces the
		// `$DA` that `@19`-`@29` would otherwise not emit. One token, so `gather`
		// can tell the two apart from the text alone.
		case "@":
			return { kind: "instrument", end: line[at + 1] === "@" ? at + 2 : at + 1 };

		case ")":
			return { kind: "label", end: at + 1 };

		case "<":
		case ">":
			// One of the three things `$DD`'s lookahead steps over
			// (`parser.ts:parseHexCommand`); it emits no byte, so the target note
			// still follows the command's own bytes.
			state.ddTarget = ddTarget;
			return { kind: "octaveShift", end: at + 1 };

		case "^":
			return { kind: "tie", end: at + 1 };

		case "{":
			// `parser.ts:parseInstrumentDefinitions` — the brace after `#instruments` opens the block.
			// Any half-written hex run is abandoned rather than carried into it,
			// so a stray `$EF` above cannot eat the first entry's bytes.
			if (state.pendingInstruments) {
				state.pendingInstruments = false;
				state.inInstruments = true;
				state.hexLeft = 0;
				state.currentHex = 0;
				state.awaitingArpCount = false;
				state.awaitingHfdSub = false;
			}

			return { kind: "operator", end: at + 1 };

		case "}":
			// `parseInstrumentDefinitions` accepts no nesting (`Music.cpp:2570`), so
			// the first `}` closes the block.
			state.inInstruments = false;
			return { kind: "operator", end: at + 1 };

		case ",":
			state.remoteCall = remoteCall;
			return { kind: "operator", end: at + 1 };

		case "?":
		case "/":
		case "&":
			return { kind: "operator", end: at + 1 };

		default:
			break;
	}

	// `=48` is an exact tick count attached to the note before it, and dots
	// extend a duration, so both belong to the number rather than floating free.
	if (isDigit(c) || (c === "=" && isDigit(line[at + 1]))) {
		state.remoteCall = remoteCall;
		return scanNumber(line, at);
	}

	const lower = c.toLowerCase();

	// `parser.ts:parseTuningDirective` — one token, or its `n`, `g` and brackets would read as noise,
	// a note and a loop.
	if (lower === "t") {
		const tuning = TUNING_DIRECTIVE.exec(line.slice(at + 1));
		if (tuning) {
			return { kind: "directive", end: at + 1 + tuning[0].length };
		}
	}

	if (lower === "r") {
		return { kind: "rest", end: scanNoteBody(line, at + 1) };
	}

	if (isNoteLetter(lower)) {
		if (ddTarget) {
			// `parser.ts:parseHexCommand` (Music.cpp:2029-2036) — the note is
			// `$DD`'s last parameter, so the run ends here and no argument byte
			// follows. `hexLeft` alone, because that is what the parser sets; a
			// pending `q` here is AMK0161, which is the compiler's to raise.
			state.hexLeft = 0;
			return { kind: "hexNote", end: scanNoteBody(line, at + 1) };
		}

		return { kind: "note", end: scanNoteBody(line, at + 1) };
	}

	const kind = LETTER_KINDS[lower] ?? LETTER_KINDS[c];
	if (kind) {
		if (HEX_ARG_LETTERS.has(lower)) {
			state.hexArgNext = true;
		}

		if (lower === "h") {
			state.signedArgNext = true;
		}

		// `parser.ts:parseHexCommand` tests the raw character, where `isNoteLetter`
		// takes either case — so `o5 C` carries the lookahead on and `O5 c` ends it.
		if (ddTarget && c === "o") {
			state.ddTarget = true;
			// Only where the digits are the very next character, because `getInt`
			// skips no spaces (`parser.ts:getInt`): with anything else after the
			// `o` it reads nothing, and the loop's own `skipSpaces` decides what
			// happens next. Which is what keeps the one-shot inside one line, and
			// so keeps `o` at the end of a line from claiming the digits below it.
			state.ddTargetOctave = isDigit(line[at + 1]);
		}

		return { kind, end: at + 1 };
	}

	// The call's `!`, a type's `-` (`getIntWithNegative`), and a wait's dots with no
	// digits in front of them (`getNoteLengthModifier` on the standing `l`).
	if (c === "!" || c === "-" || c === ".") {
		state.remoteCall = remoteCall;
	}

	return { kind: "unknown", end: at + 1 };
}

/** A note's accidental, if it has one — `parser.ts:getPitch`. */
function scanNoteBody(line: string, at: number): number {
	return line[at] === "+" || line[at] === "-" ? at + 1 : at;
}

function scanNumber(line: string, at: number): StepResult {
	let end = at;
	if (line[end] === "=") {
		end++;
	}

	while (end < line.length && isDigit(line[end])) {
		end++;
	}

	// Dotted durations. `..` is legal and doubles down, so the run is greedy.
	while (end < line.length && line[end] === ".") {
		end++;
	}

	return { kind: "number", end };
}

/** `#amk 4` and friends versus a `#0` channel directive — `parser.ts:parseHash`. */
function scanHash(line: string, at: number, state: ScanState): StepResult {
	let end = at + 1;
	if (isAlpha(line[end])) {
		// Alphanumeric after the first letter, so `#am4` is one directive — as
		// `preprocess.ts:getArgument` reads it, one word up to whitespace. The first
		// character stays alphabetic so `#0`-`#7` remain channels.
		while (end < line.length && (isAlpha(line[end]) || isDigit(line[end]))) {
			end++;
		}

		const name = line.slice(at, end).toLowerCase();
		// `parser.ts:matchWord` matches this case-insensitively. Every other directive
		// clears the flag, so an `#instruments` with no block cannot arm the next
		// unrelated `{`.
		state.pendingInstruments = name === "#instruments";
		// See {@link ScanState.directiveWord}. The set is every directive whose
		// argument is a bare word rather than a number, a `$` value or a string.
		state.directiveWord = WORD_ARG_DIRECTIVES.has(name);

		// The target markers — preprocess.ts:preprocess. `#am4`/`#amm` are
		// unguarded there, so a later one always wins, even over an earlier
		// `#amk`; `#amk`'s own guard sits where its version number is read.
		if (name === "#am4") {
			state.songTargetProgram = 1;
			state.targetAMKVersion = 0;
		} else if (name === "#amm") {
			state.songTargetProgram = 2;
			state.targetAMKVersion = 0;
		}

		// Assigned rather than or-ed, like the flags above: any other directive
		// disarms it. Note `#amk4` without a space is one (unknown) directive —
		// preprocess reads the word whole — and must not arm this.
		state.awaitingAmkVersion = name === "#amk";
		state.padArgNext = name === "#pad";
		return { kind: "directive", end };
	}

	while (end < line.length && isDigit(line[end])) {
		end++;
	}

	return { kind: "channel", end };
}

/**
 * A quoted run, which is either a replacement directive or a sample name.
 *
 * `\"` escapes a quote inside the body, as `getQuotedString` allows
 * (`parser.ts`). An unterminated string stays open into the next line,
 * which is why `inString` is part of the state.
 *
 * A directive that both opens and closes here defines a replacement. "Both
 * here" is the same thing as "on one line", since one `step` call never crosses
 * a line break — which is why that restriction costs no extra state.
 */
function scanString(line: string, at: number, state: ScanState, sampleName: boolean): StepResult {
	const opened = !state.inString;
	let end = at;
	if (opened) {
		end++; // the opening quote
		state.inString = true;
	}

	while (end < line.length) {
		if (line[end] === "\\" && end + 1 < line.length) {
			end += 2;
			continue;
		}

		if (line[end] === '"') {
			state.inString = false;
			if (opened && !sampleName) {
				define(line.slice(at + 1, end), state);
			}

			return { kind: "string", end: end + 1 };
		}

		end++;
	}

	return { kind: "string", end: line.length };
}

/**
 * `parser.ts:parseReplacementDirective`.
 *
 * Split on the *first* `=`, right-trim the name, left-trim the value. A body
 * with no `=` or an empty name is an error there (AMK0021 / AMK0022) and simply
 * defines nothing here — the compiler is where diagnostics belong.
 */
function define(body: string, state: ScanState): void {
	// `getQuotedString` (`parser.ts`) resolves the one escape the
	// format has before the body is ever split, so `"foo=\"bar\""` defines a
	// value containing quotes rather than one containing backslashes.
	const unescaped = body.replace(/\\"/g, '"');
	const eq = unescaped.indexOf("=");
	if (eq === -1) {
		return;
	}

	const find = unescaped.slice(0, eq).replace(/\s+$/, "");
	if (find.length === 0) {
		return;
	}

	const value = unescaped.slice(eq + 1).replace(/^\s+/, "");
	state.replacements = withReplacement(state.replacements, find, value);
}

/**
 * Scans the text a replacement stands for, appending what it finds to `out`.
 *
 * The same stepper, over a string that is not in the document — which is how
 * the state effects land where they matter. `echo1` expanding to `$EF` leaves
 * `currentHex` and `hexLeft` set, so the `$2b $2d $2d` written after it in the
 * *real* source scan as that command's arguments. That is the whole point.
 */
function scanExpansion(
	text: string,
	state: ScanState,
	out: ExpandedToken[],
	active: string[],
	budget: { chars: number },
): void {
	if (active.length > MAX_EXPANSION_DEPTH) {
		return;
	}

	budget.chars -= text.length;
	if (budget.chars < 0) {
		return;
	}

	let at = 0;
	while (at < text.length) {
		const { kind, end, expansion } = stepInner(text, at, state, active, budget);
		const next = end > at ? end : at + 1;
		if (expansion) {
			// `push(...expansion)` would put the whole array on the argument stack,
			// and this runs on user-supplied text — the same care `parser.ts:doReplacement`
			// takes with `concat` over `splice`.
			for (const token of expansion) {
				out.push(token);
			}
		} else if (kind) {
			out.push({ kind, text: text.slice(at, next) });
		}

		at = next;
	}
}

/**
 * One `$XX` token, and the argument bookkeeping that goes with it.
 *
 * Mirrors `parseHexCommand` (`parser.ts`): the first `$XX` of a run is the
 * command and sets how many arguments follow, and each one after that counts
 * down. A byte outside `$DA-$FE` opens nothing — that is what keeps the `$02`
 * inside `("kick.brr", $02)` from being mistaken for a command.
 */
function scanHex(line: string, at: number, state: ScanState): StepResult {
	// `#pad`'s argument has no two-digit cap and is never a command byte. See
	// {@link ScanState.padArgNext}.
	if (state.padArgNext) {
		state.padArgNext = false;
		let padEnd = at + 1;
		while (padEnd < line.length && isHexDigit(line[padEnd])) {
			padEnd++;
		}

		return { kind: padEnd === at + 1 ? "unknown" : "hexArg", end: padEnd };
	}

	let end = at + 1;
	let digits = 0;
	let value = 0;
	while (end < line.length && digits < 2 && isHexDigit(line[end])) {
		value = value * 16 + parseInt(line[end], 16);
		digits++;
		end++;
	}

	// A bare `$` with nothing behind it: half-typed, not yet meaningful.
	if (digits === 0) {
		return { kind: "unknown", end };
	}

	// Inside `#instruments` every `$xx` is one of an entry's five bytes, whatever
	// it happens to equal. `parseInstrumentDefinitions` reads them positionally
	// (`Music.cpp:2638-2645`) and never consults the VCMD table.
	if (state.inInstruments) {
		return { kind: "hexArg", end };
	}

	// A remote call's wait, whatever it equals. See {@link ScanState.remoteCall}.
	if (state.remoteCall) {
		return { kind: "hexArg", end };
	}

	if (state.awaitingArpCount) {
		// `parser.ts:parseHexCommand` — `$FB`'s length byte. A high bit means the two-byte
		// form; otherwise the count is the number of note bytes that follow.
		state.awaitingArpCount = false;
		state.hexLeft = value >= 0x80 ? 2 : value + 1;
		return { kind: "hexArg", end };
	}

	if (state.awaitingHfdSub) {
		// `parseHFDHex` (`parser.ts`, Music.cpp:1466) — the byte after an
		// `#am4` `$ED` picks the form, and with it how many arguments follow.
		state.awaitingHfdSub = false;
		state.currentHexSub = value;
		if (value === 0x80) {
			state.hexLeft = 2; // DSP register and value (parser.ts:parseHFDHex)
		} else if (value === 0x81) {
			state.hexLeft = 1; // semitone tune (parser.ts:parseHFDHex)
		} else if (value === 0x82) {
			state.hexLeft = 4; // address and count; the data follows (parser.ts:parseHFDHex)
		} else if (value === 0x83) {
			state.hexLeft = 0; // AMK0163 — nothing follows (parser.ts:parseHFDHex)
		} else {
			state.hexLeft = 1; // plain ADSR, the sub being its first argument
		}

		return { kind: "hexArg", end };
	}

	if (state.hexLeft === 0) {
		if (value < FIRST_VCMD || value > LAST_VCMD) {
			// Not a command byte. Left as a plain hex literal so the argument of a
			// sample load reads as one.
			return { kind: "hexArg", end };
		}

		state.currentHex = value;
		state.currentHexSub = 0;
		if (value === VCMD.Adsr && state.songTargetProgram === 1) {
			// `parser.ts:parseHexCommand` — #am4 sends $ED to the HFD translator; the next
			// byte picks the form, exactly as `$FB`'s count picks its length.
			state.awaitingHfdSub = true;
			state.hexLeft = 0;
		} else if (value === VCMD.Arpeggio) {
			state.awaitingArpCount = true;
			state.hexLeft = 0;
		} else if (value === VCMD.RemoteCode && state.targetAMKVersion === 1) {
			// `parser.ts:parseHexCommand` — #amk 1's $FC is remote gain: two arguments.
			state.hexLeft = 2;
		} else {
			// #am4's $E5 needs no fork here — the parser's explicit 3
			// (parser.ts:parseHexCommand) equals the table's; its overload is decided on the
			// first argument, below.
			state.hexLeft = HEX_LENGTHS[value - FIRST_VCMD] - 1;
		}

		return { kind: "hex", end };
	}

	state.hexLeft -= 1;
	if (state.hexLeft === 1 && state.currentHex === VCMD.Settings) {
		state.currentHexSub = value;
	}

	// `parser.ts:parseHexCommand` — `$FA $FE` takes a further byte when the high bit is set.
	if (state.hexLeft === 0 && state.currentHex === VCMD.Settings && state.currentHexSub === 0xfe && value >= 0x80) {
		state.hexLeft++;
	}

	// `parser.ts:parseHexCommand` (Music.cpp:1820) — under #am4 a high bit on $E5's
	// first argument means "load sample": one fewer argument follows.
	if (state.hexLeft === 2 && state.currentHex === VCMD.Tremolo && state.songTargetProgram === 1 && value >= 0x80) {
		state.hexLeft -= 1;
	}

	// `parser.ts:parseHFDHex` — `$ED $82`'s third and fourth arguments are a
	// big-endian data count, and count+1 data bytes follow the four header
	// arguments (the do-while at parser.ts:parseHFDHex runs count+1 times). The sub is
	// cleared once the count is folded in, so data bytes cannot re-trigger it.
	if (state.currentHex === VCMD.Adsr && state.currentHexSub === 0x82) {
		if (state.hexLeft === 1) {
			state.hfdCountHi = value;
		} else if (state.hexLeft === 0) {
			state.hexLeft = ((state.hfdCountHi << 8) | value) + 1;
			state.currentHexSub = 0;
		}
	}

	// `parser.ts:parseHexCommand` (Music.cpp:2012-2042) — with one argument still
	// outstanding, `$DD`'s may be a note. The parser reads ahead from here, across
	// newlines; `step` may not, so the answer is left to the tokens that follow.
	if (state.hexLeft === 1 && state.currentHex === VCMD.PitchBend) {
		state.ddTarget = true;
	}

	return { kind: "hexArg", end };
}

// ===========================================================================
// Whole-document wrapper
// ===========================================================================

export interface Token {
	kind: TokenKind;
	start: number;
	end: number;
	line: number;
}

/**
 * One length segment of a note or rest — the initial one, then one more per
 * `^` tie. Mirrors `accumulateTiedLength` (`parser.ts`), which plays
 * every segment as part of one continuous note rather than a fresh one.
 */
export interface NoteLengthSegment {
	/** Resolved ticks this segment contributes, its own dots already folded in. */
	ticks: number;
	/**
	 * Dots that lengthened this segment. Written after its digits, but counted
	 * as the parser counts them, so Addmusic 4.05's two-dot ceiling
	 * (`Music.cpp:2960`) shows here as well as in {@link ticks}.
	 */
	dots: number;
	/**
	 * No digits were written for this segment, so {@link ticks} came from
	 * whatever length was already in effect — the song's last `l`, or
	 * AddmusicK's own default before any (`parser.ts:defaultNoteLength`).
	 */
	implicit: boolean;
	/** `true` for `=NN` — an exact tick count rather than a whole-note denominator (`parser.ts:getNoteLength`). */
	exact: boolean;
	/**
	 * This segment was written inside a `{ }` triplet, so {@link ticks} is its
	 * written length scaled by two thirds (`parser.ts:getNoteLengthModifier`) — the number the
	 * driver plays, not the one on the page.
	 */
	triplet: boolean;
	/** The denominator or exact count as written, digits only — `""` when {@link implicit}. */
	written: string;
	/**
	 * The `n` of `1/n` this segment's *plain* length — before its dots and any
	 * `{ }` — is named by: its own digits where they are in range, and the
	 * standing `l`'s where it wrote none or wrote one the parser then ignored
	 * (`parser.ts:getNoteLength` falls back to the default at `n < 1 || n > 192`).
	 *
	 * So writing this many digits at {@link digits} reproduces {@link ticks}
	 * exactly, dots and triplet included, which is what the inspector's Length
	 * slider needs of it. `null` where no denominator does: an `=NN` segment,
	 * and an implicit one under a standing length a denominator cannot reach —
	 * a dotted `l8.` is 36 ticks and nothing is written `1/n` for that.
	 */
	denominator: number | null;
	/**
	 * Where this segment's digits are, or the empty span they would go in.
	 *
	 * The digits alone: the number token is `[=]digits[dots]` (`scanNumber`) and
	 * the dots are the segment's own, which compose rather than add
	 * (`Music.cpp:2950`), so a write that reached over them would change the
	 * length while looking as though it kept it. Empty for an implicit segment,
	 * at the end of the token that opened it — the note letter, or the `^` — so
	 * digits inserted there land in front of whatever dots follow.
	 */
	digits: Span;
	/** The macro a token of this segment came through, when one did. */
	replacement?: string;
}

/** A command with its arguments gathered: `$F5 $7F …`, or `t144`. */
export interface Command {
	/** `"hex"` for a `$XX` run, otherwise the letter — `"t"`, `"@"`, `"v"`. */
	kind: string;
	/** The VCMD byte, for hex commands only. */
	vcmd?: number;
	/** `VCMD_NAMES[vcmd]`, or the letter's name. */
	name: string;
	/** The whole run, including its arguments. */
	span: Span;
	/**
	 * The command byte or letter alone — `$F5` out of a `$F5 $7F …` run, `@@`
	 * out of `@@19`.
	 *
	 * {@link span}`.start` already equals this one's start; the *end* is what is
	 * new, and it is what lets an editor append an argument a half-written
	 * command is missing rather than only overwrite the ones that are there.
	 */
	head: Span;
	/**
	 * The replacement the command *byte* came through, if any.
	 *
	 * Separate from {@link replacement} because the two permit different edits:
	 * `"ech=$EF"` used as `ech $80 $10 $10` sets this and leaves every argument
	 * literal, so the arguments can still be rewritten in place even though the
	 * command byte cannot.
	 */
	headReplacement?: string;
	args: {
		value: number;
		span: Span;
		/**
		 * The replacement this argument came through, if any.
		 *
		 * The interlock `@amk/tokens`'s `edits.ts` tests. Every token from one expansion
		 * is stamped with the use site's span, so two arguments out of one macro
		 * share a single span and writing over either would clobber the other —
		 * which is why provenance per part is the right primitive here rather
		 * than a span-overlap check.
		 */
		replacement?: string;
	}[];
	/** Every argument the command expects is present. */
	complete: boolean;
	/**
	 * `$DD`'s last parameter written as a note instead of a byte — the only place
	 * AddmusicK takes one (`parser.ts:parseHexCommand`, Music.cpp:2012-2042).
	 *
	 * The byte is **not** here and cannot be. `parseNote` resolves the letter
	 * through `getPitch`, `h`, the instrument's tuning and the `@21`-`@29` remap
	 * before appending it (`parser.ts:parseNote`), and none of those is something
	 * a scanner can see. A reader that needs the byte must say so rather than
	 * guess one.
	 *
	 * The note raises its own note {@link Command} as well, because it really is
	 * a note to `commands/in-force.ts` — it folds and clears the drum remap like
	 * any other pitched letter, which is what `parseNote` does before it returns.
	 */
	noteTarget?: { span: Span; text: string; replacement?: string };
	/**
	 * The replacement this was written as, when any part of it came through one.
	 *
	 * A label, and the coarse half of a safety interlock: the parts that came
	 * from the macro collapse onto the use site, so {@link span} covers the name
	 * the author typed rather than the bytes. Anything that rewrites the *whole*
	 * run must refuse when this is set, or it would inline the macro and, if the
	 * expansion carried anything past the command, delete that too. Rewriting
	 * one argument asks the narrower question — see {@link headReplacement}.
	 */
	replacement?: string;
	/**
	 * The channel the compiler is writing when it reads this: the `#0`-`#7` it
	 * was written under, or, above the first marker, the starting channel — the
	 * lowest-numbered `#N` anywhere in the song, 0 when there is none
	 * (`parser.ts:detectStartingChannel`, Music.cpp:385-400). A `$F1` or a `q`
	 * written above `#0` is on channel 0's track, ahead of everything `#0` writes.
	 *
	 * Source order within one channel is execution order, which is what lets a
	 * reader say "this command runs after that one". Across channels it is not:
	 * the driver interleaves them by time, so nothing here should compare two
	 * commands from different channels and call one later.
	 */
	channel: number;
	/**
	 * Inside a `(!n)[ … ]` body, brackets included. The body compiles to the loop
	 * block and runs only where a `$FC` fires it, so it is not {@link channel}'s
	 * own music however the starting-channel rule above reads it.
	 */
	inRemoteDefinition?: boolean;
	/**
	 * Written as `@@n`, the "direct" form (`parser.ts:parseInstrument`).
	 *
	 * Worth carrying because it changes what the command *means*, not just how it
	 * looks: `@19` emits nothing at all, while `@@19` emits `$DA` — and, through
	 * the unconditional remap at `parser.ts:parseInstrument`, means custom instrument 30.
	 */
	direct?: boolean;
	/**
	 * The dialect in force where this was written. Positional — the marker's
	 * line down — where the compiler applies the file's final marker throughout;
	 * the divergence is pinned in `tokentest`. The inspector dispatches on this
	 * rather than re-deriving the marker rules.
	 */
	target: CommandTarget;
	/**
	 * For a note or rest, and nothing else: every length segment in
	 * source order. `undefined` for every other command.
	 *
	 * Repeated bare `r`s are not folded together the way `accumulateTiedLength`
	 * does for rests (`parser.ts`) — only explicit `^` ties are, a
	 * deliberate, narrower approximation.
	 */
	noteLength?: NoteLengthSegment[];
}

/** Where a custom instrument's sample byte came from. */
export type InstrumentSample =
	/** `"kick.brr"` — an index into this song's own sample list. */
	| { form: "file"; name: string }
	/** `@n` with `n < 30`: that stock instrument's sample. `parser.ts:readInstrumentSample`. */
	| { form: "copy"; instrument: number; srcn: number }
	/** `nXX`: noise at that clock, flagged by the sample byte's high bit. */
	| { form: "noise"; clock: number; byte: number };

/** One entry of an `#instruments` block. */
export interface InstrumentDefinition {
	/** What `@n` addresses it as. The first entry in the file is `@30`. */
	number: number;
	/** Always one of the three forms; an entry that opens as none is not one. */
	sample: InstrumentSample;
	/**
	 * Where the sample form was written — the whole of `"kick.brr"`, `@1` or
	 * `n1F`, so an editor can swap one form for another.
	 */
	sampleSpan: Span;
	/**
	 * ADSR1, ADSR2, GAIN, tuning, subtuning. Short while half-written.
	 *
	 * Each byte carries its own span rather than the entry holding a parallel
	 * array of them: a malformed entry is recorded rather than abandoned
	 * (see below), and two arrays that may each stop early would drift the first
	 * time one of those paths was touched.
	 */
	bytes: { value: number; span: Span; replacement?: string }[];
	/** A sample form and all five bytes are present. */
	complete: boolean;
	span: Span;
}

/**
 * A `^` no note opened, such as one written after a command. `parseNote` reads it as a `$C6` note
 * of its own, which keys nothing on, so it is not a {@link Command}.
 */
export interface TieRun {
	span: Span;
	channel: number;
	inRemoteDefinition?: boolean;
	segments: NoteLengthSegment[];
}

export interface TokenIndex {
	tokens: Token[];
	commands: Command[];
	/** Every {@link TieRun}, in source order. */
	ties: TieRun[];
	/**
	 * Every `#instruments` entry in the document, in `@30`-upward order.
	 *
	 * Here rather than in `ScanState` on purpose. Numbering runs `30 + k` across
	 * *all* the blocks in a file, so a counter carried in the scan state would
	 * encode "how many entries appear above this line" — precisely the hidden
	 * dependency on having seen the top of the file that the resumable contract
	 * forbids and that `tokentest` exists to catch. Built in a second pass over
	 * the gathered stream instead, where {@link Command} already lives.
	 *
	 * Known divergence: this pass does not evaluate `#if`, so a block inside an
	 * untaken branch is counted here where `preprocess.ts` would drop it.
	 */
	instruments: InstrumentDefinition[];
	/**
	 * Where the dialect changed, in source order. Empty when the song never moves
	 * off {@link DEFAULT_TARGET}.
	 *
	 * Read two ways, for two different questions. `gather` walks them in order to
	 * stamp each command with the marker standing where it was written, which is
	 * the reading `scanHex`'s byte counting requires. `dialect.ts:songTarget`
	 * takes the last of them, which is the dialect the file compiles as.
	 */
	targets: TargetTransition[];
}

/**
 * What {@link gather} reads: a token stream in which an expansion has been
 * spliced in, in place of the `replacement` token that produced it.
 */
interface GatherToken extends Token {
	/** Literal text, for a token with no source of its own. */
	text?: string;
	/** The macro it came through. */
	replacement?: string;
}

/** A point in the document where the dialect changed. See {@link tokenize}. */
export interface TargetTransition {
	at: number;
	target: CommandTarget;
}

/** Kinds that introduce a letter command and can therefore take arguments. */
const LETTER_COMMAND_KINDS = new Set<TokenKind>([
	"tempo",
	"volume",
	"globalVolume",
	"pan",
	"quantize",
	"defaultLength",
	"octave",
	"instrument",
	"transpose",
	"noise",
	"vibrato",
	"note",
	"rest",
	"loopStart",
	"loopEnd",
	"loopCall",
]);

/**
 * Scans a whole document.
 *
 * Line by line with the state carried across, which is exactly what CodeMirror
 * will do — so this and the editor cannot drift apart, and `tokentest` asserts
 * the two agree.
 */
export function tokenize(text: string): TokenIndex {
	const tokens: Token[] = [];
	// Built only once a replacement actually expands, so a song without any —
	// which is most of them — pays nothing for this at all.
	let stream: GatherToken[] | null = null;
	const state = startState();

	// Where the dialect changed, recorded off the very ScanState the stepper
	// mutates — so `gather` replays the same positional model the highlighter
	// colours by, and the marker precedence rules live in one place (`scanHash`
	// and the `#amk` one-shot) rather than being re-derived here.
	const transitions: TargetTransition[] = [];
	let program = DEFAULT_TARGET.program;
	let amkVersion = DEFAULT_TARGET.amkVersion;

	let offset = 0;
	let lineNumber = 1;
	while (offset <= text.length) {
		let lineEnd = text.indexOf("\n", offset);
		if (lineEnd === -1) {
			lineEnd = text.length;
		}

		const line = text.slice(offset, lineEnd);

		let at = 0;
		while (at < line.length) {
			const { kind, end, expansion } = step(line, at, state);
			// `step` is contractually required to advance; this is the belt to that
			// brace, so a bug there cannot hang the editor.
			const next = end > at ? end : at + 1;

			if (state.songTargetProgram !== program || state.targetAMKVersion !== amkVersion) {
				program = state.songTargetProgram;
				amkVersion = state.targetAMKVersion;
				transitions.push({ at: offset + at, target: { program, amkVersion } });
			}

			if (kind) {
				const token: Token = { kind, start: offset + at, end: offset + next, line: lineNumber };
				if (expansion) {
					stream ??= tokens.slice();
					const from = line.slice(at, next);
					for (const expanded of expansion) {
						stream.push({ ...token, kind: expanded.kind, text: expanded.text, replacement: from });
					}
				} else {
					stream?.push(token);
				}

				tokens.push(token);
			}

			at = next;
		}

		if (lineEnd === text.length) {
			break;
		}

		offset = lineEnd + 1;
		lineNumber++;
	}

	const stream_ = stream ?? tokens;
	const { commands, ties } = gather(stream_, text, transitions);
	return {
		tokens,
		commands,
		ties,
		instruments: gatherInstruments(stream_, text),
		targets: transitions,
	};
}

/**
 * The `#instruments` entries, read off the gathered stream.
 *
 * Mirrors `parseInstrumentDefinitions` (`parser.ts`, `Music.cpp:2551`): a
 * sample in one of three forms, then exactly five `$xx` bytes, repeated until
 * the closing brace. Anything malformed is recorded as an incomplete entry
 * rather than abandoning the block, because this runs on half-typed source by
 * design — the panel has to say something useful mid-keystroke.
 */
function gatherInstruments(tokens: GatherToken[], text: string): InstrumentDefinition[] {
	const out: InstrumentDefinition[] = [];
	const textOf = (token: GatherToken): string => token.text ?? text.slice(token.start, token.end);
	let number = FIRST_CUSTOM_INSTRUMENT;

	for (let i = 0; i < tokens.length; i++) {
		if (tokens[i].kind !== "directive") {
			continue;
		}

		if (textOf(tokens[i]).toLowerCase() !== "#instruments") {
			continue;
		}

		let j = i + 1;
		while (j < tokens.length && tokens[j].kind === "comment") {
			j++;
		}

		if (j >= tokens.length || textOf(tokens[j]) !== "{") {
			i = j - 1;
			continue;
		}

		j++;

		while (j < tokens.length && textOf(tokens[j]) !== "}") {
			const start = tokens[j];
			if (start.kind === "comment") {
				j++;
				continue;
			}

			let sample: InstrumentSample;
			let last = start;
			if (start.kind === "string") {
				sample = { form: "file", name: textOf(start).replace(/^"|"$/g, "") };
				j++;
			} else if (start.kind === "instrument" && tokens[j + 1]?.kind === "number") {
				const n = numberValue(textOf(tokens[j + 1]), "number");
				// `parser.ts:readInstrumentSample` — a custom instrument cannot be based on another.
				sample = { form: "copy", instrument: n, srcn: INSTRUMENT_TO_SAMPLE[n] ?? -1 };
				last = tokens[j + 1];
				j += 2;
			} else if (start.kind === "noise" && tokens[j + 1]?.kind === "hexNumber") {
				const clock = numberValue(textOf(tokens[j + 1]), "hexNumber");
				// `parser.ts:readInstrumentSample` — the high bit is what tells the driver it is noise.
				sample = { form: "noise", clock, byte: clock | 0x80 };
				last = tokens[j + 1];
				j += 2;
			} else {
				// Not the start of an entry. Skipped so one stray character cannot
				// throw the rest of the block's numbering out.
				j++;
				continue;
			}

			// `last` is the sample form's final token until a byte moves it on, so
			// this is the whole of `"kick.brr"` / `@1` / `n1F` and nothing more.
			const sampleSpan: Span = { start: start.start, end: last.end, line: start.line };

			const bytes: InstrumentDefinition["bytes"] = [];
			while (j < tokens.length && bytes.length < 5 && tokens[j].kind === "hexArg") {
				bytes.push({
					value: parseInt(textOf(tokens[j]).slice(1), 16),
					span: { start: tokens[j].start, end: tokens[j].end, line: tokens[j].line },
					replacement: tokens[j].replacement,
				});
				last = tokens[j];
				j++;
			}

			out.push({
				number: number++,
				sample,
				sampleSpan,
				bytes,
				complete: bytes.length === 5,
				span: { start: start.start, end: last.end, line: start.line },
			});
		}

		i = j;
	}

	return out;
}

/** `scanNumber` always writes dots straight after the digits, so splitting off a trailing run always finds the right boundary. */
function splitLengthText(raw: string): { digits: string; dots: number } {
	let end = raw.length;
	while (end > 0 && raw[end - 1] === ".") {
		end--;
	}

	return { digits: raw.slice(0, end), dots: raw.length - end };
}

/** Music.cpp:2960 — Addmusic 4.05 stops adding dots after the second, so the rest are written but never heard. */
function dotsApplied(dots: number, target: CommandTarget): number {
	return target.program === 1 ? Math.min(dots, 2) : dots;
}

/**
 * The dot half of `getNoteLengthModifier` (`parser.ts`). `dots` has
 * already been through {@link dotsApplied}.
 */
function applyDots(ticks: number, dots: number): number {
	let frac = ticks;
	let total = ticks;
	for (let i = 0; i < dots; i++) {
		frac = Math.floor(frac / 2);
		total += frac;
	}

	return total;
}

/**
 * The triplet half (`parser.ts:getNoteLengthModifier`), which runs after the dots: two thirds,
 * rounded half up. `l` never reaches it — `parseDefaultLength` is the one caller
 * that passes `allowTriplet: false` (`parser.ts`).
 */
function applyTriplet(ticks: number, triplet: boolean): number {
	return triplet ? Math.floor((ticks * 2) / 3 + 0.5) : ticks;
}

/**
 * The `n` a plain length can be written as, or `null` where none can.
 *
 * The exact divisor where there is one, which is every value a porter reaches
 * by writing `l1` through `l192`. Otherwise any `n` whose *floored* division
 * comes to it: `getNoteLength` floors (`parser.ts`), so `l15` and `l16` are 12
 * ticks alike and either digit reproduces the length — which is all this is
 * asked for. `null` for a length no denominator reaches at all, which a dotted
 * `l8.` (36 ticks) leaves standing.
 */
function denominatorFor(ticks: number): number | null {
	if (ticks >= 1 && ticks <= TICKS_PER_WHOLE && TICKS_PER_WHOLE % ticks === 0) {
		return TICKS_PER_WHOLE / ticks;
	}

	for (let n = 1; n <= TICKS_PER_WHOLE; n++) {
		if (Math.floor(TICKS_PER_WHOLE / n) === ticks) {
			return n;
		}
	}

	return null;
}

/**
 * One length segment of a note or a rest — `getNoteLength`
 * (`parser.ts`). `raw` is the segment's number-token text, `""` when
 * it wrote no digits of its own; `defaultTicks` is the `l` length currently in
 * effect, `triplet` whether a `{ }` block is open, and `target` picks the same
 * forks {@link Command.target} carries everywhere else.
 *
 * Everything here is a function of that text. Where the segment *is* in the
 * document — {@link NoteLengthSegment.digits} and its `replacement` — is the
 * caller's to add, since only the token run says it. Exported for the one length
 * written outside a note, a remote call's wait (`commands/remote.ts`).
 */
export type ResolvedSegment = Omit<NoteLengthSegment, "digits" | "replacement">;

export function resolveNoteSegment(
	raw: string,
	defaultTicks: number,
	triplet: boolean,
	target: CommandTarget,
): ResolvedSegment {
	const exact = raw.startsWith("=");
	const { digits, dots: written } = splitLengthText(exact ? raw.slice(1) : raw);
	const dots = dotsApplied(written, target);
	// `c.` writes no digits but is still dotted — `getInt` returns -1 and
	// `getNoteLengthModifier` runs on the default anyway (`parser.ts:getNoteLength`).
	const implicit = digits.length === 0;

	if (exact && !implicit) {
		// parser.ts:getNoteLength — an exact tick count, skipping the /192 division.
		const ticks = Number.parseInt(digits, 10);
		if (target.amkVersion < 4) {
			// Exact counts predate the modifiers entirely: the early return is
			// ahead of both the dots and the triplet.
			return { ticks, dots: 0, implicit, exact, triplet: false, written: digits, denominator: null };
		}

		return {
			ticks: applyTriplet(applyDots(ticks, dots), triplet),
			dots,
			implicit,
			exact,
			triplet,
			written: digits,
			denominator: null,
		};
	}

	const n = implicit ? -1 : Number.parseInt(digits, 10);
	const inRange = n >= 1 && n <= TICKS_PER_WHOLE;
	const plain = inRange ? Math.floor(TICKS_PER_WHOLE / n) : defaultTicks;
	return {
		ticks: applyTriplet(applyDots(plain, dots), triplet),
		dots,
		implicit,
		exact,
		triplet,
		written: digits,
		// The digits themselves where the parser read them, and the standing
		// length's own where it threw them away — `c0` plays the default, so the
		// default is what a slider on it is showing.
		denominator: inRange ? n : denominatorFor(defaultTicks),
	};
}

/**
 * What a segment would play at `1/n`, its dots and any `{ }` folded in the same
 * order {@link resolveNoteSegment} folds them. No target: `dots` has already
 * been through {@link dotsApplied}, which is the only fork there is.
 *
 * Exported so the inspector's readout can follow a drag without restating the
 * arithmetic, which is how a panel and the scanner come to disagree about what
 * the document says.
 */
export function noteLengthTicks(segment: NoteLengthSegment, denominator: number): number {
	if (denominator < 1 || denominator > TICKS_PER_WHOLE) {
		return segment.ticks;
	}

	return applyTriplet(applyDots(Math.floor(TICKS_PER_WHOLE / denominator), segment.dots), segment.triplet);
}

/**
 * `parseDefaultLength` (`parser.ts`), which is *not* `getNoteLength`:
 * `l=NN` and dots on `l` are both `#amk 4` and above, and every error path
 * leaves the standing length alone rather than replacing it.
 */
export function resolveDefaultLength(raw: string, current: number, target: CommandTarget): number {
	const exact = raw.startsWith("=");
	const { digits, dots } = splitLengthText(exact ? raw.slice(1) : raw);

	const n = digits.length === 0 ? -1 : Number.parseInt(digits, 10);

	if (target.amkVersion < 4) {
		// AMK0070 for `l=NN`, and no dots below #amk 4 (`parser.ts:parseDefaultLength`).
		return exact || n < 1 || n > TICKS_PER_WHOLE ? current : Math.floor(TICKS_PER_WHOLE / n);
	}

	if (exact) {
		return applyDots(n, dotsApplied(dots, target));
	}

	// AMK0071 — an illegal denominator is an error, and the old length stands.
	if (n < 1 || n > TICKS_PER_WHOLE) {
		return current;
	}

	return applyDots(Math.floor(TICKS_PER_WHOLE / n), dotsApplied(dots, target));
}

/**
 * Where one segment's digits are, or the empty span they would go in.
 *
 * The digits alone. A number token is `[=]digits[dots]` (`scanNumber`) and only
 * the digits name the segment's length: its dots compose rather than add
 * (`Music.cpp:2950`), so a write reaching over them would change the length
 * while looking as though it kept it, and one reaching over the `=` would turn
 * a tick count into a denominator. With no number token at all the span is
 * empty, at the end of the token that opened the segment, which puts digits
 * inserted there in front of whatever dots follow.
 *
 * Clamped inside the token, because an expanded macro's tokens share one
 * collapsed span (`spanAt`) and the text is not the document's.
 */
function digitSpan(
	first: GatherToken | undefined,
	opener: GatherToken | undefined,
	textOf: (token: GatherToken) => string,
	spanOf: (token: Token) => Span,
): Span {
	if (!first) {
		const at = opener ? spanOf(opener).end : 0;
		return { start: at, end: at, line: opener?.line ?? 1 };
	}

	const text = textOf(first);
	const lead = text.startsWith("=") ? 1 : 0;
	const { digits } = splitLengthText(text.slice(lead));
	const span = spanOf(first);
	return {
		start: Math.min(span.start + lead, span.end),
		end: Math.min(span.start + lead + digits.length, span.end),
		line: span.line,
	};
}

/**
 * A note or rest's length segments, off the tokens starting at `startIndex` —
 * the one right after the note letter. Mirrors `accumulateTiedLength`
 * (`parser.ts`)'s do-while: the first segment is read unconditionally,
 * then one more for every `^` that follows, each optionally digit-less.
 */
function gatherNoteLength(
	tokens: GatherToken[],
	startIndex: number,
	defaultTicks: number,
	triplet: boolean,
	target: CommandTarget,
	textOf: (token: GatherToken) => string,
	spanOf: (token: Token) => Span,
): {
	segments: NoteLengthSegment[];
	args: Command["args"];
	last: GatherToken | undefined;
	from: string | undefined;
	nextIndex: number;
} {
	const segments: NoteLengthSegment[] = [];
	const args: Command["args"] = [];
	let last: GatherToken | undefined;
	let from: string | undefined;
	let index = startIndex;

	// One segment's worth of tokens, gathered the same generous way the
	// generic letter-command loop below gathers any command's numbers — so the
	// two never disagree about where a note ends, even in the pathological
	// case a mid-digit macro splits one written number into several tokens
	// (`tokentest`'s "a macro inside a number" case). Only the run's first
	// token is read as the segment's length; AMK's own getInt would have
	// folded the rest into it, which this scanner cannot do.
	const readSegment = (): void => {
		// What opened this segment: the note letter for the first, the `^` for
		// each one after it. Digits with none of their own go at its end.
		const opener = tokens[index - 1];
		let first: GatherToken | undefined;
		let dots = "";
		// Any token of the segment having come through a macro, which is what
		// stops a write over text that is not in the document. `??=` keeps the
		// first, so a run split across an expansion is caught by whichever half
		// carries the name.
		let macro: string | undefined = opener?.replacement;
		while (index < tokens.length) {
			const next = tokens[index];
			if (next.kind === "number" || next.kind === "hexNumber") {
				first ??= next;
				macro ??= next.replacement;
				args.push({ value: numberValue(textOf(next), next.kind), span: spanOf(next), replacement: next.replacement });
				from ??= next.replacement;
				last = next;
				index++;
				continue;
			}

			// `l8 c.` is a dotted default-length note (`parser.ts:getNoteLength`), but a
			// lone `.` is a length only where one has just ended, which `step` — one
			// character at a time, with no memory of the token before — cannot know.
			// So it scans as `unknown` and is claimed back here.
			if (next.kind === "unknown" && textOf(next) === ".") {
				dots += ".";
				macro ??= next.replacement;
				last = next;
				index++;
				continue;
			}

			if (next.kind === "operator" && textOf(next) === "," && tokens[index + 1]?.kind === "number") {
				index++;
				continue;
			}

			break;
		}

		segments.push({
			...resolveNoteSegment((first ? textOf(first) : "") + dots, defaultTicks, triplet, target),
			digits: digitSpan(first, opener, textOf, spanOf),
			replacement: macro,
		});
	};

	readSegment();
	while (tokens[index]?.kind === "tie") {
		last = tokens[index];
		index++;
		readSegment();
	}

	return { segments, args, last, from, nextIndex: index };
}

/**
 * The channel the compiler writes to above the first `#N`.
 *
 * `parser.ts:detectStartingChannel` (Music.cpp:385-400) probes the whole text
 * for `#0`, then `#1`, up to `#7`, and starts on the first it finds — so it is
 * the lowest channel declared anywhere, not the first declared, and 0 when
 * there is none. The probe is a substring search, so `#08` counts as `#0`; the
 * first digit is what is read here for the same reason.
 */
function startingChannel(tokens: GatherToken[], textOf: (token: GatherToken) => string): number {
	let lowest = 8;
	for (const token of tokens) {
		if (token.kind !== "channel") {
			continue;
		}

		const digit = textOf(token).charCodeAt(1) - 0x30;
		if (digit >= 0 && digit < lowest) {
			lowest = digit;
		}
	}

	return lowest === 8 ? 0 : lowest;
}

/** Groups the flat token list into commands with their arguments. */
function gather(
	tokens: GatherToken[],
	text: string,
	transitions: TargetTransition[],
): { commands: Command[]; ties: TieRun[] } {
	const commands: Command[] = [];
	const ties: TieRun[] = [];
	const spanOf = (token: Token): Span => ({ start: token.start, end: token.end, line: token.line });
	// A token from an expansion stands for text that is not in the document, so
	// its own `text` wins over the span it was stamped with.
	const textOf = (token: GatherToken): string => token.text ?? text.slice(token.start, token.end);
	// A whole-document fact, asked here rather than in `step` for the reason
	// `TokenIndex.instruments` gives: it depends on markers below the line.
	let channel = startingChannel(tokens, textOf);
	let target = DEFAULT_TARGET;
	let transition = 0;
	// parser.ts:defaultNoteLength — what a note or rest falls back to when it carries no
	// digits of its own; `l` updates it below, positionally, the same way.
	let defaultNoteLength = TICKS_PER_WHOLE / 8;
	// parser.ts:triplet — one flag for the whole song, never reset at a channel, so
	// following it here in source order is what the parser does too.
	let triplet = false;
	// A block directive's brace never reaches `parseTripletOpen` — its block
	// parser eats it (`parser.ts:parseSampleDefinitions`, `:parseInstrumentDefinitions`, `:parseSpcInfo`). It matters while the
	// block is being typed: an unclosed `#samples {` above would otherwise make
	// every note below read two thirds of its length.
	let pendingBlock = false;
	let inBlock = false;
	// Music.cpp:1015 — `channelDefined` latches on the first `#N` and never
	// clears, so `(!n)[ … ]` above it defines a remote body and below it is read
	// as a call. A depth rather than a flag: `[[ ]]` inside a body is legal.
	let channelDefined = false;
	let pendingRemote = false;
	let remoteDepth = 0;
	// The `$DD` a `hexNote` would complete. Carried rather than looked ahead for:
	// a scan forward from the command would have to restate `step`'s whole
	// pass-through set, and this module keeps exactly one statement duplicated.
	let openDD: Command | null = null;

	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i];

		// `(!` above the first marker opens a definition. Neither character is a
		// command kind, so arming is what carries the head as far as its `[`.
		if (token.kind === "label" && !channelDefined && textOf(token) === "(") {
			pendingRemote = tokens[i + 1]?.kind === "unknown" && textOf(tokens[i + 1]) === "!";
		}

		// Transitions land on directive and number tokens, never on a token a
		// command opens with, so the `<=` tie cannot mis-attribute one.
		while (transition < transitions.length && transitions[transition].at <= token.start) {
			target = transitions[transition].target;
			transition++;
		}

		if (token.kind === "directive") {
			// Matched case-insensitively, as `matchWord` does; every other directive
			// disarms the flag, so one with no block cannot arm an unrelated `{`.
			pendingBlock = BLOCK_DIRECTIVES.has(textOf(token).toLowerCase());
		} else if (token.kind === "operator") {
			const brace = textOf(token);
			if (brace === "{") {
				if (pendingBlock) {
					pendingBlock = false;
					inBlock = true;
				} else if (!inBlock) {
					// A nested `{` is AMK0097 and leaves the block open
					// (`parser.ts:parseTripletOpen`), so this is a set rather than a toggle.
					triplet = true;
				}
			} else if (brace === "}") {
				if (inBlock) {
					// None of the three blocks nests (`Music.cpp:2570`), so the first
					// `}` closes it.
					inBlock = false;
				} else {
					// An unopened `}` is AMK0098, and the block stays closed.
					triplet = false;
				}
			}
		}

		if (token.kind === "channel") {
			// `#0`-`#7`. A malformed or out-of-range one leaves the previous channel
			// standing, which is also what the parser does — it reports and carries
			// on (AMK0030, AMK0031).
			const parsed = Number.parseInt(textOf(token).slice(1), 10);
			if (parsed >= 0 && parsed <= 7) {
				channel = parsed;
				channelDefined = true;
			}

			// A definition cannot span a marker, so a half-written one is bounded
			// here rather than marking the rest of the document.
			pendingRemote = false;
			remoteDepth = 0;
			continue;
		}

		// Read between the two so the body's own brackets are marked as well.
		if (token.kind === "loopStart" && (pendingRemote || remoteDepth > 0)) {
			pendingRemote = false;
			remoteDepth++;
		}

		const inRemote = remoteDepth > 0;
		if (token.kind === "loopEnd" && remoteDepth > 0) {
			remoteDepth--;
		}

		if (token.kind === "hex") {
			const vcmd = parseInt(textOf(token).slice(1), 16);
			const args: Command["args"] = [];
			let from = token.replacement;
			let last: GatherToken = token;
			let j = i + 1;
			while (j < tokens.length && tokens[j].kind === "hexArg") {
				// Stop once the command has all its arguments, rather than taking
				// every `hexArg` in reach. `scanHex` emits that kind for any byte
				// below `$DA` even with `hexLeft` at 0 (see the comment there), so a
				// `$00` standing after a full command is one — but it is not an
				// argument: `parser.ts:parseHexCommand` reads such a byte as a standalone
				// literal and reports it, as AMK0151 under `#amk`. Claimed here, it
				// makes a one-argument command look like a two-argument one, gives the
				// inspector a row to name, and points `spliceArg` at a byte the
				// command does not own.
				//
				// Asked once per token because the answer changes as they arrive:
				// `$FB`'s count and `#am4 $ED`'s sub decide the length, and `null`
				// means the deciding byte is the one about to be read.
				const wanted = expectedArgs(vcmd, args, target);
				if (wanted !== null && args.length >= wanted) {
					break;
				}

				args.push({
					value: parseInt(textOf(tokens[j]).slice(1), 16),
					span: spanOf(tokens[j]),
					replacement: tokens[j].replacement,
				});
				from ??= tokens[j].replacement;
				last = tokens[j];
				j++;
			}

			const expected = expectedArgs(vcmd, args, target);
			commands.push({
				kind: "hex",
				vcmd,
				name: vcmdName(vcmd, args, target),
				span: { start: token.start, end: last.end, line: token.line },
				head: spanOf(token),
				headReplacement: token.replacement,
				args,
				complete: expected !== null && args.length >= expected,
				replacement: from,
				channel,
				inRemoteDefinition: inRemote || undefined,
				target,
			});
			// Off `expected` rather than a literal 3, so `expectedArgs` stays the
			// one place a command's argument count is written down.
			openDD =
				vcmd === VCMD.PitchBend && expected !== null && args.length === expected - 1
					? commands[commands.length - 1]
					: null;
			i = j - 1;
			continue;
		}

		if (token.kind === "note" || token.kind === "rest" || token.kind === "hexNote") {
			const { segments, args, last, from, nextIndex } = gatherNoteLength(
				tokens,
				i + 1,
				defaultNoteLength,
				triplet,
				target,
				textOf,
				spanOf,
			);
			const raw = textOf(token);
			commands.push({
				kind: raw[0],
				name: nameForNote(token.kind),
				span: { start: token.start, end: (last ?? token).end, line: token.line },
				head: spanOf(token),
				headReplacement: token.replacement,
				args,
				complete: true,
				replacement: token.replacement ?? from,
				channel,
				inRemoteDefinition: inRemote || undefined,
				target,
				noteLength: segments,
			});

			// The target is the `$DD`'s last parameter *and* a note to
			// `commands/in-force.ts`, which is why it raises both. The command's
			// span grows over the letter and its accidental — what `getPitch`
			// consumes — and stops there, since `parseNote` returns before it reads
			// a length (`parser.ts:parseNote`) and a length written here is a stray
			// digit. Written onto the pushed command because pairing them the other
			// way would mean restating `step`'s pass-through set here.
			if (token.kind === "hexNote" && openDD !== null) {
				openDD.noteTarget = { span: spanOf(token), text: raw, replacement: token.replacement };
				openDD.span = { ...openDD.span, end: token.end };
				openDD.replacement ??= token.replacement;
				openDD.complete = true;
				openDD = null;
			}

			i = nextIndex - 1;
			continue;
		}

		// A tie after a note's own length was taken with that note above.
		if (token.kind === "tie") {
			const { segments, last, nextIndex } = gatherNoteLength(
				tokens,
				i + 1,
				defaultNoteLength,
				triplet,
				target,
				textOf,
				spanOf,
			);
			ties.push({
				span: { start: token.start, end: (last ?? token).end, line: token.line },
				channel,
				inRemoteDefinition: inRemote || undefined,
				segments,
			});
			i = nextIndex - 1;
			continue;
		}

		if (!LETTER_COMMAND_KINDS.has(token.kind)) {
			continue;
		}

		// `y10,1,2` and `t144` alike: consecutive numbers, optionally separated by
		// commas, belong to the command that opened them.
		const args: Command["args"] = [];
		let firstArgToken: GatherToken | undefined;
		let from = token.replacement;
		let last: GatherToken = token;
		let j = i + 1;
		while (j < tokens.length) {
			const next = tokens[j];
			if (next.kind === "number" || next.kind === "hexNumber") {
				args.push({ value: numberValue(textOf(next), next.kind), span: spanOf(next), replacement: next.replacement });
				firstArgToken ??= next;
				from ??= next.replacement;
				last = next;
				j++;
				continue;
			}

			if (next.kind === "operator" && textOf(next) === "," && tokens[j + 1]?.kind === "number") {
				j++;
				continue;
			}

			break;
		}

		const raw = textOf(token);
		const letter = raw[0];
		commands.push({
			kind: letter,
			name:
				(isFade(letter, args.length, target) ? LETTER_FADE_NAMES[letter.toLowerCase()] : undefined) ??
				LETTER_NAMES[letter.toLowerCase()] ??
				nameForNote(token.kind),
			span: { start: token.start, end: last.end, line: token.line },
			head: spanOf(token),
			headReplacement: token.replacement,
			args,
			complete: true,
			replacement: from,
			channel,
			inRemoteDefinition: inRemote || undefined,
			direct: raw.startsWith("@@") || undefined,
			target,
		});

		if (token.kind === "defaultLength" && firstArgToken) {
			// parser.ts:parseDefaultLength — updates the length later notes fall back to
			// when they carry no digits of their own.
			defaultNoteLength = resolveDefaultLength(textOf(firstArgToken), defaultNoteLength, target);
		}

		i = j - 1;
	}

	return { commands, ties };
}

function nameForNote(kind: TokenKind): string {
	if (kind === "rest") {
		return $localize`:@@command.name.rest:command.name.rest`;
	}

	if (kind === "tie") {
		return $localize`:@@command.name.tie:command.name.tie`;
	}

	return $localize`:@@command.name.note:command.name.note`;
}

/** The radix comes from the kind, which keeps {@link gather} a pure function of the stream. */
function numberValue(raw: string, kind: TokenKind): number {
	if (kind === "hexNumber") {
		return raw.length === 0 ? -1 : parseInt(raw, 16);
	}

	const digits = raw.replace(/^=/, "").replace(/\.+$/, "");
	return digits.length === 0 ? -1 : parseInt(digits, 10);
}

/**
 * The command's name under the dialect it was written for.
 *
 * `VCMD_NAMES` states the AddmusicK/N-SPC reading, which is also what compiled
 * output always is; the forks here follow what the *parser* makes of the bytes
 * as written. Where a form compiles into another command, its name is that
 * command's — a `$E5` sample load really emits `$F3` (`parser.ts:parseHexCommand`).
 */
export function vcmdName(vcmd: number, args: { value: number }[], target: CommandTarget): string {
	if (vcmd === VCMD.Adsr && target.program === 1) {
		// `parseHFDHex` (`parser.ts`) — the sub-byte picks the form.
		const sub = args[0]?.value;
		if (sub === 0x80) {
			return VCMD_NAMES[VCMD.DspWrite]; // what it compiles to (parser.ts:parseHFDHex)
		}

		if (sub === 0x81) {
			return $localize`:@@command.name.tune:command.name.tune`; // parser.ts:parseHFDHex
		}

		if (sub === 0x82) {
			return $localize`:@@command.name.aram-upload:command.name.aram-upload`; // parser.ts:parseHFDHex
		}

		if (sub === 0x83) {
			return $localize`:@@command.name.unknown-command:command.name.unknown-command`; // AMK0163 (parser.ts:parseHFDHex)
		}

		return VCMD_NAMES[VCMD.Adsr]; // the plain form, a bare `$ED` included
	}

	if (vcmd === VCMD.Tremolo && target.program === 1 && (args[0]?.value ?? 0) >= 0x80) {
		return VCMD_NAMES[VCMD.SampleLoad]; // sample load in disguise (parser.ts:parseHexCommand)
	}

	if (vcmd === VCMD.RemoteCode && target.amkVersion === 1) {
		return $localize`:@@command.name.remote-gain:command.name.remote-gain`; // parser.ts:parseHexCommand, which rebuilds it as a type 5 remote code event
	}

	return VCMD_NAMES[vcmd] ?? $localize`:@@command.name.unknown-command:command.name.unknown-command`;
}

/**
 * How many arguments a VCMD takes, or `null` when it cannot be known yet.
 *
 * `$FB`'s length lives in its first argument, and the dialect forks live in
 * the first argument plus {@link CommandTarget}, so both are derived rather
 * than looked up. This deliberately restates what `scanHex` expresses as
 * `hexLeft` mutations: neither side can call the other — the scanner has no
 * argument history (carrying one would break `copyState`'s O(1) contract) and
 * this is a pure function with no stream state — so, as with
 * `BANK_SLOT_COUNT`, the two statements share their citations and `tokentest`
 * pins them against each other at each fork's flip point.
 *
 * `$DD`'s note form is not a fork here, and the reason is sharper than "this
 * cannot see a note token": it does not change the *count*. `$DD` takes three
 * parameters under every dialect, and a note only changes where the third one is
 * written. {@link gather} is what knows the target stands in for it.
 */
export function expectedArgs(vcmd: number, args: { value: number }[], target: CommandTarget): number | null {
	if (vcmd < FIRST_VCMD || vcmd > LAST_VCMD) {
		return null;
	}

	if (vcmd === VCMD.Adsr && target.program === 1) {
		// `parseHFDHex` (`parser.ts`) — the same forks as `awaitingHfdSub`.
		if (args.length === 0) {
			return null;
		}

		const sub = args[0].value;
		if (sub === 0x80) {
			return 3;
		}

		if (sub === 0x81) {
			return 2;
		}

		if (sub === 0x83) {
			return 1;
		}

		if (sub === 0x82) {
			if (args.length < 5) {
				return null; // the count is not written yet
			}

			// Sub + four header bytes, then count+1 data bytes (parser.ts:parseHFDHex).
			return 5 + ((args[3].value << 8) | args[4].value) + 1;
		}

		return 2; // plain ADSR
	}

	if (vcmd === VCMD.Tremolo && target.program === 1 && args.length > 0 && args[0].value >= 0x80) {
		return 2; // sample load (parser.ts:parseHexCommand)
	}

	if (vcmd === VCMD.RemoteCode && target.amkVersion === 1) {
		return 2; // remote gain (parser.ts:parseHexCommand)
	}

	if (vcmd === VCMD.Arpeggio) {
		if (args.length === 0) {
			return null;
		}

		const count = args[0].value;
		return count >= 0x80 ? 3 : count + 2;
	}

	const base = HEX_LENGTHS[vcmd - FIRST_VCMD] - 1;

	// Music.cpp:1807-1813 — `$FA $FE`'s hot patch takes one further byte for
	// *every* trailing byte whose high bit is set, not only the first: `hexLeft++`
	// runs again each time the chain reaches its end still set, which is what
	// `scanHex` mirrors. A flat 3 here would make the two statements this module
	// deliberately keeps disagree past the second link: a longer chain loses its
	// last byte and goes `complete` early.
	if (vcmd === VCMD.Settings && args.length > 0 && args[0].value === 0xfe) {
		let expected = base;
		while (args.length >= expected && args[expected - 1].value >= 0x80) {
			expected++;
		}

		return expected;
	}

	return base;
}

// ===========================================================================
// Lookup
// ===========================================================================

/**
 * The command that begins exactly at `offset`, or `null`.
 *
 * The lookup a *span* wants, where {@link commandAt} is the one a *caret* wants.
 * That one's end is inclusive and answers a tie with the first of the run, so in
 * `v200c4` the note begins at offset 4 and `commandAt(4)` returns the `v200` it
 * comes straight after. Anything joining a compiled address back to the command
 * it was written as has a start and needs the command that starts there.
 *
 * A replacement collapses every command it expands to onto one span, so the
 * first of them is returned, exactly as {@link commandAt} does.
 */
export function commandStartingAt(commands: readonly Command[], offset: number): Command | null {
	let low = 0;
	let high = commands.length - 1;
	while (low <= high) {
		const mid = (low + high) >> 1;
		const { start } = commands[mid].span;
		if (offset < start) {
			high = mid - 1;
		} else if (offset > start) {
			low = mid + 1;
		} else {
			let index = mid;
			while (index > 0 && commands[index - 1].span.start === offset) {
				index--;
			}

			return commands[index];
		}
	}

	return null;
}

/**
 * The command containing `offset`, or the one it sits at the very end of.
 *
 * The end is inclusive so that a caret parked just after the last argument —
 * where it lands after typing one — still inspects the command it just
 * finished, rather than nothing.
 *
 * Three shapes therefore put two commands over one offset: adjacent ones meeting
 * at a shared boundary; every command a single macro expanded to, since a
 * replacement collapses onto its use site; and a `$DD` whose span reaches to its
 * {@link Command.noteTarget}, taking in that note's own command and any `o` the
 * lookahead stepped over on the way. All are answered with the first, which is
 * what "the command it just finished" means, which puts the `$DD` ahead of the
 * parameter it owns, and which keeps the result from depending on where the
 * binary search landed.
 */
export function commandAt(commands: Command[], offset: number): Command | null {
	let low = 0;
	let high = commands.length - 1;
	while (low <= high) {
		const mid = (low + high) >> 1;
		const { span } = commands[mid];
		if (offset < span.start) {
			high = mid - 1;
		} else if (offset > span.end) {
			low = mid + 1;
		} else {
			let index = mid;
			while (index > 0) {
				const previous = commands[index - 1].span;
				if (offset < previous.start || offset > previous.end) {
					break;
				}

				index--;
			}

			return commands[index];
		}
	}

	return null;
}
