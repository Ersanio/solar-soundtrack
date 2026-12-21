/**
 * A song the catch-all reconstructed from a DSP trace, written as an `#amk 4` song: one channel for
 * each voice the trace heard, every note on its tick, each sample and envelope a stock instrument or a custom
 * one on the SPC's own BRR, a `t` wherever the tempo changes. It is written flat, for `@amk/optimize` to loop.
 *
 * A note is written at the length and under the `q` that sound as long as the DSP sounded it
 * (`trace-gates.ts`), always at velocity F, whose `$FC` is what {@link planTrace} fitted `v` against. A pitch that moves to other
 * semitones inside a note is a `$DD` for each move; one that swings round them is `$DE`, held until a note
 * without it (`$DF`). A volume, a pan or an envelope that moves inside one is set or faded on a tie there,
 * and the next note states its own again. A fall of `GAIN` the engine lets its notes go with is remote code run in
 * place of the key-off, and `$F4 $09` at the next key-on puts the instrument back. A channel whose notes go in and out of the echo toggles it
 * (`$F4 $03`), and the first channel fades the echo's volume (`$F2`) for the whole song. The loop is `/`
 * in every channel, a note across it struck again there, and right after it each channel states its
 * next note's settings again, so the repeat does not inherit what the pass ended under (`SST0511`).
 * What the DSP did that this cannot say is counted, never hidden.
 */

import { hex2 } from "@amk/core/hex";
import { highestTrue } from "@amk/spc/pitch";
import { FULL_GATE, soundingLength, spellRestTicks, spellTicks } from "../mml/lengths";
import { tagText } from "../mml/song-text";
import { HIGHEST_KEY } from "../tracker/samples";
import type { AmkTextTags } from "./nspc-write";
import type { SpcSamples } from "./samples";
import { ONE_FRAME, gateLengths } from "./trace-gates";
import type { Move } from "./trace-moves";
import { type PlannedNote, type TraceEcho, type TraceInstrument, type TracePlan, pitchTrack } from "./trace-notes";
import { type TraceTempo, stretchAt } from "./trace-tempo";

/** What the reconstruction could not say as the DSP did it. */
export interface TraceImportWarning {
	code: "folded-note" | "pitch-modulation" | "surround" | "missing-sample";
	voice: number;
	/** The written song's tick. */
	tick: number;
}

export interface TraceWriteOptions {
	plan: TracePlan;
	samples: SpcSamples;
	/**
	 * The stock set listed first, `default` or `optimized`, or `null` for none: a song whose own
	 * samples leave no room for one. Left out, the set the SPC itself has, or `default`.
	 */
	group?: string | null;
	/** `FLG`'s noise clock as each noise instrument first played, by instrument. */
	noiseClock?: ReadonlyMap<number, number>;
	tags?: AmkTextTags;
	/** Lines put at the top as comments, already in the porter's language: the reconstructed notice. */
	notice?: readonly string[];
	/** Leave out the volumes and pans that move inside notes, for a song that would not fit ARAM with them. */
	plain?: boolean;
}

export interface TraceWriteResult {
	text: string;
	warnings: TraceImportWarning[];
	/** The custom samples the song plays, by directory entry, which the caller adds to the library. */
	customSamples: number[];
	/** The channel each voice was written on, or `-1`. */
	channels: number[];
}

/** The first custom instrument (`@30`). */
const FIRST_INSTRUMENT = 30;
const NOTE_NAMES = ["c", "c+", "d", "d+", "e", "f", "f+", "g", "g+", "a", "a+", "b"];

/** A pitch swinging round its note at least this many times is a vibrato. */
const VIBRATO_TURNS = 4;

