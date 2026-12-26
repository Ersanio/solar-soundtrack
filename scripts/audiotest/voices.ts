/**
 * `audiotest`: each voice as the mix hears it — asking for the voices changes no byte of the song,
 * they follow the music, a lone one is the mix, a mute reads as silence, and a sum the chip cuts is told.
 */

import { readFileSync } from "node:fs";
import { DspReg, instantiate } from "@amk/spc/wasm-host";
import { CHIP_WASM, check, info, section } from "../harness";
import { BLOCK, compileToSpc, emu } from "./support";

const BUSY = compileToSpc(`#amk 2
$EF $FF $30 $30 $F1 $04 $50 $01
#0 t60 @0 o4 v200 [c8 e8 g8 >c8<]8
#1 @1 o3 v180 [c4 r4 g4 r4]4
#2 @4 o5 v150 [e16 g16 b16 r16]16
#3 @21 c8 @22 c8 @21 c8 @23 c8 c8 c8 c8 c8
#4 @2 o4 q7f c2 d2 e2 f2
#5 @3 o5 c1 d1
#6 @5 o3 c4 d4 e4 f4
#7 @6 o4 c8 d8 e8 f8 g8 a8 b8
`);

section("a render with the voices kept is the same song");
{
	// A second instance, so both run the same image from the same start.
	const other = instantiate(new WebAssembly.Module(readFileSync(CHIP_WASM)));
	emu.loadSpc(BUSY);
	other.loadSpc(BUSY);

	const heard = new Int16Array(BLOCK * 8);
	let audioAt = -1;
	let aramAt = -1;
	let blockMs = 0;
	let voicesMs = 0;
	const blocks = (6 * 32000) / BLOCK;
	for (let n = 0; n < blocks && audioAt < 0 && aramAt < 0; n++) {
		let started = performance.now();
		const block = emu.renderView(BLOCK).slice();
		blockMs += performance.now() - started;
		started = performance.now();
		const frames = other.renderVoices(BLOCK, heard, 0);
		voicesMs += performance.now() - started;

		if (block.some((value, at) => value !== frames[at])) {
			audioAt = n;
		}

		const a = emu.aram();
		const b = other.aram();
		if (a.some((value, at) => value !== b[at])) {
			aramAt = n;
		}
	}

	check("the audio is the same bytes", audioAt < 0, `first differs in block ${audioAt}`);
	check("and so is APU RAM", aramAt < 0, `first differs in block ${aramAt}`);
	info(`6 s of eight voices: ${blockMs.toFixed(1)} ms without them, ${voicesMs.toFixed(1)} ms with`);
}

section("the voices follow what the song plays");
{
	const duet = compileToSpc("#amk 2\n#0 t60 @0 o4 v220 c1 c1\n#1 @1 o3 v200 r2 c2 c1\n");
	emu.loadSpc(duet);
	const heard = new Int16Array(BLOCK * 8);
	const moved = new Array<number>(8).fill(0);
	// Half a second: #0 is sounding, #1 is still resting.
	for (let n = 0; n < 16000 / BLOCK; n++) {
		emu.renderVoices(BLOCK, heard, 0);
		for (let frame = 1; frame < BLOCK; frame++) {
			for (let voice = 0; voice < 8; voice++) {
				if (heard[frame * 8 + voice] !== heard[(frame - 1) * 8 + voice]) {
					moved[voice]++;
				}
			}
		}
	}

	check("the voice that is keyed on moves", moved[0] > 1000, `${moved[0]} steps`);
	check("the one resting is still", moved[1] === 0, `${moved[1]} steps`);
	check(
		"the six with no music are still",
		moved.slice(2).every((count) => count === 0),
		moved.join(", "),
	);

	const regs = emu.dspRegisters();
	check("its envelope is up", regs[DspReg.Envx] > 0, `ENVX ${regs[DspReg.Envx]}`);
	check("and its sample is @0's", regs[DspReg.Srcn] === 0, `SRCN ${regs[DspReg.Srcn]}`);

	emu.muteVoices(0b1);
	emu.renderVoices(BLOCK, heard, 0);
	check(
		"a muted voice is silent",
		heard.every((value, n) => n % 8 !== 0 || value === 0),
	);
	emu.muteVoices(0);
	emu.renderVoices(BLOCK, heard, 0);
	check(
		"which an unmute gives back",
		heard.some((value, n) => n % 8 === 0 && value !== 0),
	);
}

section("a lone voice as heard is the mix, whichever way its sides point");
{
	/** The most the voice as heard is off the mix's own mean of both sides, over a second, and how loud it gets. */
	const apart = (head: string): { off: number; loudest: number } => {
		emu.loadSpc(compileToSpc(`#amk 2\n#0 t60 @0 o4 v220 ${head} c1 c1\n`));
		const heard = new Int16Array(BLOCK * 8);
		let off = 0;
		let loudest = 0;
		for (let n = 0; n < 32000 / BLOCK; n++) {
			const mix = emu.renderVoices(BLOCK, heard, 0);
			for (let frame = 0; frame < BLOCK; frame++) {
				const both = (Math.abs(mix[frame * 2]) + Math.abs(mix[frame * 2 + 1])) / 2;
				loudest = Math.max(loudest, both);
				off = Math.max(off, Math.abs(both - Math.abs(heard[frame * 8])));
			}
		}

		return { off, loudest };
	};

	for (const [name, head] of [
		["centred", "y10"],
		["to one side", "y3"],
		["hard to the other", "y20"],
		["in surround", "y10,1,0"],
	]) {
		const { off, loudest } = apart(head);
		check(`${name}: within the rounding`, off <= 1.5 && loudest > 500, `off by ${off}, loudest ${loudest}`);
	}
}

section("a sum the chip cuts is told");
{
	const cuts = (volume: string, voices: number, echoOnly = false): number => {
		const song = Array.from({ length: voices }, (_, n) => `#${n} ${n === 0 ? "t60 w255 " : ""}@1 o3 ${volume} y10 c1`);
		emu.echoOnly(echoOnly);
		emu.loadSpc(compileToSpc(`#amk 2\n${song.join("\n")}\n`));
		const heard = new Int16Array(BLOCK * 8);
		const cut = new Uint8Array(BLOCK);
		let count = 0;
		for (let n = 0; n < 32000 / BLOCK; n++) {
			emu.renderVoices(BLOCK, heard, 0, cut);
			count += cut.reduce((sum, value) => sum + value, 0);
		}

		emu.echoOnly(false);
		return count;
	};

	const eight = cuts("v255", 8);
	check("eight voices at full volume are cut", eight > 0, `${eight} frames`);
	check("one is not", cuts("v255", 1) === 0);
	check("nor are eight where only the echo is heard", cuts("v255", 8, true) === 0);
}
