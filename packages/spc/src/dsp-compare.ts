/**
 * Two traces of the same music held to each other note by note: an SPC as it came and the song
 * imported from it, played on the AddmusicK driver.
 *
 * Each of the original's voices is paired with the channel the import wrote it on, and the two
 * voices' notes are matched in time order, the offset between them followed as it drifts, since an
 * import's tempo is the nearest `t` and not the original's own. A matched note is then held to the
 * original's pitch, volume, echo and sample, the sample by its bytes (`TraceNote.sample`), and the
 * pitch and the volume through the whole note as well as where it is struck. Volume is what comes out
 * of the chip, through the envelope and the master volume, once the import's own loudness over the
 * whole song is taken off (`TraceComparison.louder`).
 */

import type {
	DspTrace,
	TraceComparison,
	TraceDifference,
	TraceDifferenceKind,
	TraceEchoCause,
	TraceNote,
	TracePace,
	TraceSample,
	TraceVolumeCause,
} from "@amk/core/dsp-trace";
import { tickAtFrame } from "./dsp-trace";

export interface CompareOptions {
	/** For each original voice, the import's voice that plays it, or `-1` where it was left out. */
	voiceMap: readonly number[];
	/** Cents a pitch may be off and still match. */
	cents?: number;
	/** Decibels either side's volume may be off and still match. */
	decibels?: number;
	/**
	 * How the import's time runs beside the original's, as points in order, straight between them and on from the
	 * last: a rebuilt song's `t` is the nearest to its original's tempo. The same time where left out.
	 */
	pace?: readonly TracePace[];
	/**
	 * The original's frame where the pass the import is written from ends. An engine is never late alike twice, and a
	 * loop is written once, so the notes after it are only counted in {@link TraceComparison.everyPass}. All of them
	 * where left out.
	 */
	passEnd?: number | null;
	/** The most differences kept in {@link TraceComparison.differences}. */
	limit?: number;
}

/** The import's frame a frame of the original's falls on, but for where each trace starts. */
function paced(pace: readonly TracePace[] | undefined): (frame: number) => number {
	if (!pace || pace.length < 2) {
		return (frame) => frame;
	}

	return (frame) => {
		let at = 0;
		while (at + 2 < pace.length && pace[at + 1].original <= frame) {
			at++;
		}

		const [a, b] = [pace[at], pace[at + 1]];
		const rate = (b.imported - a.imported) / Math.max(1, b.original - a.original);
		return a.imported + (frame - a.original) * rate;
	};
}

/** Frames per tick of the import, from its own ticks; a 125 Hz engine's where it counted none. */
function framesPerTick(trace: DspTrace): number {
	const ticks = trace.tickFrames;
	if (!ticks || ticks.length < 2) {
		return 256;
	}

	return (ticks[ticks.length - 1] - ticks[0]) / (ticks.length - 1);
}

function cents(a: number, b: number): number {
	if (a <= 0 || b <= 0) {
		return a === b ? 0 : 1200;
	}

	return 1200 * Math.log2(b / a);
}

function decibels(a: number, b: number, floor: number): number {
	return 20 * Math.log10(Math.max(Math.abs(b), floor) / Math.max(Math.abs(a), floor));
}

/**
 * Frames a note may be early or late and still be on time, whatever the import's tick: 16 ms. An engine
 * pressed for time plays a passage up to 20 ms differently each time round, and at t70 a tick is 7.
 */
const CLOSE = 512;
/** Frames either side in which a note is looked for at all, where four of the import's ticks are fewer: 40 ms. */
const WINDOW = 1280;

/** Frames nearer a note of another pitch has to be to be taken for this one, so a quick run is not paired one off. */
const OTHER_PITCH = 1280;

/** Frames either side in which a pitch inside a note may be matched: a slow vibrato's quarter, and a late step. */
const PITCH_WINDOW = 1600;
/** Cents a pitch inside a note may be outside what the other plays round that moment. */
const PITCH_WITHIN = 50;
/** The share of a note that may be out before its pitch counts as different. */
const PITCH_OUT = 0.1;
/** Points looked at in each note. */
const PITCH_POINTS = 64;

