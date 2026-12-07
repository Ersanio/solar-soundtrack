/** `walktest`: what a note's pitch depends on, the notes, vibratos, arpeggios and slides past what their instrument can play (`SST0800`-`SST0802`, `SST0803`), where a slide takes a note, and an `$EC` the key-off cuts short (`SST0811`). */

import "../localize";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emptySample } from "@amk/spc/brr";
import { TICK_POLL_HZ } from "@amk/spc/driver-state";
import { buildSpc } from "@amk/spc/export";
import { readInstrumentTables } from "@amk/spc/instruments";
import { type NoteSlide, noteSlides } from "@amk/spc/pitch";
import { SPC_SAMPLE_RATE, instantiate } from "@amk/spc/wasm-host";
import type { CompileResult } from "@amk/core/types";
import { slideLines } from "../../web/src/app/output/command-inspector/note-command/slide-target";
import { pitchEnvelopeCuts } from "../../web/src/app/state/pitch-envelope-cut";
import { pitchRange } from "../../web/src/app/state/pitch-range";
import { SPC_ASSETS, check, section } from "../harness";
import { BY_NAME, build, driver } from "./support";

const tables = readInstrumentTables(driver.programData, driver.manifest.programPos);

/** `!PlayingVoices` and `$02b1`, voice 0's note number. */
const PLAYING_VOICES = 0x0382;
const NOTE_NUMBER = 0x02b1;

/** Every finding on a song, as its code, the text under its span and its message. */
const findings = (body: string): { code: string; text: string; message: string }[] => {
	const source = `#amk 2\n${body}\n`;
	const { result, timeline } = build(source);
	return pitchRange(timeline, result, tables).map((d) => ({
		code: d.code,
		text: source.slice(d.span.start, d.span.end),
		message: d.message,
	}));
};

const spell = (found: { code: string; text: string }[]): string => found.map((f) => `${f.code}@${f.text}`).join(" ");

/** The song loaded into a fresh emulator, ready to render. */
function emulate(result: CompileResult): ReturnType<typeof instantiate> {
	const emu = instantiate(new WebAssembly.Module(readFileSync(join(SPC_ASSETS, "player", "spc.wasm"))));
	const samples = (result.sampleList ?? []).map((name) => BY_NAME.get(name) ?? emptySample(name));
	emu.loadSpc(
		buildSpc({
			songData: result.data ?? new Uint8Array(0),
			driver,
			samples,
			echoBufferSize: result.stats?.echoBufferSize,
			date: new Date(2026, 6, 28),
		}).spc,
	);
	return emu;
}

// ---------------------------------------------------------------------------
section("the walk reports what a note's pitch depends on");
// ---------------------------------------------------------------------------
{
	const { timeline } = build(
		"#amk 2\n#0 @0 o4 c4 $EE $40 c4 $F3 $00 $03 c4 @1 c4 $FB $02 $06 $00 $04 c4 $FB $00 $00 c4 p6,12,34 c4 $EA $10 c4\n",
	);
	const states = timeline.notes.map((note) => note.state);
	check("$EE's byte is the fine tune", states.map((s) => s.fineTune).join(",") === "0,64,64,64,64,64,64,64");
	check(
		"a $F3 is loaded until a $DA",
		states.map((s) => (s.sampleLoaded ? 1 : 0)).join("") === "00100000",
		states.map((s) => (s.sampleLoaded ? 1 : 0)).join(""),
	);
	check(
		"an $FB with a count is an arpeggio, and one without ends it",
		states.map((s) => (s.arpeggio ? 1 : 0)).join("") === "00001000",
		states.map((s) => (s.arpeggio ? 1 : 0)).join(""),
	);
	check(
		"$EA's ticks are the vibrato's fade, and $DE's is none",
		states[6].vibrato?.fade === 0 && states[7].vibrato?.fade === 16 && states[7].vibrato?.depth === 34,
	);

	// A remote body is read as the driver reads it, to its `$00`: one that only sets GAIN leaves the
	// pitch to the walk, and one with a `$FA $02` does not.
	const gain = build("#amk 2\n(!1)[$FA $01 $9F]\n#0 (!1, -1) @0 o4 c4 c4\n").timeline.notes;
	const tune = build("#amk 2\n(!1)[$FA $02 $05]\n#0 @0 o4 c4 (!1, -1) c4\n").timeline.notes;
	check(
		"a GAIN-only remote body moves no pitch",
		gain.every((note) => !note.state.remotePitch),
	);
	check("one with a $FA $02 does, from its call on", !tune[0].state.remotePitch && tune[1].state.remotePitch);
}

