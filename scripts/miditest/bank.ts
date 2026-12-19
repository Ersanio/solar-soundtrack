/** `miditest`: a song on a sound bank — a DLS and an SF2 read alike, the sample each note is played on, its pitch at the DSP, its envelope and volume, kits, and what falls back to the stock set. */

import {
	BankError,
	type BankRegion,
	type SoundBank,
	findInstrument,
	heardSample,
	readSoundBank,
	shareRoom,
} from "@amk/import/bank";
import { adsrFor } from "@amk/import/bank/envelope";
import { type BankOptions, readMidi, writeMidi } from "@amk/import/midi";
import { chooseRegions } from "@amk/import/midi/bank-voices";
import { planSample, plannedFrames } from "@amk/import/tracker";
import { parseBrr } from "@amk/spc/brr";
import { brrDataBytes, encodeBrrWithHeadroom } from "@amk/spc/brr-encode";
import { DSP_RATE } from "@amk/spc/fir";
import { NOTE_MIN } from "@amk/core/hardcoded-tables";
import { CLOCKS, decodeAdsr } from "@amk/spc/adsr";
import type { WalkNote } from "@amk/spc/song-walk";
import { setPitchWide } from "@amk/spc/pitch";
import { bankLocation } from "../../web/src/app/editor/import-dialog/sound-bank/bank-location";
import { bankSampleNames } from "../../web/src/app/editor/import-dialog/sound-bank/bank-names";
import { isRecordOf } from "../../web/src/app/editor/resample/sample-original";
import { renderMuted } from "../audiotest/support";
import { check, section } from "../harness";
import { song as assemble } from "../modtest/support";
import { type TestBank, type TestEnvelope, burst, dls, sf2, tone } from "./bank-files";
import { GM_BANK, GM_SOUNDS, allAt, onBank } from "./bank-options";
import {
	type Ev,
	type Imported,
	TABLES,
	bend,
	cc,
	imported,
	note,
	played,
	problems,
	program,
	smf,
	tempo,
} from "./support";

const Q = 96;

section("bank: reading");

/** A bank as the writer sees it, its numbers rounded past what either format's units can state. */
function model(bank: SoundBank): string {
	const round = (value: number): number | string => (Number.isFinite(value) ? Math.round(value * 20) / 20 : "none");
	return JSON.stringify({
		name: bank.name,
		copyright: bank.copyright,
		samples: bank.samples.map((s) => [s.name, s.hz, s.loopStart, s.loopLength, s.pcm.length, s.pcm[5]]),
		instruments: bank.instruments.map((i) => [
			[i.name, i.drums, i.bank, i.program],
			i.regions.map((r) => [
				[r.low, r.high, r.sample, r.root, r.cents, round(r.gain)],
				[r.envelope.attack, r.envelope.fall, r.envelope.sustain, r.envelope.release].map(round),
			]),
		]),
	});
}

/** The first place two strings part, for a failure's detail. */
function parting(a: string, b: string): string {
	const at = [...a].findIndex((c, i) => c !== b[i]);
	return `${a.slice(Math.max(0, at - 40), at + 40)} / ${b.slice(Math.max(0, at - 40), at + 40)}`;
}

{
	const a = model(readSoundBank(dls(GM_SOUNDS)));
	const b = model(readSoundBank(sf2(GM_SOUNDS)));
	check("a DLS and an SF2 of the same sounds read alike", a === b, parting(a, b));
	check("the name and the copyright are read", GM_BANK.name === "Test GM" && GM_BANK.copyright === "Nobody");
	check("a wave every instrument plays is one sample", GM_BANK.samples.length === 5, String(GM_BANK.samples.length));
}

{
	const refusal = (bytes: Uint8Array): string => {
		try {
			readSoundBank(bytes);
			return "read";
		} catch (error) {
			return error instanceof BankError ? error.code : String(error);
		}
	};

	const empty = { ...GM_SOUNDS, instruments: [] };
	check("a MIDI file is no bank", refusal(smf([note(0, 0, 60, Q)])) === "not-bank");
	check("nor is an empty file", refusal(new Uint8Array()) === "not-bank");
	check("a DLS of ADPCM waves is refused as compressed", refusal(dls(GM_SOUNDS, 2)) === "compressed");
	check("so is an SF3", refusal(sf2(GM_SOUNDS, true)) === "compressed");
	check("a bank with no instruments is refused as empty", refusal(dls(empty)) === "empty");
	check("in either format", refusal(sf2(empty)) === "empty");
	for (const [format, bytes] of [
		["DLS", dls(GM_SOUNDS)],
		["SF2", sf2(GM_SOUNDS)],
	] as const) {
		const ends = [13, 40, 200, 1001, 5000, bytes.length >> 1, bytes.length - 7].map((end) =>
			refusal(bytes.subarray(0, end)),
		);
		check(
			`a ${format} cut short is read as far as it goes, or refused`,
			ends.every((end) => ["read", "empty", "compressed"].includes(end)),
			ends.join(","),
		);
	}

	const shifted = new Uint8Array(sf2(GM_SOUNDS).length + 1);
	shifted.set(sf2(GM_SOUNDS), 1);
	check(
		"a file at an odd place in memory reads the same",
		model(readSoundBank(shifted.subarray(1))) === model(readSoundBank(sf2(GM_SOUNDS))),
	);
}