/**
 * Whether two notes' pitches part inside them: at points along what both sound, each is held to the range
 * the other covers round the same moment, so a vibrato's phase does not count and a missing step does.
 */
function pitchParts(a: TraceNote, b: TraceNote, window: number): boolean {
	if (a.pitches.length === 0 && b.pitches.length === 0) {
		return false;
	}

	// The end is left out: an engine writes the next note's pitch ahead of its key-on.
	const length = Math.min(a.end - a.frame, b.end - b.frame) - window;
	const out = (note: TraceNote, other: TraceNote): number => {
		let points = 0;
		for (let i = 0; i < PITCH_POINTS; i++) {
			const at = (length * (i + 0.5)) / PITCH_POINTS;
			const [pitch] = pitchRange(note, at, at);
			const [low, high] = pitchRange(other, at - window, at + window);
			points += cents(low, pitch) < -PITCH_WITHIN || cents(high, pitch) > PITCH_WITHIN ? 1 : 0;
		}

		return points / PITCH_POINTS;
	};

	return length > 0 && Math.max(out(a, b), out(b, a)) > PITCH_OUT;
}

/** The lowest and highest pitch a note plays from one moment inside it to another. */
function pitchRange(note: TraceNote, from: number, to: number): [number, number] {
	let low = Infinity;
	let high = -Infinity;
	let value = note.pitch;
	let start = -Infinity;
	for (let i = 0; i <= note.pitches.length; i++) {
		const until = i < note.pitches.length ? note.pitches[i].frame - note.frame : Infinity;
		if (start <= to && until > from) {
			low = Math.min(low, value);
			high = Math.max(high, value);
		}

		start = until;
		value = note.pitches[i]?.value ?? value;
	}

	return [low, high];
}

function median(values: readonly number[]): number {
	return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

/** How far under a note's louder side a side may fall before its level stops counting: 18 dB. */
const QUIET_SIDE = 8;

/** The level a note is struck at on one side: its volume under the envelope's peak. */
function heard(note: TraceNote, mix: Mix, side: "left" | "right"): number {
	return mix.volume(note[side], side, note.frame) * note.peak;
}

/**
 * The first key-on of a trace, which both sides are timed from: an engine's boot and an import's
 * echo clear take different time before the music starts.
 */
function firstFrame(notes: readonly TraceNote[]): number {
	return notes.length ? notes[0].frame : 0;
}

/** The share of a note that may be off by more than the loudness allowed before its volume counts as different. */
const LEVEL_OUT = 0.15;
/** Points looked at in each note. */
const LEVEL_POINTS = 32;
/** Frames either side in which a level may be matched, beside a tick of the import's: a late step. */
const LEVEL_WINDOW = 640;

/** A register's value at any frame of a trace. */
type RegisterAt = (frame: number) => number;

function registerAt(trace: DspTrace, register: number, signed: boolean): RegisterAt {
	const points = [
		{ frame: -Infinity, value: trace.registers[register] },
		...trace.changes.filter((change) => change.register === register),
	].map(({ frame, value }) => ({ frame, value: signed && value >= 0x80 ? value - 0x100 : value }));
	return (frame) => {
		let low = 0;
		let high = points.length - 1;
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (points[middle].frame <= frame) {
				low = middle;
			} else {
				high = middle - 1;
			}
		}

		return points[low].value;
	};
}

/** What a trace's song-wide registers say of a note. */
class Mix {
	private readonly master: Record<"left" | "right", RegisterAt>;
	private readonly echo: Record<"left" | "right", RegisterAt>;
	private readonly flags: RegisterAt;
	private readonly setup: readonly RegisterAt[];

	constructor(trace: DspTrace) {
		this.master = { left: registerAt(trace, 0x0c, true), right: registerAt(trace, 0x1c, true) };
		this.echo = { left: registerAt(trace, 0x2c, true), right: registerAt(trace, 0x3c, true) };
		this.flags = registerAt(trace, 0x6c, false);
		this.setup = [0x0d, 0x0f, 0x1f, 0x2f, 0x3f, 0x4f, 0x5f, 0x6f, 0x7f].map((at) => registerAt(trace, at, true));
	}