// ---------------------------------------------------------------------------
section("a note past its instrument's range is SST0800");
// ---------------------------------------------------------------------------
{
	// `@0` multiplies by 6, so o6 f passes the DSP's fourteen bits and wraps round to o1 b.
	const wraps = findings("#0 @0 o6 e4 f4");
	check("o6 e plays true and o6 f does not, on its own span", spell(wraps) === "SST0800@f4", spell(wraps));
	check(
		"named by the highest true note and what is heard",
		wraps[0]?.message ===
			"This note is above o6 e, the highest pitch @0 can play: past that the SNES runs out of pitch and the note comes out as about o1 b instead. Write it lower, or play it on an instrument tuned lower.",
		wraps[0]?.message,
	);

	const yours = findings("#0 @0 o6 p44,255 a4 a4 a4 $DF");
	check(
		"each note of a run is its own, and a vibrato on a note already out of range adds nothing",
		spell(yours) === "SST0800@a4 SST0800@a4 SST0800@a4" && yours.every((f) => f.message.includes("about o4 g+")),
		spell(yours),
	);

	const shifted = findings("#0 $FA $02 $05 @0 o6 c4");
	check(
		"named in the frame the note is written in",
		shifted[0]?.message.startsWith("This note is above o5 b,") && shifted[0]?.message.includes("about o1 f+"),
		shifted[0]?.message,
	);

	check(
		"transposed past o7 b, it plays nothing",
		findings("#0 $FA $02 $0F @0 o6 a4")[0]?.message ===
			"This note is transposed above o6 g+, the highest pitch the driver can play, so it plays nothing. Write it lower, or transpose it less.",
	);
	check(
		"and below o1 c likewise",
		findings("#0 $FA $02 $F4 @0 o1 c4")[0]?.message ===
			"This note is transposed below o2 c, the lowest pitch the driver can play, so it plays nothing. Write it higher, or transpose it less.",
	);

	check(
		"every stock drum plays true",
		findings("#0 @21 c4 @22 c4 @23 c4 @24 c4 @25 c4 @26 c4 @27 c4 @28 c4 @29 c4").length === 0,
	);
	check(
		"and is judged at its own entry's pitch: @22's o4 c, four octaves up, plays nothing",
		findings("#0 $FA $02 $30 @22 c4")[0]?.message.startsWith("This note is transposed above") === true,
		spell(findings("#0 $FA $02 $30 @22 c4")),
	);
	check("a note played three times is one finding", findings("#0 [@0 o6 f4]3").length === 1);

	// `@30` and up take their tuning from the song's own `#instruments`, in the order written.
	const custom = findings("#instruments { @1 $FF $E0 $B8 $02 $00 @0 $FF $E0 $B8 $06 $00 }\n#0 @30 o6 f4 @31 o6 f4");
	check(
		"a custom instrument is judged by its own multiplier, @31 by the second entry",
		spell(custom) === "SST0800@f4" &&
			custom[0]?.message.startsWith("This note is above o6 e, the highest pitch @31 can play"),
		custom[0]?.message,
	);
	check(
		"and a custom noise instrument is left alone",
		findings("#instruments { n1F $FF $E0 $B8 $06 $00 }\n#0 @30 o6 a4").length === 0,
	);
}