{
	const left = { ...tone("L", 84, 2, 22_050), pair: { other: 1, side: "left" as const } };
	const right = { ...tone("R", 84, 2, 22_050), pair: { other: 0, side: "right" as const } };
	right.pcm = right.pcm.map(() => 1000);
	const bank = readSoundBank(
		sf2({
			name: "Layers",
			copyright: "",
			waves: [left, right, tone("SOFT", 84, 2, 22_050), tone("HARD", 84, 2, 22_050)],
			instruments: [
				{
					name: "Stereo",
					program: 0,
					regions: [
						{ low: 0, high: 127, wave: 0, root: 60 },
						{ low: 0, high: 127, wave: 1, root: 60 },
					],
				},
				{
					name: "Layered",
					program: 1,
					regions: [
						{ low: 0, high: 127, wave: 2, root: 60, velocities: [0, 80] },
						{ low: 0, high: 127, wave: 3, root: 60, velocities: [81, 127] },
					],
				},
			],
		}),
	);
	const [stereo, layered] = bank.instruments;
	const mono = bank.samples[stereo.regions[0].sample];
	check("a stereo pair is one region", stereo.regions.length === 1);
	check(
		"its two sides mixed",
		mono.pcm.length === left.pcm.length && mono.pcm.every((value, i) => value === Math.round((left.pcm[i] + 1000) / 2)),
	);
	check(
		"a velocity layer is the one struck at 100",
		layered.regions.length === 1 && bank.samples[layered.regions[0].sample].name === "HARD",
	);
}

section("bank: the key ranges kept");

{
	const { regions } = GM_BANK.instruments[0];
	const lows = (keys: readonly [number, number][], limit: number): string =>
		chooseRegions(regions, new Map(keys), limit)
			.map((r: BankRegion) => r.low)
			.join(",");
	check(
		"one takes the range most notes fall in",
		lows(
			[
				[60, 9],
				[80, 2],
				[40, 1],
			],
			1,
		) === "55",
	);
	check(
		"two add the next",
		lows(
			[
				[60, 9],
				[80, 2],
				[40, 1],
			],
			2,
		) === "55,72",
	);
	check(
		"every one is all three",
		lows(
			[
				[60, 9],
				[80, 2],
				[40, 1],
			],
			Infinity,
		) === "0,55,72",
	);
	check(
		"a range no note needs is never taken",
		lows(
			[
				[60, 9],
				[65, 2],
			],
			Infinity,
		) === "55",
	);
}

/** How far, in cents, a walked note plays at the DSP from MIDI key `key` on the region's sample. */
function centsOff(on: Imported, bank: SoundBank, walked: WalkNote, region: BankRegion, key: number): number {
	const line = on.written.text.split("\n").find((l) => l.includes(`; @${walked.state.instrument},`)) ?? "";
	const bytes = [...line.matchAll(/ \$([0-9A-F]{2})/g)].map((m) => Number.parseInt(m[1], 16));
	const file = on.written.samples.find((s) => line.includes(`"${s.name}"`));
	if (bytes.length !== 5 || !file || walked.key === null || file.index !== region.sample) {
		return Infinity;
	}

	const register = setPitchWide(walked.key * 256, bytes[3], bytes[4]);
	const semitones = (key - region.root) * region.keyScale + region.cents / 100;
	const wanted = bank.samples[region.sample].hz * file.factor * 2 ** (semitones / 12);
	return 1200 * Math.log2((register * 32_000) / 0x1000 / wanted);
}

section("bank: what a note plays");

