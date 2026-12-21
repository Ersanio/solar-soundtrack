/**
 * An AddmusicK song found in an SPC's memory and read into events: its phrase list, intro and loop,
 * custom instruments, the eight channels and the loop block's bodies.
 *
 * The layout is the one `link.ts` builds (`Music.cpp:3110-3200`): the phrase list (the intro's
 * phrase, the main one, then `$00FF` and the address to go back to, or `$0000`), the custom
 * instruments six bytes each, a table of eight channel pointers for each phrase, the channels end
 * to end in channel order, each closed by `$00`, and then the loop block, whose `[ ]` and `(!n)[ ]`
 * bodies lie in the order they were written, remote code first. A body no channel calls is found by
 * reading the block body by body rather than by following calls.
 *
 * Command lengths are the engine's own table's where it differs from AddmusicK 1.0.11's, so a
 * changed build's songs still split into commands where its driver splits them; those commands are
 * reported (`unknown-command`). `$FA $FE`'s run, `$FB`'s count and `$E5`'s fourth byte, which the
 * table does not describe, are read as the driver reads them.
 */

import { word } from "@amk/core/bytes";
import { FIRST_VCMD, HEX_LENGTHS } from "@amk/core/hardcoded-tables";
import { AMK_1011_LENGTHS } from "./recognise";
import { wordAt } from "./signatures";

/** One thing a track does, as its bytes say it. */
export type NspcEvent =
	| {
			kind: "note";
			at: number;
			/** The duration byte in front of the note, or `null` where the last one stands. */
			length: number | null;
			/** The quantization byte after the duration, or `null`. */
			q: number | null;
			/** `$80`-`$C5` a pitch, `$C6` a tie, `$C7`-`$CF` a rest, `$D0`-`$D9` a drum. */
			byte: number;
	  }
	| { kind: "command"; at: number; bytes: number[]; known: boolean }
	| { kind: "call"; at: number; target: number; count: number }
	| { kind: "superloop"; at: number; count: number }
	| { kind: "remote"; at: number; target: number; type: number; argument: number };

export interface NspcTrack {
	/** Where the track's first byte is. */
	start: number;
	/** Where its `$00` is: the track ends one past it. */
	end: number;
	events: NspcEvent[];
}

export interface AmkChannel extends NspcTrack {
	/** Where the main phrase picks the channel up, where the song has an intro and it differs from the start. */
	mainAt: number | null;
}

/** What the first bytes of the lowest channel say about how the song was compiled. */
export type AmkDialect = "amk" | "amk1" | "am4" | "amm";

export interface AmkSong {
	address: number;
	hasIntro: boolean;
	loops: boolean;
	/** The custom instruments, six bytes each, `@30` first. */
	instruments: Uint8Array;
	/** One for each of the eight channels, `null` for one the song leaves out. */
	channels: (AmkChannel | null)[];
	/** The channel the compiler put the prefix in, and the prefix's events (stripped from it). */
	prefixChannel: number;
	dialect: AmkDialect;
	/** The echo buffer size `$FA $04` sets in the prefix, or `null` where the prefix has none. */
	echoSize: number | null;
	loopBlock: number;
	bodies: NspcTrack[];
	/** One past the last byte of the song. */
	end: number;
}

/** Why a song could not be read as an AddmusicK one. */
export type AmkSongProblem =
	"no-song" | "phrase-list" | "instrument-table" | "channel-layout" | "no-prefix" | "track-overrun";

export class AmkSongError extends Error {
	constructor(readonly problem: AmkSongProblem) {
		super(problem);
	}
}

/** The most bytes one track may take before the read is given up: the whole of ARAM. */
const TRACK_LIMIT = 0x10000;

/** The length of the command at `at`, read as the driver reads it, and whether 1.0.11 agrees. */
export function commandLength(
	memory: Uint8Array,
	at: number,
	lengths: readonly number[],
): { length: number; known: boolean } {
	const command = memory[at];
	if (command === 0xfb) {
		const count = memory[(at + 1) & 0xffff];
		return { length: count >= 0x80 ? 4 : count + 3, known: true };
	}

	if (command === 0xfa && memory[(at + 1) & 0xffff] === 0xfe) {
		let next = at + 2;
		while (next - at < 0x100 && memory[next & 0xffff] >= 0x80) {
			next++;
		}

		return { length: next + 1 - at, known: true };
	}

	const index = command - FIRST_VCMD;
	const own = lengths[index];
	const reference = AMK_1011_LENGTHS[index];
	if (own !== undefined && own === reference && command <= 0xfe) {
		// The table gives `$E5` three bytes of its four (`READ_AHEAD_LENGTHS`); `HEX_LENGTHS` is the command's whole.
		return { length: HEX_LENGTHS[index], known: true };
	}

	return { length: Math.max(1, own ?? 1), known: false };
}

