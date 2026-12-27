/**
 * `readSpc` (once per file) and the two ways an SPC becomes a song (once per change): an AddmusicK
 * song decoded back to the text that made it, and any other song rebuilt from what the DSP did.
 *
 * Reading recognises the engine, finds the song where it is an AddmusicK one and names the samples.
 * The catch-all needs a trace of the SPC playing, which is the caller's to record (`@amk/spc`'s
 * `traceSpc`), as compiling, playing and comparing the result are: this package writes text.
 */

import type { DspTrace, TraceDifference, TracePace } from "@amk/core/dsp-trace";
import { DEFAULT_TRANSPOSE } from "@amk/core/hardcoded-tables";
import { type InstrumentEntry, readInstrumentTables } from "@amk/spc/instruments";
import { SpcError, type SpcFile, readSpcFile } from "./spc/file";
import { type AmkSong, AmkSongError, type AmkSongProblem, playingSong, readAmkSong } from "./spc/nspc-song";
import { type AmkTextTags, type AmkWriteResult, writeAmkSong } from "./spc/nspc-write";
import { type ReferenceDriver, type Recognition, recogniseSpc } from "./spc/recognise";
import { type SpcSamples, type StockSampleSet, readSamples, sameSample, besideSet, withHeard } from "./spc/samples";
import { type StockInstrument, type TracePlan, cutShort, planTrace } from "./spc/trace-notes";
import { LEAD_IN, type TraceWriteResult, writeTraceSong } from "./spc/trace-write";

export { SpcError, cutShort };
export type { AmkSongProblem, Recognition, SpcFile, SpcSamples, StockSampleSet, TracePlan };
export type { SpcErrorCode } from "./spc/file";
export type { SpcImportWarning } from "./spc/nspc-write";
export type { TraceImportWarning } from "./spc/trace-write";

export interface SpcReadOptions {
	/** The driver's `#default` and `#optimized` sets, which a directory entry equal to one is named as. */
	stock: readonly StockSampleSet[];
	/** The bundled AddmusicK 1.0.11, which an exact match is held to. */
	reference?: ReferenceDriver;
	/** The file's name without its extension, which the SPC's own samples are named from. */
	stem: string;
}

export interface SpcImport {
	file: SpcFile;
	recognition: Recognition;
	/** The AddmusicK song the SPC plays, decoded; `null` where it is another engine's or cannot be read. */
	song: AmkSong | null;
	/** Why an SPC on an AddmusicK driver gave no song. */
	songProblem: AmkSongProblem | null;
	samples: SpcSamples;
	/** The stock sets and the driver's `@0`-`@18` on them, which a rebuilt song plays where its SPC does. */
	stock: { sets: readonly StockSampleSet[]; instruments: readonly InstrumentEntry[] };
}

/** Reads `bytes`, or throws an {@link SpcError}. */
export function readSpc(bytes: Uint8Array, options: SpcReadOptions): SpcImport {
	const file = readSpcFile(bytes);
	// Page 0 holds an engine's variables, never its code: the file was saved without the CPU's registers.
	if (file.pc === 0) {
		throw new SpcError("not-running");
	}

	const recognition = recogniseSpc(file.aram, options.reference);
	let song: AmkSong | null = null;
	let songProblem: AmkSongProblem | null = null;
	if (recognition.engine === "addmusick") {
		const playing = playingSong(file.aram, recognition.songTable);
		try {
			song = readAmkSong(file.aram, playing.address, recognition.lengths);
		} catch (error) {
			if (!(error instanceof AmkSongError)) {
				throw error;
			}

			songProblem = error.problem;
		}
	}

	// `DIR` as the file left it: an AddmusicK song has set it by the time a ripper saves.
	const addmusick = recognition.engine === "addmusick";
	const samples = readSamples(file.aram, file.dsp[0x5d], options.stock, options.stem, addmusick);
	const { reference } = options;
	const instruments = reference
		? readInstrumentTables(reference.program, reference.programPos).melodic.slice(0, DEFAULT_TRANSPOSE.length)
		: [];
	return { file, recognition, song, songProblem, samples, stock: { sets: options.stock, instruments } };
}

/** The stock instruments a song listing `group` can play, each by the hash of its sample as the trace heard it. */
function stockInstruments(read: SpcImport, trace: DspTrace, group: string | null): StockInstrument[] {
	const set = read.stock.sets.find((each) => each.group === group);
	return read.stock.instruments.flatMap((entry, number) => {
		const member = set?.samples[entry.srcn];
		const heard = member && trace.samples.find((sample) => sameSample(member, sample));
		return heard ? [{ ...entry, number, sample: heard.hash, transpose: DEFAULT_TRANSPOSE[number] }] : [];
	});
}

/** The tags a song is written with, from ID666 and xid6. */
export function spcTags(file: SpcFile): AmkTextTags {
	const { tags } = file;
	return { title: tags.title, game: tags.game, author: tags.artist, comment: tags.comment };
}

/** The most a trace plays, in seconds, a song whose loop has not come round being traced again: ten minutes. */
export const LONGEST_TRACE = 600;
/** What a trace plays where the file gives no length: five minutes, two passes of most songs. */
const DEFAULT_TRACE = 300;

/**
 * How long to trace the SPC for: twice the length its tags give, to hear the loop come round, and
 * some to spare, or {@link DEFAULT_TRACE} where they give none.
 */
export function traceSeconds(file: SpcFile): number {
	const { tags } = file;
	const fromXid6 = (tags.introTicks64k + 2 * tags.loopTicks64k) / 64000;
	const seconds = fromXid6 > 0 ? fromXid6 + 10 : tags.seconds > 0 ? 2 * tags.seconds + 15 : DEFAULT_TRACE;
	return Math.min(LONGEST_TRACE, Math.max(30, seconds));
}