	/** A side's volume out of the chip, 0 to about 127, before the envelope. */
	volume(value: number, side: "left" | "right", frame: number): number {
		return (Math.abs(value) * Math.abs(this.master[side](frame))) / 0x80;
	}

	/** How loud a note's echo is beside the note itself, 0 for one that has none. */
	wet(note: TraceNote): number {
		const frame = note.frame + SETTLED;
		if (!note.echo || (this.flags(frame) & 0x20) !== 0) {
			return 0;
		}

		const of = (sides: Record<"left" | "right", RegisterAt>): number =>
			Math.max(Math.abs(sides.left(frame)), Math.abs(sides.right(frame)));
		const wet = of(this.echo) / Math.max(1, of(this.master));
		return wet < FAINT_ECHO ? 0 : wet;
	}

	/** Whether the echo a note is sent to repeats and filters as another mix's does. */
	alike(other: Mix, frame: number, otherFrame: number): boolean {
		return this.setup.every((at, i) => Math.abs(at(frame) - other.setup[i](otherFrame)) <= ECHO_STEPS);
	}
}

/** Frames into a note at which its echo is read: the engine has set it up by then. */
const SETTLED = 512;
/** An echo this far under its note is not heard: 24 dB. */
const FAINT_ECHO = 1 / 16;
/** How far the feedback and the filter's taps may be off, in the registers' own steps. */
const ECHO_STEPS = 4;

/** The levels a note is heard at from one moment inside it to another, either side: the lowest and the highest. */
function levelRange(note: TraceNote, mix: Mix, side: "left" | "right", from: number, to: number): [number, number] {
	const range = (points: readonly { frame: number }[], valueOf: (index: number) => number): [number, number] => {
		let low = Infinity;
		let high = 0;
		let start = -Infinity;
		for (let i = 0; i <= points.length; i++) {
			const until = i < points.length ? points[i].frame - note.frame : Infinity;
			if (start <= to && until > from) {
				const value = valueOf(i - 1);
				low = Math.min(low, value);
				high = Math.max(high, value);
			}

			start = until;
		}

		return [low, high];
	};

	const [quiet, loud] = range(note.volumes, (i) => Math.abs(i < 0 ? note[side] : note.volumes[i][side]));
	const [down, up] = range(note.levels, (i) => (i < 0 ? 0 : note.levels[i].value));
	const at = note.frame + (from + to) / 2;
	return [mix.volume(quiet, side, at) * down, mix.volume(loud, side, at) * up];
}

/**
 * Whether two notes' loudness parts inside them, `louder` decibels being the second's own: at points along
 * what both sound, each is held to the range the other covers round the same moment.
 */
function levelParts(
	[a, mixA]: readonly [TraceNote, Mix],
	[b, mixB]: readonly [TraceNote, Mix],
	louder: number,
	allowed: number,
	window: number,
): boolean {
	const length = Math.min(a.end - a.frame, b.end - b.frame) - window;
	if (length <= 0) {
		return false;
	}

	const scale = 10 ** (louder / 20);
	const peak = Math.max(
		...(["left", "right"] as const).map((side) => levelRange(a, mixA, side, 0, length)[1]),
		...(["left", "right"] as const).map((side) => levelRange(b, mixB, side, 0, length)[1] / scale),
	);
	const floor = Math.max(1, peak / QUIET_SIDE);
	const out = (note: TraceNote, mix: Mix, k: number, other: TraceNote, otherMix: Mix, otherK: number): number => {
		let points = 0;
		for (let i = 0; i < LEVEL_POINTS; i++) {
			const at = (length * (i + 0.5)) / LEVEL_POINTS;
			points += (["left", "right"] as const).some((side) => {
				const value = levelRange(note, mix, side, at, at)[1] * k;
				const [low, high] = levelRange(other, otherMix, side, at - window, at + window);
				return decibels(low * otherK, value, floor) < -allowed || decibels(high * otherK, value, floor) > allowed;
			})
				? 1
				: 0;
		}

		return points / LEVEL_POINTS;
	};

	return Math.max(out(a, mixA, 1, b, mixB, 1 / scale), out(b, mixB, 1 / scale, a, mixA, 1)) > LEVEL_OUT;
}

