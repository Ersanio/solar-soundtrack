/** What every `resampletest` section shares: sample files, a song compiled beside them, and what each of its notes sounds like. */

import "../localize";
import { compiler } from "@amk/compiler";
import { BANK_SLOT_COUNT } from "@amk/core/hardcoded-tables";
import type { CompileResult } from "@amk/core/types";
import { loadDriver } from "@amk/spc/driver";
import { type InstrumentEntry, readInstrumentTables } from "@amk/spc/instruments";
import { setPitchWide } from "@amk/spc/pitch";
import { type SongTimeline, walkSong } from "@amk/spc/song-walk";
import {
	type SampleMove,
	type SongRewrite,
	type SongSetup,
	rewriteSong,
} from "../../web/src/app/editor/resample/song-rewrite";
import { applied } from "../../web/src/app/output/diagnostics-list/fixes/fix-diff";
import { check, stubFetch } from "../harness";

stubFetch();

export const driver = await loadDriver();
const ARAM = driver.manifest.localPos;
export const TABLES = readInstrumentTables(driver.programData, driver.manifest.programPos);
export const STOCK = driver.samples.map((sample) => sample.sampleName);

/** A `.brr` file of `blocks` blocks, looping from `loopBlock`, or played once. */
export function brr(blocks: number, loopBlock: number | null = null, seed = 1): Uint8Array {
	const bytes = new Uint8Array(2 + blocks * 9);
	const loop = (loopBlock ?? 0) * 9;
	bytes[0] = loop & 0xff;
	bytes[1] = loop >> 8;
	for (let block = 0; block < blocks; block++) {
		const at = 2 + block * 9;
		const last = block === blocks - 1;
		bytes[at] = 0x90 | (last ? (loopBlock === null ? 1 : 3) : 0);
		for (let i = 1; i < 9; i++) {
			bytes[at + i] = (block * 31 + i * 17 * seed) & 0xff;
		}
	}

	return bytes;
}

export interface Song {
	text: string;
	result: CompileResult;
	timeline: SongTimeline | null;
}

/** Compiles and walks `text` with the stock samples and `files` in the library. */
export function song(text: string, files: readonly string[] = []): Song {
	const result = compiler.compile({
		source: text,
		aramAddress: ARAM,
		options: {
			sampleNames: [...new Set([...STOCK, ...files])],
			sampleGroups: driver.manifest.sampleGroups,
			importantSamples: driver.manifest.importantSamples,
			optimizeSampleUsage: true,
		},
	});
	return { text, result, timeline: result.data ? walkSong(result.data, ARAM) : null };
}

export function setup(text: string, files: readonly string[], fileOf = (name: string) => name): SongSetup {
	return {
		text,
		compile: (each) => song(each, files).result,
		aramAddress: ARAM,
		tables: TABLES,
		fileOf,
	};
}

export const move = (file: string, ratio = 1, to = file, tunings: SampleMove["tunings"] = []): SampleMove => ({
	file,
	to,
	ratio,
	tunings,
});

/** Rewrites, checks the edits are ones the editor would take, and gives the song they leave. */
export function rewritten(
	name: string,
	text: string,
	files: readonly string[],
	moves: readonly SampleMove[],
): { song: Song; rewrite: SongRewrite } | null {
	const rewrite = rewriteSong(setup(text, files), moves);
	if ("refused" in rewrite) {
		check(`${name}: is rewritten`, false, rewrite.refused);
		return null;
	}

	const bad = rewrite.edits.find(
		(edit, i) =>
			text.slice(edit.span.start, edit.span.end) !== edit.expect ||
			(i > 0 && edit.span.start < rewrite.edits[i - 1].span.end),
	);
	check(`${name}: edits are well formed`, bad === undefined, JSON.stringify(bad));
	const after = song(applied(text, rewrite.edits), files);
	const errors = after.result.diagnostics.filter((each) => each.severity === "error");
	check(`${name}: compiles`, after.result.ok, `${errors.map((e) => e.message).join("; ")}\n${after.text}`);
	return after.result.ok ? { song: after, rewrite } : null;
}

/** Why a song is refused, or `""` where it is not. */
export function refusal(text: string, files: readonly string[], moves: readonly SampleMove[]): string {
	const rewrite = rewriteSong(setup(text, files), moves);
	return "refused" in rewrite ? rewrite.refused : "";
}

/** One note as the DSP hears it, with nothing of which instrument number played it. */
export interface Heard {
	channel: number;
	tick: number;
	ticks: number;
	gateTicks: number;
	file: string;
	envelope: string;
	/** The pitch register, or `null` for noise. */
	pitch: number | null;
	/** The channel settings the instrument has no part in. */
	settings: string;
}

/** Every note of `built`, off the driver's tables and the song's own `#instruments`. */
export function heard(built: Song): Heard[] {
	const timeline = built.timeline!;
	const list = built.result.sampleList!;
	return timeline.notes.map((note) => {
		const n = note.state.instrument ?? 0;
		const entry: Pick<InstrumentEntry, "bytes" | "note"> =
			n >= 30 ? { bytes: timeline.customInstruments[n - 30] } : n >= 21 ? TABLES.percussion[n - 21] : TABLES.melodic[n];
		const [srcn, adsr1, adsr2, gain, tuning, sub] = entry.bytes;
		const key = note.percussion === null ? note.key! : TABLES.percussion[note.percussion].note! - 0x80;
		const { volume, pan, quantization, vibrato, noise, transpose, tune, fineTune } = note.state;
		return {
			channel: note.channel,
			tick: note.tick,
			ticks: note.ticks,
			gateTicks: note.gateTicks,
			file: srcn < 0x80 ? list[srcn] : "noise",
			envelope: [adsr1, adsr2, gain].join(),
			pitch: noise === null ? setPitchWide((key + tune) * 256 + fineTune, tuning, sub) : null,
			settings: JSON.stringify([volume, pan, quantization, vibrato, noise, transpose, note.bend]),
		};
	});
}