{
	const keys = [43, 50, 57, 62, 67, 74, 79, 86];
	const bytes = smf([[program(0, 0, 40), ...keys.flatMap((key, i) => note(i * Q, 0, key, Q))]]);
	const { regions } = GM_BANK.instruments[40];
	for (const factor of [1, 0.6, 0.25]) {
		const on = imported(bytes, { bank: onBank(GM_BANK, { ranges: Infinity, factors: allAt(GM_BANK, factor) }) });
		const off = played(on.song, 0).map((walked, i) => {
			const region = regions.find((r) => r.low <= keys[i] && r.high >= keys[i]);
			return region ? centsOff(on, GM_BANK, walked, region, keys[i]) : Infinity;
		});
		// A low key keeps few bits of its register, so a few cents is what the driver can do.
		check(
			`each note is on its key range's sample, in tune at a factor of ${factor}`,
			off.length === keys.length && off.every((cents) => Math.abs(cents) < 9),
			off.map((cents) => cents.toFixed(1)).join(","),
		);
		check("and raises nothing", problems(on.song).length === 0, problems(on.song).join("; "));
		check("the part is not moved by octaves", on.written.warnings.length === 0, JSON.stringify(on.written.warnings));
	}

	const one = imported(bytes, { bank: onBank(GM_BANK) });
	check("one sample an instrument plays them all on one file", one.written.samples.length === 1);
	const off = played(one.song, 0).map((walked, i) =>
		centsOff(
			one,
			GM_BANK,
			walked,
			regions.find((r) => r.sample === one.written.samples[0].index) ?? regions[0],
			keys[i],
		),
	);
	check(
		"still in tune",
		off.every((cents) => Math.abs(cents) < 9),
		off.map((cents) => cents.toFixed(1)).join(","),
	);
	check(
		"the written octaves are the file's",
		played(one.song, 0)[3].key === 62 - 24,
		String(played(one.song, 0)[3].key),
	);
}

{
	// A chord splits into three parts, which share their instrument's one file and one `@`.
	const bytes = smf([[program(0, 0, 4), ...[60, 64, 67].flatMap((key) => note(0, 0, key, Q))]]);
	const on = imported(bytes, { bank: onBank(GM_BANK) });
	check("a chord's voices share one sample", on.written.samples.length === 1 && on.written.channels.length === 3);
	check(
		"and one instrument",
		[0, 1, 2].every((ch) => played(on.song, ch)[0].state.instrument === 30),
	);
}

{
	// Bent up two semitones under the note: the slide's target is the bank's key as well.
	const events = [program(0, 0, 4), ...note(0, 0, 60, Q * 2)];
	for (let i = 0; i <= 8; i++) {
		events.push(bend(Q / 2 + i * 6, 0, Math.min(16383, 8192 + i * 1024)));
	}

	const on = imported(smf([events]), { bank: onBank(GM_BANK) });
	const walked = played(on.song, 0)[0];
	check(
		"a bend slides two semitones from the written key",
		walked.bend !== null && walked.key !== null && walked.bend.target === NOTE_MIN + walked.key + 2,
		JSON.stringify([walked.key, walked.bend]),
	);
	check("and raises nothing", problems(on.song).length === 0, problems(on.song).join("; "));
}

{
	const bytes = smf([[program(0, 0, 4), cc(0, 0, 7, 127), ...note(0, 0, 48, Q, 127), ...note(Q, 0, 60, Q, 127)]]);
	const on = imported(bytes, { bank: onBank(GM_BANK, { ranges: 2 }) });
	const [low, mid] = played(on.song, 0).map((n) => n.state.volume ?? 0);
	// The driver squares the volume, so 6 dB is the square root of a half.
	check(
		"a range 6 dB down is written 3 dB down",
		low === 255 && Math.abs(mid - 255 * 10 ** (-6 / 40)) < 1,
		`${low},${mid}`,
	);
}

section("bank: what a song hears of a sample");

