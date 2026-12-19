/** `miditest`: parts that never sound at once sharing a channel — when the porter asks for it, never for parts that overlap, and with every note still walked where the file plays it. */

import { type SoundBank, heardSample, kitRegion, readSoundBank } from "@amk/import/bank";
import { regionHz } from "@amk/import/bank/model";
import { heardSeconds } from "@amk/import/bank/ring";
import {
	CHANNEL_LIMIT,
	type SongOptions,
	clashesOf,
	fits,
	keepWhileFits,
	packChannels,
	readMidi,
} from "@amk/import/midi";
import { stockRing } from "@amk/import/midi/gm";
import { planSample } from "@amk/import/tracker";
import { type BrrSample, parseBrr } from "@amk/spc/brr";
import { encodeBrrWithHeadroom } from "@amk/spc/brr-encode";
import { DSP_RATE } from "@amk/spc/fir";
import { renderMuted } from "../audiotest/support";
import { check, section } from "../harness";
import { song as assemble } from "../modtest/support";
import { type TestEnvelope, type TestWave, dls, tone } from "./bank-files";
import { onBank } from "./bank-options";
import {
	type Ev,
	type Imported,
	imported,
	midiKey,
	note,
	played,
	problems,
	program,
	smf,
	suggestedShared,
	tempo,
} from "./support";

const Q = 96;
const BAR = 4 * Q;
/** The kit on SMW's own drums. */
const STOCK = { bank: null, drums: new Map() };

/** A part on its own MIDI channel that plays a quarter note on each beat of the bars given. */
function playsIn(channel: number, gm: number, key: number, bars: readonly number[]): Ev[] {
	return [
		program(0, channel, gm),
		...bars.flatMap((b) => [0, 1, 2, 3].flatMap((beat) => note(b * BAR + beat * Q, channel, key, Q))),
	];
}

section("sharing: parts that take turns");

{
	// A piano in bars 1 and 3, a trumpet in bars 2 and 4: they never sound together.
	const bytes = smf([[...playsIn(0, 0, 60, [0, 2]), ...playsIn(1, 56, 67, [1, 3])]]);
	const shared = imported(bytes, { share: true });
	check(
		"two parts that take turns share #0",
		shared.written.channels.length === 1 && shared.written.channels[0].length === 2,
		JSON.stringify(shared.written.channels),
	);
	const walked = played(shared.song, 0);
	check(
		"the walk plays both on #0, each in its own bars",
		walked.length === 16 &&
			walked.every(
				(n, i) =>
					n.tick === i * 48 &&
					n.ticks === 48 &&
					n.state.instrument === (Math.floor(i / 4) % 2 === 0 ? 9 : 6) &&
					midiKey(n) === (Math.floor(i / 4) % 2 === 0 ? 60 : 67),
			),
		walked.map((n) => `${n.tick}:@${n.state.instrument}:${midiKey(n)}`).join(" "),
	);
	check("and it raises nothing", problems(shared.song).length === 0, problems(shared.song).join("; "));

	const apart = imported(bytes, { share: false });
	check("without sharing, each has a channel", apart.written.channels.length === 2);
}

{
	// The same two parts, but the trumpet comes in a beat before the piano stops.
	const bytes = smf([[...playsIn(0, 0, 60, [0]), ...note(3 * Q, 1, 67, 2 * Q), ...playsIn(1, 56, 67, [2])]]);
	const { written } = imported(bytes, { share: true });
	check("parts that overlap do not share", written.channels.length === 2, JSON.stringify(written.channels));
}

{
	// A legato hand-over: the second part comes in four ticks before the first lets go.
	const bytes = smf([[...note(0, 0, 60, Q + 4), ...note(Q, 1, 64, Q)]]);
	const { written, song } = imported(bytes, { share: true });
	const walked = played(song, 0);
	check("a legato hand-over shares", written.channels.length === 1);
	check(
		"and both notes are walked, the first trimmed to meet the second",
		walked.map((n) => `${n.tick}+${n.gateTicks}`).join(" ") === "0+46 48+48",
		walked.map((n) => `${n.tick}+${n.gateTicks}`).join(" "),
	);
}

{
	// A drum hit inside a held note would cut it short, so a kit and a pad that overlap stay apart.
	const bytes = smf([[...note(0, 0, 60, BAR), ...note(Q, 9, 36, 6)]]);
	const { written } = imported(bytes, { share: true });
	check("a drum hit inside a held note does not share", written.channels.length === 2);
}

section("sharing: how long a drum is heard");

