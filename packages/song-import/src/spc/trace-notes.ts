/**
 * What a DSP trace says about a song, in the terms an AddmusicK song is written in: a tempo and a
 * tick for every key-on, where the music starts repeating, and for each voice the notes with the
 * instrument, key, volume and pan each is written at.
 *
 * The ticks and the tempos are the beat followed through the key-ons (`trace-tempo.ts`). A note is held on
 * whole semitones, its slurs and slides being the changes between them, and named by the pitch its sample
 * is heard at; one the driver's own `@0`-`@18` plays alike is on that instrument (`stockFor`). The loop is the
 * period after which the voices' key-ons repeat, by time, key and sample, to the end of the trace; a song
 * still going there with none starts over from the top.
 *
 * What moves is read a tick at a time and fitted with sets and straight fades (`trace-moves.ts`): each
 * note's volume and pan, its envelope, and the echo's volume over the whole song. Volumes are what the
 * voices play at through the master volume, brought within the driver's reach together, so the
 * balance between voices, and between the song and its echo, is the SPC's own.
 */

import type { DspTrace, TraceNote, TracePace } from "@amk/core/dsp-trace";
import { setPitchWide } from "@amk/spc/pitch";
import { audibleVolume, sideVolumesOf } from "@amk/spc/volume";
import { yForBalance } from "../mml/song-text";
import { fundamentalHz } from "../tracker/fundamental";
import { HIGHEST_KEY, baseRegister, tuningFor } from "../tracker/samples";
import { fitEnvelopes, untilSilent } from "./trace-envelopes";
import { type Move, fitMoves, registerAt } from "./trace-moves";
import { letGo } from "./trace-release";
import {
	type TraceTempo,
	fitTempo,
	frameOf,
	onBeat,
	paceOf,
	stretchAt,
	tickOf,
	withLoop,
	worthEvening,
} from "./trace-tempo";

/** How far apart, in cents off the semitones, two pitches of one sound are tuned apart. */
const DETUNE_CENTS = 20;

/**
 * A sound's notes split by how far each sits off the semitones from the commonest pitch: one tuning
 * plays every key a whole semitone apart, so pitches between them (two drums on one sample) each take
 * an instrument of their own.
 */
function byDetune(list: TraceNote[]): TraceNote[][] {
	const pitches = list.map((note) => note.pitch).sort((a, b) => a - b);
	const reference = Math.max(1, pitches[Math.floor(pitches.length / 2)]);
	const detune = (note: TraceNote): number => {
		const cents = 1200 * Math.log2(Math.max(1, note.pitch) / reference);
		return cents - 100 * Math.round(cents / 100);
	};
	const sorted = [...list].sort((a, b) => detune(a) - detune(b));
	const groups: TraceNote[][] = [];
	let previous = -Infinity;
	for (const note of sorted) {
		const cents = detune(note);
		if (cents - previous > DETUNE_CENTS) {
			groups.push([]);
		}

		groups[groups.length - 1].push(note);
		previous = cents;
	}

	// Either end of the range is the same detune round the semitone.
	if (groups.length > 1 && detune(groups[0][0]) + 100 - previous <= DETUNE_CENTS) {
		groups[0].push(...groups.pop()!);
	}

	return groups.map((group) => group.sort((a, b) => a.frame - b.frame));
}

/** An instrument the song is written on: a sample with an envelope, as the DSP played it. */
export interface TraceInstrument {
	/** The directory entry its first note played. */
	srcn: number;
	/** The bytes that entry held then (`TraceNote.sample`), since an engine may point it elsewhere. */
	sample: number;
	adsr1: number;
	adsr2: number;
	gain: number;
	noise: boolean;
	/** The tuning bytes, and the key that plays the sample at its {@link reference} pitch. */
	multiplier: number;
	sub: number;
	baseKey: number;
	/** The `VxPITCH` the instrument's keys are counted from. */
	reference: number;
	/** The driver's own instrument it is, `@0` to `@18`, with what its letters are above its keys; `null` for one of the song's. */
	stock: { number: number; transpose: number } | null;
}

/** One of the driver's instruments, on a sample the trace heard. */
export interface StockInstrument {
	number: number;
	/** The sample's hash (`TraceNote.sample`). */
	sample: number;
	adsr1: number;
	adsr2: number;
	gain: number;
	tuning: number;
	subTuning: number;
	/** The semitones the compiler takes off a letter for it (`DEFAULT_TRANSPOSE`). */
	transpose: number;
}

/** One note as it will be written. */
export interface PlannedNote {
	tick: number;
	ticks: number;
	/** The frames a tick lasts where it plays. */
	frames: number;
	/** Keyed off before the next key-on: how many of its ticks it sounds. */
	sounds: number;
	instrument: number;
	/** The key from o1 c, `0x80 + key` being the note byte. */
	key: number;
	/** `$EE` under it, in 256ths of a semitone. */
	fine: number;
	volume: number;
	pan: number;
	echo: boolean;
	/** How its volume, its pan and its envelope move while it sounds, by ticks into it. */
	volumes: Move[];
	pans: Move[];
	envelopes: EnvelopeMove[];
	/** The `GAIN` it is let go with, 0 where it is keyed off, and `null` where either sounds alike. */
	release: number | null;
	/** The semitones it is held on, from its first pitch. */
	levels: PitchLevel[];
	/** The original note, for the comparison and the warnings. */
	from: TraceNote;
}

/** An envelope a note changes to, `at` ticks into it. */
export interface EnvelopeMove {
	at: number;
	adsr1: number;
	adsr2: number;
	gain: number;
}

/** The song's echo: how it is set up, and its volume as it moves, in the song's ticks. */
export interface TraceEcho {
	delay: number;
	feedback: number;
	fir: number[];
	/** `EVOL` as the song starts, and at its loop point. */
	start: [number, number];
	loop: [number, number];
	moves: Move[];
}

