/**
 * Runs the shipped worklet bundle the way the browser will.
 *
 * The audio thread is not a worker thread: an AudioWorkletGlobalScope exposes
 * only ECMAScript, `console`, and the AudioWorklet interfaces. No `fetch`, no
 * `setTimeout`, and no `TextDecoder`, because those are `[Exposed=(Window,Worker)]`
 * and a worklet scope is neither.
 *
 * Node has all of them globally, so `audiotest` cannot catch a worklet reaching
 * for one; the failure only appears in a browser, as a dead play button. This
 * evaluates `packages/spc/assets/player/spc-worklet.js` inside a `vm` context holding
 * nothing but that permitted set, then drives the real processor through real
 * render quanta and listens to what comes out.
 *
 *   npm run worklettest
 */

// First, so every module after it finds $localize and the English.
import "./localize";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";

import { compiler } from "@amk/compiler";
import { loadDriver } from "@amk/spc/driver";
import { buildSpc } from "@amk/spc/export";
import { CAPTURE_FRAMES, type FromWorklet, type ToWorklet } from "@amk/spc/protocol";
import { SPC_SAMPLE_RATE, instantiate } from "@amk/spc/wasm-host";

import { CHIP_WASM, SPC_ASSETS, check, section, stubFetch, summarise } from "./harness";

stubFetch();

const SAMPLE_RATE = 48000; // deliberately not 32000, so resampling is exercised
const QUANTUM = 128;

interface Port {
	onmessage: ((event: { data: ToWorklet }) => void) | null;
	postMessage(message: FromWorklet): void;
	close(): void;
}

interface Processor {
	process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}

/**
 * The port the next processor will pick up. The scope's `AudioWorkletProcessor`
 * reads it at construction, which is how each processor gets its own.
 */
let nextPort: Port | null = null;

/**
 * One context for the whole run, built on first use.
 *
 * A context per processor is the obvious shape, and it crashes: V8 collects a
 * context whose sandbox object has gone out of scope, and the processor built
 * inside it then dies on the next call with "Not a native context" — a fatal
 * error, not an exception, so nothing can catch it. Sharing one context keeps
 * every processor in a realm that lives as long as the test run.
 */
let shared: {
	registered: new (options: unknown) => Processor;
	module: WebAssembly.Module;
	/** Held, not used: dropping it lets V8 collect the context. */
	scope: object;
} | null = null;

/**
 * Everything an AudioWorkletGlobalScope offers, and nothing else. A bare `vm`
 * context starts with only the ECMAScript intrinsics — crucially it has no Node
 * globals — so anything the bundle needs has to be listed here explicitly.
 */
function setupScope(bundle: string, wasm: Uint8Array, sampleRate = SAMPLE_RATE): NonNullable<typeof shared> {
	let registered: (new (options: unknown) => Processor) | null = null;

	const scope = createContext({
		console,
		sampleRate,
		currentTime: 0,
		currentFrame: 0,
		AudioWorkletProcessor: class {
			readonly port = nextPort!;
		},
		registerProcessor: (_name: string, constructor: new (options: unknown) => Processor) => {
			registered = constructor;
		},
		__wasm: wasm,
	});

	runInContext(bundle, scope, { filename: "spc-worklet.js" });
	if (!registered) {
		throw new Error("the bundle registered no processor");
	}

	// Compile inside the context, as the page's posted module would arrive.
	const module = runInContext("new WebAssembly.Module(__wasm)", scope) as WebAssembly.Module;
	return { registered, module, scope };
}

function loadProcessor(bundle: string, wasm: Uint8Array): { processor: Processor; port: Port; sent: FromWorklet[] } {
	const sent: FromWorklet[] = [];
	const port: Port = {
		onmessage: null,
		postMessage: (message) => sent.push(message),
		close: () => {},
	};

	shared ??= setupScope(bundle, wasm);
	nextPort = port;
	const processor = new shared.registered({ processorOptions: { module: shared.module } });

	return { processor, port, sent };
}

