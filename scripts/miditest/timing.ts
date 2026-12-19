/** `miditest`: time — every division lands on the driver's 48 ticks a quarter, each snap grid rounds as it says, and a tempo change is a `t` at its tick. */

import { tempoFor } from "@amk/import/midi/write-mml";
import { check, section } from "../harness";
import { bend, imported, note, played, problems, smf, tempo } from "./support";

/** Each note's start and the ticks it sounds: two under its length where another follows straight after it. */
const spans = (notes: readonly { tick: number; gateTicks: number }[]): string =>
	notes.map((n) => `${n.tick}+${n.gateTicks}`).join(" ");

section("timing: divisions");

for (const ppq of [96, 480, 960]) {
	const { song } = imported(
		smf([[...note(0, 0, 60, ppq), ...note(ppq, 0, 62, ppq), ...note(3 * ppq, 0, 64, ppq / 2)]], 1, ppq),
	);
	const notes = played(song, 0);
	check(`${ppq} ticks a quarter`, spans(notes) === "0+46 48+48 144+24", spans(notes));
}

{
	// 25 frames of 40 ticks: 1000 ticks a second, so 500 is a quarter at 120 BPM.
	const division = ((256 - 25) << 8) | 40;
	const { song, written } = imported(smf([[...note(0, 0, 60, 500), ...note(500, 0, 62, 500)]], 1, division));
	const notes = played(song, 0);
	check("SMPTE time is played at 120 BPM", spans(notes) === "0+46 48+48" && /\bt48\b/.test(written.text), spans(notes));
	check(
		"and says so",
		written.warnings.some((w) => w.code === "smpte"),
	);
}

section("timing: the snap grid");

for (const [grid, expected] of [
	[1, 5],
	[2, 6],
	[3, 6],
	[4, 4],
	[6, 6],
	[12, 0],
] as const) {
	// Tick 10 at 96 a quarter is 5 driver ticks in.
	const { song } = imported(smf([[...note(10, 0, 60, 86), ...note(96, 0, 62, 96)]]), { grid });
	const first = played(song, 0)[0];
	check(`a grid of ${grid} ticks puts 5 on ${expected}`, first?.tick === expected, `${first?.tick}`);
	check(`and raises nothing at ${grid}`, problems(song).length === 0, problems(song).join("; "));
}

section("timing: tempo");

check("120 BPM is t48", tempoFor(500_000).tempo === 48);
check("150 BPM is t60", tempoFor(400_000).tempo === 60);
check("a tempo past t254 is clamped", tempoFor(60_000_000 / 1000).tempo === 254 && tempoFor(60_000_000 / 1000).clamped);

{
	const { song } = imported(
		smf([
			[tempo(0, 120), tempo(384, 150)],
			[...note(0, 0, 60, 384), ...note(384, 0, 62, 384)],
		]),
	);
	const changes = (song.timeline?.tempoChanges ?? []).map((c) => [c.tick, c.tempo]);
	check(
		"a tempo change is walked at its tick",
		changes.some(([tick]) => tick === 0) && changes.some(([tick]) => tick === 192) && changes.length === 2,
		JSON.stringify(changes),
	);
}

{
	// The change lands inside a note on the first channel, which is tied across it.
	const { song, written } = imported(smf([[tempo(0, 120), tempo(48, 90)], note(0, 0, 60, 192)]));
	const notes = played(song, 0);
	check("a tempo inside a note ties the note across it", notes.length === 1 && notes[0].gateTicks === 96, written.text);
	check(
		"and the tempo is walked there",
		(song.timeline?.tempoChanges ?? []).some((c) => c.tick === 24),
		JSON.stringify(song.timeline?.tempoChanges.map((c) => [c.tick, c.tempo])),
	);
}

{
	const { written } = imported(smf([[tempo(0, 1000)], note(0, 0, 60, 96)]));
	check(
		"a clamped tempo is reported",
		written.warnings.some((w) => w.code === "tempo-clamped" && w.tempo === 254),
	);
}

section("timing: a note sounds until its silence");

{
	// Sixteenths a quarter apart, a dotted eighth with a sixteenth after it, and an eighth run into the next note.
	const events = [
		...note(0, 0, 60, 24),
		...note(96, 0, 62, 24, 40),
		...note(192, 0, 64, 72),
		...note(288, 0, 65, 48),
		...note(336, 0, 67, 24),
	];
	const { song, written } = imported(smf([events]));
	const walked = played(song, 0);
	check("each keys off where the file ends it", spans(walked) === "0+12 48+12 96+36 144+22 168+12", spans(walked));
	const gates = walked.map((n) => (n.state.quantization ?? 0) >> 4).join();
	check("one with as much silence after it is twice as long at half gate", gates === "2,2,7,7,2", gates);
	const velocities = walked.map((n) => (n.state.quantization ?? 0) & 15);
	check("under its own velocity", velocities[1] < velocities[0] && velocities[2] === velocities[0], velocities.join());
	check("one with less takes the key-off's two ticks of it", walked[2]?.ticks === 38, written.text);
	check("and raises nothing", problems(song).length === 0, problems(song).join("; "));
}

{
	// The tempo changes where the note ends, so it has no silence to take.
	const { song } = imported(
		smf([
			[tempo(0, 120), tempo(48, 90)],
			[...note(0, 0, 60, 48), ...note(192, 0, 62, 48)],
		]),
	);
	const changes = (song.timeline?.tempoChanges ?? []).map((c) => c.tick).join();
	check("a note does not run past a tempo change", spans(played(song, 0)) === "0+22 96+24", spans(played(song, 0)));
	check("which is walked at its tick", changes === "0,24", changes);
}

{
	// A bend over the whole of a note as long as one frame: the two ticks more are tied on behind its slide.
	const ramp = Array.from({ length: 9 }, (_, i) => bend(i * 28, 0, Math.min(16383, 8192 + i * 1024)));
	const { song, written } = imported(smf([[...ramp, ...note(0, 0, 60, 252)]]), { grid: 1 });
	const sounds = played(song, 0)[0]?.gateTicks ?? 0;
	check("a slide to the end of a note keeps its frame", written.text.includes("$DD") && problems(song).length === 0);
	check("and the note its end", sounds >= 126 && sounds <= 127, String(sounds));
}

{
	// A kit's hit rings to the next or for a half note, whatever the file holds it for.
	const { song } = imported(smf([[...note(0, 9, 36, 24), ...note(384, 9, 36, 24)]]));
	check("a kit's hit is left as it is", played(song, 0)[0]?.ticks === 96, String(played(song, 0)[0]?.ticks));
}

section("timing: the song's end");

{
	const { song } = imported(smf([[...note(0, 0, 60, 96)], [...note(0, 1, 48, 300)]]));
	check("every channel ends on the bar after the last note", song.timeline?.ticks === 192, `${song.timeline?.ticks}`);
	check("so none ends early", problems(song).length === 0, problems(song).join("; "));
}