// ---------------------------------------------------------------------------
section("a vibrato that swings a note past its range is SST0801");
// ---------------------------------------------------------------------------
{
	const wraps = findings("#0 @1 p44,255 o6 a1");
	check("on the note it swings", spell(wraps) === "SST0801@a1", spell(wraps));
	check(
		"named by the highest true note",
		wraps[0]?.message ===
			"The vibrato on this note swings it up past o7 e, the highest pitch @1 can play: at the top of each swing the SNES runs out of pitch and the note drops far lower. Make the vibrato's depth smaller, or play the note lower.",
		wraps[0]?.message,
	);
	check(
		"each note under the one vibrato is its own, and a note played twice is one",
		spell(findings("#0 @1 p44,255 o6 a1 a1 o4 c1")) === "SST0801@a1 SST0801@a1" &&
			findings("#0 @1 p44,255 [o6 a1]2").length === 1,
		spell(findings("#0 @1 p44,255 o6 a1 a1 o4 c1")),
	);
	// `$FF` crests at 3825/256 semitones, so the o6 a above stops 15/256 short of o8 c, and `$EE $10`
	// carries it over, where the octave counter shifts the pitch to nothing.
	check(
		"a crest past o7 b is silent",
		findings("#0 @1 $EE $10 p44,255 o6 a1")[0]?.message ===
			"The vibrato on this note swings it up past o7 b, the highest pitch the driver can play: the top of each swing is silent. Make the vibrato's depth smaller, or play the note lower.",
		findings("#0 @1 $EE $10 p44,255 o6 a1")[0]?.message,
	);
	check(
		"and a dip below o1 c",
		findings("#0 @0 p44,255 o1 e1")[0]?.message ===
			"The vibrato on this note swings it down below o1 c, the lowest pitch the driver can play: the bottom of each swing is silent. Make the vibrato's depth smaller, or play the note higher.",
		findings("#0 @0 p44,255 o1 e1")[0]?.message,
	);

	// Only what the phase reaches before the key-off counts.
	check("a slow rate on a short note never gets there", findings("#0 @1 p1,255 o6 a8").length === 0);
	check("nor does a delay longer than the note", findings("#0 @1 $DE $30 $2C $FF o6 a8").length === 0);
	check(
		"and a fade, which the walk does not follow, is left alone",
		findings("#0 @1 p44,255 $EA $10 o6 a1").length === 0,
	);
}

// ---------------------------------------------------------------------------
section("an arpeggio that takes a note past its range is SST0802");
// ---------------------------------------------------------------------------
{
	const high =
		"The arpeggio on this note plays it at o6 g, above o6 e, the highest pitch @0 can play: past that the SNES runs out of pitch and that step comes out as about o3 a+ instead. Make the arpeggio's steps smaller, or play the note lower.";
	const sequence = findings("#0 @0 $FB $02 $06 $00 $0C o5 g4");
	check(
		"a sequence's step, on the note, named by the step and what is heard",
		spell(sequence) === "SST0802@g4" && sequence[0]?.message === high,
		sequence[0]?.message,
	);
	check(
		"a trill's the same",
		spell(findings("#0 @0 $FB $80 $06 $0C o5 g4")) === "SST0802@g4",
		spell(findings("#0 @0 $FB $80 $06 $0C o5 g4")),
	);

	// Sixteen steps of a semitone in a half note: o6 c climbs to o7 e.
	const glissando = findings("#0 @0 $FB $81 $06 $01 o6 c2 d4");
	check(
		"a glissando's highest step, and nothing on the note after it ends",
		spell(glissando) === "SST0802@c2" &&
			glissando[0]?.message.startsWith("The arpeggio on this note plays it at o7 e,"),
		glissando[0]?.message,
	);
	check(
		"a step below o1 c is silent",
		findings("#0 @0 $FB $81 $06 $FF o1 e2")[0]?.message ===
			"The arpeggio on this note takes it below o1 c, the lowest pitch the driver can play, so those steps play nothing. Make the arpeggio's steps smaller, or play the note higher.",
		findings("#0 @0 $FB $81 $06 $FF o1 e2")[0]?.message,
	);
	check(
		"and one far enough below sounds somewhere else",
		findings("#0 @0 $FB $01 $06 $9C o2 c4")[0]?.message ===
			"The arpeggio on this note takes it below o1 c, the lowest pitch the driver can play, and that step comes out as about o4 e instead. Make the arpeggio's steps smaller, or play the note higher.",
		findings("#0 @0 $FB $01 $06 $9C o2 c4")[0]?.message,
	);
	check(
		"a step past o7 b is silent",
		findings("#0 @1 $FB $01 $06 $18 o6 a4")[0]?.message ===
			"The arpeggio on this note takes it above o7 b, the highest pitch the driver can play, so those steps play nothing. Make the arpeggio's steps smaller, or play the note lower.",
		findings("#0 @1 $FB $01 $06 $18 o6 a4")[0]?.message,
	);
	check(
		"an instrument with no true pitch is named as one",
		findings("#instruments { @0 $FF $E0 $B8 $FF $00 }\n#0 @30 $FB $01 $06 $0C o4 c4")[0]?.message ===
			"@30 is tuned too high for the SNES to play any note true, so every step of the arpeggio on this note comes out wrong. Play it on an instrument tuned lower.",
	);
	check(
		"named in the frame the note is written in",
		findings("#0 $FA $02 $05 @0 $FB $01 $06 $0C o5 c4")[0]?.message.startsWith(
			"The arpeggio on this note plays it at o6 c, above o5 b,",
		) === true,
	);

	// The written pitch is heard only where a step plays it.
	check(
		"o6 f is not judged where no step plays it, and the step that is, is",
		spell(findings("#0 @0 $FB $01 $06 $0C o6 f4")) === "SST0802@f4",
		spell(findings("#0 @0 $FB $01 $06 $0C o6 f4")),
	);
	check(
		"where a step does, SST0800 says it, and a step that also wraps adds nothing",
		spell(findings("#0 @0 $FB $02 $06 $00 $04 o6 f4")) === "SST0800@f4",
		spell(findings("#0 @0 $FB $02 $06 $00 $04 o6 f4")),
	);
	check(
		"a step the note is too short to reach is not judged",
		findings("#0 @0 $FB $02 $30 $00 $0C o5 g8").length === 0,
	);
	check("nor a note too short for any step", findings("#0 @0 $FB $02 $06 $00 $0C o6 f=2").length === 0);
	check("a note played three times is one finding", findings("#0 @0 $FB $02 $06 $00 $0C [o5 g4]3").length === 1);
	check(
		"and a vibrato under one is not judged, each step restarting it",
		spell(findings("#0 @0 p44,255 $FB $01 $06 $00 o6 a1")) === "SST0800@a1",
		spell(findings("#0 @0 p44,255 $FB $01 $06 $00 o6 a1")),
	);
}

