/**
 * A MIDI performance written out as an `#amk 4` song on the stock instruments, or on a sound bank's
 * samples as custom ones, each kept part on a
 * channel of its own or, where the porter lets them, sharing one with parts it never overlaps.
 *
 * Time is the file's quarter note made AddmusicK's 48 ticks, snapped to the porter's grid. Every
 * channel is padded with rests to one bar-rounded end, so none of them drifts against the others
 * when the song repeats. What a MIDI does to a note is written as the command the driver has for it:
 *
 * - velocity as `q7X`, X the nearest of the N-SPC velocity table;
 * - a note's end as a length reaching past it into the silence after, by the two ticks the driver keys
 *   off early or at half gate (`q2X`), so it sounds as long as the file's;
 * - CC7 × CC11 as `v`, with `vD,N` where it moves under a held note;
 * - CC10 as `y` (reversed: AddmusicK's 0 is hard right), with `$DC` under a held note;
 * - the bend in force at the key-on folded into the written pitch, and the bend within the note as
 *   `$DD` slides, each directly after a tied piece of the note that it plays within;
 * - CC1 as `$DE` vibrato at about 5.5 Hz, `$DF` when it returns to 0;
 * - CC91 as one `$EF`/`$F1` echo on the channels that send reverb;
 * - tempo as `t`, on the first channel, at its tick; a loop marker as `/` in every channel.
 */

import {
	DEFAULT_TRANSPOSE,
	FIRST_CUSTOM_INSTRUMENT,
	FIRST_PERCUSSION_INSTRUMENT,
	NOTE_MIN,
	NSPC_VELOCITY_OFFSET,
	TICKS_PER_WHOLE,
	VELOCITY_VALUES,
	WAIT_TIME,
} from "@amk/core/hardcoded-tables";
import { hex2 } from "@amk/core/hex";
import { octaveFor, spellNote } from "@amk/core/mml-text";
import type { InstrumentTables } from "@amk/spc/instruments";
import { highestTrue } from "@amk/spc/pitch";
import { audibleVolume } from "@amk/spc/volume";
import { tailOf } from "../bank/envelope";
import { FULL_GATE, soundingLength, spellRestTicks, spellTicks } from "../mml/lengths";
import { simplify, tagText, tempoForBpm, yForBalance } from "../mml/song-text";
import { type BankOptions, type BankVoice, planBank, withVoices } from "./bank-voices";
import { type DrumSound, GM_PROGRAMS } from "./gm";
import { clashes, packChannels } from "./channels";
import { HIT_QUARTERS, type Part, type PartNote, soundId } from "./parts";
import { type ChannelPerformance, type Performance, type Point, quarterTicks, valueAt } from "./performance";

/** What the writer was asked for. */
export interface SongOptions {
	/** The snap grid, in driver ticks: 1 (exact) to 12 (a sixteenth). */
	grid: number;
	/** The parts to write, on at most eight channels, in part order. */
	keep: readonly string[];
	/** Let parts that never sound at once share a channel; otherwise each part has one. */
	share: boolean;
	/** A stock instrument chosen for a melodic part's sound, by `soundId`, in place of its program's or of the bank's. */
	instruments: ReadonlyMap<string, number>;
	/** The sound the porter chose for a GM drum key in place of `GM_DRUMS`'; the kit's families stay GM's. */
	drums: ReadonlyMap<number, DrumSound>;
	/** Write the reverb send as echo. */
	echo: boolean;
	/** Loop from the file's loop markers, or the whole song. */
	loop: "markers" | "song";
	/** The title when the file has none: the file's own name. */
	fallbackTitle: string | null;
	/** The sound bank the parts are played on; without one they are on the stock instruments. */
	bank?: BankOptions | null;
}

/** A sample of the bank the song plays, as the caller must plan and encode it. */
export interface SongBankSample {
	/** Into the bank's samples. */
	index: number;
	name: string;
	factor: number;
	/** How much of it the song plays, as `heardSample` takes it. */
	frames: number | null;
}

/** Something the writer changed to make the song fit, for the porter to read. */
export type ImportWarning =
	| { code: "truncated"; track: number }
	| { code: "tempo-clamped"; bpm: number; tempo: number }
	| { code: "shifted"; part: string; octaves: number }
	| { code: "folded"; part: string; count: number }
	| { code: "merged"; part: string; count: number }
	| { code: "unmapped-drums"; count: number }
	| { code: "smpte" };

export interface WrittenSong {
	text: string;
	warnings: ImportWarning[];
	/** The parts written to each channel, in channel order. */
	channels: readonly (readonly string[])[];
	/** The bank's samples the song plays, one a file; empty for a song on the stock set. */
	samples: readonly SongBankSample[];
}

/** AddmusicK's channels. */
export const CHANNEL_LIMIT = 8;

const QUARTER = TICKS_PER_WHOLE / 4;
/** Ticks one written token can hold before the compiler splits it into frames (`noteFrames`). */
const ONE_FRAME = 0x7f;
const MIN_KEY = 24;
const MAX_KEY = 93;
const VIBRATO_HZ = 5.5;
const VIBRATO_DEPTH = 0x60;
const ECHO = "$F1 $02 $30 $00";
const ECHO_SEND = 16;