/** The most a note comes to on either side, one struck quiet and raised included. */
function loudestIn(note: TraceNote, mix: Mix): number {
	const volumes = [note, ...note.volumes].flatMap(({ left, right, frame }) => [
		mix.volume(left, "left", frame),
		mix.volume(right, "right", frame),
	]);
	return Math.max(...volumes) * note.peak;
}

/** Whether a note is heard at all: an engine may key a voice on and never turn it up. */
function sounds(note: TraceNote): boolean {
	return note.peak > 0 && [note, ...note.volumes].some(({ left, right }) => left !== 0 || right !== 0);
}

/**
 * Whether two traces' samples, by their hashes, are heard alike: the same blocks, or one-shots that differ only by
 * the silence they end on, which AddmusicK's copies of SMW's samples leave out.
 */
function sampleMatch(original: DspTrace, imported: DspTrace): (a: number, b: number) => boolean {
	const known = new Map<string, boolean>();
	return (a, b) => {
		if (a === b) {
			return true;
		}

		const key = `${a}:${b}`;
		let same = known.get(key);
		if (same === undefined) {
			const one = original.samples.find(({ hash }) => hash === a);
			const two = imported.samples.find(({ hash }) => hash === b);
			same = one !== undefined && two !== undefined && alikeButSilence(one, two);
			known.set(key, same);
		}

		return same;
	};
}

function alikeButSilence(a: TraceSample, b: TraceSample): boolean {
	const [short, long] = a.pcm.length < b.pcm.length ? [a, b] : [b, a];
	return (
		a.loopFrame === null &&
		b.loopFrame === null &&
		long.pcm.every((value, i) => value === (i < short.pcm.length ? short.pcm[i] : 0))
	);
}

/** A difference with nothing to measure: a note one side has alone. */
const NOTHING_OFF = {
	ticks: 0,
	milliseconds: 0,
	cents: 0,
	left: 0,
	right: 0,
	volumeOf: null,
	echoOf: null,
	echoLevel: 0,
	pitchMoves: false,
} as const;

/** A note of the original's and the import's that plays it, and how many frames late that is. */
interface Pair {
	voice: number;
	channel: number;
	note: TraceNote;
	other: TraceNote;
	timeOff: number;
}

/** How much longer than its first pass an import is played to be compared, for its last notes to be heard out: ten seconds. */
const HEARD_OUT = 320_000;

/**
 * How many frames of an import to trace to compare its first pass with `original`, which is what a comparison is
 * about where the song goes round; {@link TraceComparison.everyPass} is then of no more than was played.
 */
export function comparedFrames(
	original: DspTrace,
	{ pace, passEnd }: Pick<CompareOptions, "pace" | "passEnd">,
): number {
	return typeof passEnd === "number"
		? Math.min(original.frames, Math.ceil(paced(pace)(passEnd)) + HEARD_OUT)
		: original.frames;
}