export interface TracePlan {
	tempo: TraceTempo;
	instruments: TraceInstrument[];
	/** The notes of each of the eight voices, in tick order. */
	voices: PlannedNote[][];
	/**
	 * Where the song repeats from and how long the repeat is, in ticks, or `null` for a song that ends. One
	 * still going when the trace stopped, whose repeat was not `heard`, starts over from the top.
	 */
	loop: { start: number; length: number; heard: boolean } | null;
	/** How the song's time runs as it is written, beside the trace's. */
	pace: TracePace[];
	/** The trace's frame where the pass the loop is written from ends, or `null` where no repeat was heard. */
	passEnd: number | null;
	/** Where the song ends, in ticks: the loop's end, or the last note's. */
	end: number;
	/** The echo, where any note is heard through it. */
	echo: TraceEcho | null;
	/** Whether envelopes that moved inside notes were each fitted with one ADSR. */
	fitted: boolean;
	/**
	 * The notes written that were moved onto the song's beat, or its even grid, and the furthest, in ms, with the beat's
	 * tempo where it has one; `null` where it is on neither.
	 */
	evened: { notes: number; furthest: number; bpm: number | null } | null;
}

/** A stretch of a note held on one semitone: from which frame of the note, and how far from its first pitch. */
export interface PitchLevel {
	frame: number;
	semis: number;
}

/** What leaving a semitone for another costs, in semitone-frames: 37 ms held a semitone away. */
const LEVEL_CHANGE = 1200;
/** Frames before a note's end in which its pitch is the next note's, which an engine writes ahead of the key-on. */
const NEXT_PITCH = 640;

/** A note's pitch as it moved, in semitones from where it was struck, less what belongs to the next note. */
export function pitchTrack(note: TraceNote): { frame: number; semis: number }[] {
	const length = note.end - note.frame;
	const track = [{ frame: 0, semis: 0 }];
	for (const point of note.pitches) {
		const frame = point.frame - note.frame;
		if (frame >= length - Math.min(NEXT_PITCH, length / 4)) {
			break;
		}

		track.push({ frame, semis: 12 * Math.log2(Math.max(1, point.value) / Math.max(1, note.pitch)) });
	}

	return track;
}

/**
 * The semitones a note is held on, in order: the path of whole semitones nearest its pitch, a change of
 * semitone costing {@link LEVEL_CHANGE}. So a slur's steps and a slide's are found, and a vibrato, which
 * comes back before a change would pay, stays on its note.
 */
export function pitchLevels(note: TraceNote): PitchLevel[] {
	const track = pitchTrack(note);
	const low = Math.floor(Math.min(...track.map((point) => point.semis)));
	const high = Math.ceil(Math.max(...track.map((point) => point.semis)));
	if (track.length < 2 || high - low > 96) {
		return [{ frame: 0, semis: 0 }];
	}

	const levels = high - low + 1;
	// A note begins on the pitch it is struck at, however soon it leaves it.
	let cost = Array.from({ length: levels }, (_, level) => (low + level === 0 ? 0 : Infinity));
	const from: Int16Array[] = [];
	track.forEach((point, i) => {
		const lasts = (track[i + 1]?.frame ?? note.end - note.frame) - point.frame;
		const best = cost.indexOf(Math.min(...cost));
		const back = new Int16Array(levels);
		cost = cost.map((stay, level) => {
			const change = i === 0 ? Infinity : cost[best] + LEVEL_CHANGE;
			back[level] = stay <= change ? level : best;
			return Math.min(stay, change) + Math.abs(point.semis - (low + level)) * lasts;
		});
		from.push(back);
	});

	let level = cost.indexOf(Math.min(...cost));
	const path: PitchLevel[] = [];
	for (let i = track.length - 1; i >= 0; i--) {
		path.unshift({ frame: track[i].frame, semis: low + level });
		level = from[i][level];
	}

	return path.filter((step, i) => i === 0 || step.semis !== path[i - 1].semis);
}

/** The key a pitch plays at under an instrument's tuning. */
function keyOf(instrument: TraceInstrument, pitch: number): number {
	return instrument.baseKey + Math.round(12 * Math.log2(Math.max(1, pitch) / instrument.reference));
}

const VELOCITY = 0xfc;
const MASTER = 0xff;

/** The loudest side a pan lets a note play at, which the squaring and the pan table hold a centred one well under. */
function reachOf(pan: number): number {
	const sides = sideVolumesOf(VELOCITY, 0xff, MASTER, pan, 0);
	return sides ? Math.max(sides.left, sides.right) : 0;
}

function panOf(left: number, right: number): number {
	const total = left + right;
	return total === 0 ? CENTRE : yForBalance(left / total);
}

const CENTRE = 10;

/** Every volume the driver plays at each pan, by `v`: the pair of `VxVOL`. */
const written: { left: number; right: number }[][] = [];

function sidesAt(volume: number, pan: number): { left: number; right: number } {
	written[pan] ??= Array.from(
		{ length: 0x100 },
		(_, v) => sideVolumesOf(VELOCITY, v, MASTER, pan, 0) ?? { left: 0, right: 0 },
	);
	return written[pan][volume];
}

/** How far under its louder side a side is not minded, and what a volume of nothing is taken for. */
const QUIET_SIDE = 8;
const NOTHING = 0.25;

/** The `v` and `y` that write a pair of volumes nearest, by the side that is further off in proportion. */
function volumeAndPan(left: number, right: number): { volume: number; pan: number } {
	const floor = Math.max(NOTHING, Math.max(left, right) / QUIET_SIDE);
	const off = (value: number, wanted: number): number =>
		Math.abs(Math.log(Math.max(value, floor) / Math.max(wanted, floor)));
	const about = panOf(left, right);
	let best = { volume: 0, pan: about };
	let least = Infinity;
	for (const pan of [about, about - 1, about + 1]) {
		if (pan < 0 || pan > 20) {
			continue;
		}

		for (let volume = 0; volume <= 0xff; volume++) {
			const sides = sidesAt(volume, pan);
			const error = Math.max(off(sides.left, left), off(sides.right, right));
			if (error < least - 0.01) {
				best = { volume, pan };
				least = error;
			}
		}
	}

	return best;
}