{
	// A drone with a long lead-in to its loop and a crash, each far longer than the notes that play it.
	const drone = { ...tone("DRONE", 90, 800, 22_050) };
	const long: TestBank = {
		name: "Long",
		copyright: "",
		waves: [drone, burst("CRASH", 120_000, 22_050)],
		instruments: [
			{ name: "Drone", program: 0, regions: [{ low: 0, high: 127, wave: 0, root: 60 }] },
			{ name: "Kit", drums: true, program: 0, regions: [{ low: 49, high: 49, wave: 1, root: 49 }] },
		],
	};
	const bank = readSoundBank(dls(long));
	for (const [name, bpm, length, key] of [
		["at 120", 120, Q, 60],
		["up an octave at a slow tempo", 47, Q, 72],
		["after a change of tempo", 200, Q * 2, 64],
	] as const) {
		const events = [tempo(0, bpm), ...(bpm === 200 ? [tempo(Q * 4, 80)] : [])];
		const song = [program(0, 0, 0), ...note(0, 0, 60, 24), ...note(Q * 4, 0, key, length), ...note(0, 9, 49, 24)];
		const on = imported(smf([events, [...song, ...note(Q, 9, 49, 24)]]), { bank: onBank(bank) });
		const ticksPerSecond = (tick: number): number => (500 * ((bpm === 200 && tick >= 192 ? 80 : bpm) * 0.4096)) / 256;
		const spare = on.written.channels.flatMap((_, ch) =>
			played(on.song, ch).map((walked) => {
				const line = on.written.text.split("\n").find((l) => l.includes(`; @${walked.state.instrument},`)) ?? "";
				const bytes = [...line.matchAll(/ \$([0-9A-F]{2})/g)].map((m) => Number.parseInt(m[1], 16));
				const file = on.written.samples.find((s) => line.includes(`"${s.name}"`));
				const register = setPitchWide((walked.key ?? 0) * 256, bytes[3], bytes[4]);
				const heard = (walked.gateTicks / ticksPerSecond(walked.tick)) * ((register * 32_000) / 0x1000);
				return (file?.frames ?? 0) / heard;
			}),
		);
		check(
			`${name}, each is cut past the end of the longest note on it`,
			spare.length === 4 && spare.every((ratio) => ratio > 1) && Math.min(...spare) < 1.5,
			spare.map((ratio) => ratio.toFixed(2)).join(","),
		);
		check("and raises nothing", problems(on.song).length === 0, problems(on.song).join("; "));
	}

	const held = imported(smf([[tempo(0, 60), program(0, 0, 0), ...note(0, 0, 60, Q * 8)]]), { bank: onBank(bank) });
	check("a note that reaches the loop keeps the whole sample", held.written.samples[0].frames === null);
	const cut = heardSample(bank.samples[0], 1000);
	check("a cut sample has no loop", cut.loopLength === 0 && cut.pcm.length === 1000);

	const shapes = [500, 2000, 8000, 60_000].map((length) => ({ pcm: { length }, loopStart: 0, loopLength: 0 }));
	const sizes = (factors: readonly number[]): number[] =>
		shapes.map((shape, i) => brrDataBytes(plannedFrames(shape, factors[i]).frames, false));
	const total = (factors: readonly number[]): number => sizes(factors).reduce((a, b) => a + b, 0);
	for (const room of [4000, 9000, 20_000]) {
		const factors = shareRoom(shapes, room, brrDataBytes);
		check(
			`${room} bytes are filled and not passed`,
			total(factors) <= room && total(factors) > room * 0.95,
			`${total(factors)} ${factors.join(",")}`,
		);
		check(
			"a longer sample gives up more",
			factors.every((factor, i) => i === 0 || factor <= factors[i - 1]) && factors[0] > factors[3] * 2,
			factors.join(","),
		);
	}

	check(
		"samples that fit whole are left at 1",
		shareRoom(shapes, 100_000, brrDataBytes).every((f) => f === 1),
	);
}

section("bank: layers on the same keys");

{
	// A one-shot ahead of a looped sound, and louder, as an SF2 stacks an attack on a pad.
	const layered: TestBank = {
		name: "Layers",
		copyright: "",
		waves: [burst("ATTACK", 20_000, 22_050), tone("PAD", 84, 4, 22_050)],
		instruments: [
			{
				name: "Pad",
				program: 0,
				regions: [
					{ low: 0, high: 127, wave: 0, root: 60 },
					{ low: 0, high: 127, wave: 1, root: 60, gain: -3 },
				],
			},
		],
	};
	const bank = readSoundBank(sf2(layered));
	const sample = (length: number): string => {
		const on = imported(smf([[tempo(0, 120), program(0, 0, 0), ...note(0, 0, 60, length)]]), { bank: onBank(bank) });
		return on.written.samples.map((s) => bank.samples[s.index].name).join(",");
	};

	check("a long note is on the layer that lasts", sample(Q * 20) === "PAD", sample(Q * 20));
	check("a note both last through is on the louder", sample(Q) === "ATTACK", sample(Q));
}

section("bank: envelopes");