export interface SpcWriteOptions {
	/** The channels, or the voices, written. */
	keep?: readonly boolean[];
	/** Lines put at the top as comments, already in the porter's language. */
	notice?: readonly string[];
}

/** The decoded song as text that compiles to the bytes it was read from. */
export function writeDecodedSpc(read: SpcImport, options: SpcWriteOptions = {}): AmkWriteResult {
	if (!read.song) {
		throw new Error("The SPC has no decoded song.");
	}

	return writeAmkSong({
		song: read.song,
		samples: read.samples,
		keep: options.keep,
		notice: options.notice,
		tags: spcTags(read.file),
	});
}

export interface ReconstructOptions extends SpcWriteOptions {
	/** The stock set listed first: `default`, `optimized`, or `null` for none. */
	group?: string | null;
	/**
	 * Let the set's own copies stand in for the stock samples the song plays, as `#optimized`'s shortened ones can, for
	 * a song with no room for both. The song brings the ones it was heard on otherwise.
	 */
	standIns?: boolean;
	/** How much of what moves inside notes is written; `full` where left out. */
	detail?: TraceDetail;
	/**
	 * Put a song that has a beat or an even grid on it, rather than each note where its engine struck it; `auto` only one
	 * that comes out evener or plainer for it.
	 */
	even?: boolean | "auto";
}

/**
 * What a rebuilt song says of a note's inside, the most first, for a song to take the first it fits ARAM with:
 * all of it; its envelope as one ADSR fitted to what was heard; and that with no volume or pan moving either.
 */
export type TraceDetail = "full" | "fitted" | "plain";
export const TRACE_DETAILS: readonly TraceDetail[] = ["full", "fitted", "plain"];

export interface Reconstructed extends TraceWriteResult {
	plan: TracePlan;
	/** How the song's time runs beside the SPC's, its `t` being the nearest there is: for `compareTraces`. */
	pace: TracePace[];
	/** The SPC's frame where the pass the song is written from ends, `null` where it was not heard to repeat. */
	passEnd: number | null;
	/** The SPC's samples, with any the trace heard that its directory did not hold: what `customSamples` index. */
	samples: SpcSamples;
}

/** Each voice's notes as {@link keyOfDifference} looks them up, without the trace a {@link TracePlan} holds on to. */
export type NoteKeys = readonly (readonly {
	/** Where the note starts, in the import's ticks and in the original's frames. */
	tick: number;
	frame: number;
	/** The key it is written at, 0 for `o1 c`; `null` for noise, which has none. */
	key: number | null;
}[])[];

/** The key of every note of `plan`. */
export function noteKeys(plan: TracePlan): NoteKeys {
	return plan.voices.map((notes) =>
		notes.map((note) => {
			const { noise, stock } = plan.instruments[note.instrument];
			return { tick: note.tick, frame: note.from.frame, key: noise ? null : note.key + (stock?.transpose ?? 0) };
		}),
	);
}

/**
 * The key a difference's note is written at: the original's, or the import's where it alone plays one.
 * `channels` is the import's for each voice.
 */
export function keyOfDifference(
	keys: NoteKeys,
	{ frame, voice, channel, tick }: TraceDifference,
	channels: readonly number[],
): number | null {
	const note =
		frame === null
			? keys[channels.indexOf(channel)]?.filter((each) => each.tick + LEAD_IN <= tick).at(-1)
			: keys[voice]?.find((each) => each.frame === frame);
	return note?.key ?? null;
}

/** The register `FLG` held at `frame`, from where the trace began and every change up to it. */
function flagAt(trace: DspTrace, frame: number): number {
	let value = trace.registers[0x6c];
	for (const change of trace.changes) {
		if (change.frame > frame) {
			break;
		}

		if (change.register === 0x6c) {
			value = change.value;
		}
	}

	return value;
}

/** The song a trace of the SPC heard, written as a flat `#amk 4` song for the optimizer to loop. */
export function writeReconstructedSpc(
	read: SpcImport,
	trace: DspTrace,
	options: ReconstructOptions = {},
): Reconstructed {
	const { detail = "full" } = options;
	const group = options.group === undefined ? (read.samples.group ?? "default") : options.group;
	const stock = stockInstruments(read, trace, group);
	const planned = planTrace(trace, {
		keep: options.keep,
		fitted: detail !== "full",
		stock,
		even: options.even,
	});
	const played = new Set(planned.instruments.filter(({ noise }) => !noise).map(({ sample }) => sample));
	const heard = withHeard(
		read.samples,
		trace.samples.filter(({ hash }) => played.has(hash)),
	);
	const { entries } = heard;
	const set = options.standIns ? undefined : read.stock.sets.find((each) => each.group === group);
	const samples = set ? besideSet(heard.samples, set) : heard.samples;
	const plan = {
		...planned,
		instruments: planned.instruments.map((each) => ({ ...each, srcn: entries.get(each.sample) ?? each.srcn })),
	};
	const noiseClock = new Map<number, number>();
	for (const notes of plan.voices) {
		for (const note of notes) {
			if (plan.instruments[note.instrument].noise && !noiseClock.has(note.instrument)) {
				noiseClock.set(note.instrument, flagAt(trace, note.from.frame) & 0x1f);
			}
		}
	}

	const written = writeTraceSong({
		plan,
		samples,
		group,
		plain: detail === "plain",
		noiseClock,
		tags: spcTags(read.file),
		notice: options.notice,
	});
	return { ...written, plan, pace: plan.pace, passEnd: plan.passEnd, samples };
}