/** The first note that differs between two songs, where `renamed` files are the same and pitches may be `cents` apart once divided by `ratio`. */
export function difference(
	before: Song,
	after: Song,
	{ file = "", to = file, ratio = 1, cents = 0 }: { file?: string; to?: string; ratio?: number; cents?: number } = {},
): string {
	const a = heard(before);
	const b = heard(after);
	if (a.length !== b.length) {
		return `${a.length} notes became ${b.length}`;
	}

	for (const [i, note] of a.entries()) {
		const other = b[i];
		const moved = note.file === file;
		const wanted = { ...note, file: moved ? to : note.file, pitch: 0 };
		const off =
			note.pitch === null || other.pitch === null
				? note.pitch === other.pitch
					? 0
					: Infinity
				: Math.abs(1200 * Math.log2(other.pitch / (note.pitch * (moved ? ratio : 1))));
		if (JSON.stringify({ ...other, pitch: 0 }) !== JSON.stringify(wanted) || off > cents) {
			return `note ${i}, ${off.toFixed(1)} cents off\n${JSON.stringify(note)}\n${JSON.stringify(other)}\n${after.text}`;
		}
	}

	return "";
}

/** A bank as AddmusicK writes one: a 12-byte header, a directory at `$8000`, then the samples. */
export function bank(slots: ReadonlyMap<number, Uint8Array>): Uint8Array {
	const directory: number[] = [];
	const data: number[] = [];
	for (let slot = 0; slot < BANK_SLOT_COUNT; slot++) {
		const file = slots.get(slot);
		if (!file) {
			directory.push(0, 0, 0, 0);
			continue;
		}

		const start = 0x8000 + BANK_SLOT_COUNT * 4 + data.length;
		const loop = start + file[0] + file[1] * 256;
		directory.push(start & 0xff, start >> 8, loop & 0xff, loop >> 8);
		data.push(...file.subarray(2));
	}

	const image = new Uint8Array(0x8000);
	image.set([...directory, ...data], 12);
	return image;
}

export interface WavOptions {
	rate?: number;
	channels?: number;
	/** The `fmt ` chunk's format: 1 PCM, 3 float. */
	format?: number;
	/** Bytes a value is stored in. */
	width?: number;
	/** Written as `WAVE_FORMAT_EXTENSIBLE`, the format in its extension. */
	extensible?: boolean;
	/** The first and last frame of a `smpl` loop, and its type: 1 runs both ways. */
	loop?: readonly [number, number, number?];
	/** Chunks put in front of the rest. */
	before?: readonly (readonly [string, Uint8Array])[];
}

/** A `.wav` of 16-bit `values`, its channels' values in turn, each stored as `options` says. */
export function wav(values: ArrayLike<number>, options: WavOptions = {}): Uint8Array {
	const { rate = 44100, channels = 1, format = 1, width = 2, extensible = false, loop, before = [] } = options;
	const fmt = new DataView(new ArrayBuffer(extensible ? 40 : 16));
	fmt.setUint16(0, extensible ? 0xfffe : format, true);
	fmt.setUint16(2, channels, true);
	fmt.setUint32(4, rate, true);
	fmt.setUint32(8, rate * channels * width, true);
	fmt.setUint16(12, channels * width, true);
	fmt.setUint16(14, width * 8, true);
	if (extensible) {
		fmt.setUint16(16, 22, true);
		fmt.setUint16(24, format, true);
	}

	const data = new DataView(new ArrayBuffer(values.length * width));
	for (let i = 0; i < values.length; i++) {
		const at = i * width;
		if (format === 3) {
			if (width === 4) {
				data.setFloat32(at, values[i] / 0x8000, true);
			} else {
				data.setFloat64(at, values[i] / 0x8000, true);
			}
		} else if (width === 1) {
			data.setUint8(at, (values[i] >> 8) + 0x80);
		} else {
			data.setInt16(at + width - 2, values[i], true);
		}
	}

	const chunks: (readonly [string, Uint8Array])[] = [
		...before,
		["fmt ", new Uint8Array(fmt.buffer)],
		["data", new Uint8Array(data.buffer)],
	];
	if (loop) {
		const smpl = new DataView(new ArrayBuffer(60));
		smpl.setUint32(28, 1, true);
		smpl.setUint32(40, loop[2] ?? 0, true);
		smpl.setUint32(44, loop[0], true);
		smpl.setUint32(48, loop[1], true);
		chunks.push(["smpl", new Uint8Array(smpl.buffer)]);
	}

	const size = chunks.reduce((sum, [, bytes]) => sum + 8 + bytes.length + (bytes.length & 1), 4);
	const file = new Uint8Array(8 + size);
	const view = new DataView(file.buffer);
	const text = (at: number, tag: string) =>
		file.set(
			[...tag].map((c) => c.charCodeAt(0)),
			at,
		);
	text(0, "RIFF");
	view.setUint32(4, size, true);
	text(8, "WAVE");
	let at = 12;
	for (const [tag, bytes] of chunks) {
		text(at, tag);
		view.setUint32(at + 4, bytes.length, true);
		file.set(bytes, at + 8);
		at += 8 + bytes.length + (bytes.length & 1);
	}

	return file;
}