{
	const hold = adsrFor({ attack: 0, hold: 0, fall: Infinity, fallPerKey: 0, sustain: 0 }, 60, 60);
	check("one that never falls is $FF $E0", hold.adsr1 === 0xff && hold.adsr2 === 0xe0, JSON.stringify(hold));
	/** The level, in decibels under full, `seconds` after the attack. */
	const levelAt = (bytes: { adsr1: number; adsr2: number }, seconds: number): number => {
		const e = decodeAdsr(bytes.adsr1, bytes.adsr2);
		let level = 0x7ff;
		let t = 0;
		while (t < seconds * 32_000 && level > 0) {
			const clock = CLOCKS[level >> 8 > e.sustain ? e.decay * 2 + 16 : e.release];
			if (clock === 0) {
				break;
			}

			t += clock;
			level--;
			level -= level >> 8;
		}

		return -20 * Math.log10(Math.max(1, level) / 0x7ff);
	};

	for (const [name, fall, sustain] of [
		["a piano's slow fall to silence", 8, 96],
		["a pluck", 40, 96],
		["a fall to a held level", 60, 6],
	] as const) {
		const bytes = adsrFor({ attack: 0, hold: 0, fall, fallPerKey: 0, sustain }, 60, 2);
		const worst = Math.max(
			...[0.1, 0.25, 0.5, 1, 2].map((t) => {
				const wanted = 10 ** (-Math.min(sustain, fall * t) / 20);
				return Math.abs(10 ** (-levelAt(bytes, t) / 20) - wanted);
			}),
		);
		check(`${name} is followed to within a tenth of full level`, worst < 0.1, `${worst} ${JSON.stringify(bytes)}`);
	}

	// A pad that falls 6.7 dB and stays there for as long as it is held.
	for (const [name, fall, sustain, seconds] of [
		["a pad held for 42 seconds", 5.3, 6.7, 42],
		["a pad held for 5 seconds", 5.3, 6.7, 5],
	] as const) {
		const bytes = adsrFor({ attack: 0, hold: 0, fall, fallPerKey: 0, sustain }, 60, seconds);
		const off = [0.1, 0.25, 0.5, 0.75, 1].map((part) => {
			const t = part * seconds;
			return levelAt(bytes, t) - Math.min(sustain, fall * t);
		});
		check(
			`${name} is followed within 3 dB to its end`,
			off.every((gap) => Math.abs(gap) < 3),
			`${off.map((gap) => gap.toFixed(1)).join(",")} ${JSON.stringify(bytes)}`,
		);
	}

	{
		// Held to a share of full level, since a quiet fall on the DSP is a straight line to silence.
		const bytes = adsrFor({ attack: 0, hold: 0, fall: 1.6, fallPerKey: 0, sustain: 96 }, 60, 20);
		const off = [1, 5, 10, 15, 20].map((t) => 10 ** (-levelAt(bytes, t) / 20) - 10 ** ((-1.6 * t) / 20));
		check(
			"a fade over 20 seconds is followed to within a twenty-fifth of full level",
			off.every((gap) => Math.abs(gap) < 0.04),
			off.map((gap) => gap.toFixed(3)).join(","),
		);
	}

	{
		// The song's own longest note is what the envelope is fitted to.
		const adsr2 = (length: number): number => {
			const bytes = smf([[tempo(0, 120), program(0, 0, 2), ...note(0, 0, 60, Q), ...note(Q * 2, 0, 60, length)]]);
			const line = imported(bytes, { bank: onBank(GM_BANK) })
				.written.text.split("\n")
				.find((l) => l.includes("; @30,"));
			return Number.parseInt(/ \$[0-9A-F]{2} \$([0-9A-F]{2})/.exec(line ?? "")?.[1] ?? "0", 16);
		};

		check(
			"a note held for 40 seconds is written to last",
			CLOCKS[adsr2(Q * 80) & 31] === 0,
			adsr2(Q * 80).toString(16),
		);
	}

	const high = adsrFor({ attack: 0, hold: 0, fall: 8, fallPerKey: -1 / 24, sustain: 96 }, 96, 2);
	const low = adsrFor({ attack: 0, hold: 0, fall: 8, fallPerKey: -1 / 24, sustain: 96 }, 36, 2);
	check("a high key falls sooner where the bank says so", levelAt(high, 1) > levelAt(low, 1) + 6);
	const slow = adsrFor({ attack: 0.5, hold: 0, fall: Infinity, fallPerKey: 0, sustain: 0 }, 60, 2);
	check("a slow attack is kept", (slow.adsr1 & 15) < 8 && (slow.adsr1 & 15) > 0, String(slow.adsr1 & 15));
}

section("bank: notes that ring on once let go");