const isDrum = (instrument: number): boolean =>
	instrument >= FIRST_PERCUSSION_INSTRUMENT && instrument < FIRST_CUSTOM_INSTRUMENT;

/** `t` for a tempo in microseconds per quarter: BPM × 0.4096 − 1 (`units.ts`, `bpm`). */
export function tempoFor(microsPerQuarter: number): { tempo: number; bpm: number; clamped: boolean } {
	return tempoForBpm(60_000_000 / microsPerQuarter);
}

/** The nearest `q` velocity nybble for a MIDI velocity, against the N-SPC table `#amk 4` uses. */
export function velocityNybble(velocity: number): number {
	let best = 0;
	for (let x = 0; x < 16; x++) {
		const err = Math.abs(VELOCITY_VALUES[NSPC_VELOCITY_OFFSET + x] / 255 - velocity / 127);
		if (err < Math.abs(VELOCITY_VALUES[NSPC_VELOCITY_OFFSET + best] / 255 - velocity / 127)) {
			best = x;
		}
	}

	return best;
}

/** The master volume every song is written at. */
const MASTER = 255;

/** The velocity `q7X` plays at under the N-SPC table. */
const velocityOf = (q: number): number => VELOCITY_VALUES[NSPC_VELOCITY_OFFSET + q];

/**
 * A note's `q` and `v`, raised to the quietest the driver plays at `y` where they would square to
 * nothing (`SST0812`): the volume first, then the velocity where no volume is enough.
 */
function audible(q: number, volume: number, pan: number): { q: number; volume: number } {
	for (let x = q; x < 16; x++) {
		const raised = audibleVolume(velocityOf(x), volume, MASTER, pan);
		if (raised !== null) {
			return { q: x, volume: raised };
		}
	}

	return { q, volume };
}

/** The MIDI keys a stock instrument plays true: the written range, less its transposition and its pitch ceiling. */
export function keyRange(instrument: number, tables: InstrumentTables | null): { low: number; high: number } {
	const transpose = DEFAULT_TRANSPOSE[instrument] ?? 0;
	const entry = tables?.melodic[instrument];
	const ceiling = entry ? highestTrue(entry.tuning, entry.subTuning, 0) : MAX_KEY - MIN_KEY;
	return {
		low: Math.max(MIN_KEY, MIN_KEY + transpose),
		high: Math.min(MAX_KEY, MIN_KEY + transpose + Math.min(ceiling, MAX_KEY - MIN_KEY)),
	};
}

/** The byte a written key is emitted as under an instrument. */
function emitted(key: number, instrument: number): number {
	return NOTE_MIN + key - MIN_KEY - (DEFAULT_TRANSPOSE[instrument] ?? 0);
}

/** Points of a curve within `(from, to)`, and the value at `from` first. */
function within(curve: readonly Point[], from: number, to: number): Point[] {
	const out: Point[] = [{ tick: from, value: valueAt(curve, from) }];
	for (const point of curve) {
		if (point.tick > from && point.tick < to) {
			out.push(point);
		}
	}

	return out;
}

/** A stretch of a note as one written token: the key-on, or a tie, and the slide that follows it. */
interface Piece {
	start: number;
	length: number;
	slide: { duration: number; target: number } | null;
	/** What is left of the volume at the end of the piece, where it fades. */
	fade?: number;
}

/** A note ringing on past its end: for how long, and over how long a fade would silence it (`Infinity` for none). */
interface RingOut {
	ticks: number;
	fade: number;
}

/** One note as the channel will write it. */
interface Written {
	start: number;
	end: number;
	instrument: number;
	/** The written key; a stock drum's is unused. */
	key: number;
	pieces: Piece[];
	/** A kit's hit, which rings to the next one and so has no end to keep. */
	kit: boolean;
	/** How it rings on into the silence after it, in ticks; `null` where it stops at its end. */
	tail: RingOut | null;
	/** The `q`'s velocity nybble. */
	q: number;
	volume: number;
	volumeEnd: number;
	pan: number;
	panEnd: number;
	vibrato: number;
}

/** A command every channel or the first one writes at a tick: a tempo, or the loop point. */
interface Stop {
	tick: number;
	text: string;
	channel: "first" | "all";
}

interface Timebase {
	amk: (tick: number) => number;
	snap: (ticks: number) => number;
}

function timebase(performance: Performance, grid: number): Timebase {
	const scale = QUARTER / quarterTicks(performance);
	return {
		amk: (tick) => tick * scale,
		snap: (ticks) => Math.round(ticks / grid) * grid,
	};
}

/** Bar starts in driver ticks, through `end` and one bar past it. */
function barStarts(performance: Performance, time: Timebase, end: number): number[] {
	const meters = performance.meters.map((m) => ({
		at: Math.round(time.amk(m.tick)),
		bar: Math.max(1, Math.round((m.numerator * TICKS_PER_WHOLE) / m.denominator)),
	}));
	const out: number[] = [];
	let at = 0;
	let index = 0;
	while (at <= end) {
		out.push(at);
		while (index + 1 < meters.length && meters[index + 1].at <= at) {
			index++;
		}

		const next = at + meters[index].bar;
		const change = meters[index + 1]?.at;
		at = change !== undefined && change > at && change < next ? change : next;
	}

	out.push(at);
	return out;
}

