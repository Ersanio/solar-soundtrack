/** `spcimporttest`: two traces held to each other note by note — an SPC against itself, and against a copy with one note changed in pitch, volume, sample or time, or taken away or added, each reported at its tick. */

import type { DspTrace, TraceComparison, TraceDifferenceKind } from "@amk/core/dsp-trace";
import { compareTraces } from "@amk/spc/dsp-compare";
import { traceSpc } from "@amk/spc/dsp-trace";
import { check, section } from "../harness";
import { build, core } from "./support";

const SECONDS = 32000 * 5;
const BASS = "#1 @1 o3 v200 c2 g2 c2 g2\n";
/** `#0`'s fifth note, `g4`, is the one changed: it is struck at tick 192. One pass, which does not loop. */
const song = (fifth: string): string => `#amk 4\n?\n#0 t60 @0 o4 v200 c4 d4 e4 f4 ${fifth} a4 b4 > c4\n${BASS}`;

const original = traceSpc(core, build(song("g4")).spc, { maxFrames: SECONDS });
const IDENTITY = [0, 1, -1, -1, -1, -1, -1, -1];

function against(fifth: string, voiceMap = IDENTITY): TraceComparison {
	const imported = traceSpc(core, build(song(fifth)).spc, { maxFrames: SECONDS, ticks: true });
	return compareTraces(original, imported, { voiceMap });
}

section("compare: an SPC against itself");
{
	const same = against("g4");
	check("score 1", same.score === 1, `${same.score}`);
	check("no differences", same.differences.length === 0 && same.differenceCount === 0);
	check(
		"every note matched",
		same.matched === same.original && same.original === original.notes.length && same.imported === same.original,
		`${same.matched} of ${same.original}, ${original.notes.length} traced`,
	);
}

/** The one difference a change makes: its kinds include `kind`, on `#0`, at `tick`. */
function one(name: string, fifth: string, kind: TraceDifferenceKind, tick: number): TraceComparison {
	const comparison = against(fifth);
	const [difference] = comparison.differences;
	check(
		`${name}: one difference, ${kind}, at tick ${tick}`,
		comparison.differenceCount === 1 && difference.kinds.includes(kind) && difference.tick === tick,
		JSON.stringify(comparison.differences),
	);
	check(
		`${name}: the score counts it against the rest`,
		Math.abs(
			comparison.score -
				(kind === "extra"
					? comparison.original / (comparison.original + 1)
					: (comparison.original - 1) / comparison.original),
		) < 1e-9,
		`${comparison.score} of ${comparison.original}`,
	);
	return comparison;
}

section("compare: one note changed");
{
	const pitch = one("a semitone up", "g+4", "pitch", 192).differences[0];
	check("a semitone is about 100 cents", Math.abs(pitch.cents - 100) <= 5, `${pitch.cents}`);
	check("and is no pitch that moves", !pitch.pitchMoves);
	check("only the pitch", pitch.kinds.length === 1 && pitch.voice === 0 && pitch.channel === 0);

	const fine = against("$EE $08 g4 $EE $00");
	check("a few cents is within tolerance", fine.differenceCount === 0, JSON.stringify(fine.differences));

	const slurred = one("a step inside it left out", "g=24 ^=24 $DD $00 $02 $AD", "pitch", 192).differences[0];
	check(
		"though it is struck on the same pitch",
		Math.abs(slurred.cents) <= 5 && slurred.pitchMoves,
		`${slurred.cents}`,
	);

	const volume = one("quieter", "v100 g4 v200", "volume", 192).differences[0];
	check(
		"by more than 3 dB on both sides, as it is set",
		volume.left < -3 && volume.right < -3 && volume.volumeOf === "set",
		JSON.stringify(volume),
	);

	const panned = one("on another side", "y18 g4 y10", "volume", 192).differences[0];
	check("up on one side and down on the other", panned.left * panned.right < 0, `${panned.left} ${panned.right}`);

	const slow = one("on a slow attack", "$ED $02 $E0 g4 @0", "volume", 192).differences[0];
	check("quieter by its envelope", slow.left < -3 && slow.volumeOf === "envelope", JSON.stringify(slow));

	one("another sample", "@3 g4 @0", "sample", 192);

	const inside = one("quieter part of the way through", "g8 v80 ^8 v200", "volume", 192).differences[0];
	check(
		"though it is struck as loud",
		Math.abs(inside.left) < 1 && inside.volumeOf === "moves",
		JSON.stringify(inside),
	);

	one("cut off by its envelope", "g=12 $ED $80 $B4 ^=36 @0", "volume", 192);
	one("sent to the echo", "$EF $01 $40 $40 $F1 $02 $40 $01 g4 $F0", "echo", 192);

	// Further off than four ticks, a note is taken for another one: missing here and extra there.
	const late = one("two ticks late", "r=2 g=46", "time", 194).differences[0];
	check(
		"by two ticks, in milliseconds too",
		late.ticks === 2 && late.milliseconds > 14 && late.milliseconds < 20,
		`${late.ticks}, ${late.milliseconds}`,
	);
	check(
		"and the frame it is struck on in the original",
		original.notes.some(({ voice, frame }) => voice === 0 && frame === late.frame),
	);

	const missing = one("taken away", "r4", "missing", 192).differences[0];
	check("a missing note is the original's voice, no channel", missing.voice === 0 && missing.channel === -1);

	const extra = one("one added", "g8 g8", "extra", 216).differences[0];
	check("an extra note is the import's channel, no voice", extra.voice === -1 && extra.channel === 0);
}