function tag(value: string | undefined): string | null {
	return tagText((value ?? "").replace(/[#;]/g, ""));
}

/** A key folded by octaves into o1 c-o6 a. */
function fold(key: number): number {
	let folded = key;
	while (folded < 0) {
		folded += 12;
	}

	while (folded > HIGHEST_KEY) {
		folded -= 12;
	}

	return folded;
}

/** A move of the pitch inside a note: from `at`, over `ticks`, to `key`. */
export interface Slide {
	at: number;
	ticks: number;
	key: number;
}

export interface Motion {
	slides: Slide[];
	/** `$DE`'s three bytes packed, or 0. */
	vibrato: number;
}

const STILL: Motion = { slides: [], vibrato: 0 };

/** Steps the same way this many frames apart or less are one slide. */
const SLIDE_STEP = 2400;

/** Semitones off a level at which a slide to or from it is still on its way. */
const ARRIVED = 0.15;

/** A note's levels as slides, in frames of the note, each from where the pitch leaves one level to where it is on the next. */
function rampsOf(note: PlannedNote): { from: number; to: number; semis: number }[] {
	const track = pitchTrack(note.from);
	const ramps: { from: number; to: number; semis: number }[] = [];
	let way = 0;
	note.levels.slice(1).forEach((level, i) => {
		const before = note.levels[i];
		const next = note.levels[i + 2]?.frame ?? Infinity;
		const left = track
			.filter((point) => point.frame < level.frame && Math.abs(point.semis - before.semis) <= ARRIVED)
			.at(-1);
		const reached = track.find(
			(point) => point.frame >= level.frame && point.frame < next && Math.abs(point.semis - level.semis) <= ARRIVED,
		);
		// The pitch stays where it was until the reading after the last that was on the level.
		const leaves = left ? Math.max(left.frame, previous(track, level.frame)) : level.frame;
		const from = left && level.frame - left.frame <= SLIDE_STEP ? left.frame : leaves;
		const to = reached && reached.frame - level.frame <= SLIDE_STEP ? reached.frame : level.frame;
		const last = ramps.at(-1);
		const turn = Math.sign(level.semis - before.semis);
		if (last && way === turn && level.frame - before.frame <= SLIDE_STEP) {
			last.to = Math.max(last.to, to);
			last.semis = level.semis;
		} else {
			const steady = track.filter((point) => point.frame > from && point.frame <= level.frame).length <= 1;
			ramps.push({ from: steady ? level.frame : Math.max(from, last?.to ?? 0), to, semis: level.semis });
		}

		way = turn;
	});
	return ramps;
}

/** The reading before a frame. */
function previous(track: readonly { frame: number }[], frame: number): number {
	return track.filter((point) => point.frame < frame).at(-1)?.frame ?? 0;
}

/** The semitones a note is on `frame` frames in. */
function levelAt(note: PlannedNote, frame: number): number {
	return note.levels.filter((level) => level.frame <= frame).at(-1)?.semis ?? note.levels[0].semis;
}

/**
 * The slides of a note written `written` ticks long, from `from` ticks into it. The driver picks a `$DD`
 * up only in the frame in front of it, and only once the slide before has finished, so each has three
 * ticks of its own. One to a key past `ceiling` is left out (`SST0803`).
 */
function slidesOf(note: PlannedNote, key: number, from: number, written: number, ceiling: number): Slide[] {
	const { frames } = note;
	const start = levelAt(note, from * frames);
	const ramps = rampsOf(note);
	const slides: Slide[] = [];
	let current = key;
	ramps.forEach((ramp) => {
		const at = Math.max(slides.length ? slides[slides.length - 1].at + 3 : 1, Math.round(ramp.from / frames) - from);
		const target = key + ramp.semis - start;
		if (ramp.to / frames <= from || at > written - 3 || target === current || target < 0 || target > ceiling) {
			return;
		}

		// A move that starts before the one in front of it is over takes its place.
		const before = slides.at(-1);
		if (before) {
			before.ticks = Math.min(before.ticks, at - before.at - 2);
		}

		const ticks = Math.max(1, Math.min(Math.round((ramp.to - ramp.from) / frames), ONE_FRAME - 2, written - at - 2));
		slides.push({ at, ticks, key: target });
		current = target;
	});
	return slides;
}

/**
 * The vibrato read off how a note's pitch swings round the semitones it is held on, or 0. One that would
 * leave the keys the instrument plays, `low` to `high` being those the note is held on, is left out
 * (`SST0801`).
 */
function vibratoOf(note: PlannedNote, low: number, high: number, ceiling: number): number {
	const track = pitchTrack(note.from);
	const swings: number[] = [];
	const turns: number[] = [];
	let way = 0;
	let extreme = 0;
	track.forEach((point, i) => {
		const lasts = (track[i + 1]?.frame ?? note.from.end - note.from.frame) - point.frame;
		// What passes by on the way to a new level is no swing.
		if (lasts <= PASSING || Math.abs(point.semis - levelAt(note, point.frame)) > 2) {
			return;
		}

		const { semis } = point;
		const turned = way === 0 ? Math.sign(semis - extreme) : Math.sign(semis - extreme) === -way ? -way : 0;
		if (turned !== 0) {
			if (way !== 0) {
				swings.push(extreme);
				turns.push(point.frame);
			}

			way = turned;
		}

		extreme = semis;
	});
	if (turns.length < VIBRATO_TURNS) {
		return 0;
	}

	const sizes = swings.slice(1).map((swing, i) => Math.abs(swing - swings[i]) / 2);
	const gaps = turns.slice(1).map((turn, i) => turn - turns[i]);
	const swing = median(sizes);
	const { frames } = note;
	const cycle = (2 * median(gaps)) / frames;
	if (swing < FAINT) {
		return 0;
	}

	const rate = Math.max(1, Math.min(255, Math.round(256 / Math.max(2, cycle))));
	const fine = Math.round(swing * 256);
	const extent = fine < 0xf1 ? Math.max(1, fine) : 0xf0 | Math.min(15, Math.round(swing));
	const reach = reachOfVibrato(extent);
	if (low - reach < 0 || Math.ceil(high + reach) > ceiling) {
		return 0;
	}

	// It begins a quarter of a cycle ahead of its first turn, however the pitch stepped before that.
	const delay = Math.max(0, Math.min(255, Math.round((turns[0] - median(gaps) / 2) / frames)));
	return (delay << 16) | (rate << 8) | extent;
}

/** Semitones a `$DE`'s depth byte swings either way. */
function reachOfVibrato(extent: number): number {
	return extent < 0xf1 ? extent / 256 : extent & 0x0f;
}

/** How far a vibrato's speed or depth may be from its instrument's usual one and be the same, measured roughly. */
const SAME_VIBRATO = 0.12;
/** And its delay, in ticks. */
const SAME_DELAY = 2;

/**
 * One instrument's vibratos given the speed, depth and delay most of them have, where theirs is only a
 * little off: each is measured on a few swings of one note, so one vibrato reads differently on each.
 */
function evenOut(shapes: readonly Shape[]): void {
	const parts = shapes.map(({ motion: { vibrato } }) => [vibrato >> 16, (vibrato >> 8) & 0xff, vibrato & 0xff]);
	const usual = [0, 1, 2].map((part) => median(parts.map((each) => each[part])));
	shapes.forEach((shape, i) => {
		const [delay, rate, extent] = parts[i].map((value, part) =>
			Math.abs(value - usual[part]) <= Math.max(part === 0 ? SAME_DELAY : 1, usual[part] * SAME_VIBRATO)
				? usual[part]
				: value,
		);
		shape.motion = { ...shape.motion, vibrato: (delay << 16) | (rate << 8) | extent };
	});
}

/** A pitch held this many frames or fewer is half of a two-byte write, or on its way elsewhere. */
const PASSING = 16;
/** A swing this small, in semitones either way, is not heard as a vibrato. */
const FAINT = 0.03;

function median(values: readonly number[]): number {
	return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

/** One stretch a channel plays: a note, or a note struck again at the loop point. */
export interface Piece {
	tick: number;
	ticks: number;
	sounds: number;
	note: PlannedNote;
	/** For the part of a note past the loop point, struck again there: how many ticks into the note it is. */
	again?: number;
}

/** The level a note has come to `frames` frames in, as a share of its peak. */
function levelIn({ from }: PlannedNote, frames: number): number {
	const level = from.levels.filter((point) => point.frame <= from.frame + frames).at(-1)?.value ?? 0;
	return level / Math.max(1, from.peak);
}

/** Whether a note's volume has come down to nothing `at` ticks in. */
function silentAt({ volume, volumes }: PlannedNote, at: number): boolean {
	return volumes.length > 0 && valuesAt([volume], volumes, at)[0] === 0;
}

/** A voice's notes cut to the song's end, and split where they cross the loop point. */
function piecesOf(notes: readonly PlannedNote[], end: number, loopAt: number | null): Piece[] {
	const pieces: Piece[] = [];
	for (const note of notes) {
		if (note.tick >= end) {
			break;
		}

		const ticks = Math.min(note.ticks, end - note.tick);
		const sounds = Math.min(note.sounds, ticks);
		if (loopAt !== null && note.tick < loopAt && note.tick + ticks > loopAt) {
			const first = loopAt - note.tick;
			pieces.push({ tick: note.tick, ticks: first, sounds: Math.min(sounds, first), note });
			if (sounds > first && levelIn(note, first * note.frames) > FAINT_LEVEL && !silentAt(note, first)) {
				pieces.push({ tick: loopAt, ticks: ticks - first, sounds: sounds - first, note, again: first });
			}

			continue;
		}

		pieces.push({ tick: note.tick, ticks, sounds, note });
	}

	return pieces;
}

/** Ticks of rest every channel opens with, ahead of the loop point. */
export const LEAD_IN = 2;

/** A command read `at` ticks into a note, on a tie there. */
interface NoteCommand {
	at: number;
	text: string;
}

/** The key a piece is written at, how long, the settings it is struck and left under, and what it carries. */
export interface Shape {
	key: number;
	written: number;
	/** `q`'s gate. */
	gate: number;
	motion: Motion;
	volume: number;
	pan: number;
	commands: NoteCommand[];
	/** The `GAIN` it is let go with, or 0. */
	release: number;
	/** The highest key its instrument plays. */
	ceiling: number;
	/** What is in force once it is over. */
	after: { volume: number; pan: number; envelope: string };
}

/** An envelope as the `$ED` that sets it. */
function envelopeText({ adsr1, adsr2, gain }: { adsr1: number; adsr2: number; gain: number }): string {
	return adsr1 & 0x80 ? `$ED $${hex2(adsr1 & 0x7f)} $${hex2(adsr2)}` : `$ED $80 $${hex2(gain)}`;
}

/** What a series of moves stands at `at` ticks in, a fade part of the way there. */
function valuesAt(first: number[], moves: readonly Move[], at: number): number[] {
	let held = first;
	for (const move of moves) {
		if (move.at > at) {
			break;
		}

		const share = move.ticks > 0 ? Math.min(1, (at - move.at) / move.ticks) : 1;
		held = held.map((value, i) => Math.round(value + (move.to[i] - value) * share));
	}

	return held;
}

/**
 * A series' moves as commands from `from` to `until` ticks, a fade the end cuts short aimed at where it
 * would have got to, and the value they leave.
 */
function commandsOf(
	first: number,
	moves: readonly Move[],
	from: number,
	until: number,
	text: (ticks: number, to: number) => string,
): { start: number; commands: NoteCommand[]; end: number } {
	const [start] = valuesAt([first], moves, from);
	let end = start;
	const commands: NoteCommand[] = [];
	for (const move of moves) {
		const at = Math.max(1, move.at - from);
		const ticks = Math.min(move.at + move.ticks - from, until) - at;
		if (at >= until || (move.ticks > 0 ? ticks <= 0 : move.at <= from)) {
			continue;
		}

		const [to] = move.ticks > 0 ? valuesAt([first], moves, from + at + ticks) : move.to;
		if (to !== end) {
			commands.push({ at, text: text(ticks, to) });
			end = to;
		}
	}

	return { start, commands, end };
}

/** A level this far under a note's peak, struck again at the loop point, would only be a click. */
const FAINT_LEVEL = 1 / 8;

/** The remote code every note after a `GAIN` release is struck with; far from the labels the optimizer gives. */
const RESTORE = 1000;

class ChannelWriter {
	private readonly out: string[] = [];
	private rest = 0;
	private instrument = -1;
	private envelope = "";
	private volume = -1;
	private pan = -1;
	private vibrato = 0;
	/** `$EE`, which a channel starts at nothing, and whether any of its notes is under another. */
	private fine = 0;
	private tuned = false;
	/** `q`'s gate, which a channel starts at full, and whether any of its notes is under another. */
	private gate = FULL_GATE;
	private gated = false;
	/** Whether any note of the channel has a vibrato, so the loop point states one either way. */
	private vibratoUsed = false;
	/** What the channel's notes are let go with, `-1` where that has to be stated, and whether any is by `GAIN`. */
	private release = 0;
	private releases = false;
	/** Whether {@link RESTORE} is run at every key-on. */
	private restoring = false;
	private readonly shapes = new Map<Piece, Shape>();
	private octave = -1;
	/** Whether the channel is in the echo, or `null` for a song with none. */
	private echo: boolean | null = null;
	/** The song's tick the text has reached, and what is written at ticks of its own, whatever plays there. */
	private position = 0;
	private songCommands: NoteCommand[] = [];

	constructor(
		private readonly voice: number,
		private readonly instruments: readonly TraceInstrument[],
		/** The `@` each is written as. */
		private readonly numbers: readonly number[],
		private readonly warnings: TraceImportWarning[],
		private readonly plain: boolean,
	) {}

	/** Starts the channel in the echo or out of it, as the song's `$EF` has it. */
	startEcho(on: boolean): void {
		this.echo = on;
	}

	/** Has the channel carry the song's own commands, by the song's ticks from `from`. */
	carry(commands: readonly NoteCommand[], from: number): void {
		this.songCommands = [...commands];
		this.position = from;
	}

	/**
	 * Puts the channel in the echo or out of it as the song's end leaves it, ahead of the loop point, so both
	 * passes start alike. It cannot be put back at the end: the first channel to run out ends the phrase, and
	 * what the ones after it have on that tick is never read.
	 */
	sendEcho(on: boolean): void {
		if (this.echo !== null && this.echo !== on) {
			this.toggleEcho();
		}
	}

	private toggleEcho(): void {
		this.put("$F4 $03");
		this.echo = !this.echo;
	}

	put(token: string): void {
		this.flushRest();
		this.out.push(token);
	}

	wait(ticks: number): void {
		let left = ticks;
		while (this.songCommands.length > 0 && this.songCommands[0].at < this.position + left) {
			const { at, text } = this.songCommands.shift()!;
			const first = Math.max(0, at - this.position);
			this.rest += first;
			this.position += first;
			left -= first;
			this.put(text);
		}

		this.rest += left;
		this.position += left;
	}

	private flushRest(): void {
		if (this.rest > 0) {
			this.out.push(`r${spellRestTicks(this.rest)}`);
			this.rest = 0;
		}
	}

	shape(piece: Piece): Shape {
		let shape = this.shapes.get(piece);
		if (!shape) {
			// Struck again at the loop point, a note is on the semitone it had reached there.
			const from = piece.again ?? 0;
			const reached = piece.again ? levelAt(piece.note, from * piece.note.frames) : 0;
			const key = fold(piece.note.key + reached);
			const { ticks: written } = soundingLength(piece.sounds, piece.ticks - piece.sounds, false);
			const { multiplier, sub } = this.instruments[piece.note.instrument];
			const ceiling = Math.min(HIGHEST_KEY, highestTrue(multiplier, sub, piece.note.fine));
			const slides = slidesOf(piece.note, key, from, written, ceiling);
			const keys = [key, ...slides.map((slide) => slide.key)];
			const motion = piece.again
				? { ...STILL, slides }
				: {
						slides,
						vibrato: vibratoOf(piece.note, Math.min(...keys), Math.max(...keys), ceiling),
					};
			shape = { key, written, gate: FULL_GATE, motion, release: 0, ceiling, ...this.moves(piece, from, written) };
			this.shapes.set(piece, shape);
		}

		return shape;
	}

	/** What moves inside a piece, from `from` ticks into its note, as commands on the ties of it. */
	private moves(piece: Piece, from: number, written: number): Pick<Shape, "volume" | "pan" | "commands" | "after"> {
		const { note } = piece;
		const kept = <T>(moves: readonly T[]): readonly T[] => (this.plain ? [] : moves);
		const volume = commandsOf(note.volume, kept(note.volumes), from, written, (ticks, to) =>
			ticks > 0 ? `v${ticks},${to}` : `v${to}`,
		);
		const pan = commandsOf(note.pan, kept(note.pans), from, written, (ticks, to) =>
			ticks > 0 ? `$DC $${hex2(ticks)} $${hex2(to)}` : `y${to}`,
		);
		const envelopes = kept(note.envelopes)
			.map((move) => ({ ...move, at: Math.max(1, move.at - from) }))
			.filter((move, i, all) => move.at < written && all[i + 1]?.at !== move.at)
			.map((move) => ({ at: move.at, text: envelopeText(move) }));
		const envelope = envelopes.at(-1)?.text ?? envelopeText(this.instruments[note.instrument]);
		return {
			volume: volume.start,
			pan: pan.start,
			commands: [...volume.commands, ...pan.commands, ...envelopes].sort((a, b) => a.at - b.at),
			after: { volume: volume.end, pan: pan.end, envelope },
		};
	}

	/** Reads the channel's pieces ahead, for whether the loop point has a vibrato to state. */
	prepare(pieces: readonly Piece[]): void {
		const shapes = pieces.map((piece) => ({ instrument: piece.note.instrument, shape: this.shape(piece) }));
		const vibratos = new Map<number, Shape[]>();
		for (const { instrument, shape } of shapes.filter((each) => each.shape.motion.vibrato !== 0)) {
			vibratos.set(instrument, [...(vibratos.get(instrument) ?? []), shape]);
		}

		vibratos.forEach(evenOut);
		this.vibratoUsed = vibratos.size > 0;
		this.tuned = pieces.some(({ note }) => note.fine !== 0);

		// A note either way will do for is let go as the one before it is.
		let release = pieces.find(({ note }) => note.release !== null)?.note.release ?? 0;
		pieces.forEach(({ note }, i) => {
			release = note.release ?? release;
			shapes[i].shape.release = release;
		});
		this.releases = shapes.some((each) => each.shape.release !== 0);

		// A command of the song's own cuts the note it falls in.
		const cut = ({ tick, ticks }: Piece): boolean => this.songCommands.some(({ at }) => at > tick && at < tick + ticks);
		const lengths = gateLengths(
			pieces.map((piece, i) => {
				const { motion, commands } = shapes[i].shape;
				const moves = motion.slides.length > 0 || commands.length > 0 || cut(piece);
				return { ticks: piece.ticks, sounds: piece.sounds, moves };
			}),
		);
		lengths.forEach(({ ticks, gate }, i) => Object.assign(shapes[i].shape, { written: ticks, gate }));
		this.gated = lengths.some(({ gate }) => gate !== FULL_GATE);
	}

	/** Forgets what is in force, so the next note states it all again: the loop point. */
	forget(): void {
		this.instrument = -1;
		this.volume = -1;
		this.pan = -1;
		this.vibrato = this.vibratoUsed ? -1 : 0;
		this.fine = this.tuned ? -1 : 0;
		this.gate = this.gated ? -1 : FULL_GATE;
		this.release = this.releases ? -1 : 0;
		this.restoring = false;
		this.octave = -1;
	}

	/** The next note's settings, written in front of a rest as well as of the note. */
	settings(piece: Piece): void {
		const { note } = piece;
		const envelope = envelopeText(this.instruments[note.instrument]);
		if (note.instrument !== this.instrument) {
			this.put(`@${this.numbers[note.instrument]}`);
			this.instrument = note.instrument;
		} else if (envelope !== this.envelope) {
			// Not `@` again: the song walk counts no command read twice running from one address, so the optimizer
			// would find a loop of such notes unlike the notes themselves.
			this.put(envelope);
		}

		this.envelope = envelope;

		const { volume, pan, gate, motion, release } = this.shape(piece);
		if (gate !== this.gate) {
			this.put(`q${gate}F`);
			this.gate = gate;
		}

		if (release !== this.release) {
			// Between notes the key-on code stays on, for the one after a release; at the loop point both are off.
			this.put(release !== 0 ? `$FC $${hex2(release)} $01 $03 $00` : this.release < 0 ? "(!!0)" : "(!!3)");
			if (release !== 0 && !this.restoring) {
				this.put(`(!${RESTORE}, -1)`);
				this.restoring = true;
			}

			this.release = release;
		}

		if (volume !== this.volume) {
			this.put(`v${volume}`);
			this.volume = volume;
		}

		if (pan !== this.pan) {
			this.put(`y${pan}`);
			this.pan = pan;
		}

		if (note.fine !== this.fine) {
			this.put(`$EE $${hex2(note.fine)}`);
			this.fine = note.fine;
		}

		this.sendEcho(note.echo);

		const { vibrato } = motion;
		if (vibrato !== this.vibrato && !(vibrato === 0 && this.outrunsVibrato(piece))) {
			if (vibrato === 0) {
				this.put("$DF");
			} else {
				const rate = (vibrato >> 8) & 0xff;
				const delay = Math.min(vibrato >> 16, 0xff);
				this.put(`$DE $${hex2(delay)} $${hex2(rate)} $${hex2(vibrato & 0xff)}`);
			}

			this.vibrato = vibrato;
		}
	}

	/** Whether a note without a vibrato is over before the one in force begins, and so does not have it turned off. */
	private outrunsVibrato(piece: Piece): boolean {
		const { key, written, motion, ceiling } = this.shape(piece);
		const reach = reachOfVibrato(this.vibrato & 0xff);
		return (
			this.vibrato > 0 &&
			written <= this.vibrato >> 16 &&
			motion.slides.length === 0 &&
			key - reach >= 0 &&
			Math.ceil(key + reach) <= ceiling
		);
	}

	note(piece: Piece): void {
		const { note } = piece;
		// The song's commands for the tick it is struck on are read ahead of it.
		while (this.songCommands.length > 0 && this.songCommands[0].at <= this.position) {
			this.put(this.songCommands.shift()!.text);
		}

		this.settings(piece);
		const { key, written, motion, commands, after } = this.shape(piece);
		if (!piece.again && key !== note.key) {
			this.warnings.push({ code: "folded-note", voice: this.voice, tick: note.tick });
		}

		if (note.from.left * note.from.right < 0 || (note.from.left < 0 && note.from.right < 0)) {
			this.warnings.push({ code: "surround", voice: this.voice, tick: note.tick });
		}

		if (note.from.pitchMod) {
			this.warnings.push({ code: "pitch-modulation", voice: this.voice, tick: note.tick });
		}

		const letter = key + (this.instruments[note.instrument].stock?.transpose ?? 0);
		const octave = Math.floor(letter / 12) + 1;
		if (octave !== this.octave) {
			this.put(this.octave === octave - 1 ? ">" : this.octave === octave + 1 ? "<" : `o${octave}`);
			this.octave = octave;
		}

		const songs: NoteCommand[] = [];
		while (this.songCommands.length > 0 && this.songCommands[0].at < this.position + written) {
			const { at, text } = this.songCommands.shift()!;
			songs.push({ at: Math.max(1, at - this.position), text });
		}

		this.held(NOTE_NAMES[letter % 12], written, motion.slides, [...songs, ...commands]);
		this.position += written;
		Object.assign(this, after);
		this.wait(piece.ticks - written);
	}

	/**
	 * A note and what moves inside it. One slide in a note of one frame waits its delay out; otherwise the
	 * note is tied where each slide starts, a tick ahead of it, since the driver reads a `$DD` on the second
	 * tick of the frame in front, and where each command is read. One that would cut the frame a slide is
	 * read in goes in front of it.
	 */
	private held(name: string, written: number, slides: readonly Slide[], commands: readonly NoteCommand[]): void {
		const slide = (delay: number, { ticks, key }: Slide): void =>
			this.put(`$DD $${hex2(delay)} $${hex2(ticks)} $${hex2(0x80 + key)}`);
		if (slides.length === 1 && commands.length === 0 && written <= ONE_FRAME) {
			this.put(`${name}${spellTicks(written)}`);
			slide(slides[0].at - 1, slides[0]);
			return;
		}

		const texts = new Map<number, string[]>();
		// A slide stands still on a tick that reads a tie, and the next `$DD` is run as a command of its own,
		// which the driver has none for, while one is still on its way: so a slide is cut only as often as it
		// has ticks to spare, up to half its own, and a command past that waits for the next slide's tie.
		const until = slides.map((_, i) => (slides[i + 1]?.at ?? Infinity) - 1);
		const spare = slides.map((move, i) => until[i] - move.at - move.ticks - 1);
		const least = slides.map((move) => -Math.floor(move.ticks / 2));
		let last = 0;
		for (const { at, text } of commands) {
			const under = slides.findIndex((move, i) => at >= move.at - 1 && at < until[i]);
			let tick = Math.max(last, Math.min(at, written - 1));
			if (under >= 0 && tick !== last) {
				const start = slides[under].at - 1;
				if (at < start + 3) {
					tick = Math.max(last, start);
				} else if (spare[under] <= least[under]) {
					tick = until[under] < written ? until[under] : last;
				} else {
					spare[under]--;
				}
			}

			last = tick;
			// Of two that set one thing, the later is heard.
			const before = (texts.get(tick) ?? []).filter((each) => !(text.startsWith("v") && each.startsWith("v")));
			texts.set(tick, [...before, text]);
		}

		const eased = slides.map((move, i) => ({ ...move, ticks: move.ticks + Math.min(0, spare[i]) }));
		const starts = new Map(eased.map((move) => [move.at - 1, move]));
		const ticks = [...new Set([0, ...texts.keys(), ...starts.keys()])].filter((at) => at < written);
		ticks.sort((a, b) => a - b);
		let head = name;
		ticks.forEach((at, i) => {
			texts.get(at)?.forEach((text) => this.put(text));
			const next = ticks[i + 1] ?? written;
			const move = starts.get(at);
			// The rest of a note longer than one frame after its slide is a tie of its own.
			const first = move ? Math.min(next, at + ONE_FRAME) : next;
			this.put(`${head}${spellTicks(first - at)}`);
			head = "^";
			if (move) {
				slide(0, move);
			}

			if (next > first) {
				this.put(`^${spellTicks(next - first)}`);
			}
		});
	}

	/** Whether any note is let go by `GAIN`, which needs the {@link RESTORE} code. */
	get restores(): boolean {
		return this.releases;
	}

	text(): string {
		this.flushRest();
		return this.out.join(" ");
	}
}

/** The instruments' lines: each on the SPC's sample, or the noise. */
function instrumentLines(
	instruments: readonly TraceInstrument[],
	names: readonly string[],
	noiseClock: ReadonlyMap<number, number>,
): string[] {
	return instruments.map((instrument, i) => {
		const sample = instrument.noise ? `n${hex2((noiseClock.get(i) ?? 0) & 0x1f)}` : `"${names[instrument.srcn]}"`;
		const bytes = [instrument.adsr1, instrument.adsr2, instrument.gain, instrument.multiplier, instrument.sub];
		return `\t${sample} ${bytes.map((byte) => `$${hex2(byte)}`).join(" ")}`;
	});
}

/** The most a byte of `EVOL` is searched past a fade's end for one that lands on it. */
const FADE_SEARCH = 2;
/** Ticks ahead of the loop point, and of the song's end, that the echo's volume has to settle in. */
const ECHO_BACK = 9;

/**
 * An `$F2` that takes the echo's volume to `to`, or as far as one can, over `ticks` ticks, and where it
 * leaves it. The driver divides the way there by the length but steps one time fewer, and never writes the
 * target itself (`main.asm:2472-2483`), so a length of 1 does nothing and any other stops short: the target
 * is one the last step lands on `to` from. It counts in unsigned bytes (`Commands.asm:539-551`), so nothing
 * past 0 or 255 can be aimed at.
 */
function echoFade(from: readonly number[], to: readonly number[], ticks: number): { text: string; left: number[] } {
	const length = Math.min(0xff, Math.max(1, ticks) + 1);
	const sides = to.map((value, side) => aimAt(from[side] & 0xff, value & 0xff, length));
	return {
		text: `$F2 $${hex2(length)} ${sides.map(({ aim }) => `$${hex2(aim)}`).join(" ")}`,
		left: sides.map(({ lands }) => (lands >= 0x80 ? lands - 0x100 : lands)),
	};
}

/** The target a fade of `length` from one byte has to name to stop nearest another, and where it stops. */
function aimAt(from: number, to: number, length: number): { aim: number; lands: number } {
	const guess = Math.round(from + ((to - from) * length) / (length - 1));
	let best = { aim: from, lands: from };
	for (let off = -FADE_SEARCH; off <= FADE_SEARCH; off++) {
		const aim = Math.max(0, Math.min(0xff, guess + off));
		const step = Math.floor((Math.abs(aim - from) << 8) / length) * Math.sign(aim - from);
		const lands = ((from << 8) + step * (length - 1)) >> 8;
		if (Math.abs(lands - to) < Math.abs(best.lands - to)) {
			best = { aim, lands };
		}
	}

	return best;
}

/**
 * The echo's volume as the song starts, and as it moves by the song's ticks. An `$F2` lands where it does
 * from one volume only, so a song that goes round comes to its loop point the first time at the volume it
 * ends on, and always sets it there again.
 */
function echoMoves(
	echo: TraceEcho,
	loopAt: number | null,
	end: number,
): { start: readonly number[]; commands: NoteCommand[] } {
	const commands: NoteCommand[] = [];
	const last = echo.moves.at(-1)?.to ?? echo.loop;
	const start = loopAt === 0 ? last : echo.start;
	let held: readonly number[] = start;
	// One that has to stop short of its end, as a drop to nothing does, goes on a tick at a time up to `until`.
	const move = ({ at, ticks, to }: Move, until: number, restate = false): void => {
		// A side that changes sign would sweep through full volume on the way.
		let length = to.some((value, side) => value < 0 !== held[side] < 0) ? 1 : Math.max(1, ticks);
		for (let tick = at; tick < until && (to.join() !== held.join() || (restate && tick === at));) {
			const { text, left } = echoFade(held, to, length);
			commands.push({ at: tick, text });
			held = left;
			tick += length;
			length = 1;
		}
	};
	const play = (moves: readonly Move[], until: number): void =>
		moves.forEach((each, i) => move(each, moves[i + 1]?.at ?? until, each.at === loopAt));
	if (loopAt === null || (echo.moves.length === 0 && echo.start.join() === echo.loop.join())) {
		play(echo.moves, end);
		return { start, commands };
	}

	const settle = Math.max(0, loopAt - ECHO_BACK);
	play(
		echo.moves.filter((each) => each.at < settle),
		settle,
	);
	move({ at: settle, ticks: 0, to: last }, loopAt);
	const back = Math.max(loopAt + 1, end - ECHO_BACK);
	const body = echo.moves.filter((each) => each.at >= loopAt && each.at < back);
	play(body[0]?.at === loopAt ? body : [{ at: loopAt, ticks: 0, to: echo.loop }, ...body], back);
	move({ at: back, ticks: 0, to: last }, end);
	return { start, commands };
}

/** `t` at a tick of the song. */
function tempoAt(tempo: TraceTempo, tick: number): number {
	return stretchAt(tempo, tick).tempo;
}

/** The song's changes of tempo, and at the loop point the one it starts at, where the pass ends at another. */
function tempoMoves(tempo: TraceTempo, loopAt: number | null, end: number): NoteCommand[] {
	const changes = tempo.stretches.filter(
		(stretch, i, all) => i > 0 && stretch.tick < end && stretch.tempo !== all[i - 1].tempo,
	);
	const moves = changes.map((stretch) => ({ at: stretch.tick, text: `t${stretch.tempo}` }));
	if (
		loopAt !== null &&
		tempoAt(tempo, loopAt) !== tempoAt(tempo, end - 1) &&
		!changes.some(({ tick }) => tick === loopAt)
	) {
		moves.push({ at: loopAt, text: `t${tempoAt(tempo, loopAt)}` });
	}

	return moves;
}

/** The plan as MML. */
export function writeTraceSong(options: TraceWriteOptions): TraceWriteResult {
	const { plan, samples } = options;
	const warnings: TraceImportWarning[] = [];
	const lines: string[] = ["#amk 4"];
	for (const line of options.notice ?? []) {
		lines.push(`; ${line.replace(/[\r\n]+/g, " ")}`);
	}

	const tags = options.tags ?? {};
	const tagLines = (["title", "game", "author", "comment"] as const)
		.map((key) => [key, tag(tags[key])] as const)
		.filter(([, value]) => value !== null)
		.map(([key, value]) => `\t#${key} "${value}"`);
	if (tagLines.length) {
		lines.push("#spc", "{", ...tagLines, "}");
	}

	// `#default` first, so the song is safe beside SMW's sound effects, then the samples it plays.
	const group = options.group === undefined ? (samples.group ?? "default") : options.group;
	const names = samples.samples.map((sample) => sample.name);
	const used = new Set<number>();
	const instruments = plan.instruments.filter((instrument, i) => {
		if (instrument.noise) {
			return true;
		}

		if (instrument.srcn >= samples.samples.length) {
			warnings.push({ code: "missing-sample", voice: -1, tick: i });
			return false;
		}

		used.add(instrument.srcn);
		return true;
	});
	const kept = new Set(instruments);
	const customSamples = [...used].sort((a, b) => a - b).filter((srcn) => samples.samples[srcn].kind === "custom");
	// With no set listed, a stock sample the song plays is listed by its own name, which the library has.
	const listed =
		group === null
			? [...used].sort((a, b) => a - b).filter((srcn) => samples.samples[srcn].kind !== "empty")
			: customSamples;

	lines.push(
		"#samples",
		"{",
		...(group === null ? [] : [`\t#${group}`]),
		...listed.map((srcn) => `\t"${names[srcn]}"`),
		"}",
	);

	// One left out on a missing sample leaves its slot to an instrument nothing plays rather than renumbering.
	const own = plan.instruments.filter((instrument) => !instrument.stock);
	const numbers = plan.instruments.map(
		(instrument) => instrument.stock?.number ?? FIRST_INSTRUMENT + own.indexOf(instrument),
	);
	const noiseClock = new Map(
		own.map((instrument, i) => [i, options.noiseClock?.get(plan.instruments.indexOf(instrument)) ?? 0]),
	);
	if (own.length) {
		const written = own.map((instrument) => (kept.has(instrument) ? instrument : { ...instrument, noise: true }));
		lines.push("#instruments", "{", ...instrumentLines(written, names, noiseClock), "}");
	}

	if (!plan.loop) {
		lines.push("?");
	}

	const playable = plan.voices.map((notes) => notes.filter((note) => kept.has(plan.instruments[note.instrument])));
	const loopAt = plan.loop?.start ?? null;
	const pieced = playable.map((notes) => piecesOf(notes, plan.end, loopAt));
	// A voice heard only after the loop came round, a note that never came back, has nothing to write.
	const channels = new Array<number>(8).fill(-1);
	let count = 0;
	pieced.forEach((pieces, voice) => {
		if (pieces.length) {
			channels[voice] = count++;
		}
	});

	const body: string[] = [];
	let restores = false;
	const byte = (value: number): string => `$${hex2(value & 0xff)}`;
	const { echo } = plan;
	const evol = echo && echoMoves(echo, loopAt, plan.end);
	// A song that loops to its top starts as it ends, in the echo or out of it.
	const opening = (pieces: readonly Piece[]): boolean => pieces[loopAt === 0 ? pieces.length - 1 : 0].note.echo;
	channels.forEach((channel, voice) => {
		const pieces = pieced[voice];
		if (channel < 0) {
			return;
		}

		const writer = new ChannelWriter(voice, plan.instruments, numbers, warnings, options.plain === true);
		writer.put(`#${channel}`);
		if (channel === 0) {
			writer.put(`w255 t${tempoAt(plan.tempo, 0)}`);
			if (echo && evol) {
				let mask = 0;
				channels.forEach((ch, v) => {
					if (ch >= 0 && opening(pieced[v])) {
						mask |= 1 << ch;
					}
				});
				writer.put(`$EF ${byte(mask)} ${evol.start.map(byte).join(" ")}`);
				writer.put(`$F1 ${byte(echo.delay)} ${byte(echo.feedback)} $00`);
				writer.put(`$F5 ${echo.fir.map(byte).join(" ")}`);
			}
		}

		if (echo) {
			writer.startEcho(opening(pieces));
		}

		// The driver's first ticks after a song starts come irregularly, so every channel waits them out
		// and its notes keep the spacing the trace heard.
		writer.wait(LEAD_IN);
		if (channel === 0) {
			const commands = [...tempoMoves(plan.tempo, loopAt, plan.end), ...(evol?.commands ?? [])];
			writer.carry(
				commands.sort((a, b) => a.at - b.at),
				0,
			);
		}

		writer.prepare(pieces);
		let at = 0;
		let looped = loopAt === null;
		const reachLoop = (): void => {
			if (!looped && loopAt !== null) {
				writer.wait(loopAt - at);
				writer.sendEcho(pieces[pieces.length - 1].note.echo);
				writer.put("/");
				writer.forget();
				at = loopAt;
				looped = true;
			}
		};

		// A loop from the very start puts `/` ahead of everything, so nothing is stated twice.
		if (loopAt === 0) {
			writer.put("/");
			writer.forget();
			looped = true;
		}

		writer.settings(pieces[0]);

		pieces.forEach((piece) => {
			if (!looped && loopAt !== null && piece.tick >= loopAt) {
				reachLoop();
				writer.settings(piece);
			}

			writer.wait(piece.tick - at);
			writer.note(piece);
			at = piece.tick + piece.ticks;
		});
		reachLoop();
		writer.wait(plan.end - at);
		body.push(writer.text());
		restores ||= writer.restores;
	});

	if (restores) {
		lines.push(`(!${RESTORE})[$F4 $09]`);
	}

	return { text: `${[...lines, ...body].join("\n")}\n`, warnings, customSamples, channels };
}