/** Pumps `quanta` render blocks and returns the interleaved result. */
function render(processor: Processor, quanta: number): Float32Array {
	const out = new Float32Array(quanta * QUANTUM * 2);
	const left = new Float32Array(QUANTUM);
	const right = new Float32Array(QUANTUM);

	for (let block = 0; block < quanta; block++) {
		left.fill(0);
		right.fill(0);
		processor.process([], [[left, right]]);
		for (let i = 0; i < QUANTUM; i++) {
			out[(block * QUANTUM + i) * 2] = left[i];
			out[(block * QUANTUM + i) * 2 + 1] = right[i];
		}
	}

	return out;
}

function peak(samples: Float32Array): number {
	let max = 0;
	for (const sample of samples) {
		max = Math.max(max, Math.abs(sample));
	}

	return max;
}

function rms(samples: Float32Array): number {
	let sum = 0;
	for (const sample of samples) {
		sum += sample * sample;
	}

	return Math.sqrt(sum / samples.length);
}

// ---------------------------------------------------------------------------

const driver = await loadDriver();

function compileToSpc(source: string): Uint8Array {
	const result = compiler.compile({ source, aramAddress: driver.manifest.localPos });
	if (!result.ok || !result.data) {
		throw new Error("the test song did not compile");
	}

	return buildSpc({
		songData: result.data,
		driver,
		samples: driver.samples,
		tags: result.stats?.tags,
		seconds: result.stats?.tagSeconds,
		echoBufferSize: result.stats?.echoBufferSize,
		date: new Date(2026, 6, 28),
	}).spc;
}

const spc = compileToSpc("#amk 4\n#0 t40 o4 v220 q7F @0 l8 c d e f g4 e4 c4 r4\n");
/** Two parts, for the tests that need something left over after a mute. */
const duet = compileToSpc("#amk 4\n#0 t40 o4 v220 q7F @0 l8 c d e f g4 e4 c4 r4\n#1 o3 v200 q7D @1 l4 [c e g e]4\n");

const bundlePath = join(SPC_ASSETS, "player", "spc-worklet.js");
const bundle = readFileSync(bundlePath, "utf8");
const wasm = new Uint8Array(readFileSync(CHIP_WASM));

section("the bundle survives a worklet scope");
const { processor, port, sent } = loadProcessor(bundle, wasm);
check("it registers a processor and constructs", true);
check(
	"constructing reported no error",
	!sent.some((m) => m.type === "error"),
	sent
		.filter((m) => m.type === "error")
		.map((m) => (m as { message: string }).message)
		.join("; "),
);

section("it reaches for nothing the audio thread lacks");
{
	// A worklet scope has none of these. Catching them here rather than in the
	// browser is the whole point of this file.
	const forbidden = [
		"TextDecoder",
		"TextEncoder",
		"fetch",
		"setTimeout",
		"setInterval",
		"XMLHttpRequest",
		"document",
		"window",
		"Blob",
		"URL",
		"crypto",
		"performance",
	];
	for (const name of forbidden) {
		const defined = runInContext(`typeof ${name} !== "undefined"`, createContext({})) as boolean;
		check(`${name} is absent from the scope`, !defined);
	}
}

section("silence before a song is loaded");
{
	const samples = render(processor, 8);
	check("output is silent while idle", peak(samples) === 0, `peak ${peak(samples)}`);
}

section("a loaded song renders audio through the resampler");
{
	port.onmessage!({
		data: { type: "load", spc, atTicks: 0, introTicks: 0, loopTicks: 0, fadeSeconds: 0, songLoops: true, epoch: 1 },
	});

	render(processor, 200); // let the driver key on
	const samples = render(processor, 400); // ~1.07 s at 48 kHz

	check(
		"no error was reported",
		!sent.some((m) => m.type === "error"),
		JSON.stringify(sent.filter((m) => m.type === "error")),
	);
	check("output is not silent", peak(samples) > 0.01, `peak ${peak(samples).toFixed(4)}`);
	check("output stays inside full scale", peak(samples) <= 1.0, `peak ${peak(samples).toFixed(4)}`);

	const positions = sent.filter((m) => m.type === "position") as { seconds: number }[];
	check("it reports its position", positions.length > 0, `${positions.length} updates`);
	check(
		"position advances in step with the frames rendered",
		Math.abs(positions[positions.length - 1].seconds - (600 * QUANTUM) / SAMPLE_RATE) < 0.15,
		`${positions[positions.length - 1]?.seconds.toFixed(3)}s vs ${((600 * QUANTUM) / SAMPLE_RATE).toFixed(3)}s`,
	);
}