section("compare: how an echo differs");
{
	const traced = (echo: string): DspTrace =>
		traceSpc(core, build(song("g4").replace("t60", `t60 ${echo}`)).spc, { maxFrames: SECONDS, ticks: true });
	const [dry, wet, loud, fed] = [
		"",
		"$EF $01 $20 $20 $F1 $02 $40 $01",
		"$EF $01 $50 $50 $F1 $02 $40 $01",
		"$EF $01 $20 $20 $F1 $02 $10 $01",
	].map(traced);

	const cause = (a: DspTrace, b: DspTrace): string => {
		const { differences } = compareTraces(a, b, { voiceMap: IDENTITY });
		return `${[...new Set(differences.map(({ echoOf }) => echoOf))].join()} ${Math.sign(differences[0]?.echoLevel ?? 0)}`;
	};

	check("left out of the import", cause(wet, dry) === "dry 0", cause(wet, dry));
	check("in the import alone", cause(dry, wet) === "wet 0", cause(dry, wet));
	check("louder", cause(wet, loud) === "level 1", cause(wet, loud));
	check("quieter", cause(loud, wet) === "level -1", cause(loud, wet));
	check("fed back less", cause(wet, fed) === "setup 0", cause(wet, fed));
}

section("compare: a quick run played early");
{
	const run = (late: string, last: number): DspTrace =>
		traceSpc(core, build(song(`${late} c=4 d=4 e=4 f=${last}`)).spc, { maxFrames: SECONDS, ticks: true });
	const { differences } = compareTraces(run("r=3", 33), run("", 36), { voiceMap: IDENTITY });
	check(
		"each note is held to the one of its pitch, not the one nearest",
		differences.length > 0 && differences.every(({ kinds }) => kinds.join() === "time"),
		differences.map(({ tick, kinds }) => `${tick} ${kinds.join("+")}`).join(", "),
	);
}

section("compare: a song louder as a whole");
{
	const half = traceSpc(core, build(song("g4").replace("@0", "$F6 $0C $3F $F6 $1C $3F @0")).spc, {
		maxFrames: SECONDS,
		ticks: true,
	});
	const comparison = compareTraces(original, half, { voiceMap: IDENTITY });
	check("half the master volume is 6 dB quieter", Math.abs(comparison.louder + 6) < 0.3, `${comparison.louder}`);
	check(
		"and no note's volume differs for it",
		comparison.differenceCount === 0,
		JSON.stringify(comparison.differences),
	);
}

section("compare: voices left out");
{
	const comparison = against("g4", [0, -1, -1, -1, -1, -1, -1, -1]);
	const ofVoice0 = original.notes.filter((n) => n.voice === 0).length;
	check(
		"a voice mapped to -1 is not compared",
		comparison.original === ofVoice0 && comparison.score === 1,
		`${comparison.original} vs ${ofVoice0}`,
	);
	const swapped = against("g4", [1, 0, -1, -1, -1, -1, -1, -1]);
	check("a voice held to the wrong channel differs", swapped.score < 0.5, `${swapped.score}`);
}

section("compare: a song that goes round");
{
	/** `#0`'s and `#1`'s notes up to `g4`, the pass the import is written from. */
	const passEnd = original.notes.filter((note) => note.voice === 0)[4].frame - 400;
	const held = (fifth: string, end?: number | null): TraceComparison =>
		compareTraces(original, traceSpc(core, build(song(fifth)).spc, { maxFrames: SECONDS, ticks: true }), {
			voiceMap: IDENTITY,
			passEnd: end,
		});
	for (const [name, fifth] of [
		["late", "r=2 g=46"],
		["louder", "v100 g4 v200"],
		["missing", "r4"],
		["added to", "g8 g8"],
	]) {
		const pass = held(fifth, passEnd);
		check(
			`a later pass ${name} is not held against the one written`,
			pass.score === 1 && pass.differenceCount === 0 && pass.original < original.notes.length,
			`${pass.score}, ${pass.differenceCount} differences in ${pass.original}`,
		);
		check(
			"and counts over every pass, as it does with no pass to end",
			pass.everyPass < 1 && pass.everyPass === held(fifth).score,
			`${pass.everyPass}`,
		);
	}

	const inside = held("g4 r1", original.notes.filter((note) => note.voice === 0)[5].frame + 400);
	check("a note missing inside it is", inside.score < 1 && inside.differences[0].kinds[0] === "missing");

	const short = compareTraces(
		original,
		traceSpc(core, build("#amk 4\n#0 t60 @0 o4 v200 / c4 d4 e4 f4\n#1 @1 o3 v200 c2 g2\n").spc, {
			maxFrames: SECONDS,
			ticks: true,
		}),
		{ voiceMap: IDENTITY, passEnd },
	);
	check(
		"a loop found too short plays its pass right and shows over every pass",
		short.score === 1 && short.everyPass < 0.8,
		`${short.score}, ${short.everyPass}`,
	);

	const whole = held("r=2 g=46", null);
	check("a song that does not is held to all of it", whole.score < 1 && whole.score === whole.everyPass);
}