/** Reads a track from `start` to its `$00`. */
export function decodeTrack(memory: Uint8Array, start: number, lengths: readonly number[]): NspcTrack {
	const events: NspcEvent[] = [];
	let at = start;
	while (at - start < TRACK_LIMIT) {
		const byte = memory[at & 0xffff];
		if (byte === 0) {
			return { start, end: at + 1, events };
		}

		if (byte < 0x80) {
			// A duration, then a quantization byte if the next is under `$80` too (`$00` included:
			// the driver reads it as one, `Super Mario World.s` `0c7f-0c82`), then the note.
			const noteAt = at;
			at++;
			let q: number | null = null;
			if (memory[at & 0xffff] < 0x80) {
				q = memory[at & 0xffff];
				at++;
			}

			const note = memory[at & 0xffff];
			if (note >= 0x80 && note < FIRST_VCMD) {
				events.push({ kind: "note", at: noteAt, length: byte, q, byte: note });
				at++;
			} else {
				// A duration with a command after it: the driver keeps the length for the next note,
				// and nothing a compiler writes looks like this. Kept as bytes.
				events.push({
					kind: "command",
					at: noteAt,
					bytes: Array.from(memory.subarray(noteAt & 0xffff, at & 0xffff)),
					known: false,
				});
			}

			continue;
		}

		if (byte < FIRST_VCMD) {
			events.push({ kind: "note", at, length: null, q: null, byte });
			at++;
			continue;
		}

		const { length, known } = commandLength(memory, at & 0xffff, lengths);
		const bytes = Array.from({ length }, (_, i) => memory[(at + i) & 0xffff]);
		if (byte === 0xe9 && known) {
			events.push({ kind: "call", at, target: bytes[1] | (bytes[2] << 8), count: bytes[3] });
		} else if (byte === 0xe6 && known) {
			events.push({ kind: "superloop", at, count: bytes[1] });
		} else if (byte === 0xfc && known && length === 5) {
			events.push({ kind: "remote", at, target: bytes[1] | (bytes[2] << 8), type: bytes[3], argument: bytes[4] });
		} else {
			events.push({ kind: "command", at, bytes, known });
		}

		at += length;
	}

	throw new AmkSongError("track-overrun");
}

const PREFIXES: readonly { dialect: AmkDialect; bytes: readonly number[] }[] = [
	{ dialect: "amk", bytes: [0xfa, 0x06, 0x01] },
	{ dialect: "amk1", bytes: [0xfa, 0x7f, 0x02] },
	{ dialect: "am4", bytes: [0xfa, 0x7f, 0x04] },
	{ dialect: "amm", bytes: [0xfa, 0x7f, 0x05] },
];

function startsWith(events: readonly NspcEvent[], at: number, bytes: readonly number[]): boolean {
	const event = events[at];
	return (
		event?.kind === "command" && event.bytes.length === bytes.length && event.bytes.every((b, i) => b === bytes[i])
	);
}

/**
 * Takes the compiler's prefix off the lowest channel: `$FA $04 <size>` where the echo is set up
 * inline, then the dialect's three bytes (`link.ts`, `prependBlobPrefix`).
 */
function takePrefix(channel: AmkChannel): { dialect: AmkDialect; echoSize: number | null } {
	const events = channel.events;
	let echoSize: number | null = null;
	let skip = 0;
	const first = events[0];
	if (first?.kind === "command" && first.bytes.length === 3 && first.bytes[0] === 0xfa && first.bytes[1] === 0x04) {
		echoSize = first.bytes[2];
		skip = 1;
	}

	const prefix = PREFIXES.find((each) => startsWith(events, skip, each.bytes));
	if (!prefix) {
		throw new AmkSongError("no-prefix");
	}

	events.splice(0, skip + 1);
	if (echoSize === null) {
		// A hot patch (`$FA $7F` or `$FA $FE`) opening the channel before any note takes the
		// allocation, which the compiler then puts straight after it (`markEchoBufferAllocVCMD`).
		const patch = events.findIndex(
			(event) =>
				event.kind === "note" ||
				(event.kind === "command" && event.bytes[0] === 0xfa && (event.bytes[1] === 0x7f || event.bytes[1] === 0xfe)),
		);
		const next = events[patch + 1];
		if (
			patch >= 0 &&
			events[patch].kind === "command" &&
			next?.kind === "command" &&
			next.bytes.length === 3 &&
			next.bytes[0] === 0xfa &&
			next.bytes[1] === 0x04
		) {
			echoSize = next.bytes[2];
			events.splice(patch + 1, 1);
		}
	}

	return { dialect: prefix.dialect, echoSize };
}