/** `MVOL` as AddmusicK's driver leaves it, which an import plays through. */
const DRIVER_MASTER = 0x7f;
/** The share of notes left out of the loudest, so one blare does not take the whole song down. */
const BLARE = 0.01;
/** Frames in which an engine is still setting a note up after its key-on. */
const SETTING_UP = 256;
/** How far a volume may be off what the voice played, in `v`: about 1.5 dB, and less of a loud note's quiet end. */
const VOLUME_SHARE = 0.07;
const VOLUME_FLOOR = 0.03;
const VOLUME_STEPS = 2;
/** The same for `EVOL`. */
const ECHO_SHARE = 0.1;
const ECHO_STEPS = 2;

/** What a voice's volume is through the master volume, and how the driver is to write it. */
class Loudness {
	private readonly master: [(frame: number) => number, (frame: number) => number];
	/** The loudest the master volume stands at under a note, which the driver's own takes the place of. */
	readonly full: number;
	/** What every volume is multiplied by to stay in the driver's reach. */
	private readonly scale: number;
	private readonly known = new Map<number, { volume: number; pan: number }>();

	constructor(trace: DspTrace, notes: readonly TraceNote[]) {
		const left = registerAt(trace, 0x0c, true);
		const right = registerAt(trace, 0x1c, true);
		this.master = [left, right];
		this.full = notes.reduce(
			(most, { frame }) => Math.max(most, Math.abs(left(frame + SETTING_UP)), Math.abs(right(frame + SETTING_UP))),
			1,
		);
		const over = notes
			.map((note) => {
				const loudest = [note, ...note.volumes].map((point) => {
					const [l, r] = this.sides(point.left, point.right, point.frame);
					return Math.max(l, r) / Math.max(1, reachOf(panOf(l, r)));
				});
				return Math.max(...loudest);
			})
			.sort((a, b) => b - a);
		this.scale = 1 / Math.max(1, over[Math.floor(over.length * BLARE)] ?? 1);
	}

	private sides(left: number, right: number, frame: number): [number, number] {
		const [l, r] = this.master;
		return [(Math.abs(left) * Math.abs(l(frame))) / this.full, (Math.abs(right) * Math.abs(r(frame))) / this.full];
	}

	/** The `v` and `y` nearest what a pair of `VxVOL` plays at, judged as the louder side and the balance. */
	written(left: number, right: number, frame: number): { volume: number; pan: number } {
		const [l, r] = this.sides(left, right, frame);
		const id = Math.round(l * 8) * 0x1000 + Math.round(r * 8);
		let known = this.known.get(id);
		if (!known) {
			known = volumeAndPan(l * this.scale, r * this.scale);
			this.known.set(id, known);
		}

		return known;
	}
}

/** The last of `points` at or before a frame, or `first` where none is. */
function inForce<T, P extends { frame: number }>(first: T, points: readonly P[], frame: number): T | P {
	let last: T | P = first;
	for (const point of points) {
		if (point.frame > frame) {
			break;
		}

		last = point;
	}

	return last;
}

/** The envelope registers as the DSP hears them: `GAIN` counts for nothing under an ADSR. */
function envelopeOf({ adsr1, adsr2, gain }: { adsr1: number; adsr2: number; gain: number }): string {
	return adsr1 & 0x80 ? `${adsr1}:${adsr2}` : `gain:${gain}`;
}

/** The envelope a note is played on, once the engine has set it up. */
function struckOn(note: TraceNote): { adsr1: number; adsr2: number; gain: number } {
	return inForce(note, note.envelopes, note.frame + SETTING_UP);
}

/** The frame a note's own settings hold to: what is written last is the next note's. */
function heardTo(note: TraceNote): number {
	return note.end - Math.min(NEXT_PITCH, (note.end - note.frame) / 4);
}

/** How a note's volume, pan and envelope move over its `ticks`. */
function movesOf(
	note: TraceNote,
	ticks: number,
	frames: number,
	loudness: Loudness,
): Pick<PlannedNote, "volume" | "pan" | "volumes" | "pans" | "envelopes"> {
	const until = heardTo(note);
	const at = (tick: number): { volume: number; pan: number } => {
		const frame = Math.min(note.frame + Math.min((tick + 0.5) * frames, tick * frames + SETTING_UP), until);
		const { left, right } = inForce(note, note.volumes, frame);
		return loudness.written(left, right, frame);
	};
	const envelopes: EnvelopeMove[] = [];
	let on = envelopeOf(struckOn(note));
	for (const { frame, adsr1, adsr2, gain } of note.envelopes) {
		const tick = Math.max(1, Math.round((frame - note.frame) / frames));
		if (frame <= note.frame + SETTING_UP || frame >= until || tick >= ticks) {
			continue;
		}

		const envelope = { at: tick, adsr1, adsr2, gain };
		if (envelopes.at(-1)?.at === tick) {
			envelopes.pop();
		} else if (envelopeOf(envelope) === on) {
			continue;
		}

		on = envelopeOf(envelope);
		envelopes.push(envelope);
	}

	const heard = Array.from({ length: Math.max(1, ticks) }, (_, tick) => at(tick));
	// Silence has no side: it takes the pan of what comes after it, or came before.
	for (let tick = heard.length - 2; tick >= 0; tick--) {
		heard[tick] = heard[tick].volume === 0 ? { volume: 0, pan: heard[tick + 1].pan } : heard[tick];
	}

	const peak = Math.max(...heard.map((each) => each.volume));
	const allowed = (value: number): number => Math.max(VOLUME_STEPS, value * VOLUME_SHARE, peak * VOLUME_FLOOR);
	const volumes = fitMoves([heard.map((each) => each.volume)], allowed);
	const [{ volume, pan }] = heard;
	return {
		volume: audible(volume, pan),
		pan,
		volumes,
		pans: fitMoves([heard.map((each) => each.pan)], () => 1),
		envelopes,
	};
}

/** The ticks a note's fall may last before the next and not be told from a key-off, and a level nothing falls from. */
const SHORT_FALL = 4;
const GONE = 8;
/** Frames the driver plays a note short of its ticks by: it keys on at the end of one and off at the start of another. */
const CUT_SHORT = 160;
/** The ticks under which that is a good part of a note. */
const BRIEF = 8;

