/**
 * A decoded AddmusicK song written back as MML that compiles to the same bytes.
 *
 * Every byte-level event is written on its own: a note, tie or rest as one length, with `|` where the
 * next would otherwise be folded into it (`accumulateTiedLength`). Whether the compiler writes a
 * duration and a `q` byte in front of a note depends on its own state, so the writer carries that
 * state as `parser.ts` does and writes what brings it round to the bytes read: `qXX` where a `q` byte
 * stands, the channel's `#N` again where a duration byte the compiler would leave out stands
 * (`parseHash` forgets the last length), `@21`-`@29` before a drum, and `@19` where a drum still in
 * force on `#6` or `#7` would make the next note a drum (neither emits a byte). The text is checked by
 * compiling it, which is the caller's; what cannot be written is reported, never hidden.
 *
 * Loop bodies sit in the loop block in the order they were written, so each is defined at its first
 * call in that order, and channels are written in pieces, re-entered with `#N` right before a call
 * where a body another channel defines has to come first. A re-entry there costs nothing, as the call
 * forgets the last length anyway.
 */

import {
	DEFAULT_TRANSPOSE,
	FIRST_CUSTOM_INSTRUMENT,
	FIRST_PERCUSSION_INSTRUMENT,
	INSTRUMENT_TO_SAMPLE,
	NOTE_MIN,
	NOTE_REST,
	NOTE_TIE,
	PITCH_TABLE,
} from "@amk/core/hardcoded-tables";
import { hex2 } from "@amk/core/hex";
import { spellTicks } from "../mml/lengths";
import { tagText } from "../mml/song-text";
import type { AmkChannel, AmkDialect, AmkSong, NspcEvent, NspcTrack } from "./nspc-song";
import type { SpcSamples } from "./samples";

/** What could not be written as it was read, with where it is. */
export interface SpcImportWarning {
	code:
		| "unknown-command"
		| "unwritable-command"
		| "unwritable-note"
		| "unwritable-length"
		| "unwritable-q"
		| "unwritable-loop"
		| "unwritable-remote"
		| "unwritable-instrument"
		| "loop-order"
		| "echo-size";
	/** The channel, or `-1` for a body or the header. */
	channel: number;
	/** The ARAM address of the bytes. */
	address: number;
	bytes: number[];
}

export interface AmkTextTags {
	title?: string;
	game?: string;
	author?: string;
	comment?: string;
}

export interface AmkWriteOptions {
	song: AmkSong;
	samples: SpcSamples;
	/** The channels written; a dropped channel's bodies are defined where a kept one first calls them. */
	keep?: readonly boolean[];
	tags?: AmkTextTags;
	/** Lines put at the top as comments, already in the porter's language. */
	notice?: readonly string[];
}

export interface AmkWriteResult {
	text: string;
	warnings: SpcImportWarning[];
	/** The sample list as written, in SRCN order. */
	sampleNames: string[];
}

const MARKERS: Record<AmkDialect, string> = { amk: "#amk 4", amk1: "#amk 1", am4: "#am4", amm: "#amm" };

/** The highest octave `o` takes (`parseOctave`). */
const TOP_OCTAVE = 6;
/** `@19` sets an instrument no drum and no transposition is on, and emits nothing (`parseInstrument`). */
const NO_DRUM = 19;

function isDrum(instrument: number): boolean {
	return instrument >= FIRST_PERCUSSION_INSTRUMENT && instrument < FIRST_CUSTOM_INSTRUMENT;
}

function hexBytes(bytes: readonly number[]): string {
	return bytes.map((byte) => `$${hex2(byte)}`).join(" ");
}

/**
 * The MML a command has a letter for, where the letter emits exactly these bytes: `t` and `t d,v`
 * (`parseTempo`, a tempo of 0 being AMK0079), `v`, `w` and their fades (`parseFadeableValue`), `y`
 * with its phase bits (`parsePan`), `p` (`parseVibrato`) and `n` (`parseNoise`).
 */
