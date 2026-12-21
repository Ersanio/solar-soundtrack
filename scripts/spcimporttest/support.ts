/** What every `spcimporttest` section shares: a song compiled and assembled as the editor does, the SPC read as the SPC Import dialog reads it, and one emulator core primed on a Solar-built SPC. */

import { EMPTY_SAMPLE_NAME } from "@amk/core/hardcoded-tables";
import "../localize";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compiler } from "@amk/compiler";
import type { CompileResult, Diagnostic } from "@amk/core/types";
import { type SpcImport, type StockSampleSet, readSpc } from "@amk/import/spc";
import type { ReferenceDriver } from "@amk/import/spc/recognise";
import { type BrrSample, emptySample } from "@amk/spc/brr";
import { loadDriver } from "@amk/spc/driver";
import { buildSpc } from "@amk/spc/export";
import { readInstrumentTables } from "@amk/spc/instruments";
import { type SongTimeline, unreachableChannels, walkSong } from "@amk/spc/song-walk";
import { type SpcCore, instantiate } from "@amk/spc/wasm-host";
import { tokenize } from "@amk/tokens";
import { commandHazards } from "@amk/tokens/command-hazards";
import { echoHazards } from "@amk/tokens/echo-hazards";
import { remoteHazards } from "@amk/tokens/remote-hazards";
import { pitchEnvelopeCuts } from "../../web/src/app/state/pitch-envelope-cut";
import { pitchRange } from "../../web/src/app/state/pitch-range";
import { repeatSettings, repeatTempo } from "../../web/src/app/state/repeat-carry";
import { silentNotes } from "../../web/src/app/state/silent-notes";
import { SPC_ASSETS, stubFetch } from "../harness";

stubFetch();

export const driver = await loadDriver();
export const ARAM = driver.manifest.localPos;
const TABLES = readInstrumentTables(driver.programData, driver.manifest.programPos);

/** The bundled AddmusicK 1.0.11, as the dialog hands it to `readSpc`. */
export const REFERENCE: ReferenceDriver = {
	program: driver.programData,
	programPos: driver.manifest.programPos,
	songPointers: driver.manifest.songPointers,
};

/** The driver's `#default` and `#optimized` sets, as the dialog builds them: each group's names in order. */
export const STOCK: StockSampleSet[] = [
	{ group: "default", samples: driver.samples },
	{ group: "optimized", samples: driver.optimizedSamples },
].map(({ group, samples }) => ({
	group,
	samples: (driver.manifest.sampleGroups[group] ?? []).flatMap((sampleName) => {
		const sample = samples.find((each) => each.sampleName === sampleName);
		return sample ? [{ name: sampleName, data: sample.data, loopOffset: sample.loopOffset }] : [];
	}),
}));

/** `bytes` read as the dialog reads a file named `<stem>.spc`. */
export function read(bytes: Uint8Array, stem = "song"): SpcImport {
	return readSpc(bytes, { stock: STOCK, reference: REFERENCE, stem });
}

/** `text` compiled at `at` as the editor compiles it, with `extra` beside the stock samples. */
export function compile(text: string, extra: readonly BrrSample[] = [], at = ARAM): CompileResult {
	return compiler.compile({
		source: text,
		aramAddress: at,
		options: {
			// `EMPTY.brr` too, which the editor's library always has.
			sampleNames: [...new Set([...[...driver.samples, ...extra].map((s) => s.sampleName), EMPTY_SAMPLE_NAME])],
			sampleGroups: driver.manifest.sampleGroups,
			importantSamples: driver.manifest.importantSamples,
			optimizeSampleUsage: true,
		},
	});
}

/** The compile's sample list resolved as `SampleStore.resolve` does: an entry from `#optimized` takes that group's copy. */
export function samplesOf(result: CompileResult, extra: readonly BrrSample[] = []): BrrSample[] {
	const byName = new Map([...driver.samples, ...extra].map((s) => [s.sampleName, s]));
	const optimized = new Map(driver.optimizedSamples.map((s) => [s.sampleName, s]));
	const groups = result.stats?.sampleGroups ?? [];
	return (result.sampleList ?? []).map(
		(name, srcn) =>
			(groups[srcn] === "optimized" ? optimized.get(name) : undefined) ?? byName.get(name) ?? emptySample(name),
	);
}