/** Seconds a hit is heard for in a render of the song `text`, to 40 dB under its loudest. */
function rendered(text: string, samples: readonly BrrSample[] = []): number {
	const { spc } = assemble(text, samples);
	if (typeof spc === "string") {
		throw new Error(spc);
	}

	const audio = renderMuted(spc, 0, DSP_RATE * 3, () => 0);
	const size = DSP_RATE / 100;
	const levels = Array.from({ length: 300 }, (_, w) => {
		const frames = audio.subarray(w * size * 2, (w + 1) * size * 2);
		return Math.sqrt(frames.reduce((sum, value) => sum + value ** 2, 0) / frames.length);
	});
	const floor = Math.max(...levels) / 100;
	const last = levels.reduce((latest, level, i) => (level > floor ? i : latest), -1);
	return (last + 1 - levels.findIndex((level) => level > floor)) / 100;
}

{
	const hit = (at: string): number => rendered(`#amk 4\n#0 w255 t40 v255 q7F ${at}1^1^1^1 r1`);
	for (let instrument = 21; instrument <= 29; instrument++) {
		const heard = hit(`@${instrument} c`);
		const said = stockRing({ instrument });
		check(`@${instrument} is heard as long as the table says`, Math.abs(heard - said) < 0.025, `${heard} / ${said}`);
	}

	for (const [key, at] of [
		[43, "o2 g"],
		[48, "o3 c"],
		[60, "o4 c"],
		[72, "o5 c"],
	] as const) {
		const heard = hit(`@12 ${at}`);
		const said = stockRing({ instrument: 12, key });
		check(`the bongo at key ${key} is heard as long as it says`, Math.abs(heard - said) < 0.05, `${heard} / ${said}`);
	}

	check("another instrument is held for as long as it is written", stockRing({ instrument: 4, key: 60 }) === Infinity);
}

/** A kit of one crash, its sample and envelope as given. */
const crash = (wave: TestWave, envelope?: TestEnvelope): SoundBank =>
	readSoundBank(
		dls({
			name: "Crash",
			copyright: "",
			waves: [wave],
			instruments: [
				{
					name: "Kit",
					drums: true,
					program: 0,
					envelope,
					regions: [{ low: 49, high: 49, wave: 0, root: 49 }],
				},
			],
		}),
	);

/** `wave` dying away to nothing over the first `share` of its frames. */
const dying = (wave: TestWave, share: number): TestWave => ({
	...wave,
	pcm: wave.pcm.map((value, i) => value * Math.max(0, 1 - i / (wave.pcm.length * share)) ** 2),
});

const HZ = 22_050;
/** A second that plays once. */
const ONCE: TestWave = { ...tone("ONCE", 63, 175, HZ), loop: null };
const RINGS: readonly [string, SoundBank, number, number][] = [
	["a one-shot is heard to its last frame", crash(ONCE), 0.98, 1.01],
	["one that dies away sooner is heard until it has", crash(dying(ONCE, 0.3)), 0.2, 0.3],
	[
		"a loop is heard until its envelope has fallen",
		crash(tone("LOOP", 63, 4, HZ), { attack: 0, fall: 80, sustain: 96 }),
		0.4,
		0.6,
	],
	["a loop nothing ends is heard for as long as it may be", crash(tone("HELD", 63, 4, HZ)), 2, 2],
];
for (const [name, bank, least, most] of RINGS) {
	const { region } = kitRegion(bank, 0, 49) ?? {};
	if (!region) {
		check(name, false, "no region");
		continue;
	}

	const heard = heardSeconds(bank.samples[0], regionHz(bank, region, 0), region.envelope, 49, 2);
	check(name, heard >= least && heard <= most, String(heard));

	// The same hit as the import writes it, its half note two seconds long, played by the DSP.
	const { written } = imported(smf([[tempo(0, 60), ...note(0, 9, 49, 12)]]), { bank: onBank(bank) });
	const samples = written.samples.map((sample) => {
		const plan = planSample(heardSample(bank.samples[sample.index], sample.frames), sample.factor);
		return parseBrr(sample.name, encodeBrrWithHeadroom(plan.pcm, plan.loopStart).bytes);
	});
	const atDsp = rendered(written.text, samples);
	// The driver keys off two ticks early, a twenty-fourth of a second here.
	check(`${name}, as the DSP plays it`, Math.abs(atDsp - heard) < 0.07, `${atDsp} / ${heard}`);
}

/** A crash, and another part's note `after` ticks on, with sharing on. */
const crashThen = (after: number, options: Partial<SongOptions>): Imported =>
	imported(smf([[tempo(0, 120), ...note(0, 9, 49, 12), program(0, 0, 0), ...note(after, 0, 60, Q)]]), {
		share: true,
		...options,
	});