function namedCommand(bytes: readonly number[]): string | null {
	const [command, a, b, c] = bytes;
	switch (command) {
		case 0xe2:
			return a > 0 ? `t${a}` : null;
		case 0xe3:
			return b > 0 ? `t${a},${b}` : null;
		case 0xe7:
			return `v${a}`;
		case 0xe8:
			return `v${a},${b}`;
		case 0xe0:
			return `w${a}`;
		case 0xe1:
			return `w${a},${b}`;
		case 0xdb: {
			const pan = a & 0x3f;
			if (pan > 20) {
				return null;
			}

			return a & 0xc0 ? `y${pan},${(a >> 7) & 1},${(a >> 6) & 1}` : `y${pan}`;
		}
		case 0xde:
			return a === 0 ? `p${b},${c}` : `p${a},${b},${c}`;
		case 0xf8:
			return a <= 0x1f ? `n${hex2(a)}` : null;
		default:
			return null;
	}
}

/** Text for a `#spc` tag: `tagText`, without the `#` that `detectStartingChannel` would read as a channel. */
function tag(value: string | undefined): string | null {
	return tagText((value ?? "").replace(/[#;]/g, ""));
}

/** Where each body is called from first, and in which order the loop block holds them. */
interface Plan {
	/** Bodies called with `$E9` from a kept channel, by address, in loop block order. */
	loopBodies: number[];
	/** Bodies only `$FC` reaches, which are written as `(!n)[ ]` above the channels. */
	remoteBodies: number[];
}

class Writer {
	private readonly lines: string[] = [];
	private line: string[] = [];
	readonly warnings: SpcImportWarning[] = [];

	// `parser.ts`'s state, as far as it decides which bytes the text emits.
	private channel = 0;
	private prevChannel = 0;
	private prevNoteLength = -1;
	private octave = 4;
	private readonly q = new Array<number>(9).fill(0x7f);
	private readonly updateQ = new Array<boolean>(9).fill(true);
	private readonly instrument = new Array<number>(9).fill(0);
	private readonly transposeMap = new Array<number>(256).fill(0);
	/** What the last token was, for the `|` that stops a tie or a rest being folded in. */
	private last: "note" | "rest" | "other" = "other";

	/** Each loop body's label, `(n)`, and each remote body's, `(!n)`. */
	private readonly loopLabels = new Map<number, number>();
	private readonly remoteLabels = new Map<number, number>();
	private readonly defined = new Set<number>();

	constructor(
		private readonly song: AmkSong,
		private readonly bodies: ReadonlyMap<number, NspcTrack>,
		private readonly sampleCount: number,
	) {
		DEFAULT_TRANSPOSE.forEach((value, index) => {
			this.transposeMap[index] = value;
		});
	}

	warn(code: SpcImportWarning["code"], channel: number, address: number, bytes: readonly number[] = []): void {
		this.warnings.push({ code, channel, address, bytes: [...bytes] });
	}

	put(token: string, kind: "note" | "rest" | "other" = "other"): void {
		this.line.push(token);
		this.last = kind;
		if (this.line.join(" ").length > 96) {
			this.newLine();
		}
	}

	newLine(): void {
		if (this.line.length) {
			this.lines.push(this.line.join(" "));
			this.line = [];
		}
	}

	raw(text: string): void {
		this.newLine();
		this.lines.push(text);
		this.last = "other";
	}

	text(): string {
		this.newLine();
		return this.lines.join("\n");
	}

	labels(plan: Plan): void {
		plan.remoteBodies.forEach((address, i) => this.remoteLabels.set(address, i + 1));
		// `(n)` keeps its body under n + 1 and `(!n)` under n (`parseLabelLoop`), so loop labels start
		// past the remote ones.
		const first = plan.remoteBodies.length;
		plan.loopBodies.forEach((address, i) => this.loopLabels.set(address, first + i));
	}

	/** The channel the compiler is writing to: 8 inside a body. */
	private get current(): number {
		return this.channel;
	}

	/** The channel a body is called from, for the rules that look through a body to it. */
	private get owner(): number {
		return this.channel === 8 ? this.prevChannel : this.channel;
	}

	enterChannel(channel: number): void {
		this.newLine();
		this.put(`#${channel}`);
		this.channel = channel;
		this.prevChannel = channel;
		this.q[8] = this.q[channel];
		this.updateQ[8] = this.updateQ[channel];
		this.prevNoteLength = -1;
		this.octave = -1;
	}

	/** `parseQuantization`. */
	private setQ(value: number): void {
		this.put(`q${hex2(value)}`);
		this.q[this.owner] = value;
		this.updateQ[this.owner] = true;
		this.q[8] = value;
		this.updateQ[8] = true;
	}

	/** `@n` where it emits `$DA n` and nothing else; the instrument the compiler then transposes by. */
	private setInstrument(value: number): void {
		this.put(`@${value}`);
		this.instrument[this.current] = value;
	}

	private resetLength(): void {
		this.prevNoteLength = -1;
	}

	/** The `#N` that makes the compiler write a duration byte it would leave out. */
	private forceLength(address: number): boolean {
		if (this.channel === 8) {
			this.warn("unwritable-length", -1, address);
			return false;
		}

		this.enterChannel(this.channel);
		return true;
	}

	/** The written pitch the compiler turns into `byte`, under the instrument it holds. */
	private letter(byte: number, address: number): string | null {
		let instrument = this.instrument[this.current];
		if (isDrum(instrument)) {
			this.put(`@${NO_DRUM}`);
			this.instrument[this.current] = NO_DRUM;
			instrument = NO_DRUM;
		}

		const written = byte + this.transposeMap[instrument];
		return this.spell(written, address);
	}

	private spell(written: number, address: number): string | null {
		const above = written - NOTE_MIN;
		const octave = Math.floor(above / 12) + 1;
		const semitone = above - (octave - 1) * 12;
		if (octave < 0 || octave > TOP_OCTAVE) {
			this.warn("unwritable-note", this.channel, address, [written]);
			return null;
		}

		if (octave !== this.octave) {
			if (this.octave >= 0 && octave === this.octave + 1) {
				this.put(">");
			} else if (this.octave >= 0 && octave === this.octave - 1) {
				this.put("<");
			} else {
				this.put(`o${octave}`);
			}

			this.octave = octave;
		}

		const natural = PITCH_TABLE.indexOf(semitone);
		if (natural >= 0) {
			return String.fromCharCode(0x61 + natural);
		}

		return `${String.fromCharCode(0x61 + PITCH_TABLE.indexOf(semitone - 1))}+`;
	}

	/**
	 * One note, tie or rest. `long` is a note of `$80` ticks or more the bytes hold as `emitNote`
	 * writes one: a `$60` frame whose duration byte is always there, `$60`-tick ties, and the rest.
	 */
	note(event: Extract<NspcEvent, { kind: "note" }>, long: LongNote | null = null): void {
		const cur = this.current;
		// The length and `q` bytes first, so a `#N` or `q` goes in front of everything else the note needs.
		let length = event.length ?? this.prevNoteLength;
		if (event.q !== null) {
			if (event.q < 1 || event.q > 0x7f) {
				this.warn("unwritable-q", this.channel, event.at, [event.q]);
			} else if (!this.updateQ[cur] || this.q[cur] !== event.q) {
				this.setQ(event.q);
			}
		} else if (this.updateQ[cur]) {
			this.warn("unwritable-q", this.channel, event.at);
		}

		if (long) {
			length = long.total;
		} else if (
			event.length !== null &&
			event.q === null &&
			event.length === this.prevNoteLength &&
			!this.updateQ[cur]
		) {
			this.forceLength(event.at);
		} else if (event.length === null && (this.prevNoteLength < 1 || this.updateQ[this.current])) {
			this.warn("unwritable-length", this.channel, event.at);
			length = this.prevNoteLength > 0 ? this.prevNoteLength : 1;
		}

		if (length < 1) {
			length = 1;
		}

		let token: string;
		let kind: "note" | "rest" = "note";
		const byte = event.byte;
		if (byte === NOTE_TIE) {
			token = "^";
		} else if (byte >= NOTE_REST && byte < 0xd0) {
			if (byte !== NOTE_REST) {
				this.warn("unwritable-note", this.channel, event.at, [byte]);
			}

			token = "r";
			kind = "rest";
		} else if (byte >= 0xd0) {
			const drum = FIRST_PERCUSSION_INSTRUMENT + (byte - 0xd0);
			if (!isDrum(drum)) {
				this.warn("unwritable-note", this.channel, event.at, [byte]);
				token = "r";
				kind = "rest";
			} else {
				if (this.instrument[cur] !== drum) {
					this.put(`@${drum}`);
					this.instrument[cur] = drum;
				}

				token = this.spell(this.octave >= 1 ? NOTE_MIN + (this.octave - 1) * 12 : NOTE_MIN + 36, event.at) ?? "c";
				const sfx = this.owner === 6 || this.owner === 7;
				if (!sfx) {
					this.instrument[cur] = 0xff;
				}
			}
		} else {
			token = this.letter(byte, event.at) ?? "r";
		}

		// A tie or a rest straight after a note, tie or rest would be folded into it.
		const folds = (token === "^" && this.last !== "other") || (token === "r" && this.last === "rest");
		if (folds) {
			this.put("|");
		}

		this.put(`${token}${spellTicks(length)}`, kind);
		this.prevNoteLength = long ? long.remainder : length;
		if (this.updateQ[cur]) {
			this.updateQ[cur] = false;
			this.updateQ[8] = false;
		}
	}

	command(event: Extract<NspcEvent, { kind: "command" }>): void {
		const [command, value] = event.bytes;
		if (!event.known) {
			this.warn("unknown-command", this.channel === 8 ? -1 : this.channel, event.at, event.bytes);
		}

		if (command < 0xda || command === 0xff || (command === 0xfa && value === 0x05)) {
			this.warn("unwritable-command", this.channel === 8 ? -1 : this.channel, event.at, event.bytes);
			this.put(`; ${hexBytes(event.bytes)}`);
			this.newLine();
			return;
		}

		if (command === 0xda && event.bytes.length === 2 && this.instrumentWritable(value)) {
			this.setInstrument(value);
			return;
		}

		const named = event.known ? namedCommand(event.bytes) : null;
		if (named) {
			this.put(named);
			return;
		}

		// `|` ends the run, so a command whose length the compiler does not expect stays its own.
		this.put(hexBytes(event.bytes));
		if (!event.known) {
			this.put("|");
		}
	}

	private instrumentWritable(value: number): boolean {
		if (value <= 18) {
			return INSTRUMENT_TO_SAMPLE[value] < this.sampleCount;
		}

		return value >= FIRST_CUSTOM_INSTRUMENT && (value - FIRST_CUSTOM_INSTRUMENT) * 6 < this.song.instruments.length;
	}

	superloop(event: Extract<NspcEvent, { kind: "superloop" }>, nextHasQ: boolean): void {
		if (nextHasQ) {
			// `[[` and `]]` forget the length and ask for a `q`, as the raw bytes do not.
			this.put(event.count === 0 ? "[[" : `]]${event.count + 1}`);
			if (this.channel < 8) {
				this.updateQ[this.channel] = true;
			}

			this.updateQ[8] = true;
			this.resetLength();
			return;
		}

		this.put(`$E6 $${hex2(event.count)}`);
	}

	/** `(n)[ … ]m` at a body's first call, `(n)m` after. */
	call(event: Extract<NspcEvent, { kind: "call" }>, define: boolean): void {
		if (this.channel === 8) {
			this.warn("unwritable-loop", -1, event.at, [0xe9, event.target & 0xff, event.target >> 8, event.count]);
			return;
		}

		if (event.count < 1) {
			this.warn("unwritable-loop", this.channel, event.at, [0xe9, event.target & 0xff, event.target >> 8, 0]);
		}

		const count = Math.max(1, event.count);
		const remote = this.remoteLabels.get(event.target);
		const label = this.loopLabels.get(event.target) ?? (remote !== undefined ? remote - 1 : undefined);
		const body = this.bodies.get(event.target);
		if (label === undefined || body === undefined || label < 0) {
			this.warn("unwritable-loop", this.channel, event.at, [0xe9, event.target & 0xff, event.target >> 8, count]);
			return;
		}

		this.updateQ[this.channel] = true;
		this.updateQ[8] = true;
		this.resetLength();
		if (!define) {
			this.put(`(${label})${count}`);
			return;
		}

		this.defined.add(event.target);
		this.newLine();
		this.put(`(${label})[`);
		this.prevChannel = this.channel;
		this.channel = 8;
		this.instrument[8] = this.instrument[this.prevChannel];
		this.track(body, -1);
		this.put(`]${count}`);
		this.updateQ[8] = true;
		this.resetLength();
		this.channel = this.prevChannel;
		this.newLine();
	}

	remote(event: Extract<NspcEvent, { kind: "remote" }>): void {
		const { target, type, argument } = event;
		if (target === 0 && argument === 0 && (type === 0 || type === 7 || type === 8)) {
			this.put(`(!!${type === 0 ? 0 : type === 8 ? -1 : 1})`);
			return;
		}

		const label =
			target === ((this.song.loopBlock - 1) & 0xffff)
				? 0
				: (this.remoteLabels.get(target) ??
					(this.loopLabels.has(target) ? this.loopLabels.get(target)! + 1 : undefined));
		const timed = type === 1 || type === 2;
		if (label === undefined || (!timed && argument !== 0)) {
			this.warn("unwritable-remote", this.channel, event.at, [0xfc, target & 0xff, target >> 8, type, argument]);
			return;
		}

		this.put(timed ? `(!${label}, ${type}, $${hex2(argument)})` : `(!${label}, ${type})`);
	}

	/** Writes one track's events; `channel` is `-1` for a body. */
	track(track: NspcTrack, channel: number, from = 0, until = track.events.length, mainAt: number | null = null): void {
		const events = track.events;
		for (let i = from; i < until; i++) {
			const event = events[i];
			if (mainAt !== null && event.at === mainAt) {
				this.put("/");
				this.resetLength();
			}

			switch (event.kind) {
				case "note": {
					const long = longNote(events, i, until, mainAt);
					this.note(event, long);
					i += long?.ties ?? 0;
					break;
				}
				case "command":
					this.command(event);
					break;
				case "superloop":
					this.superloop(event, nextNoteHasQ(events, i + 1));
					break;
				case "call":
					this.call(event, !this.defined.has(event.target));
					break;
				case "remote":
					this.remote(event);
					break;
			}
		}

		if (mainAt !== null && until === events.length && mainAt === track.end - 1) {
			this.put("/");
			this.resetLength();
		}

		void channel;
	}

	/** `(!n)[ … ]` for each body only remote code reaches, above every channel. */
	remoteDefinitions(plan: Plan): void {
		for (const address of plan.remoteBodies) {
			const body = this.bodies.get(address);
			if (!body) {
				continue;
			}

			this.newLine();
			this.put(`(!${this.remoteLabels.get(address)})[`);
			this.prevChannel = this.channel;
			this.channel = 8;
			for (const event of body.events) {
				if (event.kind === "command") {
					this.command(event);
				} else {
					this.warn("unwritable-remote", -1, event.at);
				}
			}

			this.put("]");
			this.channel = this.prevChannel;
			this.updateQ[8] = true;
			this.resetLength();
			this.defined.add(address);
		}

		this.newLine();
	}
}

/** A note `emitNote` split into `$60`-tick frames: how long it is, and the frame it ends on. */
interface LongNote {
	total: number;
	remainder: number;
	/** How many tie events it takes up after the note. */
	ties: number;
}

/** The frame `emitNote` writes notes of `$80` ticks and up in (`parser.ts`, `emitNote`). */
const FRAME = 0x60;
const LONG = 0x80;

/**
 * The note at `index` and the ties after it, where they are a long note as the compiler writes one:
 * the `$60` frame with its duration byte, ties with none, and the last piece with its own byte unless
 * it is a whole frame. Nothing is taken past the main phrase's start.
 */
function longNote(events: readonly NspcEvent[], index: number, until: number, mainAt: number | null): LongNote | null {
	const first = events[index];
	if (first.kind !== "note" || first.length !== FRAME) {
		return null;
	}

	let total = FRAME;
	let remainder = FRAME;
	let ties = 0;
	for (let i = index + 1; i < until; i++) {
		const event = events[i];
		if (event.kind !== "note" || event.byte !== NOTE_TIE || event.q !== null || event.at === mainAt) {
			break;
		}

		if (event.length === null) {
			total += FRAME;
			remainder = FRAME;
			ties++;
			continue;
		}

		if (event.length < FRAME) {
			total += event.length;
			remainder = event.length;
			ties++;
		}

		break;
	}

	return total >= LONG ? { total, remainder, ties } : null;
}

/** Whether the next note in `events` from `from`, before any loop or call, carries a `q` byte. */
function nextNoteHasQ(events: readonly NspcEvent[], from: number): boolean {
	for (let i = from; i < events.length; i++) {
		const event = events[i];
		if (event.kind === "note") {
			return event.q !== null;
		}

		if (event.kind !== "command" && event.kind !== "remote") {
			return false;
		}
	}

	return false;
}

/** Which bodies the kept channels call, and in what order they must be defined. */
function planBodies(song: AmkSong, kept: readonly (AmkChannel | null)[]): Plan {
	const calls = new Set<number>();
	const remotes = new Set<number>();
	for (const channel of kept) {
		for (const event of channel?.events ?? []) {
			if (event.kind === "call") {
				calls.add(event.target);
			}
		}
	}

	const visit = (track: NspcTrack): void => {
		for (const event of track.events) {
			if (event.kind === "remote" && event.target !== 0) {
				remotes.add(event.target);
			}
		}
	};

	kept.forEach((channel) => channel && visit(channel));
	for (const body of song.bodies) {
		if (calls.has(body.start)) {
			visit(body);
		}
	}

	const addresses = song.bodies.map((body) => body.start);
	return {
		loopBodies: addresses.filter((address) => calls.has(address)),
		remoteBodies: addresses.filter((address) => remotes.has(address) && !calls.has(address)),
	};
}

/** The song as MML. */
export function writeAmkSong(options: AmkWriteOptions): AmkWriteResult {
	const { song, samples } = options;
	const keep = options.keep ?? new Array<boolean>(8).fill(true);
	const kept = song.channels.map((channel, i) => (keep[i] ? channel : null));
	const bodies = new Map(song.bodies.map((body) => [body.start, body]));
	const sampleNames = samples.samples.map((sample) => sample.name);
	const writer = new Writer(song, bodies, sampleNames.length);
	const plan = planBodies(song, kept);
	writer.labels(plan);

	writer.raw(MARKERS[song.dialect]);
	for (const line of options.notice ?? []) {
		writer.raw(`; ${line.replace(/[\r\n]+/g, " ")}`);
	}

	const tags = options.tags ?? {};
	const tagLines = (["title", "game", "author", "comment"] as const)
		.map((key) => [key, tag(tags[key])] as const)
		.filter(([, value]) => value !== null)
		.map(([key, value]) => `\t#${key} "${value}"`);
	if (tagLines.length) {
		writer.raw(["#spc", "{", ...tagLines, "}"].join("\n"));
	}

	// The sample list, in SRCN order. An instrument names its sample by the first entry of that name
	// (`readInstrumentSample`), so a later entry an instrument reaches gets a name of its own.
	const instrumentSamples = new Set<number>();
	for (let at = 0; at + 6 <= song.instruments.length; at += 6) {
		instrumentSamples.add(song.instruments[at]);
	}

	sampleNames.forEach((name, srcn) => {
		if (instrumentSamples.has(srcn) && sampleNames.indexOf(name) !== srcn) {
			sampleNames[srcn] = name.replace(/\.brr$/, ` (${srcn}).brr`);
		}
	});

	const group = samples.group;
	const listed = sampleNames.slice(samples.groupLength);
	writer.raw(
		["#samples", "{", ...(group ? [`\t#${group}`] : []), ...listed.map((name) => `\t"${name}"`), "}"].join("\n"),
	);

	if (song.instruments.length) {
		const lines: string[] = ["#instruments", "{"];
		for (let at = 0; at + 6 <= song.instruments.length; at += 6) {
			const source = song.instruments[at];
			let sample: string;
			if (source >= 0x80 && source < 0xa0) {
				sample = `n${hex2(source & 0x1f)}`;
			} else if (source < sampleNames.length) {
				sample = `"${sampleNames[source]}"`;
			} else {
				const stock = INSTRUMENT_TO_SAMPLE.findIndex((srcn, n) => srcn === source && n < 19);
				if (stock < 0) {
					writer.warn("unwritable-instrument", -1, song.address, Array.from(song.instruments.subarray(at, at + 6)));
				}

				sample = `@${Math.max(0, stock)}`;
			}

			lines.push(`\t${sample} ${hexBytes(Array.from(song.instruments.subarray(at + 1, at + 6)))}`);
		}

		lines.push("}");
		writer.raw(lines.join("\n"));
	}

	// `?` ends the phrase list with `$0000` rather than going round again (`parseQMark`).
	if (!song.loops) {
		writer.raw("?");
	}

	writer.remoteDefinitions(plan);

	// The echo size the compiler puts in the prefix is the largest `$F1` delay (`parseHexCommand`).
	if (song.echoSize !== null) {
		let largest = 0;
		const scan = (track: NspcTrack): void => {
			for (const event of track.events) {
				if (event.kind === "command" && event.bytes[0] === 0xf1 && event.bytes.length === 4) {
					largest = Math.max(largest, event.bytes[1]);
				}
			}
		};

		kept.forEach((channel) => channel && scan(channel));
		song.bodies.forEach(scan);
		if (largest !== song.echoSize) {
			writer.warn("echo-size", song.prefixChannel, song.channels[song.prefixChannel]?.start ?? song.address, [
				0xfa,
				0x04,
				song.echoSize,
			]);
		}
	}

	// The channels, each as far as it can go before a call to a body that must wait for another.
	const order = plan.loopBodies;
	let nextBody = 0;
	const cursor = new Array<number>(8).fill(0);
	const started = new Array<boolean>(8).fill(false);
	const done = (ch: number): boolean => !kept[ch] || cursor[ch] >= kept[ch].events.length;
	const definedBefore = new Set<number>();
	let guard = 0;
	while (!kept.every((_, ch) => done(ch)) && guard++ < 10000) {
		let progressed = false;
		for (let ch = 0; ch < 8; ch++) {
			const channel = kept[ch];
			if (!channel || done(ch)) {
				if (channel && !started[ch]) {
					writer.enterChannel(ch);
					started[ch] = true;
				}

				continue;
			}

			let end = cursor[ch];
			const events = channel.events;
			let blocked = false;
			while (end < events.length) {
				const event = events[end];
				if (event.kind === "call" && !definedBefore.has(event.target)) {
					if (order[nextBody] !== event.target) {
						blocked = true;
						break;
					}

					definedBefore.add(event.target);
					nextBody++;
				}

				end++;
			}

			if (end > cursor[ch] || (!started[ch] && !blocked)) {
				writer.enterChannel(ch);
				started[ch] = true;
				writer.track(channel, ch, cursor[ch], end, channel.mainAt);
				cursor[ch] = end;
				progressed = true;
			}
		}

		if (!progressed) {
			// No channel can go on in loop block order: define the next body where it is first
			// called anyway, and say the block will be in another order.
			const ch = kept.findIndex((_, i) => !done(i));
			const event = kept[ch]!.events[cursor[ch]];
			writer.warn("loop-order", ch, event.at);
			if (event.kind === "call") {
				definedBefore.add(event.target);
				const at = order.indexOf(event.target);
				if (at >= 0) {
					order.splice(at, 1);
				}
			}
		}
	}

	return { text: `${writer.text()}\n`, warnings: writer.warnings, sampleNames };
}