/** Whether a note keyed off sounds the same let go any other way: it has died away, or the next one is due. */
function endsAlike({ ticks, sounds, from }: PlannedNote): boolean {
	return ticks - sounds < SHORT_FALL || (from.levels.at(-1)?.value ?? 0) * GONE < from.peak;
}

/** A note heard at all is written heard: the squaring rounds a low volume to nothing (SST0812). */
function audible(volume: number, pan: number): number {
	return audibleVolume(VELOCITY, volume, MASTER, pan) ?? volume;
}

/**
 * How far, in frames, a note may come back from where the period puts it and still be the same one: 25 ms.
 * An engine that is late on a busy tick is late by another amount the next time round.
 */
const DRIFT = 800;
/** The ticks a loop's repeat is heard for before it is one, two bars: a riff played twice over is not. */
const LOOP_HEARD = 384;
/** And the frames of a long loop's repeat that are enough: five seconds of every voice coming back. */
const REPEAT_HEARD = 160000;
/** The shortest loop, in frames. */
const SHORTEST_LOOP = 12000;
/** Notes that come back it takes to outweigh one that does not. */
const STRAY_COST = 12;
/** The share of a loop's notes that have to come back. */
const COME_BACK = 0.9;
/** The frames a loop would have to be shorter by to leave every note out: a riff is no loop for its fill. */
const LEFT_OUT = 6400000;
/** How many of the last notes the periods are read off, and how many periods are tried. */
const LAST_NOTES = 96;
const PERIODS = 64;

/** A song's loop, in frames from the start of the trace. */
interface HeardLoop {
	start: number;
	length: number;
}

/**
 * The period after which the voices' key-ons repeat to the end of the trace, and the earliest frame it
 * holds from. It is looked for in frames, each note coming back within {@link DRIFT}, and a stray note
 * here and there is let by ({@link STRAY_COST}): a sound effect the rip caught, or a voice the engine
 * struck late. What is played once and never comes back counts as much against a loop as what comes from
 * nowhere. The repeat has to go on to `heardTo`, the trace's end: a drum roll a song ends on repeats too,
 * and then stops. Of the periods that hold, the one that starts earliest wins, shorter and
 * more complete ones favoured.
 */
function findLoop(
	notes: readonly TraceNote[],
	soundOf: ReadonlyMap<TraceNote, string>,
	trace: DspTrace,
	tick: number,
): HeardLoop | null {
	// Music that repeats while its echo comes and goes has not come round until that has as well.
	const [sends, flags, left, right] = [0x4d, 0x6c, 0x2c, 0x3c].map((register) => registerAt(trace, register, false));
	const wet = ({ voice, frame }: TraceNote): boolean => {
		const at = frame + SETTING_UP;
		return (sends(at) & (1 << voice)) !== 0 && (flags(at) & 0x20) === 0 && (left(at) | right(at)) !== 0;
	};
	const traced = trace.frames;
	const events = notes.map((note) => ({
		frame: note.frame,
		key: `${note.voice}:${soundOf.get(note)}:${wet(note)}`,
	}));
	events.sort((a, b) => a.frame - b.frame);
	if (events.length < 8) {
		return null;
	}

	const byKey = new Map<string, number[]>();
	for (const event of events) {
		const frames = byKey.get(event.key) ?? [];
		frames.push(event.frame);
		byKey.set(event.key, frames);
	}

	const heard = (key: string, frame: number): boolean => {
		const frames = byKey.get(key) ?? [];
		let low = 0;
		let high = frames.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (frames[middle] < frame - DRIFT) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}

		return low < frames.length && frames[low] <= frame + DRIFT;
	};

	const last = events[events.length - 1].frame;
	let best: HeardLoop | null = null;
	let least = Infinity;
	for (const length of periodsOf(events, byKey)) {
		const next = events.find((event) => event.frame > last - length + DRIFT);
		if (next && next.frame + length + DRIFT < traced) {
			continue;
		}

		// Each note at the place in the loop it stands for: one that should have been heard a period before,
		// and one that should come back a period later.
		const places = events.flatMap(({ frame, key }) => [
			...(frame - length >= events[0].frame - DRIFT ? [{ at: frame - length, back: heard(key, frame - length) }] : []),
			...(frame + length <= last - DRIFT ? [{ at: frame, back: heard(key, frame + length) }] : []),
		]);
		places.sort((a, b) => b.at - a.at);
		let sum = 0;
		let most = 0;
		let back = 0;
		let found: { start: number; share: number } | null = null;
		places.forEach((place, i) => {
			sum += place.back ? 1 : -STRAY_COST;
			back += place.back ? 1 : 0;
			if (sum >= most && place.back) {
				most = sum;
				found = { start: place.at, share: back / (i + 1) };
			}
		});
		const { start, share } = found ?? { start: last, share: 0 };
		const repeat = last - start - length;
		if (share < COME_BACK || repeat < Math.max(LOOP_HEARD * tick, Math.min((length * 3) / 4, REPEAT_HEARD))) {
			continue;
		}

		const cost = start + length / 10 + (1 - share) * LEFT_OUT;
		if (cost < least) {
			least = cost;
			best = { start, length };
		}
	}

	return best;
}

/** Frames into a song in which its first notes are struck, and how much later than a pass their next may be. */
const FIRST_NOTES = 9600;
const LATE_START = DRIFT * 2;

/**
 * A loop's start moved back to the top of the song where only its first notes are before it, and they come
 * back as well but further off: an engine's first notes wait on its setting up, and a loop starting inside
 * them would strike them twice.
 */
function fromTheTop({ start, length }: HeardLoop, notes: readonly TraceNote[]): number {
	const first = notes[0].frame;
	const before = notes.filter((note) => note.frame < start);
	const back = before.every((note) =>
		notes.some((other) => other.voice === note.voice && Math.abs(other.frame - length - note.frame) <= LATE_START),
	);
	return start - first < FIRST_NOTES && back ? Math.min(start, first) : start;
}

