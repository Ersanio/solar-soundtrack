/** A `.wav` read as a sample: its frames at every width, its channels, its loop, and what is refused. */

import { WavError, type WavSample, isWav, readWav } from "@amk/import/wav";
import { detectFormat } from "@amk/import/format";
import { encodeWav } from "@amk/spc/render";
import { check, section } from "../harness";
import { type WavOptions, wav } from "./support";

const WAVE = Int16Array.from({ length: 101 }, (_, i) => Math.round(12000 * Math.sin(i / 5)));
WAVE.set([0x7fff, -0x8000, 0, -1], 0);

/** The frames differ from `to` by no more than `by`. */
const near = (read: WavSample, to: ArrayLike<number>, by = 0): boolean =>
	read.pcm.length === to.length && read.pcm.every((frame, i) => Math.abs(frame - to[i]) <= by);

function refusal(bytes: Uint8Array): string {
	try {
		readWav(bytes);
		return "";
	} catch (error) {
		return error instanceof WavError ? error.code : String(error);
	}
}

section("Every width");
{
	const widths: [string, WavOptions, number][] = [
		["8-bit", { width: 1 }, 255],
		["16-bit", {}, 0],
		["24-bit", { width: 3 }, 0],
		["32-bit", { width: 4 }, 0],
		["32-bit float", { width: 4, format: 3 }, 0],
		["64-bit float", { width: 8, format: 3 }, 0],
	];
	for (const [name, options, by] of widths) {
		check(`${name} reads back`, near(readWav(wav(WAVE, options)), WAVE, by));
		check(`${name} reads back, extensible`, near(readWav(wav(WAVE, { ...options, extensible: true })), WAVE, by));
	}

	const loud = readWav(wav([40000, -40000, NaN], { width: 4, format: 3 })).pcm;
	check("a float past full scale is held to it", loud.join() === "32767,-32768,0", loud.join());
	const own = readWav(encodeWav(WAVE, 22050, 1));
	check("what the app writes reads back", near(own, WAVE) && own.rate === 22050 && own.looped === null);
}

section("Channels");
{
	const stereo = readWav(wav([100, 300, -50, -150, 7, 8], { channels: 2 }));
	check("two are averaged", stereo.pcm.join() === "200,-100,8", stereo.pcm.join());
	const opposite = readWav(wav([32767, 32767, 32767], { channels: 3 }));
	check("three at full scale do not wrap", opposite.pcm.join() === "32767", opposite.pcm.join());
}

section("Chunks");
{
	const odd = wav(WAVE, { before: [["LIST", new Uint8Array(7)]], loop: [10, 99] });
	check("one of an odd size is stepped over whole", near(readWav(odd), WAVE) && readWav(odd).looped?.loopLength === 90);
	const cut = readWav(wav(WAVE).subarray(0, 44 + 61));
	check("a file cut short keeps what is there", near(cut, WAVE.subarray(0, 30)), `${cut.pcm.length}`);
	const unsized = wav(WAVE);
	new DataView(unsized.buffer).setUint32(40, 0, true);
	check("a size never written runs to the end", near(readWav(unsized), WAVE));
	const inside = new Uint8Array(500);
	inside.set(wav(WAVE), 33);
	check("a view of a larger buffer is read as itself", near(readWav(inside.subarray(33, 33 + 44 + 202)), WAVE));
}

section("Loops");
{
	const forward = readWav(wav(WAVE, { loop: [20, 79] })).looped;
	check("its end is the last frame played", forward?.loopStart === 20 && forward.loopLength === 60);
	const both = readWav(wav(WAVE, { loop: [20, 79, 1] }));
	const turned = both.looped!;
	check(
		"one that runs both ways is laid out forward",
		turned.loopLength === 118 &&
			turned.pcm.length === 138 &&
			turned.pcm[80] === WAVE[78] &&
			turned.pcm[137] === WAVE[21],
		`${turned.loopLength},${turned.pcm.length}`,
	);
	check("and the recording is left as it is", near(both, WAVE));
	for (const [name, loop] of [
		["past the end", [20, 101]],
		["back to front", [50, 20]],
		["of nothing", [20, 20]],
	] as const) {
		check(`a loop ${name} is none`, readWav(wav(WAVE, { loop })).looped === null);
	}
}

section("What is refused");
{
	check("ADPCM", refusal(wav(WAVE, { format: 2 })) === "compressed");
	check("MP3, extensible", refusal(wav(WAVE, { format: 0x55, extensible: true })) === "compressed");
	check("no frames", refusal(wav([])) === "empty");
	check("no chunks", refusal(wav(WAVE).subarray(0, 12)) === "not-wav");
	check("no channels", refusal(wav(WAVE, { channels: 0 })) === "not-wav");
	check("no rate", refusal(wav(WAVE, { rate: 0 })) === "not-wav");
	check("a width nothing writes", refusal(wav(WAVE, { width: 5 })) === "not-wav");
	check("another file", refusal(new Uint8Array(100)) === "not-wav" && !isWav(new Uint8Array(100)));
	check("the song importers do not take one", isWav(wav(WAVE)) && detectFormat(wav(WAVE)) === null);
}