// ---------------------------------------------------------------------------
section("a note whose tuning the walk cannot vouch for is left alone");
// ---------------------------------------------------------------------------
{
	check("under a $F3, until a $DA", spell(findings("#0 @0 $F3 $00 $03 o6 f4 @0 o6 f4")) === "SST0800@f4");
	check("a drum under an arpeggio", findings("#0 @0 $FB $02 $06 $00 $0C @21 c4").length === 0);
	check(
		"a glissando under a hot-patch preset past the table",
		findings("#0 $FA $7F $08 @0 $FB $81 $06 $18 o6 c4").length === 0,
	);
	check(
		"under a remote body that moves the pitch, and not under one that only sets GAIN",
		findings("(!1)[$FA $02 $05]\n#0 (!1, -1) @0 o6 f4").length === 0 &&
			findings("(!1)[$FA $01 $9F]\n#0 (!1, -1) @0 o6 f4").length === 1,
	);
}

// ---------------------------------------------------------------------------
section("the walk carries the pitch envelope in force");
// ---------------------------------------------------------------------------
{
	const { timeline } = build("#amk 2\n#0 @0 o4 $EB $00 $10 $0C c4 $EC $02 $08 $05 c4 $FE c4 $EB $00 $00 $0C c4\n");
	const held = timeline.notes.map((note) => {
		const envelope = note.state.pitchEnvelope;
		return envelope === null
			? "none"
			: `${envelope.release ? "release" : "attack"} ${envelope.delay},${envelope.length},${envelope.semitones}`;
	});
	check(
		"$EB and $EC with their operands, and none after $FE or a length of 0",
		held.join(" / ") === "release 0,16,12 / attack 2,8,5 / none / none",
		held.join(" / "),
	);
}