const channels = (of: Imported): number => of.written.channels.length;
const RINGING = onBank(RINGS[3][1]);
const SHORT = onBank(RINGS[1][1]);

{
	check("a note under a crash that still rings is on another channel", channels(crashThen(Q, { bank: RINGING })) === 2);
	check("one after a crash the bank has short shares its channel", channels(crashThen(Q, { bank: SHORT })) === 1);
	check("and so does one after SMW's, which is shorter still", channels(crashThen(Q / 2, {})) === 1);
	check("but not one struck inside even that", channels(crashThen(Q / 16, {})) === 2);

	const later = crashThen(2 * Q, { bank: RINGING });
	const walked = played(later.song, 0);
	check("a half note on, the channel is free", channels(later) === 1);
	check(
		"with the crash walked whole",
		walked[0]?.ticks === 96 && walked[1]?.tick === 96,
		walked.map((n) => n.ticks).join(),
	);
	check("and it raises nothing", problems(later.song).length === 0, problems(later.song).join("; "));

	const left = crashThen(Q, { bank: onBank(RINGS[3][1], { stockDrums: new Set([49]) }) });
	check("a key left off the bank rings as SMW's does", channels(left) === 1);
	const mapped = (instrument: number, key?: number): Partial<SongOptions> => ({
		drums: new Map([[49, { instrument, key }]]),
	});
	check("one mapped to a low bongo rings as that", channels(crashThen(Q / 2, mapped(12, 43))) === 2);
	check("and one mapped to a pitched sound to its written end", channels(crashThen(Q, mapped(4, 60))) === 2);

	// Half speed doubles the ticks in hand, so the same crash is gone sooner in the music.
	const slow = smf([[tempo(0, 30), ...note(0, 9, 49, 12), program(0, 0, 0), ...note(Q / 4, 0, 60, Q)]]);
	check("a ring is seconds, whatever the tempo", channels(imported(slow, { share: true, bank: SHORT })) === 1);
	check("so at full speed the same ticks are not enough", channels(crashThen(Q / 4, { bank: SHORT })) === 2);
}

{
	// A crash over three parts, so eight of ten channels' worth fit only where it is short.
	const midi = readMidi(smf([[...note(0, 9, 49, 12), ...note(Q, 0, 60, Q), ...note(Q, 1, 64, Q)]]));
	const long = clashesOf(midi, { bank: RINGING, drums: new Map() });
	const all = midi.parts.map((part) => part.id);
	check("a choice that fits is kept whole", keepWhileFits(midi.parts, all, long, 3).length === 3);
	const cut = keepWhileFits(midi.parts, all, long, 2);
	check("one that does not loses its least part", cut.length === 2 && cut.every((id) => all.includes(id)), cut.join());
	const short = clashesOf(midi, STOCK);
	check("and has it back where the drum is short", keepWhileFits(midi.parts, all, short, 2).length === 3);
}

section("sharing: more parts than channels");

{
	// Twelve parts in four sections of three: three channels hold them all.
	const tracks = [0, 1, 2, 3].map((sectionIndex) =>
		[0, 1, 2].flatMap((v) =>
			playsIn(sectionIndex * 3 + v + (sectionIndex * 3 + v >= 9 ? 1 : 0), v * 8, 60 + v * 4, [sectionIndex]),
		),
	);
	const bytes = smf(tracks);
	const { midi, written, song } = imported(bytes, { share: true });
	check("twelve parts are kept", suggestedShared(midi).length === 12, suggestedShared(midi).join(", "));
	check("on three channels", written.channels.length === 3, JSON.stringify(written.channels));
	check("every note is walked", [0, 1, 2].reduce((sum, ch) => sum + played(song, ch).length, 0) === 48);
	check("and it raises nothing", problems(song).length === 0, problems(song).join("; "));

	const nine = midi.parts.slice(0, 9).map((p) => p.id);
	check("sharing lets a ninth part in", fits(midi.parts, nine, clashesOf(midi, STOCK), CHANNEL_LIMIT));
	check("one a channel, eight is the most", midi.suggested.length === CHANNEL_LIMIT);
}

{
	// Ten parts that all play at once still need ten channels, so sharing keeps eight.
	const keys = [48, 52, 55, 59, 60, 62, 64, 67, 71, 72];
	const { midi, written } = imported(smf([keys.flatMap((key) => note(0, 0, key, Q))]), { share: true });
	check("parts that all overlap keep eight", suggestedShared(midi).length === 8 && written.channels.length === 8);
	check(
		"and pack one a channel",
		packChannels(midi.parts, suggestedShared(midi), clashesOf(midi, STOCK)).every((channel) => channel.length === 1),
	);
}