interface PartPlan {
	part: Part;
	notes: Written[];
	reverb: boolean;
}

/** A channel: the parts it holds, and their notes as one stream. */
interface ChannelPlan {
	parts: readonly Part[];
	notes: Written[];
	reverb: boolean;
}

function planPart(
	part: Part,
	channel: ChannelPerformance,
	options: SongOptions,
	time: Timebase,
	tables: InstrumentTables | null,
	songEnd: number,
	loopAt: number | null,
	tempoAt: (tick: number) => number,
	voiceOf: (part: Part, note: PartNote) => BankVoice | null,
	warnings: ImportWarning[],
): PartPlan {
	const soundOf = (note: PartNote): DrumSound | null => (note.drum ? (options.drums.get(note.key) ?? note.drum) : null);
	const instrumentOf = (note: PartNote): number =>
		voiceOf(part, note)?.instrument ??
		soundOf(note)?.instrument ??
		options.instruments.get(soundId(part.id, note)) ??
		GM_PROGRAMS[note.program] ??
		0;

	// Snap, then let no two notes start together and none run into the next.
	interface Snapped {
		note: PartNote;
		start: number;
		end: number;
	}
	const snapped: Snapped[] = [];
	let merged = 0;
	for (const note of part.notes) {
		const start = time.snap(time.amk(note.start));
		const end = Math.max(start + options.grid, time.snap(time.amk(note.end)));
		if (start >= songEnd) {
			continue;
		}

		if (snapped.length > 0 && snapped[snapped.length - 1].start === start) {
			merged++;
			continue;
		}

		snapped.push({ note, start, end: Math.min(end, songEnd) });
	}

	for (let i = 0; i < snapped.length; i++) {
		const next = snapped[i + 1]?.start ?? songEnd;
		const current = snapped[i];
		current.end = part.drums ? Math.min(next, current.start + HIT_QUARTERS * QUARTER) : Math.min(current.end, next);
	}

	if (merged > 0) {
		warnings.push({ code: "merged", part: part.id, count: merged });
	}

	// A note across the loop point is struck again there, so the repeat starts on a key-on.
	if (loopAt !== null) {
		for (let i = 0; i < snapped.length; i++) {
			const s = snapped[i];
			if (s.start < loopAt && s.end > loopAt) {
				snapped.splice(i + 1, 0, { note: s.note, start: loopAt, end: s.end });
				s.end = loopAt;
			}
		}
	}

	// The octave shift that leaves fewest notes outside their instrument's range, and folds the rest.
	const pitched = snapped.filter((s) => !isDrum(instrumentOf(s.note)));
	const bendAt = (tick: number): number => Math.round(valueAt(channel.bend, tick));
	const baseKey = (s: Snapped): number => {
		const voice = voiceOf(part, s.note);
		return s.note.drum
			? (voice?.key ?? soundOf(s.note)?.key ?? s.note.key)
			: s.note.key + bendAt(s.note.start) + (voice?.offset ?? 0);
	};
	const placed = pitched.map((s) => ({ range: keyRange(instrumentOf(s.note), tables), key: baseKey(s) }));
	const outside = (octaves: number): number =>
		placed.filter(({ range, key }) => key + octaves * 12 < range.low || key + octaves * 12 > range.high).length;
	let shift = 0;
	if (!part.drums) {
		for (const octaves of [0, -1, 1, -2, 2, -3, 3]) {
			if (outside(octaves) < outside(shift)) {
				shift = octaves;
			}
		}
	}

	if (shift !== 0) {
		warnings.push({ code: "shifted", part: part.id, octaves: shift });
	}

	const volumeOf = (tick: number): number =>
		Math.round((255 * valueAt(channel.volume, tick) * valueAt(channel.expression, tick)) / (127 * 127));
	// GM pans at constant power, the left cos θ and the right sin θ over CC10's quarter turn.
	const panOf = (tick: number): number => {
		const angle = (valueAt(channel.pan, tick) / 127) * (Math.PI / 2);
		return yForBalance(Math.cos(angle) / (Math.cos(angle) + Math.sin(angle)));
	};
	let folded = 0;
	const notes: Written[] = [];
	for (const s of snapped) {
		const instrument = instrumentOf(s.note);
		const length = s.end - s.start;
		const startTick = s.note.start;
		const endTick = Math.max(startTick, s.note.end - 1);
		// A note the file plays at no volume is a rest.
		if (length <= 0 || (volumeOf(startTick) === 0 && volumeOf(endTick) === 0)) {
			continue;
		}

		let key = baseKey(s) + shift * 12;
		let pieces: Piece[] = [{ start: 0, length, slide: null }];
		if (!isDrum(instrument)) {
			const range = keyRange(instrument, tables);
			const before = key;
			while (key < range.low) {
				key += 12;
			}

			while (key > range.high && key - 12 >= range.low) {
				key -= 12;
			}

			if (key !== before) {
				folded++;
			}

			if (!s.note.drum) {
				pieces = slidePieces(s, length, key, instrument, channel, time, tables);
			}
		}

		// A vibrato swings either side of the note, so one at the edge of the range would leave it.
		const bytes = [emitted(key, instrument), ...pieces.flatMap((piece) => (piece.slide ? [piece.slide.target] : []))];
		const range = isDrum(instrument) ? null : keyRange(instrument, tables);
		const edge =
			range !== null &&
			bytes.some((byte) => byte <= emitted(range.low, instrument) || byte >= emitted(range.high, instrument));
		const modulation = edge ? 0 : valueAt(channel.modulation, startTick);
		const pan = panOf(startTick);
		const voice = voiceOf(part, s.note);
		const loudness = voice?.volume ?? 1;
		const panEnd = panOf(endTick);
		const { q, volume } = audible(velocityNybble(s.note.velocity), Math.round(volumeOf(startTick) * loudness), pan);
		const endVolume = Math.round(volumeOf(endTick) * loudness);
		notes.push({
			start: s.start,
			end: s.end,
			instrument,
			key,
			pieces,
			kit: part.drums,
			tail: voice && !part.drums ? ringOut(voice, s.note.key, length, tempoAt(s.end)) : null,
			q,
			volume,
			volumeEnd: endVolume === 0 ? 0 : (audibleVolume(velocityOf(q), endVolume, MASTER, panEnd) ?? endVolume),
			pan,
			panEnd,
			vibrato: modulation === 0 ? 0 : vibratoBytes(modulation, tempoAt(s.start)),
		});
	}

	if (folded > 0) {
		warnings.push({ code: "folded", part: part.id, count: folded });
	}

	const reverb = part.notes.some((note) => valueAt(channel.reverb, note.start) >= ECHO_SEND);
	return { part, notes, reverb };
}