// ---------------------------------------------------------------------------
section("the note inspector names where a pitch envelope or a $DD slides a note");
// ---------------------------------------------------------------------------
{
	/** The first note's lines, and the note number the running driver's slides take it through. */
	const run = (body: string): { lines: string[]; slides: NoteSlide[]; heard: number[] } => {
		const { result, timeline } = build(`#amk 2\n#0 t40 v200 ${body} r1\n`);
		const note = timeline.notes[0];
		const written = result.noteMap?.find((entry) => entry.address === note.address)?.written;
		const lines = slideLines(note, written);
		const key = (note.key ?? 0) + note.state.transpose + note.state.tune;

		const emu = emulate(result);

		// Every value `$02b1+x` takes from the note's key-on, through the rest the slide runs on under,
		// to the repeat's key-on, which puts the first value back.
		const heard: number[] = [];
		let rested = false;
		for (let poll = 0; poll < 12 * TICK_POLL_HZ * 4; poll++) {
			emu.renderView(SPC_SAMPLE_RATE / TICK_POLL_HZ / 4);
			const aram = emu.aram();
			const on = (aram[PLAYING_VOICES] & 1) !== 0;
			rested ||= heard.length > 0 && !on;
			if (rested && aram[NOTE_NUMBER] === heard[0]) {
				break;
			}

			if ((heard.length > 0 || on) && heard.at(-1) !== aram[NOTE_NUMBER]) {
				heard.push(aram[NOTE_NUMBER]);
			}
		}

		return { lines, slides: noteSlides(note, key), heard };
	};

	/** Up or down for each run of moves in one direction. */
	const turns = (heard: number[]): boolean[] => {
		const ups: boolean[] = [];
		for (let i = 1; i < heard.length; i++) {
			const up = heard[i] > heard[i - 1];
			if (ups.at(-1) !== up) {
				ups.push(up);
			}
		}

		return ups;
	};

	const CASES: [string, string, string[]][] = [
		["a $DD up", "@0 o4 c1 $DD $00 $10 $AD", ["Slides up to o4 a"]],
		["a $DD down", "@0 o4 c1 $DD $00 $10 $A0", ["Slides down to o3 g+"]],
		["a $DD under $E4, which moves both ends", "@0 $E4 $0C o4 c1 $DD $00 $10 $AD", ["Slides up to o4 a"]],
		["an $EB away from the note", "@0 o4 $EB $00 $10 $0C c1", ["Slides up to o5 c"]],
		["an $EC into the note itself", "@0 o4 $EC $00 $10 $05 c1", ["Slides up to o4 c"]],
		[
			"an $EB past o1 c, which wraps up and out of the driver's range",
			"@0 o1 $EB $00 $10 $F4 c1",
			["Slides up to o10 g+"],
		],
		[
			"an $EC from below o1 c, which starts wrapped and slides down",
			"@0 o1 $EC $00 $10 $0C c1",
			["Slides down to o1 c"],
		],
		["named from the pitch written, not the byte @2 made of it", "@2 o5 $EB $00 $10 $02 g1", ["Slides up to o5 a"]],
		["a target past @1's highest true pitch", "@1 o6 $EB $00 $10 $0C a1", ["Slides up to o7 a"]],
		[
			"an envelope, then the $DD from where it ends",
			"@0 o4 $EB $00 $04 $0C c1 $DD $00 $10 $AD",
			["Slides up to o5 c", "Slides down to o4 a"],
		],
	];
	for (const [label, body, expected] of CASES) {
		const { lines, slides, heard } = run(body);
		check(label, lines.join(" | ") === expected.join(" | "), lines.join(" | "));
		check(
			`${label}: the driver goes the same way and ends there`,
			heard.at(-1) === slides.at(-1)?.target && turns(heard).join() === slides.map((each) => each.up).join(),
			`${heard.join(",")} against ${JSON.stringify(slides)}`,
		);
	}

	const none = (body: string): boolean => run(body).lines.length === 0;
	check("nothing for a drum", none("$EB $00 $10 $0C @21 c1"));
	check("nothing under noise", none("@0 $F8 $10 o4 $EB $00 $10 $0C c1"));
	check("nothing for a $DD in a one-tick frame, which never arms", none("@0 o4 c=1 $DD $00 $01 $AD c1"));
}

// ---------------------------------------------------------------------------
section("a slide past its instrument's range is SST0803");
// ---------------------------------------------------------------------------
{
	// The targets are the ones the section above holds to the running driver.
	const enveloped = findings("#0 @1 o6 $EB $00 $10 $0C a1");
	check("an $EB past @1's highest true pitch, on the note", spell(enveloped) === "SST0803@a1", spell(enveloped));
	check(
		"named by the command, the target and what is heard",
		enveloped[0]?.message ===
			"The $EB on this note slides it to o7 a, past the highest pitch @1 can play: the SNES runs out of pitch and the slide ends on about o5 g+ instead. Slide it less far, or play it on an instrument tuned lower.",
		enveloped[0]?.message,
	);

	const bent = findings("#0 @1 o6 a1 $DD $00 $10 $D1");
	check(
		"a $DD to the same pitch",
		spell(bent) === "SST0803@a1" && bent[0].message.startsWith("The $DD on this note slides it to o7 a,"),
		bent[0]?.message,
	);

	const wrapped = findings("#0 @0 o1 $EB $00 $10 $F4 c1");
	check(
		"an $EB that wraps up past o7 b ends in silence",
		spell(wrapped) === "SST0803@c1" &&
			wrapped[0].message ===
				"The $EB on this note slides it to o10 g+, past the highest note the driver can play, so the slide ends in silence. Slide it less far, or play the note lower.",
		wrapped[0]?.message,
	);

	check("a note in a [ ]2 is one finding", spell(findings("#0 [@1 o6 $EB $00 $10 $0C a1]2")) === "SST0803@a1");
	check("a slide that stays in range raises nothing", findings("#0 @0 o4 c1 $DD $00 $10 $AD").length === 0);
	check(
		"a slide off a note already past the range adds nothing to SST0800",
		spell(findings("#0 @0 o6 g1 $EB $00 $10 $02")) === "SST0800@g1",
	);
	check(
		"under an arpeggio the steps set the pitch, and the slide is not judged",
		findings("#0 @1 o6 $FB $01 $00 $0C $EB $00 $10 $0C a1").every((f) => f.code !== "SST0803"),
	);
}