{
	const sounds: [string, TestEnvelope][] = [
		["Music box", { attack: 0, fall: 30, sustain: 96, release: 32 }],
		["Pad", { attack: 0, fall: 60, sustain: 0, release: 40 }],
		["Organ", { attack: 0, fall: 60, sustain: 0, release: 4800 }],
	];
	const bank = readSoundBank(
		dls({
			name: "Ringing",
			copyright: "",
			waves: [tone("TONE", 63, 4, 22_050)],
			instruments: sounds.map(([name, envelope], at) => ({
				name,
				program: at,
				envelope,
				regions: [{ low: 0, high: 127, wave: 0, root: 60 }],
			})),
		}),
	);
	/** An eighth of a second on a sound, and whatever else the song holds, at 120 BPM. */
	const ring = (sound: number, rest: readonly Ev[] = []): Imported =>
		imported(smf([[tempo(0, 120), program(0, 0, sound), ...note(0, 0, 60, Q / 4), ...rest]]), { bank: onBank(bank) });
	const gates = (on: Imported): number[] => played(on.song, 0).map((n) => n.gateTicks);

	// 36.25 dB are left to fall at 32 a second, 1.13 seconds: 109 ticks past the note's own 12.
	const box = ring(0);
	check("a struck sound is held for as long as it rings", Math.abs(gates(box)[0] - 119) <= 3, gates(box).join());
	check("with no fade, its own fall being as fast", !/v\d+,/.test(box.written.text), box.written.text);
	check("an organ stops where the file stops it", gates(ring(2))[0] === 12, gates(ring(2)).join());

	const next = ring(0, note(Q, 0, 60, Q / 4));
	check(
		"a note rings no further than the next",
		played(next.song, 0)[1].tick === 48 && gates(next)[0] >= 46,
		gates(next).join(),
	);
	const change = ring(0, [tempo(Q, 90)]);
	check("nor past a tempo change", gates(change)[0] <= 48 && gates(change)[0] >= 46, gates(change).join());

	const pad = ring(1, note(8 * Q, 0, 60, Q / 4));
	const volumes = [...pad.written.text.matchAll(/\bv(\d+)(?:,(\d+))?/g)].map((m) => m[2] ?? m[1]);
	check("a held sound fades to nothing instead", volumes[1] === "0", volumes.join());
	check("and the next note has its volume back", volumes[2] === volumes[0], volumes.join());
	const cut = ring(1, note(Q, 0, 60, Q / 4));
	const part = [...cut.written.text.matchAll(/\bv\d+,(\d+)/g)].map((m) => Number(m[1]));
	check("a fade a note cuts short stops part of the way", part[0] > 0 && part[0] < Number(volumes[0]), part.join());
	for (const on of [box, next, change, pad, cut]) {
		check("and raises nothing", problems(on.song).length === 0, problems(on.song).join("; "));
	}

	// Rendered: what the DSP makes of each, against the release, from the tick the file lets go.
	for (const [sound, at, within] of [
		[0, 0.25, 3],
		[0, 0.75, 6],
		[1, 0.25, 5],
		[1, 0.5, 6],
	] as const) {
		const { written } = ring(sound);
		const { spc } = assemble(
			written.text,
			written.samples.map((sample) => {
				const plan = planSample(heardSample(bank.samples[sample.index], sample.frames), sample.factor);
				return parseBrr(sample.name, encodeBrrWithHeadroom(plan.pcm, plan.loopStart).bytes);
			}),
		);
		if (typeof spc === "string") {
			check("a ringing note assembles", false, spc);
			continue;
		}

		const audio = renderMuted(spc, 0, DSP_RATE * 2, () => 0);
		const level = (from: number): number => {
			const frames = audio.subarray(Math.round(from * DSP_RATE) * 2, Math.round((from + 0.02) * DSP_RATE) * 2);
			return 10 * Math.log10(frames.reduce((sum, value) => sum + value ** 2, 1) / frames.length);
		};

		const start = audio.findIndex((value) => Math.abs(value) > 200) / 2 / DSP_RATE;
		const fell = level(start + 0.125) - level(start + 0.125 + at);
		const wanted = (sounds[sound][1].release ?? 0) * at;
		check(
			`${sounds[sound][0]} falls as its release does, ${at} seconds on`,
			Math.abs(fell - wanted) <= within,
			`${fell.toFixed(1)} / ${wanted}`,
		);
	}
}

section("bank: kits");