/** Driver ticks a second at a `t`. */
const ticksPerSecond = (tempo: number): number => (500 * (tempo + 1)) / 256;

/**
 * How a note of `length` ticks on a bank's voice rings on. The driver squares `v`, so a straight fade to
 * nothing falls much as a release does: 12 dB by half way and 24 by three quarters, so it is given the time
 * the release takes to fall 30.
 */
function ringOut(voice: BankVoice, key: number, length: number, tempo: number): RingOut | null {
	const rate = ticksPerSecond(tempo);
	const tail = tailOf(voice.envelope, key, length / rate);
	if (!tail) {
		return null;
	}

	const ticks = Math.round(tail.seconds * rate);
	const fade = Math.round((30 / tail.extra) * rate);
	// A release hardly faster than the sound's own fall is left to it.
	return tail.extra * tail.seconds < 12 ? { ticks, fade: Infinity } : { ticks: Math.min(ticks, fade, 255), fade };
}

/** `$DE`'s rate and depth for a modulation wheel value, packed as `rate << 8 | depth`. */
function vibratoBytes(modulation: number, tempo: number): number {
	const rate = Math.min(255, Math.max(1, Math.round((256 * VIBRATO_HZ) / ticksPerSecond(tempo))));
	const depth = Math.max(1, Math.round((modulation / 127) * VIBRATO_DEPTH));
	return (rate << 8) | depth;
}

/**
 * The note cut into tied pieces where the bend moves, each moving piece followed by its `$DD`.
 *
 * The driver picks a `$DD` up only while the note or tie in front of it plays a frame of two ticks
 * or more, and only once the slide before has finished (COMMANDS.html, the `$DD` card). So a moving
 * piece is one frame long (under `$80` ticks), at least three ticks, and its slide two ticks shorter
 * than it; a slide that cannot fit, or whose target the instrument cannot reach, is left out.
 */
function slidePieces(
	s: { note: PartNote; start: number },
	length: number,
	key: number,
	instrument: number,
	channel: ChannelPerformance,
	time: Timebase,
	tables: InstrumentTables | null,
): Piece[] {
	const from = s.note.start;
	const to = s.note.end;
	const curve = within(channel.bend, from, to);
	if (curve.length < 2) {
		return [{ start: 0, length, slide: null }];
	}

	// A held value then a jump is a step, not a ramp: the point before the jump keeps it sharp.
	const line: Point[] = [];
	for (let i = 0; i < curve.length; i++) {
		const tick = Math.max(0, time.amk(curve[i].tick) - time.amk(from));
		if (i > 0 && tick - line[line.length - 1].tick > 2) {
			line.push({ tick: tick - 1, value: curve[i - 1].value });
		}

		line.push({ tick, value: curve[i].value });
	}

	line.push({ tick: length, value: curve[curve.length - 1].value });
	const base = Math.round(curve[0].value);
	const range = keyRange(instrument, tables);
	const top = emitted(range.high, instrument);
	const breaks = simplify(line, 0.5);

	const slides: { at: number; duration: number; target: number }[] = [];
	for (let i = 0; i + 1 < breaks.length && slides.length < 16; i++) {
		const a = breaks[i];
		const b = breaks[i + 1];
		const semis = Math.round(b.value) - base;
		const was = slides.length > 0 ? slides[slides.length - 1].target : emitted(key, instrument);
		const target = emitted(key + semis, instrument);
		if (target === was || Math.round(b.value) === Math.round(a.value)) {
			continue;
		}

		if (target < NOTE_MIN || target > top) {
			continue;
		}

		slides.push({ at: Math.round(a.tick), duration: Math.max(1, Math.round(b.tick - a.tick)), target });
	}

	const pieces: Piece[] = [];
	let pos = 0;
	for (let i = 0; i < slides.length; i++) {
		const slide = slides[i];
		const at = Math.max(pos, slide.at);
		const room = Math.min(slides[i + 1]?.at ?? length, length) - at;
		const piece = Math.min(room, ONE_FRAME);
		if (piece < 3 || at >= length) {
			continue;
		}

		if (at > pos) {
			pieces.push({ start: pos, length: at - pos, slide: null });
		}

		pieces.push({
			start: at,
			length: piece,
			slide: { duration: Math.min(slide.duration, piece - 2, 255), target: slide.target },
		});
		pos = at + piece;
	}

	if (pos < length) {
		pieces.push({ start: pos, length: length - pos, slide: null });
	}

	return pieces;
}