/** The periods worth trying: how far back the last notes were each struck before, the commonest first. */
function periodsOf(
	events: readonly { frame: number; key: string }[],
	byKey: ReadonlyMap<string, readonly number[]>,
): number[] {
	const bins = new Map<number, number[]>();
	for (const { frame, key } of events.slice(-LAST_NOTES)) {
		for (const before of byKey.get(key) ?? []) {
			const length = frame - before;
			if (length >= SHORTEST_LOOP) {
				const bin = Math.round(length / DRIFT);
				const lengths = bins.get(bin) ?? [];
				lengths.push(length);
				bins.set(bin, lengths);
			}
		}
	}

	return [...bins.keys()]
		.map((bin) => [bin - 1, bin, bin + 1].flatMap((near) => bins.get(near) ?? []))
		.sort((a, b) => b.length - a.length)
		.slice(0, PERIODS)
		.map((lengths) => lengths.sort((a, b) => a - b)[Math.floor(lengths.length / 2)]);
}

/** How far from a whole number of quarter notes a loop may end and be that many, in ticks: on an even grid, and not. */
const LOOP_OFF_EVEN = 4;
const LOOP_OFF = 1;

/** A loop's length in ticks, one no more than `off` from a whole number of quarter notes being that many. */
function wholeLoop(ticks: number, off: number): number {
	const whole = Math.round(ticks / 48) * 48;
	return Math.max(1, Math.abs(whole - ticks) <= off ? whole : ticks);
}

/** The notes before `until` struck nearer another tick than the one the grid puts them on, and the furthest, in ms. */
function evenedOf(tempo: TraceTempo, notes: readonly TraceNote[], until: number): TracePlan["evened"] {
	const { grid, stretches } = tempo;
	if (!grid) {
		return null;
	}

	const moved = notes
		.filter((note) => note.frame < until)
		.map((note) => Math.abs(grid.late.get(note.frame) ?? 0))
		.filter((off) => off > stretches[0].frames / 2);
	return { notes: moved.length, furthest: Math.max(0, ...moved) / 32, bpm: grid.bpm };
}

/** How long a trace may be silent at its end, in frames, and the song still be going on: three seconds. */
const STILL_GOING = 96000;

/** Whether a song is still playing as the trace ends, and nothing in it was heard to come round. */
export function cutShort(trace: DspTrace): boolean {
	const plan = planTrace(trace);
	return plan.loop !== null && !plan.loop.heard;
}

export interface PlanOptions {
	/** The voices to write; the rest are left out. */
	keep?: readonly boolean[];
	/** Give each note one ADSR for an envelope that moved inside it, for a song with no room for the moves. */
	fitted?: boolean;
	/** The driver's instruments the song may be written on. */
	stock?: readonly StockInstrument[];
	/**
	 * Put a song that has a beat or an even grid on it, rather than each note where its engine struck it; `auto` only one
	 * that comes out evener or plainer for it.
	 */
	even?: boolean | "auto";
}

/**
 * The instruments a song can have of its own, `@30` to `@127`: the driver reads a higher number as a drum
 * (`SetInstrument`, `Commands.asm`), though the compiler takes it.
 */
export const MOST_INSTRUMENTS = 98;

/** The key from o1 c that sounds at 440 Hz, o4 a. */
const CONCERT_A = 45;
/** Semitones a stock instrument may play a note off its pitch and still be what the engine played it on. */
const STOCK_OFF = 0.08;
/** The key under which SMW's driver plays a note flat of its pitch and AddmusicK's does not, and the most by. */
const FLAT_UNDER = 19;
const FLAT_OFF = 0.22;
/** The share of its notes that has to be. */
const STOCK_SHARE = 0.9;
/** A semitone, in the 256ths the driver counts a note's pitch in. */
const SEMITONE = 256;

/** Semitones a voice has to be over another on its sample to be detuned from it: 4 cents. */
const DETUNED = 0.04;
/** The fewest of its notes, on keys the other plays too, that show it. */
const DETUNED_NOTES = 4;

/** How far a pitch is off the semitones from a reference, in semitones. */
function offSemitone(pitch: number, reference: number): number {
	const semis = 12 * Math.log2(Math.max(1, pitch) / reference);
	return semis - Math.round(semis);
}

/**
 * How far over the lowest of the voices that play these notes each other one is tuned, in 256ths of a semitone: the
 * chorus an engine makes by playing one part twice a few cents apart. Voices are held to the one with the most notes, key
 * by key, since an engine that detunes by a step of the register bends low notes further than high ones.
 */
function detunes(list: readonly TraceNote[], reference: number): Map<number, number> {
	const voices = new Map<number, { key: number; off: number }[]>();
	for (const { voice, pitch } of list) {
		const off = offSemitone(pitch, reference);
		const key = Math.round(12 * Math.log2(Math.max(1, pitch) / reference) - off);
		voices.set(voice, [...(voices.get(voice) ?? []), { key, off }]);
	}

	const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1];
	const [[lead, base]] = [...voices].sort(([, a], [, b]) => b.length - a.length);
	const byKey = new Map(
		[...new Set(base.map(({ key }) => key))].map((key) => [
			key,
			middle(base.filter((note) => note.key === key).map(({ off }) => off)),
		]),
	);
	const over = [...voices].map(([voice, notes]) => {
		const offs = notes.flatMap(({ key, off }) => (byKey.has(key) ? [off - byKey.get(key)!] : []));
		return { voice, off: voice !== lead && offs.length >= DETUNED_NOTES ? middle(offs) : 0 };
	});
	const lowest = Math.min(...over.map(({ off }) => off));
	return new Map(
		over
			.filter(({ off }) => off - lowest >= DETUNED)
			.map(({ voice, off }) => [voice, Math.round((off - lowest) * SEMITONE)]),
	);
}

/** The notes one instrument plays, and the keys they are on from the pitch they are counted from. */
interface Played {
	list: TraceNote[];
	reference: number;
	low: number;
	high: number;
	/** `$EE` for each voice tuned over the reference ({@link detunes}). */
	fine: ReadonlyMap<number, number>;
}