section("pause and resume");
{
	port.onmessage!({ data: { type: "paused", paused: true } });
	const quiet = render(processor, 20);
	check("pausing silences the output", peak(quiet) === 0, `peak ${peak(quiet)}`);

	port.onmessage!({ data: { type: "paused", paused: false } });
	const loud = render(processor, 200);
	check("resuming brings it back", peak(loud) > 0.01, `peak ${peak(loud).toFixed(4)}`);
}

section("seeking lands on the tick it was asked for");
{
	port.onmessage!({ data: { type: "seek", ticks: 0, epoch: 2 } });
	const fromStart = render(processor, 100);

	sent.length = 0;
	port.onmessage!({ data: { type: "seek", ticks: 192, epoch: 3 } });
	const fromLater = render(processor, 100);

	// The claim a seconds-denominated seek could not make. The host can only
	// predict how many seconds of audio a tick is worth, and the driver drops
	// ticks when it is busy, so the prediction runs early the further in it
	// reaches; stopping on the driver's own count lands exactly. `SOURCE_BLOCK`
	// is a millisecond, which is under a tick at any tempo, so the overshoot is
	// smaller than the unit being asked for.
	const landed = (sent.filter((m) => m.type === "position") as { songTicks: number }[])[0];
	check(
		"the first reading back is the tick that was requested",
		landed !== undefined && landed.songTicks >= 192 && landed.songTicks <= 193,
		`landed on ${landed?.songTicks}`,
	);

	// The page discards positions stamped with an earlier epoch, which is what
	// stops a seek being undone by an update that was already on its way.
	const stamped = sent.filter((m) => m.type === "position") as { epoch: number }[];
	check(
		"positions carry the epoch of the seek that produced them",
		stamped.length > 0 && stamped[stamped.length - 1].epoch === 3,
		`epoch ${stamped[stamped.length - 1]?.epoch}`,
	);

	let identical = true;
	for (let i = 0; i < fromStart.length; i++) {
		if (fromStart[i] !== fromLater[i]) {
			identical = false;
			break;
		}
	}

	check("a seek changes what is rendered", !identical);
	check("still audible after seeking", peak(fromLater) > 0.005, `peak ${peak(fromLater).toFixed(4)}`);

	// A target the song never reaches must end rather than spin the audio
	// thread: `MAX_SEEK_SECONDS` is the backstop, and without it this hangs.
	port.onmessage!({ data: { type: "seek", ticks: 10_000_000, epoch: 4 } });
	check("a seek past everything the song has still returns", true);
}

/** A short pass, so a test does not have to render the whole song to see one. */
const LOOP_TICKS = 40;
const load = (over: Partial<Extract<ToWorklet, { type: "load" }>> = {}) => ({
	data: {
		type: "load" as const,
		spc,
		atTicks: 0,
		introTicks: 0,
		loopTicks: LOOP_TICKS,
		fadeSeconds: 0.5,
		songLoops: true,
		epoch: 1,
		...over,
	},
});
type Position = Extract<FromWorklet, { type: "position" }>;
const positions = (messages: FromWorklet[]) => messages.filter((m): m is Position => m.type === "position");

/**
 * Starts a section from a clean slate on the processor already built.
 *
 * A processor per section is tidier and does not survive: each one stands up its
 * own emulator inside the vm context, and half a dozen of those take the
 * process down mid-run. `stop` plus a fresh `load` resets everything a test
 * looks at, so one emulator does for all of them.
 */