/**
 * The pieces of `note` written so that it sounds to its end with silence after it up to `limit`, the
 * tick they reach, and the gate ({@link soundingLength}). One that rings on is held into the silence for
 * as long as it is heard, fading where its release is faster than its own fall. `split` is a note a tempo
 * change ties across.
 */
function soundedPieces(note: Written, limit: number, split: boolean): { pieces: Piece[]; end: number; gate: number } {
	const length = note.end - note.start;
	const last = note.pieces.at(-1);
	if (note.kit || !last) {
		return { pieces: note.pieces, end: note.end, gate: FULL_GATE };
	}

	const whole = note.pieces.length === 1 && last.slide === null && !split;
	const room = Math.max(0, limit - note.end);
	const ringing = Math.min(note.tail?.ticks ?? 0, room);
	const { ticks, gate } =
		ringing > WAIT_TIME ? { ticks: length + ringing, gate: FULL_GATE } : soundingLength(length, room, whole);
	const more = ticks - length;
	const pieces = note.pieces.slice(0, -1);
	if (note.tail && ringing > WAIT_TIME && note.tail.fade !== Infinity) {
		pieces.push(last, { start: length, length: more, slide: null, fade: Math.max(0, 1 - more / note.tail.fade) });
	} else if (last.slide && last.length + more > ONE_FRAME) {
		// A slide plays within one frame, so what does not fit in it is tied on.
		pieces.push(last, { start: length, length: more, slide: null });
	} else {
		pieces.push({ ...last, length: last.length + more });
	}

	return { pieces, end: note.start + ticks, gate };
}

/** Writes one channel's text: its notes, the rests between them, and the commands each one needs. */
class ChannelText {
	private readonly lines: string[][] = [[]];
	private cursor = 0;
	private bar = 0;
	private stop = 0;
	private instrument: number | null = null;
	private octave: number | null = null;
	private volume: number | null = null;
	private pan: number | null = null;
	private q: string | null = null;
	private vibrato = 0;
	/** Each note as it is written: its pieces, the tick they reach and its gate. */
	private sounded: { pieces: Piece[]; end: number; gate: number }[] = [];
	/** The next note to write, whose settings a rest at the start or after the loop point states first. */
	private next = 0;

	constructor(
		private readonly bars: readonly number[],
		private readonly stops: readonly Stop[],
		private readonly notes: readonly Written[],
	) {}

	/** The channel's text: its notes, then rests to `end`. */
	write(end: number): string {
		// A channel that ever turns vibrato on states it at the start, so the repeat does not inherit it.
		this.vibrato = this.notes.some((note) => note.vibrato !== 0) ? -1 : 0;
		this.sounded = this.notes.map((note, i) => {
			const stop = this.stops.find((s) => s.tick >= note.end)?.tick ?? end;
			const split = this.stops.some((s) => s.tick > note.start && s.tick < note.end);
			return soundedPieces(note, Math.min(end, stop, this.notes[i + 1]?.start ?? end), split);
		});
		this.settings();
		for (const note of this.notes) {
			this.note(note);
			this.next++;
		}

		this.rest(end);
		return this.lines
			.filter((line) => line.length > 0)
			.map((line) => line.join(" "))
			.join("\n");
	}

	/**
	 * The next note's instrument, volume, pan and vibrato, written ahead of the rest in front of it, so
	 * the start of the song and of its repeat are not left under what the end of the pass set (`SST0511`).
	 */
	private settings(): void {
		const note = this.notes[this.next];
		if (!note) {
			return;
		}

		// `@21`-`@29` emit no byte, so in front of a rest a drum channel states `@0`, which does.
		if (isDrum(note.instrument) && note.start > this.cursor) {
			this.push("@0");
			this.instrument = 0;
		} else {
			this.instrumentFor(note);
		}

		this.volumeFor(note);
		this.panFor(note);
		this.vibratoFor(note);
		// A rest takes the `q` folded into its length byte, so the one in front of the note states it.
		this.qFor(note);
	}