/** Holds `imported` to `original`. */
export function compareTraces(original: DspTrace, imported: DspTrace, options: CompareOptions): TraceComparison {
	const tolerance = options.cents ?? 25;
	const loudness = options.decibels ?? 3;
	const limit = options.limit ?? 200;
	const tick = framesPerTick(imported);
	const window = Math.max(4 * tick, WINDOW);
	const close = Math.max(tick + 2 * original.step, CLOSE);

	const sameSample = sampleMatch(original, imported);
	const kept = original.notes.filter((note) => (options.voiceMap[note.voice] ?? -1) >= 0 && sounds(note));
	const heardNotes = imported.notes.filter(sounds);
	const originStart = firstFrame(kept);
	const importStart = firstFrame(heardNotes);
	const played = paced(options.pace);
	const originSpan = played(original.frames) - played(originStart);
	const importSpan = imported.frames - importStart;
	// Only the stretch both traces played, in the import's time: past it, one side has simply stopped.
	const span = Math.min(originSpan, importSpan);
	const passEnd = options.passEnd ?? Infinity;
	const endSpan = passEnd === Infinity ? Infinity : played(passEnd) - played(originStart);

	const mix = new Mix(original);
	const importMix = new Mix(imported);
	/** Every pair, and every note of either side the other lacks, by the original's frame it is at. */
	const paired: Pair[] = [];
	const alone: { at: number; difference: TraceDifference }[] = [];

	const tickOf = (frame: number): number =>
		imported.tickFrames ? tickAtFrame(imported.tickFrames, frame) : Math.round((frame - importStart) / tick);

	for (let voice = 0; voice < options.voiceMap.length; voice++) {
		const channel = options.voiceMap[voice];
		if (channel < 0) {
			continue;
		}

		const ours = kept.filter((note) => note.voice === voice && played(note.frame) - played(originStart) < span);
		const theirs = heardNotes.filter((note) => note.voice === channel && note.frame - importStart < span);
		let offset = importStart - played(originStart);
		let j = 0;
		const used = new Uint8Array(theirs.length);
		for (const note of ours) {
			const expected = played(note.frame) + offset;
			while (j < theirs.length && theirs[j].frame < expected - window) {
				j++;
			}

			let best = -1;
			let bestDistance = Infinity;
			for (let k = j; k < theirs.length && theirs[k].frame <= expected + window; k++) {
				if (used[k]) {
					continue;
				}

				const unlike = !note.noise && Math.abs(cents(note.pitch, theirs[k].pitch)) > tolerance;
				const distance = Math.abs(theirs[k].frame - expected) + (unlike ? OTHER_PITCH : 0);
				if (distance < bestDistance) {
					best = k;
					bestDistance = distance;
				}
			}

			if (best < 0) {
				alone.push({
					at: note.frame,
					difference: {
						voice,
						channel: -1,
						tick: tickOf(expected),
						frame: note.frame,
						kinds: ["missing"],
						...NOTHING_OFF,
					},
				});
				continue;
			}

			used[best] = 1;
			const other = theirs[best];
			// Follow the drift a little at a time, so one late note does not drag the rest.
			offset += (other.frame - expected) / 4;

			paired.push({ voice, channel, note, other, timeOff: other.frame - expected });
		}

		theirs.forEach((note, k) => {
			if (!used[k]) {
				alone.push({
					at: note.frame - importStart < endSpan ? -Infinity : Infinity,
					difference: {
						voice: -1,
						channel,
						tick: tickOf(note.frame),
						frame: null,
						kinds: ["extra"],
						...NOTHING_OFF,
					},
				});
			}
		});
	}

	const judge = (until: number): Omit<TraceComparison, "everyPass"> => {
		const pairs = paired.filter(({ note }) => note.frame < until);
		const unpaired = alone.filter(({ at }) => until === Infinity || at < until).map(({ difference }) => difference);
		const differences = [...unpaired];
		const extras = unpaired.filter(({ kinds }) => kinds.includes("extra")).length;
		const matched = pairs.length;
		const originalCount = matched + unpaired.length - extras;
		let alike = 0;
		const louder = median(
			pairs.map(({ note, other }) => {
				const loudest = (each: TraceNote, its: Mix): number =>
					Math.max(1, heard(each, its, "left"), heard(each, its, "right"));
				return 20 * Math.log10(loudest(other, importMix) / loudest(note, mix));
			}),
		);
		// A voice a few cents off all through is in tolerance on every note, and out of the chorus it was half of.
		const offs = new Map<number, number[]>();
		for (const { voice, note, other } of pairs.filter((pair) => !pair.note.noise)) {
			offs.set(voice, [...(offs.get(voice) ?? []), cents(note.pitch, other.pitch)]);
		}

		const tuning = [...offs.values()].map((each) => ({ off: Math.abs(median(each)), count: each.length }));
		const pitched = tuning.reduce((sum, { count }) => sum + count, 0);
		for (const { voice, channel, note, other, timeOff } of pairs) {
			const kinds: TraceDifferenceKind[] = [];
			if (Math.abs(timeOff) > close) {
				kinds.push("time");
			}

			const pitchOff = cents(note.pitch, other.pitch);
			const pitchMoves = !note.noise && pitchParts(note, other, PITCH_WINDOW + tick);
			if (pitchMoves || (!note.noise && Math.abs(pitchOff) > tolerance)) {
				kinds.push("pitch");
			}

			// A side far under the louder one is judged against that floor, so a hard pan's 0 and 1 agree.
			const scale = 10 ** (louder / 20);
			const levels = [
				heard(note, mix, "left"),
				heard(note, mix, "right"),
				heard(other, importMix, "left") / scale,
				heard(other, importMix, "right") / scale,
			];
			const loudest = [loudestIn(note, mix), loudestIn(other, importMix) / scale];
			const floor = Math.max(1, ...loudest) / QUIET_SIDE;
			const [left, right] = [decibels(levels[0], levels[2], floor), decibels(levels[1], levels[3], floor)];
			let volumeOf: TraceVolumeCause | null = null;
			if (Math.max(Math.abs(left), Math.abs(right)) > loudness) {
				// The envelope's own share of it: what is left is `VxVOL`.
				const envelope = decibels(note.peak, other.peak, 1);
				const set = Math.max(Math.abs(left - envelope), Math.abs(right - envelope));
				volumeOf = set < Math.abs(envelope) ? "envelope" : "set";
			} else if (levelParts([note, mix], [other, importMix], louder, loudness, LEVEL_WINDOW + tick)) {
				volumeOf = "moves";
			}

			if (volumeOf) {
				kinds.push("volume");
			}

			// Noise plays neither its sample nor its pitch.
			if (note.noise !== other.noise || (!note.noise && !sameSample(note.sample, other.sample))) {
				kinds.push("sample");
			}

			const wet = mix.wet(note);
			const otherWet = importMix.wet(other);
			let echoOf: TraceEchoCause | null = null;
			if ((wet === 0) !== (otherWet === 0)) {
				echoOf = wet === 0 ? "wet" : "dry";
			} else if (wet > 0 && Math.abs(decibels(wet, otherWet, 0.001)) > loudness) {
				echoOf = "level";
			} else if (wet > 0 && !mix.alike(importMix, note.frame + SETTLED, other.frame + SETTLED)) {
				echoOf = "setup";
			}

			if (echoOf) {
				kinds.push("echo");
			}

			if (kinds.length === 0) {
				alike++;
				continue;
			}

			differences.push({
				voice,
				channel,
				tick: tickOf(other.frame),
				kinds,
				frame: note.frame,
				ticks: Math.round(timeOff / tick),
				milliseconds: Math.round(timeOff / 32),
				cents: Math.round(pitchOff),
				left: Math.round(left * 10) / 10,
				right: Math.round(right * 10) / 10,
				volumeOf,
				echoOf,
				echoLevel: echoOf === "level" ? Math.round(decibels(wet, otherWet, 0.001) * 10) / 10 : 0,
				pitchMoves,
			});
		}

		differences.sort((a, b) => a.tick - b.tick || Math.max(a.voice, a.channel) - Math.max(b.voice, b.channel));
		const total = originalCount + extras;
		return {
			score: total === 0 ? 1 : alike / total,
			original: originalCount,
			imported: matched + extras,
			matched,
			louder: Math.round(louder * 10) / 10,
			tuning:
				Math.round((10 * tuning.reduce((sum, { off, count }) => sum + off * count, 0)) / Math.max(1, pitched)) / 10,
			differences: differences.slice(0, limit),
			differenceCount: differences.length,
		};
	};

	const every = judge(Infinity);
	return { ...(passEnd === Infinity ? every : judge(passEnd)), everyPass: every.score };
}