function restart(over: Partial<Extract<ToWorklet, { type: "load" }>> = {}, loop = false) {
	port.onmessage!({ data: { type: "stop" } });
	port.onmessage!({ data: { type: "loop", loop } });
	sent.length = 0;
	port.onmessage!(load(over));
	return { processor, sent };
}

section("the end of a song is reported");
{
	const { processor: fresh, sent: freshSent } = restart();

	render(fresh, 700); // past 40 ticks at t40 plus 0.5 s of fade
	check(
		"it reports the song ended",
		freshSent.some((m) => m.type === "ended"),
	);

	const after = render(fresh, 20);
	check("nothing is rendered after the end", peak(after) === 0, `peak ${peak(after)}`);
}

section("the playhead is counted off the driver, not predicted");
{
	const { processor: fresh, sent: freshSent } = restart({ loopTicks: 0 }); // no end, so it runs freely
	render(fresh, 900);

	const seen = positions(freshSent);
	check("ticks are reported", seen.length > 0 && seen.at(-1)!.ticks > 0, `${seen.at(-1)?.ticks} ticks`);
	check(
		"and they only ever go forwards",
		seen.every((m, i) => i === 0 || m.ticks >= seen[i - 1].ticks),
	);

	// The song is t40, so the driver ticks at roughly 40 * 500/256 = 78 Hz.
	const last = seen.at(-1)!;
	const rate = last.ticks / last.seconds;
	check("at about the rate the driver runs at", rate > 60 && rate < 95, `${rate.toFixed(2)} ticks/s`);

	// The whole point: this comes from the emulator, not from arithmetic. The
	// song is t40 and the register reads 41, because the driver stores the `t`
	// value plus one — which is exactly why reading it beats computing it.
	check("the driver state comes with it", last.driver.tempo === 41, `tempo ${last.driver.tempo}`);

	// And the first report already does. The driver boots with `#$36` in `$51` and
	// takes ~40ms to reach the song's `t`, so posting on the very first block would
	// report t53 for a song that is t40 from beginning to end.
	check(
		"from the first report, not just once it settles",
		seen[0].driver.tempo === 41,
		`tempo ${seen[0].driver.tempo} at ${(seen[0].seconds * 1000).toFixed(1)}ms`,
	);
	check(
		"including where voice 0 is reading from",
		last.driver.trackPointers[0] > 0,
		`0x${last.driver.trackPointers[0].toString(16)}`,
	);
}

section("and off whichever voice the song plays");
{
	// The same music on `#1` alone. The count starts once a voice is latched off
	// the driver's track pointers — through the moments it holds `$30` pointing
	// into the zero page for its hot-patch reset (`main.asm:2104-2105`). Latching
	// there takes voice 0 and starts the count before the song does. `tickVoice`
	// reads the pointer as the driver does.
	const lone = compileToSpc("#amk 4\n#1 t40 o4 v220 q7F @0 l8 c d e f g4 e4 c4 r4\n");
	const { processor: fresh, sent: freshSent } = restart({ spc: lone, loopTicks: 0 });
	render(fresh, 900);

	const seen = positions(freshSent);
	const last = seen.at(-1);
	check("ticks are still reported", last !== undefined && last.ticks > 0, `${last?.ticks} ticks`);
	const rate = last === undefined ? 0 : last.ticks / last.seconds;
	check("at the rate the driver runs at", rate > 60 && rate < 95, `${rate.toFixed(2)} ticks/s`);
	check("with voice 0 idle", last?.driver.trackPointers[0] === 0, `0x${last?.driver.trackPointers[0].toString(16)}`);

	// And a seek into it lands, rather than emulating until the stall guard gives up.
	freshSent.length = 0;
	port.onmessage!({ data: { type: "seek", ticks: 96, epoch: 9 } });
	render(fresh, 20);
	const landed = positions(freshSent)[0];
	check(
		"and a seek lands on the tick asked for",
		landed !== undefined && landed.songTicks >= 96 && landed.songTicks <= 97,
		`landed on ${landed?.songTicks}`,
	);
}