	private qFor(note: Written): void {
		const q = `q${this.sounded[this.next].gate}${note.q.toString(16).toUpperCase()}`;
		if (this.q !== q) {
			this.push(q);
			this.q = q;
		}
	}

	private instrumentFor(note: Written): void {
		// A drum is written before every hit: on #0-#5 the compiler forgets it after one (COMMANDS.html §2.3).
		if (isDrum(note.instrument) || this.instrument !== note.instrument) {
			this.push(`@${note.instrument}`);
			this.instrument = note.instrument;
		}
	}

	private volumeFor(note: Written): void {
		if (this.volume !== note.volume) {
			this.push(`v${note.volume}`);
			this.volume = note.volume;
		}
	}

	private panFor(note: Written): void {
		if (this.pan !== note.pan) {
			this.push(`y${note.pan}`);
			this.pan = note.pan;
		}
	}

	private vibratoFor(note: Written): void {
		if (this.vibrato !== note.vibrato) {
			this.push(note.vibrato === 0 ? "$DF" : `$DE $00 $${hex2(note.vibrato >> 8)} $${hex2(note.vibrato & 0xff)}`);
			this.vibrato = note.vibrato;
		}
	}

	private push(token: string): void {
		this.lines[this.lines.length - 1].push(token);
	}

	/** A new line for each bar that starts at or before `tick`. */
	private reach(tick: number): void {
		let crossed = false;
		while (this.bar < this.bars.length && this.bars[this.bar] <= tick) {
			crossed = crossed || this.bars[this.bar] > 0;
			this.bar++;
		}

		if (crossed && this.lines[this.lines.length - 1].length > 0) {
			this.lines.push([]);
		}
	}

	/** The commands due at or before `tick`; the loop point forgets what was in force, so the repeat restates it. */
	private flush(tick: number): void {
		while (this.stop < this.stops.length && this.stops[this.stop].tick <= tick) {
			const stop = this.stops[this.stop++];
			this.push(stop.text);
			if (stop.text.startsWith("/")) {
				this.instrument = this.octave = this.volume = this.pan = this.q = null;
				this.vibrato = -1;
				this.settings();
			}
		}
	}

	private nextBoundary(after: number, limit: number): number {
		const bar = this.bars.find((b) => b > after) ?? limit;
		const stop = this.stops.find((s) => s.tick > after)?.tick ?? limit;
		return Math.min(limit, bar, stop);
	}

	rest(until: number): void {
		this.flush(this.cursor);
		while (this.cursor < until) {
			const next = this.nextBoundary(this.cursor, until);
			this.reach(this.cursor);
			this.push(`r${spellRestTicks(next - this.cursor)}`);
			this.cursor = next;
			this.flush(this.cursor);
		}

		this.reach(this.cursor);
	}

	opening(tokens: readonly string[]): void {
		for (const token of tokens) {
			this.push(token);
		}
	}

	private setOctave(octave: number): void {
		if (this.octave === octave) {
			return;
		}

		if (this.octave !== null && Math.abs(this.octave - octave) === 1) {
			this.push(octave > this.octave ? ">" : "<");
		} else {
			this.push(`o${octave}`);
		}

		this.octave = octave;
	}

	private note(note: Written): void {
		this.rest(note.start);
		const drum = isDrum(note.instrument);
		this.instrumentFor(note);
		this.volumeFor(note);

		const length = note.end - note.start;
		if (Math.abs(note.volumeEnd - note.volume) >= 12 && length >= 4) {
			this.push(`v${Math.min(255, length)},${note.volumeEnd}`);
			this.volume = note.volumeEnd;
		}

		this.panFor(note);
		if (Math.abs(note.panEnd - note.pan) >= 2 && length >= 4) {
			this.push(`$DC $${hex2(Math.min(255, length))} $${hex2(note.panEnd)}`);
			this.pan = note.panEnd;
		}

		this.vibratoFor(note);
		this.qFor(note);

		// A stock drum plays its own pitch, so it is written as a `c` in whatever octave is in force.
		const written = drum ? NOTE_MIN + 12 * ((this.octave ?? 4) - 1) : NOTE_MIN + note.key - MIN_KEY;
		const octave = drum ? (this.octave ?? 4) : (octaveFor(written) ?? 4);
		this.setOctave(octave);
		const letter = drum ? "c" : (spellNote(written, octave) ?? "c");

		const { pieces, end } = this.sounded[this.next];
		pieces.forEach((piece, index) => {
			const at = note.start + piece.start;
			if (index > 0) {
				this.flush(at);
			}

			if (piece.fade !== undefined) {
				this.volume = Math.round((this.volume ?? 0) * piece.fade);
				this.push(`v${piece.length},${this.volume}`);
			}

			// A tempo inside a still piece splits it with a tie; inside a moving one it waits for the slide.
			const cuts = piece.slide
				? []
				: this.stops
						.slice(this.stop)
						.filter((s) => s.tick > at && s.tick < at + piece.length)
						.map((s) => s.tick);
			let from = at;
			for (const cut of [...cuts, at + piece.length]) {
				const head = from === note.start ? letter : "^";
				this.push(`${head}${spellTicks(cut - from)}`);
				if (cut < at + piece.length) {
					this.flush(cut);
				}

				from = cut;
			}

			if (piece.slide) {
				this.push(`$DD $00 $${hex2(piece.slide.duration)} $${hex2(piece.slide.target)}`);
			}
		});

		this.cursor = end;
	}
}