{
	const hits = [35, 36, 49, 57];
	const bytes = smf([hits.flatMap((key, i) => note(i * Q, 9, key, 24))]);
	const on = imported(bytes, { bank: onBank(GM_BANK) });
	const walked = [0, 1].flatMap((ch) => played(on.song, ch));
	const kit = GM_BANK.instruments.find((i) => i.drums);
	check("each key is an instrument", new Set(walked.map((n) => n.state.instrument)).size === 4);
	check("keys struck on one wave share its file", on.written.samples.length === 2);
	check(
		"none is a stock drum",
		walked.every((n) => n.percussion === null && (n.state.instrument ?? 0) >= 30),
	);
	const off = walked.map((n, i) =>
		centsOff(on, GM_BANK, n, kit?.regions[hits[i]] ?? GM_BANK.instruments[0].regions[0], hits[i]),
	);
	check(
		"each at its own pitch",
		off.every((cents) => Math.abs(cents) < 9),
		off.map((cents) => cents.toFixed(1)).join(","),
	);
	check("and raises nothing", problems(on.song).length === 0, problems(on.song).join("; "));

	const mixed = imported(bytes, {
		drums: new Map([[36, { instrument: 26 }]]),
		bank: onBank(GM_BANK, { stockDrums: new Set([35, 36]) }),
	});
	const kicks = played(mixed.song, 0);
	check(
		"a key left on the stock set takes the drum map's sound",
		kicks.map((n) => n.percussion).join(",") === "0,5",
		kicks.map((n) => n.percussion).join(","),
	);
	check("and raises nothing", problems(mixed.song).length === 0, problems(mixed.song).join("; "));
}

section("bank: what it does not hold");

{
	const small: TestBank = {
		name: "Small",
		copyright: "",
		waves: [tone("A", 84, 2, 22_050), burst("B", 600, 22_050)],
		instruments: [
			{ name: "Piano", program: 0, regions: [{ low: 0, high: 127, wave: 0, root: 60 }] },
			{ name: "Variation", program: 0, bank: 8, regions: [{ low: 0, high: 127, wave: 0, root: 60 }] },
			{ name: "Room", drums: true, program: 8, regions: [{ low: 36, high: 36, wave: 1, root: 60 }] },
			{ name: "Standard", drums: true, program: 0, regions: [{ low: 36, high: 40, wave: 1, root: 60 }] },
		],
	};
	const bank = readSoundBank(dls(small));
	const name = (number: number, variation: number, drums: boolean): string | null => {
		const index = findInstrument(bank, number, variation, drums);
		return index === null ? null : bank.instruments[index].name;
	};

	check("a variation is found", name(0, 8, false) === "Variation");
	check("one the bank lacks is GM's own", name(0, 16, false) === "Piano");
	check("a program it lacks is none", name(5, 0, false) === null);
	check("a kit it lacks is kit 0", name(40, 0, true) === "Standard" && name(8, 0, true) === "Room");

	const bytes = smf([
		[program(0, 0, 56), ...note(0, 0, 60, Q)],
		[cc(0, 1, 0, 8), program(0, 1, 0), ...note(0, 1, 60, Q)],
		[program(0, 9, 8), ...note(0, 9, 36, 12), ...note(Q, 9, 38, 12), ...note(Q * 2, 9, 49, 12)],
	]);
	const on = imported(bytes, { bank: onBank(bank) });
	const instruments = on.written.channels.map((_, ch) =>
		played(on.song, ch).map((n) => n.percussion ?? n.state.instrument),
	);
	check(
		"a program the bank lacks stays stock, beside parts on the bank",
		JSON.stringify(instruments) === "[[6],[30],[31,32],[1]]",
		JSON.stringify(instruments),
	);
	check("the variation played is named", on.written.text.includes("; @30, Variation"), on.written.text);
	check("and raises nothing", problems(on.song).length === 0, problems(on.song).join("; "));

	const part = on.midi.parts[1].sounds[0].id;
	const stock = imported(bytes, { instruments: new Map([[part, 3]]), bank: onBank(bank) });
	check("a part put on a stock instrument leaves the bank", played(stock.song, 1)[0].state.instrument === 3);
	const other = imported(bytes, { bank: onBank(bank, { programs: new Map([[on.midi.parts[0].sounds[0].id, 0]]) }) });
	check("a part put on another of the bank's plays it", played(other.song, 0)[0].state.instrument === 30);

	// One part switching between two of the bank's programs: each is chosen for on its own.
	const turns = smf([[0, 1, 2, 3].flatMap((i) => [program(i * Q, 0, i % 2 === 0 ? 4 : 5), ...note(i * Q, 0, 60, Q)])]);
	const heard = (options: Parameters<typeof imported>[1]): string => {
		const { song, written } = imported(turns, options);
		const named = played(song, 0).map(({ state: { instrument } }) =>
			instrument === null || instrument < 30
				? `@${instrument}`
				: new RegExp(`; @${instrument}, (.*)`).exec(written.text)?.[1],
		);
		return [...named, ...problems(song)].join(", ");
	};

	const [first] = imported(turns)
		.midi.parts[0].sounds.filter((s) => s.program === 4)
		.map((s) => s.id);
	const both = heard({ bank: onBank(GM_BANK) });
	check("a part plays each of its programs on the bank", both === "Sound 5, Sound 6, Sound 5, Sound 6", both);
	const left = heard({ instruments: new Map([[first, 3]]), bank: onBank(GM_BANK) });
	check("one of them on a stock instrument leaves the other on the bank", left === "@3, Sound 6, @3, Sound 6", left);
	const moved = heard({ bank: onBank(GM_BANK, { programs: new Map([[first, 9]]) }) });
	check(
		"one of them on another of the bank's leaves the other",
		moved === "Sound 10, Sound 6, Sound 10, Sound 6",
		moved,
	);
}