section("looping leaves the song running for the emulator to repeat");
{
	const { processor: fresh, sent: freshSent } = restart({}, true);

	render(fresh, 200); // let the driver key on
	const late = render(fresh, 900); // well past one pass plus the fade

	check("it never ends", !freshSent.some((m) => m.type === "ended"));
	check("and it is still at full volume", peak(late) > 0.01, `peak ${peak(late).toFixed(4)}`);

	const last = positions(freshSent).at(-1)!;
	check("the tick count runs past one pass", last.ticks > LOOP_TICKS, `${last.ticks} ticks`);
	check("the playhead wraps inside it", last.songTicks < LOOP_TICKS, `${last.songTicks} ticks`);
	// Integer arithmetic on a counted quantity: there is nothing here to drift.
	check(
		"exactly, however many passes have gone by",
		positions(freshSent).every((m) => m.songTicks === m.ticks % LOOP_TICKS),
	);
}

section("and a song of one-tick notes stays in phase with it");
{
	// The fold is `ticks % loopTicks` against the compiler's count, so a counter
	// that runs slow does not wobble — it walks away, further every pass. A note
	// one tick long is what makes it run slow if the count comes off `$70+2n`:
	// the counter is decremented to zero and reloaded from the duration byte in
	// the same pass (`main.asm:2337, 2440-2441`), so the 1 that arrives is the 1
	// that was already there. Four of the twelve-tick groups below end in one,
	// and the tempo accumulator does not care.
	const TIED_TICKS = 48;
	const tied = compileToSpc("#amk 4\n#0 t40 v220 q7F @10 o4 f+=11 h0 ^=1 f+=11 h0 ^=1 f+=11 h0 ^=1 f+=11 h0 ^=1\n");
	const { processor: fresh, sent: freshSent } = restart({ spc: tied, loopTicks: TIED_TICKS }, true);
	render(fresh, 1400); // some five passes at t40, where a pass is 48 ticks

	const seen = positions(freshSent);
	const first = seen.find((m) => m.ticks > 0);
	const last = seen.at(-1);
	check("it is several passes in", last !== undefined && last.ticks > TIED_TICKS * 4, `${last?.ticks} ticks`);

	// Measured between two reports rather than from the load, so the driver's
	// boot is not charged to the rate. t40 is a driver tempo of 41, and
	// 500 x 41 / 256 is what one of its seconds holds.
	const rate =
		first === undefined || last === undefined ? 0 : (last.ticks - first.ticks) / (last.seconds - first.seconds);
	check("at the rate its tempo asks for", Math.abs(rate / ((500 * 41) / 256) - 1) < 0.01, `${rate.toFixed(2)} ticks/s`);
	check(
		"so the playhead is still where the music is",
		seen.every((m) => m.songTicks === m.ticks % TIED_TICKS),
	);
}

section("unticking loop finishes the pass rather than cutting out");
{
	const { processor: fresh, sent: freshSent } = restart({}, true);

	render(fresh, 900); // a couple of passes deep
	const before = positions(freshSent).at(-1)!.ticks;
	check("it is mid-pass when loop is unticked", before % LOOP_TICKS !== 0, `${before} ticks`);
	port.onmessage!({ data: { type: "loop", loop: false } });

	const rest = render(fresh, 60);
	check("it does not stop on the spot", !freshSent.some((m) => m.type === "ended"));
	check("and keeps playing to the loop point", peak(rest) > 0.01, `peak ${peak(rest).toFixed(4)}`);

	render(fresh, 900); // out past the next loop point and the fade
	check(
		"then it ends",
		freshSent.some((m) => m.type === "ended"),
	);
}

section("a song with no loop point is restarted by hand");
{
	const { processor: fresh, sent: freshSent } = restart({ songLoops: false }, true);

	render(fresh, 900); // past one pass, so it has been round at least once
	check("it never ends", !freshSent.some((m) => m.type === "ended"));

	const last = positions(freshSent).at(-1)!;
	check("and the count itself restarts", last.ticks < LOOP_TICKS, `${last.ticks} ticks`);
}