/**
 * The parts sharing a channel as one stream of notes, in order of start. Where one part hands over
 * to another, the earlier note is trimmed to meet the later; two struck together keep the first, and
 * the other is counted with its part's merged notes.
 */
function mergePlans(plans: readonly PartPlan[], warnings: ImportWarning[]): ChannelPlan {
	const tagged = plans.flatMap((plan) => plan.notes.map((note) => ({ note, part: plan.part.id })));
	tagged.sort((a, b) => a.note.start - b.note.start);
	const notes: Written[] = [];
	const dropped = new Map<string, number>();
	for (const { note, part } of tagged) {
		const last = notes.at(-1);
		if (last?.start === note.start) {
			dropped.set(part, (dropped.get(part) ?? 0) + 1);
			continue;
		}

		if (last && last.end > note.start) {
			trimTo(last, note.start);
		}

		notes.push(note);
	}

	for (const [part, count] of dropped) {
		warnings.push({ code: "merged", part, count });
	}

	return { parts: plans.map((plan) => plan.part), notes, reverb: plans.some((plan) => plan.reverb) };
}

/**
 * A note cut to end at `end`: its pieces cut with it, and a slide kept only where its piece still
 * has room for it (`slidePieces`).
 */
function trimTo(note: Written, end: number): void {
	const length = end - note.start;
	note.end = end;
	const kept: Piece[] = [];
	for (const piece of note.pieces) {
		if (piece.start >= length) {
			break;
		}

		const room = Math.min(piece.length, length - piece.start);
		const slide =
			piece.slide && room >= 3 ? { ...piece.slide, duration: Math.min(piece.slide.duration, room - 2) } : null;
		kept.push({ start: piece.start, length: room, slide });
	}

	note.pieces = kept;
}

/**
 * The voices the plans strike a note on, numbered afresh from `@30`: every note of a voice may have
 * been merged away, silent or past the song's end, and an instrument nothing plays would cost its sample.
 */
function settleVoices(voices: readonly BankVoice[], plans: readonly ChannelPlan[]): BankVoice[] {
	const notes = plans.flatMap((plan) => plan.notes);
	const struck = new Set(notes.map((note) => note.instrument));
	const used = voices.filter((voice) => struck.has(voice.instrument));
	const numbers = new Map(used.map((voice, i) => [voice.instrument, FIRST_CUSTOM_INSTRUMENT + i]));
	for (const note of notes) {
		note.instrument = numbers.get(note.instrument) ?? note.instrument;
	}

	return used.map((voice, i) => ({ ...voice, instrument: FIRST_CUSTOM_INSTRUMENT + i }));
}