section("bank: files and folders");

{
	const named = (...names: string[]): SoundBank => ({
		...GM_BANK,
		samples: names.map((name) => ({ ...GM_BANK.samples[0], name })),
	});
	const files = bankSampleNames(named("PIANO 60", 'A#4; "x"', "A/B\\C:D", ""), "My #1; song.mid").join("|");
	check(
		"a sample's file is named for the song and itself, with nothing MML or a file system reads",
		files === "My 1 song PIANO 60.brr|My 1 song A4 x.brr|My 1 song ABCD.brr|My 1 song 3.brr",
		files,
	);
	const same = bankSampleNames(named("Pad", "PAD", "Pad"), "a.mid").map((name) => name.toLowerCase());
	check("no two samples share one, in either case", new Set(same).size === 3, same.join("|"));
	const windows = bankLocation("Win32")?.path;
	check("Windows' bank is where Windows keeps it", windows === "C:\\Windows\\System32\\drivers\\gm.dls", windows);
	check("macOS has one", bankLocation("MacIntel")?.path.endsWith("gs_instruments.dls") === true);
	check("no path is claimed elsewhere", bankLocation("Linux x86_64") === null && bankLocation("iPhone") === null);

	// What Import stores beside each file has to be read back as that file's original.
	const hits = [program(0, 0, 4), ...note(0, 0, 60, Q), ...note(Q, 0, 80, Q), ...note(0, 9, 49, 9)];
	const { written } = imported(smf([hits]), {
		bank: onBank(GM_BANK, { ranges: Infinity, factors: allAt(GM_BANK, 0.43) }),
	});
	check(
		"each sample's record is one the library takes back",
		written.samples.length === 3 &&
			written.samples.every(({ index, factor, frames }) => {
				const heard = heardSample(GM_BANK.samples[index], frames);
				const plan = planSample(heard, factor);
				const { bytes } = encodeBrrWithHeadroom(plan.pcm, plan.loopStart);
				const { pcm, hz, loopStart, loopLength } = heard;
				const original = { kind: "pcm" as const, pcm, baseHz: hz, loopStart, loopLength };
				return plan.factor === factor && isRecordOf({ original, factor, tunings: [] }, bytes);
			}),
		JSON.stringify(written.samples),
	);
}

section("bank: the text");

{
	const bytes = smf([[program(0, 0, 0), ...note(0, 0, 60, Q)]]);
	const plain = imported(bytes);
	const none = imported(bytes, { bank: null });
	check("without a bank the song names no samples", !/#samples|#instruments/.test(plain.written.text));
	check("and `null` is without one", none.written.text === plain.written.text && none.written.samples.length === 0);
	const group = (options: Partial<BankOptions>): string | undefined =>
		/\t#(\w+)/.exec(imported(bytes, { bank: onBank(GM_BANK, options) }).written.text)?.[1];
	check("#default is listed first", group({}) === "default");
	check("or #optimized", group({ optimized: true }) === "optimized");

	// The second note starts on the tick of the first once snapped, so its instrument is never struck.
	const merged = smf([[program(0, 0, 0), ...note(0, 0, 60, 1), program(1, 0, 5), ...note(1, 0, 60, Q)]]);
	const midi = readMidi(merged);
	const { samples, text } = writeMidi(
		midi,
		{
			grid: 12,
			keep: [midi.parts[0].id],
			share: false,
			instruments: new Map(),
			drums: new Map(),
			echo: true,
			loop: "song",
			fallbackTitle: null,
			bank: onBank(GM_BANK),
		},
		TABLES,
	);
	check(
		"an instrument whose every note is dropped is not written",
		!text.includes("@31") && samples.length === 1,
		text,
	);
}