section("muting a channel without breaking stride");
{
	// Two channels, so muting one leaves something to hear. The claim under test
	// is that the mask reaches the driver through the port and the song carries
	// on regardless — no reload, no gap, no interruption to the tick stream.
	const { processor: fresh, sent: freshSent } = restart({ spc: duet, loopTicks: 0 }, false);

	render(fresh, 200); // let both channels key on
	const both = render(fresh, 300);

	port.onmessage!({ data: { type: "mute", mask: 0b10 } });
	const one = render(fresh, 300);

	port.onmessage!({ data: { type: "mute", mask: 0b11 } });
	render(fresh, 1); // the block rendered before the mask arrived plays out first
	const none = render(fresh, 300);

	port.onmessage!({ data: { type: "mute", mask: 0 } });
	const back = render(fresh, 300);

	check(
		"muting one channel lowers the level",
		rms(one) < rms(both),
		`${rms(one).toFixed(5)} vs ${rms(both).toFixed(5)}`,
	);
	check("muting both silences it", peak(none) < 0.005, `peak ${peak(none).toFixed(4)}`);
	check("unmuting brings the song back", peak(back) > 0.01, `peak ${peak(back).toFixed(4)}`);
	check(
		"no error was reported",
		!freshSent.some((m) => m.type === "error"),
		JSON.stringify(freshSent.filter((m) => m.type === "error")),
	);

	// The point of muting this way: the playhead never notices.
	const ticks = positions(freshSent).map((p) => p.ticks);
	check(
		"the tick count never goes backwards",
		ticks.every((t, i) => i === 0 || t >= ticks[i - 1]),
		ticks.join(", "),
	);
	check(
		"and it kept advancing throughout",
		ticks.length > 1 && ticks.at(-1)! > ticks[0],
		`${ticks[0]} -> ${ticks.at(-1)}`,
	);
}

section("a seek from a kept place is the seek from the top");
{
	/** Some twenty seconds with an echo, long enough for the audio thread to keep several places. */
	const long = compileToSpc(
		"#amk 4\n$EF $FF $40 $40 $F1 $05 $50 $00\n#0 t30 o4 v220 q7F @0 l8 [c d e f g4 e4]6\n#1 o3 v200 q7D @1 l4 [c e g e]6\n",
	);
	const heard = (from: Processor) => render(from, 300);
	const same = (a: Float32Array, b: Float32Array) => a.every((value, n) => value === b[n]);
	let epoch = 40;
	const seekTo = (ticks: number) => port.onmessage!({ data: { type: "seek", ticks, epoch: ++epoch } });
	const mute = (mask: number) => port.onmessage!({ data: { type: "mute", mask } });

	/** What a processor that has only just been given the song plays from `ticks`. */
	const fresh = (ticks: number, mask = 0) => {
		mute(mask);
		const samples = heard(restart({ spc: long, loopTicks: 0, atTicks: ticks }).processor);
		mute(0);
		return samples;
	};

	const targets = [0, 1, 200, 555, 900];
	const expected = targets.map((ticks) => fresh(ticks));
	const expectedMuted = fresh(555, 0b10);

	const played = restart({ spc: long, loopTicks: 0 });
	render(played.processor, 6500);
	for (const [n, ticks] of targets.entries()) {
		seekTo(ticks);
		check(
			`tick ${ticks}: the same samples after the song has played past it`,
			same(heard(played.processor), expected[n]),
		);
	}

	seekTo(900);
	seekTo(200);
	check("and after a seek ahead and back", same(heard(played.processor), expected[2]));
	mute(0b10);
	seekTo(555);
	check(
		"a mute forgets them, since the muted voice is in their echo",
		same(heard(played.processor), expectedMuted) && !same(expectedMuted, expected[3]),
	);
	seekTo(200);
	seekTo(555);
	check("and the ones kept under it hold", same(heard(played.processor), expectedMuted));
	mute(0);
	seekTo(555);
	check("as does taking it off again", same(heard(played.processor), expected[3]));
}