/** Every body a track calls with `$E9` or `$FC`, by address. */
function targets(tracks: readonly NspcTrack[]): { calls: Set<number>; remotes: Set<number> } {
	const calls = new Set<number>();
	const remotes = new Set<number>();
	for (const track of tracks) {
		for (const event of track.events) {
			if (event.kind === "call") {
				calls.add(event.target);
			} else if (event.kind === "remote" && event.target !== 0) {
				remotes.add(event.target);
			}
		}
	}

	return { calls, remotes };
}

/** Reads the song at `address`, its commands split by `lengths` (the engine's own table). */
export function readAmkSong(aram: Uint8Array, address: number, lengths: readonly number[]): AmkSong {
	if (address < 0x100 || address >= 0xfff0) {
		throw new AmkSongError("no-song");
	}

	// The phrase list: one phrase, or an intro and a main one, then the jump back or the end.
	const first = wordAt(aram, address);
	let at = address + 2;
	let hasIntro = false;
	let loops = false;
	let next = wordAt(aram, at);
	if (next >= 0x100) {
		hasIntro = true;
		at += 2;
		next = wordAt(aram, at);
	}

	if (next === 0x00ff) {
		loops = true;
		const target = wordAt(aram, at + 2);
		if (target !== address + (hasIntro ? 2 : 0)) {
			throw new AmkSongError("phrase-list");
		}

		at += 4;
	} else if (next === 0) {
		at += 2;
	} else {
		throw new AmkSongError("phrase-list");
	}

	const phrases = hasIntro ? [first, wordAt(aram, address + 2)] : [first];
	const instrumentBytes = first - at;
	if (instrumentBytes < 0 || instrumentBytes % 6 !== 0 || (hasIntro && phrases[1] !== first + 16)) {
		throw new AmkSongError("instrument-table");
	}

	const instruments = aram.slice(at, first);
	const headerEnd = first + 16 * phrases.length;
	const channels: (AmkChannel | null)[] = [];
	let expected = headerEnd;
	for (let channel = 0; channel < 8; channel++) {
		const start = word(aram, first + channel * 2);
		if (start === 0) {
			channels.push(null);
			continue;
		}

		if (start !== expected) {
			throw new AmkSongError("channel-layout");
		}

		const track = decodeTrack(aram, start, lengths);
		const main = hasIntro ? word(aram, phrases[1] + channel * 2) : start;
		channels.push({ ...track, mainAt: main !== start ? main : null });
		expected = track.end;
	}

	const prefixChannel = channels.findIndex((channel) => channel !== null);
	if (prefixChannel < 0) {
		throw new AmkSongError("channel-layout");
	}

	const { dialect, echoSize } = takePrefix(channels[prefixChannel]!);

	// The loop block, body by body, as far as the last one anything calls.
	const loopBlock = expected;
	const live = channels.filter((channel): channel is AmkChannel => channel !== null);
	const { calls, remotes } = targets(live);
	const last = Math.max(loopBlock - 1, ...calls, ...remotes);
	const bodies: NspcTrack[] = [];
	let body = loopBlock;
	while (body <= last && body < 0x10000) {
		const track = decodeTrack(aram, body, lengths);
		bodies.push(track);
		body = track.end;
	}

	return {
		address,
		hasIntro,
		loops,
		instruments,
		channels,
		prefixChannel,
		dialect,
		echoSize,
		loopBlock,
		bodies,
		end: body,
	};
}

/** The song the SPC is playing: port 2 names it as the driver takes it, `$06` once it has. */
export function playingSong(aram: Uint8Array, songTable: number): { number: number; address: number } {
	const number = aram[0xf6] || aram[0x06];
	return { number, address: number > 0 ? wordAt(aram, songTable + (number - 1) * 2) : 0 };
}