/** A note's pitch without the `$EE` it is written under. */
function plainPitch({ pitch, voice }: TraceNote, fine: ReadonlyMap<number, number>): number {
	return pitch / 2 ** ((fine.get(voice) ?? 0) / SEMITONE / 12);
}

function playedOn(list: TraceNote[], levelsOf: ReadonlyMap<TraceNote, PitchLevel[]>): Played {
	const pitches = list.map((note) => note.pitch).sort((a, b) => a - b);
	const middle = Math.max(1, pitches[Math.floor(pitches.length / 2)]);
	const fine = detunes(list, middle);
	// The middle pitch can itself be off the others' semitones: the key is tuned to where they lie on the whole.
	const offs = list.map((note) => offSemitone(plainPitch(note, fine), middle));
	const reference = middle * 2 ** (offs.reduce((sum, off) => sum + off, 0) / offs.length / 12);
	const semis = list.flatMap((note) => {
		const struck = Math.round(12 * Math.log2(Math.max(1, plainPitch(note, fine)) / reference));
		return levelsOf.get(note)!.map((level) => struck + level.semis);
	});
	return { list, reference, low: Math.min(...semis), high: Math.max(...semis), fine };
}

/** The key each group of notes' reference pitch sounds, by the pitch of its sample; `null` where that has none. */
function soundedKeys(played: readonly Played[], trace: DspTrace): (number | null)[] {
	const heard = new Map(trace.samples.map(({ hash, pcm, loopFrame }) => [hash, fundamentalHz(pcm, loopFrame, 32000)]));
	const keys = played.map(({ list, reference }) => {
		const hz = list[0].noise ? null : (heard.get(list[0].sample) ?? null);
		return hz === null ? null : CONCERT_A + 12 * Math.log2((hz * reference) / 0x1000 / 440);
	});
	// A song is in tune with itself and seldom with 440 Hz: its keys are rounded from where they lie on the whole.
	let x = 0;
	let y = 0;
	keys.forEach((key, i) => {
		if (key !== null) {
			x += Math.cos(2 * Math.PI * key) * played[i].list.length;
			y += Math.sin(2 * Math.PI * key) * played[i].list.length;
		}
	});
	const offset = Math.atan2(y, x) / (2 * Math.PI);
	return keys.map((key) => (key === null ? null : Math.round(key - offset)));
}

/** The driver's own instrument these notes were played on, and the key it plays their reference pitch at. */
function stockFor(
	{ list, reference, low, high, fine }: Played,
	stock: readonly StockInstrument[],
): { instrument: StockInstrument; key: number } | null {
	const envelope = envelopeOf(struckOn(list[0]));
	for (const instrument of stock) {
		if (list[0].noise || instrument.sample !== list[0].sample || envelopeOf(instrument) !== envelope) {
			continue;
		}

		const { tuning, subTuning, transpose } = instrument;
		const key =
			CONCERT_A + Math.round(12 * Math.log2(reference / setPitchWide(CONCERT_A * SEMITONE, tuning, subTuning)));
		const lowest = key + low + Math.min(0, transpose);
		const highest = key + high + Math.max(0, transpose);
		if (lowest < 0 || highest > HIGHEST_KEY) {
			continue;
		}

		// Held to what AddmusicK's driver writes for the key.
		const alike = list.filter((note) => {
			const pitch = plainPitch(note, fine);
			const at = key + Math.round(12 * Math.log2(Math.max(1, pitch) / reference));
			const off = 12 * Math.log2(Math.max(1, pitch) / setPitchWide(at * SEMITONE, tuning, subTuning));
			return off <= STOCK_OFF && off >= (at < FLAT_UNDER ? -FLAT_OFF : -STOCK_OFF);
		});
		if (alike.length >= list.length * STOCK_SHARE) {
			return { instrument, key };
		}
	}

	return null;
}

/**
 * The instruments `notes` are played on, one for each sample and envelope and each tuning of it, and which each
 * note is on. One the driver has itself is that one. Any other's keys are named by what its sample sounds, so
 * the song reads in the key it is heard in, and by its middle note, a `c`, where the sample has no pitch.
 */
function instrumentsOf(
	notes: readonly TraceNote[],
	levelsOf: ReadonlyMap<TraceNote, PitchLevel[]>,
	trace: DspTrace,
	stock: readonly StockInstrument[],
): { instruments: TraceInstrument[]; instrumentOf: Map<TraceNote, number>; fineOf: Map<TraceNote, number> } {
	const byKey = new Map<string, TraceNote[]>();
	for (const note of notes) {
		const id = `${note.noise ? "n" : note.sample}:${envelopeOf(struckOn(note))}`;
		const list = byKey.get(id) ?? [];
		list.push(note);
		byKey.set(id, list);
	}

	const instrumentOf = new Map<TraceNote, number>();
	const fineOf = new Map<TraceNote, number>();
	const played = [...byKey.values()].flatMap(byDetune).map((list) => playedOn(list, levelsOf));
	const sounded = soundedKeys(played, trace);
	const instruments = played.map((group, i): TraceInstrument => {
		const { list, reference, low, high, fine } = group;
		for (const note of list) {
			instrumentOf.set(note, i);
			fineOf.set(note, fine.get(note.voice) ?? 0);
		}

		const { adsr1, adsr2, gain } = struckOn(list[0]);
		const { srcn, sample, noise } = list[0];
		const own = { srcn, sample, noise, adsr1, adsr2, gain, reference };
		const known = stockFor(group, stock);
		if (known) {
			const { number, transpose, tuning, subTuning } = known.instrument;
			return { ...own, multiplier: tuning, sub: subTuning, baseKey: known.key, stock: { number, transpose } };
		}

		// The rate that puts the reference pitch on its key: `baseRegister(1, baseHz)` is the `c` under it.
		const key = sounded[i];
		const over = key === null ? 0 : ((key % 12) + 12) % 12;
		const baseHz = reference / 2 ** (over / 12) / baseRegister(1, 1);
		const octave = key === null ? undefined : key - over;
		const tuning = tuningFor(1, baseHz, low + over, high + over, { fineTune: false, octave });
		const baseKey = Math.min(HIGHEST_KEY, tuning.baseKey + over);
		return { ...own, multiplier: tuning.multiplier, sub: tuning.sub, baseKey, stock: null };
	});
	return { instruments, instrumentOf, fineOf };
}