section("a voice capture is posted on request and changes nothing heard");
{
	type Voices = Extract<FromWorklet, { type: "voices" }>;
	const voices = (messages: FromWorklet[]) => messages.filter((m): m is Voices => m.type === "voices");

	const plain = restart({ spc: duet, loopTicks: 0 });
	const without = render(plain.processor, 600);
	const plainTicks = positions(plain.sent).map((p) => p.ticks);
	check("nothing is captured unasked", voices(plain.sent).length === 0);

	port.onmessage!({ data: { type: "capture", on: true } });
	const captured = restart({ spc: duet, loopTicks: 0 });
	const withCapture = render(captured.processor, 600);
	const capturedTicks = positions(captured.sent).map((p) => p.ticks);
	const posted = voices(captured.sent);

	check(
		"the output is the same sample for sample",
		without.every((value, n) => value === withCapture[n]),
	);
	check(
		"and so is the tick stream",
		plainTicks.length === capturedTicks.length && plainTicks.every((t, n) => t === capturedTicks[n]),
		`${plainTicks.join(",")} vs ${capturedTicks.join(",")}`,
	);
	// 600 quanta at 48 kHz is 1.6 s, at forty a second.
	check("captures arrive about forty times a second", posted.length >= 55 && posted.length <= 70, `${posted.length}`);

	const last = posted.at(-1)!;
	check(
		"each carries a full window per voice",
		last.heard.length === CAPTURE_FRAMES * 8 && last.mix.length === CAPTURE_FRAMES * 2,
		`${last.heard.length} / ${last.mix.length}`,
	);
	const moved = (voice: number) => last.heard.some((value, n) => n % 8 === voice && value !== last.heard[voice]);
	check("the two voices the song plays move", moved(0) && moved(1));
	check(
		"the six it does not stay still",
		[2, 3, 4, 5, 6, 7].every((voice) => !moved(voice)),
	);

	const beforeSeek = voices(captured.sent).length;
	port.onmessage!({ data: { type: "seek", ticks: 0, epoch: 20 } });
	render(captured.processor, 40);
	const afterSeek = voices(captured.sent).slice(beforeSeek);
	check(
		"captures go on arriving after a seek backwards",
		afterSeek.length >= 3 && afterSeek.every((capture) => capture.epoch === 20),
		`${afterSeek.length}`,
	);

	port.onmessage!({ data: { type: "mute", mask: 0b10 } });
	render(captured.processor, 40);
	const muted = voices(captured.sent).at(-1)!;
	const loudest = (voice: number) =>
		muted.heard.reduce((most, value, n) => (n % 8 === voice ? Math.max(most, Math.abs(value)) : most), 0);
	check(
		"a muted voice is captured as silence, the other as it sounds",
		loudest(1) === 0 && loudest(0) > 0,
		`${loudest(0)}, ${loudest(1)}`,
	);

	port.onmessage!({ data: { type: "capture", on: false } });
	port.onmessage!({ data: { type: "mute", mask: 0 } });
	const before = voices(captured.sent).length;
	render(captured.processor, 100);
	check("switching it off stops the posts", voices(captured.sent).length === before);
}

section("at the chip's own rate, which the page asks for, nothing is resampled");
{
	const own = setupScope(bundle, wasm, SPC_SAMPLE_RATE);
	const ownPort: Port = { onmessage: null, postMessage: () => {}, close: () => {} };
	nextPort = ownPort;
	const ownProcessor = new own.registered({ processorOptions: { module: own.module } });
	ownPort.onmessage!(load({ spc: duet, loopTicks: 0 }));
	const out = render(ownProcessor, 500);

	const core = instantiate(new WebAssembly.Module(wasm.slice()));
	core.loadSpc(duet);
	const chip = core.render(500 * QUANTUM);
	const off = out.findIndex((value, n) => value !== Math.fround(chip[n] / 32768));
	check("what goes out is the chip's own samples", off < 0 && peak(out) > 0.02, `first differs at ${off}`);
}

summarise();
