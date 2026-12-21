/**
 * `spcimporttest`: real `.spc` files from the folder `SOLAR_SPC_FIXTURES` names, which stays outside
 * the repository since the files are copyrighted; skipped when it is unset.
 *
 * Each file's engine is printed (`HARNESS_VERBOSE=1`), an AddmusicK song decoded and held to its
 * bytes, and any other rebuilt from a trace of `SOLAR_SPC_SECONDS` (60 unless set) and scored. Only
 * a throw or a decoded song that does not compile back to its bytes fails: a rebuild's score is
 * printed, not judged, and the emulator stopping on a file's own code is printed as well.
 */

import { readFileSync, readdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { SpcError, type SpcImport, TRACE_DETAILS, writeDecodedSpc, writeReconstructedSpc } from "@amk/import/spc";
import { optimizeSong } from "@amk/optimize/optimize";
import { compareTraces } from "@amk/spc/dsp-compare";
import { traceFrames, traceSpc } from "@amk/spc/dsp-trace";
import { SpcCoreError } from "@amk/spc/wasm-host";
import { check, info, section } from "../harness";
import { ARAM, around, build, compile, core, firstDifference, read } from "./support";

const ROOT = process.env["SOLAR_SPC_FIXTURES"] ?? "";
const SECONDS = Number(process.env["SOLAR_SPC_SECONDS"] ?? "") || 60;

function spcFiles(folder: string): string[] {
	return readdirSync(folder, { withFileTypes: true })
		.sort((a, b) => a.name.localeCompare(b.name))
		.flatMap((entry) => {
			const path = join(folder, entry.name);
			if (entry.isDirectory()) {
				return spcFiles(path);
			}

			return entry.name.toLowerCase().endsWith(".spc") ? [path] : [];
		});
}

/** The decoded song compiled back at its own address, and where it first differs from the file's bytes. */
function decode(name: string, imported: SpcImport): string {
	const song = imported.song;
	if (!song) {
		return "";
	}

	const out = writeDecodedSpc(imported);
	const own = imported.samples.samples
		.filter((sample) => sample.kind === "custom")
		.map((sample) => ({ sampleName: out.sampleNames[sample.srcn], data: sample.data, loopOffset: sample.loopOffset }));
	const again = compile(out.text, own, song.address);
	const original = imported.file.aram.subarray(song.address, song.end);
	if (!again.data) {
		const error = again.diagnostics.find((d) => d.severity === "error");
		check(`${name}: the decoded song compiles`, false, error ? `${error.code} ${error.message}` : "no data");
		return "does not compile";
	}

	const at = firstDifference(original, again.data);
	check(
		`${name}: the decoded song compiles to its own bytes`,
		at < 0,
		`first difference at +${at} ($${(song.address + at).toString(16)}): ${around(original, at)} vs ${around(again.data, at)}`,
	);
	const warned = out.warnings.length ? `, ${out.warnings.length} warnings` : "";
	return at < 0 ? `identical, ${original.length} bytes${warned}` : `differs at +${at}${warned}`;
}

/** The song rebuilt from a trace and scored, or why it could not be. */
function rebuild(imported: SpcImport): string {
	const trace = traceSpc(core, imported.file.bytes, { maxFrames: traceFrames(SECONDS) });
	// The dialog's own choice falls back to no stock set where a song's samples leave no room for one.
	const tries = TRACE_DETAILS.flatMap((detail) => [undefined, null].map((group) => ({ detail, group })));
	for (const { detail, group } of tries) {
		const out = writeReconstructedSpc(imported, trace, { group, detail });
		const own = out.customSamples.map((srcn) => {
			const sample = out.samples.samples[srcn];
			return { sampleName: sample.name, data: sample.data, loopOffset: sample.loopOffset };
		});
		const optimized = optimizeSong(out.text, {
			mode: "import",
			aramAddress: ARAM,
			compile: (source, at) => compile(source, own, at),
		});
		const text = optimized.after < optimized.before ? optimized.text : out.text;

		let built;
		try {
			built = build(text, own);
		} catch (error) {
			if (group === null && detail === "plain") {
				return `does not build: ${String(error).split("\n")[0]}`;
			}

			continue;
		}

		const replay = traceSpc(core, built.spc, { maxFrames: trace.frames, ticks: true });
		const comparison = compareTraces(trace, replay, { voiceMap: out.channels, pace: out.pace, passEnd: out.passEnd });
		return `rebuilt at t${out.plan.tempo.stretches[0].tempo}${group === null ? " on no stock set" : ""}, ${out.plan.fitted && detail === "full" ? "fitted" : detail}, ${out.plan.instruments.length} instruments, score ${(comparison.score * 100).toFixed(1)}% (${comparison.matched}/${comparison.original}), ${built.data.length} bytes`;
	}

	return "";
}

section("fixtures: real SPCs");
if (ROOT === "") {
	info("  SOLAR_SPC_FIXTURES is unset: skipped");
} else {
	for (const path of spcFiles(ROOT)) {
		const name = relative(ROOT, path).replaceAll("\\", "/");
		try {
			const bytes = new Uint8Array(readFileSync(path));
			let imported: SpcImport;
			try {
				imported = read(bytes, basename(path).replace(/\.spc$/i, ""));
			} catch (error) {
				if (error instanceof SpcError) {
					info(`  ${name}: refused, ${error.code}`);
					continue;
				}

				throw error;
			}

			const { engine, confidence, version } = imported.recognition;
			const what = `${engine ?? "unknown"} ${confidence}${version ? ` ${version}` : ""}`;
			const result = imported.song
				? decode(name, imported)
				: `${imported.songProblem ? `no song (${imported.songProblem}), ` : ""}${rebuild(imported)}`;
			info(`  ${name}: ${what}: ${result}`);
		} catch (error) {
			// The emulator stopping on a file's own code is what the dialog reports too, not a fault here.
			if (error instanceof SpcCoreError) {
				info(`  ${name}: the emulator stopped: ${error.message}`);
				continue;
			}

			check(
				`${name}: read without a throw`,
				false,
				error instanceof Error ? (error.stack ?? error.message) : String(error),
			);
		}
	}
}