/** Plans the song a trace heard. */
export function planTrace(trace: DspTrace, options: PlanOptions = {}): TracePlan {
	const { stock = [], even = false } = options;
	const keep = options.keep ?? new Array<boolean>(8).fill(true);
	// A note the DSP never let be heard (no envelope, or both sides at 0) is no note.
	const { notes: heard, releases } = letGo(
		trace.notes.filter(
			(note) =>
				keep[note.voice] &&
				note.peak > 0 &&
				note.pitch > 0 &&
				[note, ...note.volumes].some(({ left, right }) => left !== 0 || right !== 0),
		),
	);
	// What is let go is ended already.
	heard.forEach((note, i) => (heard[i] = releases.has(note) ? note : untilSilent(note)));
	const heardOn = new Map(heard.map((note) => [note, pitchLevels(note)]));
	let { instruments, instrumentOf, fineOf } = instrumentsOf(heard, heardOn, trace, stock);
	// What each note is, for the loop: as it was heard, since two hits of one drum may be fitted differently.
	const named = (on: ReturnType<typeof instrumentsOf>, list: readonly TraceNote[]): string[] =>
		list.map((note) => {
			const instrument = on.instrumentOf.get(note)!;
			return `${keyOf(on.instruments[instrument], note.pitch / 2 ** (on.fineOf.get(note)! / SEMITONE / 12))}:${instrument}`;
		});
	const heardAs = named({ instruments, instrumentOf, fineOf }, heard);
	const rhythmOf = (evened: boolean): { tempo: TraceTempo; repeat: HeardLoop | null } => {
		let tempo = fitTempo(heard, releases.size, true, evened);
		const loopOn = (names: readonly string[]): HeardLoop | null =>
			findLoop(heard, new Map(heard.map((note, i) => [note, names[i]])), trace, tempo.stretches[0].frames);
		let repeat = loopOn(heardAs);
		if (!repeat) {
			// An engine that writes a note's envelope a few milliseconds in is late with it by another amount each
			// time round, so the one a note is taken to be struck on differs: the notes are looked for without it.
			const bare = heard.map((note) => ({ ...note, adsr1: 0, adsr2: 0, gain: 0, envelopes: [] }));
			const levels = new Map(bare.map((note, i) => [note, heardOn.get(heard[i])!]));
			repeat = loopOn(named(instrumentsOf(bare, levels, trace, stock), bare));
		}

		if (repeat) {
			repeat.start = fromTheTop(repeat, heard);
			tempo = withLoop(tempo, repeat, heard, releases.size, evened);
		}

		return { tempo: evened ? onBeat(tempo, heard, releases.size) : tempo, repeat };
	};
	let { tempo, repeat } = rhythmOf(even !== false);
	if (even === "auto" && tempo.grid) {
		const followed = rhythmOf(false);
		if (!worthEvening(tempo, followed.tempo, heard)) {
			({ tempo, repeat } = followed);
		}
	}

	let notes = heard;
	const fitted = options.fitted === true || instruments.length > MOST_INSTRUMENTS;
	if (fitted) {
		// Notes left as they were have instruments too, and one sound can take several for its tunings.
		let most = MOST_INSTRUMENTS;
		let every = false;
		for (;;) {
			const fits = fitEnvelopes(heard, most, every);
			notes = heard.map((note) => fits.get(note)!);
			const levels = new Map(notes.map((note, i) => [note, heardOn.get(heard[i])!]));
			({ instruments, instrumentOf, fineOf } = instrumentsOf(notes, levels, trace, stock));
			const over = instruments.length - MOST_INSTRUMENTS;
			if (over <= 0 || (every && most === 1)) {
				break;
			}

			if (most === 1) {
				every = true;
				most = MOST_INSTRUMENTS;
			} else {
				most = Math.max(1, most - over);
			}
		}
	}

	const levelsOf = new Map(notes.map((note, i) => [note, heardOn.get(heard[i])!]));
	const releaseOf = new Map(notes.map((note, i) => [note, releases.get(heard[i]) ?? 0]));
	// By every voice, so leaving one out does not move the rest.
	const loudness = new Loudness(trace, trace.notes);

	const voices: PlannedNote[][] = Array.from({ length: 8 }, () => []);
	for (const note of notes) {
		const instrument = instrumentOf.get(note)!;
		const fine = fineOf.get(note)!;
		const tick = tickOf(tempo, note.frame);
		const list = voices[note.voice];
		// Two key-ons on one tick: the later one is heard.
		if (list.length && list[list.length - 1].tick === tick) {
			list.pop();
		}

		list.push({
			tick,
			ticks: 0,
			frames: stretchAt(tempo, tick).frames,
			sounds: 0,
			instrument,
			key: keyOf(instruments[instrument], note.pitch / 2 ** (fine / SEMITONE / 12)),
			fine,
			volume: 0,
			pan: CENTRE,
			echo: note.echo,
			volumes: [],
			pans: [],
			envelopes: [],
			release: releaseOf.get(note)!,
			levels: levelsOf.get(note)!,
			from: note,
		});
	}

	let end = 0;
	for (const list of voices) {
		list.forEach((note, i) => {
			const next = list[i + 1]?.tick ?? tickOf(tempo, note.from.end) + 1;
			const lasts = (note.from.end - note.from.frame + CUT_SHORT) / note.frames;
			const sounds = Math.max(1, lasts < BRIEF ? Math.round(lasts) : tickOf(tempo, note.from.end) - note.tick);
			note.ticks = Math.max(1, next - note.tick);
			note.sounds = note.from.keyedOff ? Math.min(note.ticks, sounds) : note.ticks;
			Object.assign(note, movesOf(note.from, note.sounds, note.frames, loudness));
			note.release = note.release === 0 && endsAlike(note) ? null : note.release;
			end = Math.max(end, note.tick + note.ticks);
		});
	}

	const lastStruck = Math.max(0, ...notes.map((note) => note.frame));
	const loop = repeat
		? {
				start: tickOf(tempo, repeat.start),
				length: wholeLoop(
					tickOf(tempo, repeat.start + repeat.length) - tickOf(tempo, repeat.start),
					tempo.grid ? LOOP_OFF_EVEN : LOOP_OFF,
				),
				heard: true,
			}
		: notes.length > 0 && trace.frames - lastStruck < STILL_GOING
			? { start: 0, length: end, heard: false }
			: null;
	const songEnd = loop ? loop.start + loop.length : end;
	if (loop && repeat) {
		// A pass's first notes can be struck a little early, and so fall just inside the end of the one
		// before. They are the loop's first notes again, and the repeat plays them.
		const slack = Math.max(1, Math.ceil(DRIFT / stretchAt(tempo, songEnd).frames));
		for (const list of voices) {
			for (let at = list.length - 1; at > 0; at--) {
				const stray = list[at];
				if (stray.tick >= songEnd || stray.tick < songEnd - slack) {
					continue;
				}

				const opening = list.find(
					(note) =>
						note.tick >= loop.start &&
						note.tick <= loop.start + slack &&
						note.key === stray.key &&
						note.instrument === stray.instrument &&
						Math.abs(stray.from.frame - repeat.length - note.from.frame) <= DRIFT,
				);
				if (opening && opening !== stray) {
					list.splice(at, 1);
					const before = list[at - 1];
					before.ticks = (list[at]?.tick ?? songEnd) - before.tick;
					before.sounds = Math.min(before.sounds, before.ticks);
				}
			}
		}
	}

	const sends = registerAt(trace, 0x4d, false);
	for (const note of voices.flat()) {
		const frame = note.from.frame + SETTING_UP;
		const settled = settledFrame(trace, tempo, loop, frame);
		note.echo = settled === frame ? note.echo : (sends(settled) & (1 << note.from.voice)) !== 0;
	}

	return {
		tempo,
		instruments,
		voices,
		loop,
		pace: paceOf(tempo, repeat && { ...repeat, ticks: loop?.length }),
		// The next pass's first notes can be struck a little early.
		passEnd: repeat && repeat.start + repeat.length - DRIFT,
		end: songEnd,
		echo: echoOf(trace, notes, tempo, songEnd, loop, loudness),
		fitted,
		evened: evenedOf(tempo, notes, repeat ? repeat.start + repeat.length - DRIFT : Infinity),
	};
}