// ---------------------------------------------------------------------------
section("an $EC the key-off cuts short is SST0811");
// ---------------------------------------------------------------------------
{
	const cuts = (body: string): { text: string; message: string }[] => {
		const source = `#amk 2\n#0 @0 o4 ${body}\n`;
		const { result, timeline } = build(source);
		return pitchEnvelopeCuts(timeline, result.noteMap ?? []).map((d) => ({
			text: source.slice(d.span.start, d.span.end),
			message: d.message,
		}));
	};

	/** `$02b1`, voice 0's note number, on every poll from its first key-on to its key-off, and the key it was written as. */
	const keyedOn = (body: string): { numbers: number[]; key: number } => {
		const { result, timeline } = build(`#amk 2\n#0 t40 v200 @0 o4 ${body} r1\n`);
		const note = timeline.notes[0];
		const emu = emulate(result);
		const numbers: number[] = [];
		for (let poll = 0; poll < 12 * TICK_POLL_HZ * 4; poll++) {
			emu.renderView(SPC_SAMPLE_RATE / TICK_POLL_HZ / 4);
			const aram = emu.aram();
			if ((aram[PLAYING_VOICES] & 1) !== 0) {
				numbers.push(aram[NOTE_NUMBER]);
			} else if (numbers.length > 0) {
				break;
			}
		}

		return { numbers, key: (note.key ?? 0) + note.state.transpose + note.state.tune };
	};

	const never = cuts("$EC $40 $08 $0C c8");
	check(
		"keyed off before the envelope moves, named by its start",
		never.length === 1 &&
			never[0].text === "c8" &&
			never[0].message ===
				"This note keys off after 22 ticks, before its $EC pitch envelope starts to move, so it plays at o3 c throughout and is never heard at the pitch written. Make the note longer, or the envelope's delay shorter.",
		JSON.stringify(never),
	);
	const still = keyedOn("$EC $40 $08 $0C c8");
	check(
		"and the driver holds it at o3 c until the key-off",
		still.numbers.length > 0 && still.numbers.every((number) => number === still.key - 12),
		`${still.numbers.join(",")} against ${still.key}`,
	);

	const short = cuts("$EC $10 $20 $0C c8");
	check(
		"keyed off while it slides, named by the tick it would arrive on",
		short.length === 1 &&
			short[0].message ===
				"This note keys off after 22 ticks, before its $EC pitch envelope brings it in on tick 48, so it is never heard at the pitch written. Make the note longer, or the envelope shorter.",
		JSON.stringify(short),
	);
	const sliding = keyedOn("$EC $10 $20 $0C c8");
	check(
		"and the driver never reaches the note before the key-off",
		sliding.numbers.length > 0 && !sliding.numbers.includes(sliding.key),
		`${sliding.numbers.join(",")} against ${sliding.key}`,
	);
	const arrives = keyedOn("$EC $00 $08 $0C c4");
	check(
		"where it arrives, it raises nothing and the driver reaches the note",
		cuts("$EC $00 $08 $0C c4").length === 0 && arrives.numbers.includes(arrives.key),
		`${arrives.numbers.join(",")} against ${arrives.key}`,
	);

	check(
		"a tie lengthens the note it is judged against",
		cuts("$EC $10 $20 $0C c8^8")[0]?.message.startsWith("This note keys off after 46 ticks,"),
	);
	check("a note in a [ ]2 is one finding", cuts("[$EC $40 $08 $0C c8]2").length === 1);
	check("an $EB has played the note before it slides, and is not judged", cuts("$EB $40 $08 $0C c8").length === 0);
	check(
		"an attack starting below o1 c, which the driver cannot place, is not judged",
		cuts("o1 $EC $40 $08 $0C c8").length === 0,
	);
	check("a drum is not judged", cuts("$EC $40 $08 $0C @21 c8").length === 0);
	check("nor a note under an arpeggio", cuts("$FB $01 $00 $0C $EC $40 $08 $0C c8").length === 0);
}