export interface Built {
	text: string;
	result: CompileResult;
	/** The song's bytes, at {@link ARAM}. */
	data: Uint8Array;
	spc: Uint8Array;
}

/** `text` compiled and assembled into an `.spc`; throws where either fails, with the compiler's first error. */
export function build(text: string, extra: readonly BrrSample[] = [], samples?: BrrSample[]): Built {
	const result = compile(text, extra);
	if (!result.data) {
		const error = result.diagnostics.find((d) => d.severity === "error");
		throw new Error(`does not compile: ${error ? `${error.code} ${error.message}` : "no data"}\n${text}`);
	}

	const spc = buildSpc({
		songData: result.data,
		driver,
		samples: samples ?? samplesOf(result, extra),
		tags: result.stats?.tags,
		seconds: result.stats?.tagSeconds,
		echoBufferSize: result.stats?.echoBufferSize,
		date: new Date(2026, 0, 2),
	}).spc;
	return { text, result, data: result.data, spc };
}

/** What the editor's Problems list would hold for a compiled text. */
export function diagnose(text: string, result: CompileResult): Diagnostic[] {
	const index = tokenize(text);
	const timeline: SongTimeline | null = result.data ? walkSong(result.data, ARAM) : null;
	return [
		...result.diagnostics,
		...echoHazards(index.commands),
		...commandHazards(index),
		...remoteHazards(text, index),
		...(timeline ? unreachableChannels(timeline, result.noteMap ?? []) : []),
		...(timeline ? repeatTempo(timeline, result.commandMap ?? []) : []),
		...(timeline ? repeatSettings(timeline, { result, text }) : []),
		...(timeline ? pitchRange(timeline, result, TABLES) : []),
		...(timeline ? pitchEnvelopeCuts(timeline, result.noteMap ?? []) : []),
		...(timeline ? silentNotes(timeline, result.noteMap ?? []) : []),
	];
}

/** Errors and warnings, not notes: `code message` for each. */
export function problems(diagnostics: readonly Diagnostic[]): string[] {
	return diagnostics.filter((d) => d.severity !== "info").map((d) => `${d.code} ${d.message}`);
}

/** The first index two byte runs differ at, or `-1` where they are the same length and alike. */
export function firstDifference(a: Uint8Array, b: Uint8Array): number {
	const length = Math.min(a.length, b.length);
	for (let i = 0; i < length; i++) {
		if (a[i] !== b[i]) {
			return i;
		}
	}

	return a.length === b.length ? -1 : length;
}

/** `bytes` around `at`, as hex. */
export function around(bytes: Uint8Array, at: number): string {
	return Array.from(bytes.subarray(Math.max(0, at - 6), at + 10))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join(" ");
}

/** A small seeded generator, so a song is the same on every run. */
export function random(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state / 2 ** 32;
	};
}

/**
 * The one emulator core. It finds its own state in the heap on the first SPC it loads, by the
 * AddmusicK driver's code staying put, so it loads one Solar built before any section traces
 * another engine's.
 */
export const core: SpcCore = instantiate(new WebAssembly.Module(readFileSync(join(SPC_ASSETS, "player", "spc.wasm"))));
core.loadSpc(build("#amk 4\n#0 r4\n").spc);

/** A small valid BRR: `blocks` blocks of a square wave, the last ending and looping to the first. */
export function squareBrr(name: string, blocks = 4, level = 0x7): BrrSample {
	const data = new Uint8Array(blocks * 9);
	for (let block = 0; block < blocks; block++) {
		const at = block * 9;
		data[at] = 0xb0 | (block === blocks - 1 ? 0x03 : 0);
		for (let i = 1; i < 9; i++) {
			data[at + i] = i <= 4 ? level * 0x11 : (0x10 - level) * 0x11;
		}
	}

	return { sampleName: name, data, loopOffset: 0 };
}