/**
 * The frame to read the echo at for one inside the loop: the same moment of the pass after, where the trace
 * reaches it, since an engine may still be turning its echo on through the first notes of a song.
 */
function settledFrame(trace: DspTrace, tempo: TraceTempo, loop: TracePlan["loop"], frame: number): number {
	if (!loop?.heard || frame < frameOf(tempo, loop.start)) {
		return frame;
	}

	const next = frame + frameOf(tempo, loop.start + loop.length) - frameOf(tempo, loop.start);
	return next < trace.frames ? next : frame;
}

/** Frames into a note at which its echo is read. */
const ECHO_SET = 512;

/**
 * The echo the song's notes are heard through: set up the way most of them hear it, since an engine sets
 * it up, and may fade it in, as the first notes play; and its volume beside the master volume, tick by tick.
 */
function echoOf(
	trace: DspTrace,
	notes: readonly TraceNote[],
	tempo: TraceTempo,
	end: number,
	loop: TracePlan["loop"],
	{ full }: Loudness,
): TraceEcho | null {
	const flags = registerAt(trace, 0x6c, false);
	const volumes = [registerAt(trace, 0x2c, true), registerAt(trace, 0x3c, true)];
	const setup = [0x7d, 0x0d, 0x0f, 0x1f, 0x2f, 0x3f, 0x4f, 0x5f, 0x6f, 0x7f].map((at) => registerAt(trace, at, false));
	const running = (frame: number): boolean => (flags(frame) & 0x20) === 0;
	const counts = new Map<string, { values: number[]; count: number }>();
	for (const note of notes) {
		const frame = note.frame + ECHO_SET;
		if (note.echo && running(frame) && volumes.some((at) => at(frame) !== 0)) {
			const values = setup.map((at) => at(frame));
			const entry = counts.get(values.join()) ?? { values, count: 0 };
			entry.count++;
			counts.set(values.join(), entry);
		}
	}

	const [most] = [...counts.values()].sort((a, b) => b.count - a.count);
	if (!most) {
		return null;
	}

	// The driver plays through its own master volume, so the echo is raised by as much as the notes are.
	const level = (side: number, tick: number): number => {
		const frame = settledFrame(trace, tempo, loop, frameOf(tempo, tick) + SETTING_UP);
		const volume = running(frame) ? (volumes[side](frame) * DRIVER_MASTER) / full : 0;
		return Math.max(-0x80, Math.min(0x7f, Math.round(volume)));
	};
	// A side heard turned over is off at -1, which is as silent as 0: a fade between signs is not a fade.
	const signs = [0, 1].map((side) => {
		const sum = trace.notes.reduce((total, note) => total + volumes[side](note.frame + ECHO_SET), 0);
		return sum < 0 ? -1 : 0;
	});
	const stretch = (from: number, to: number): { start: [number, number]; moves: Move[] } => {
		const sides = [0, 1].map((side) =>
			Array.from({ length: Math.max(1, to - from) }, (_, i) => level(side, from + i) || signs[side]),
		);
		const allowed = (value: number): number => Math.max(ECHO_STEPS, Math.abs(value) * ECHO_SHARE);
		return {
			start: [sides[0][0], sides[1][0]],
			moves: fitMoves(sides, allowed).map((move) => ({ ...move, at: move.at + from })),
		};
	};
	const loopAt = loop?.start ?? 0;
	const intro = stretch(0, loopAt);
	const body = stretch(loopAt, end);
	const [delay, feedback, ...fir] = most.values;
	return {
		delay: delay & 0x0f,
		feedback,
		fir,
		start: loopAt > 0 ? intro.start : body.start,
		loop: body.start,
		moves: [...(loopAt > 0 ? intro.moves : []), ...body.moves],
	};
}