/** `#samples` and `#instruments` for the bank's voices, and the files they need. */
function bankHeader(
	voices: readonly BankVoice[],
	options: BankOptions,
): { lines: string[]; samples: SongBankSample[] } {
	if (voices.length === 0 && !options.optimized) {
		return { lines: [], samples: [] };
	}

	const files = new Map<number, SongBankSample>();
	for (const { sample, factor, frames } of voices) {
		if (!files.has(sample)) {
			files.set(sample, { index: sample, name: options.sampleName(sample), factor, frames });
		}
	}

	const samples = [...files.values()];
	const lines = ["#samples", "{", options.optimized ? "\t#optimized" : "\t#default"];
	lines.push(...samples.map(({ name }) => `\t"${name}"`), "}", "");
	if (voices.length > 0) {
		lines.push("#instruments", "{");
		for (const v of voices) {
			const bytes = [v.adsr1, v.adsr2, 0x7f, v.tuning.multiplier, v.tuning.sub].map((byte) => `$${hex2(byte)}`);
			const label = v.label.replace(/["\\]/g, "");
			lines.push(`\t"${files.get(v.sample)?.name ?? ""}" ${bytes.join(" ")} ; @${v.instrument}, ${label}`);
		}

		lines.push("}", "");
	}

	return { lines, samples };
}

/** The part's line in the song's comments. */
function describe(part: Part): string {
	const voice = `${part.voice + 1}/${part.voices}`;
	const where = part.family
		? `MIDI ch ${part.channel + 1}, ${part.family} ${voice}`
		: `MIDI ch ${part.channel + 1}, voice ${voice}, program ${part.program + 1}`;
	const name = tagText(part.name);
	return name ? `; ${where}: ${name}` : `; ${where}`;
}

/** Writes the kept parts as a song. */
export function writeSong(
	performance: Performance,
	parts: readonly Part[],
	unmappedDrums: number,
	options: SongOptions,
	tables: InstrumentTables | null,
): WrittenSong {
	const warnings: ImportWarning[] = performance.truncated.map((track) => ({ code: "truncated" as const, track }));
	if (unmappedDrums > 0) {
		warnings.push({ code: "unmapped-drums", count: unmappedDrums });
	}

	if (performance.division.kind === "smpte") {
		warnings.push({ code: "smpte" });
	}

	const time = timebase(performance, options.grid);
	const keep = new Set(options.keep);
	const ordered = parts.filter((p) => keep.has(p.id)).map((p) => p.id);
	const shared = (): string[][] =>
		packChannels(parts, ordered, clashes(parts, performance, { bank: options.bank ?? null, drums: options.drums }));
	const layout = (options.share ? shared() : ordered.map((id) => [id])).slice(0, CHANNEL_LIMIT);
	const byId = new Map(parts.map((p) => [p.id, p]));
	const grouped = layout.map((ids) => ids.map((id) => byId.get(id)).filter((p): p is Part => p !== undefined));
	const kept = grouped.flat();

	// The tempo map in driver ticks; an SMPTE file is played at 120 BPM throughout.
	const tempos =
		performance.division.kind === "smpte"
			? [{ tick: 0, ...tempoFor(500_000) }]
			: performance.tempos.map((t) => ({ tick: time.snap(time.amk(t.tick)), ...tempoFor(t.microsPerQuarter) }));
	for (const t of tempos) {
		if (t.clamped) {
			warnings.push({ code: "tempo-clamped", bpm: Math.round(t.bpm), tempo: t.tempo });
		}
	}

	const tempoAt = (tick: number): number => {
		let tempo = tempos[0].tempo;
		for (const t of tempos) {
			if (t.tick <= tick) {
				tempo = t.tempo;
			}
		}

		return tempo;
	};

	const markers = options.loop === "markers" ? performance.loop : null;
	let rawEnd = options.grid;
	for (const part of kept) {
		for (const n of part.notes) {
			const start = time.snap(time.amk(n.start));
			rawEnd = Math.max(rawEnd, start + options.grid, time.snap(time.amk(n.end)));
		}
	}

	const bars = barStarts(performance, time, rawEnd);
	let songEnd = bars.find((b) => b >= rawEnd) ?? rawEnd;
	if (markers?.end != null) {
		songEnd = Math.max(options.grid, time.snap(time.amk(markers.end)));
	}

	const loopTick = markers ? time.snap(time.amk(markers.start)) : null;
	const loopAt = loopTick !== null && loopTick > 0 && loopTick < songEnd ? loopTick : null;

	const bank = options.bank ? planBank(kept, performance, options.instruments, options.bank) : null;
	const ranges = bank ? withVoices(tables, bank.voices) : tables;
	const voiceOf = bank?.voiceOf ?? (() => null);
	const plans = grouped.map((group) =>
		mergePlans(
			group.map((part) => {
				const channel = performance.channels.find((c) => c.channel === part.channel);
				if (!channel) {
					throw new Error(`part ${part.id} has no channel`);
				}

				return planPart(part, channel, options, time, ranges, songEnd, loopAt, tempoAt, voiceOf, warnings);
			}),
			warnings,
		),
	);

	const header = options.bank && bank ? bankHeader(settleVoices(bank.voices, plans), options.bank) : null;

	const echoMask = options.echo
		? plans.reduce((mask, plan, index) => (plan.reverb ? mask | (1 << index) : mask), 0)
		: 0;

	const stops: Stop[] = [];
	for (const t of tempos.slice(1)) {
		if (t.tick < songEnd) {
			stops.push({ tick: t.tick, text: `t${t.tempo}`, channel: "first" });
		}
	}

	if (loopAt !== null) {
		stops.push({ tick: loopAt, text: "/", channel: "all" });
		stops.push({ tick: loopAt, text: `t${tempoAt(loopAt)}`, channel: "first" });
	}

	stops.sort((a, b) => a.tick - b.tick || (a.text === "/" ? -1 : b.text === "/" ? 1 : 0));

	const body = plans.map((plan, index) => {
		const writer = new ChannelText(
			bars.filter((b) => b <= songEnd),
			stops.filter((s) => s.channel === "all" || index === 0),
			plan.notes,
		);
		if (index === 0) {
			writer.opening([
				`w${MASTER}`,
				`t${tempos[0].tempo}`,
				...(echoMask !== 0 ? [`$EF $${hex2(echoMask)} $28 $28`, ECHO] : []),
			]);
		}

		return `#${index} ${plan.parts.map(describe).join("\n")}\n${writer.write(songEnd)}`;
	});

	const title = tagText(performance.title) ?? tagText(options.fallbackTitle);
	const author = tagText(performance.author);
	const spc = [
		"#spc",
		"{",
		...(title ? [`\t#title "${title}"`] : []),
		...(author ? [`\t#author "${author}"`] : []),
		`\t#comment "Imported from MIDI"`,
		"}",
	];

	const text = ["#amk 4", "", ...(header?.lines ?? []), ...spc, "", body.join("\n\n"), ""].join("\n");
	return {
		text,
		warnings,
		channels: plans.map((plan) => plan.parts.map((part) => part.id)),
		samples: header?.samples ?? [],
	};
}
