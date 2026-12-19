/** `miditest`: a busy, seeded song — chords, bends, controller sweeps, a kit, tempo changes and a loop — imported at every grid without raising a problem. */

import type { DrumSound } from "@amk/import/midi";
import { check, section } from "../harness";
import { GM_BANK, allAt, onBank } from "./bank-options";
import { type Ev, bend, cc, imported, marker, note, problems, program, smf, tempo } from "./support";

/** A small seeded generator, so the song is the same on every run. */
function random(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state / 2 ** 32;
	};
}

/** With `changes`, every channel also switches program as it goes; the rest of the song is the same. */
function busySong(seed: number, ppq: number, changes = false): Uint8Array {
	const next = random(seed);
	const switches = random(seed + 100);
	const pick = (n: number): number => Math.floor(next() * n);
	const bars = 8;
	const bar = ppq * 4;
	const conductor: Ev[] = [
		tempo(0, 90 + pick(100)),
		tempo(bar * 3 + pick(ppq), 70 + pick(160)),
		marker(bar * 2, "loopStart"),
	];
	const tracks: Ev[][] = [conductor];
	for (let channel = 0; channel < 5; channel++) {
		const events: Ev[] = [
			program(0, channel, pick(128)),
			cc(0, channel, 7, 40 + pick(88)),
			cc(0, channel, 10, pick(128)),
		];
		if (pick(2)) {
			events.push(cc(0, channel, 91, 30 + pick(90)));
		}

		let tick = pick(ppq);
		// Some parts sit out whole bars, so some can share a channel.
		const restsIn = new Set(Array.from({ length: bars }, (_, i) => i).filter(() => pick(3) === 0));
		while (tick < bars * bar) {
			const length = Math.max(1, Math.round(ppq * [0.25, 0.5, 1, 1.5, 2, 4][pick(6)] + (pick(9) - 4)));
			const voices = 1 + (pick(4) === 0 ? pick(3) : 0);
			const root = 36 + pick(48);
			if (restsIn.has(Math.floor(tick / bar))) {
				tick += bar - (tick % bar);
				continue;
			}

			if (changes && switches() < 0.4) {
				events.push(program(tick, channel, [4, 33, 56, 80, 115][Math.floor(switches() * 5)]));
			}

			for (let v = 0; v < voices; v++) {
				events.push(...note(tick, channel, root + v * 4, length, 20 + pick(108)));
			}

			if (pick(4) === 0) {
				// A bend within the note: up, and sometimes back.
				for (let i = 0; i <= 8; i++) {
					events.push(bend(tick + Math.floor((i * length) / 16), channel, Math.min(16383, 8192 + i * pick(1024))));
				}

				events.push(bend(tick + length, channel, 8192));
			}

			if (pick(5) === 0) {
				events.push(cc(tick, channel, 1, pick(128)));
			}

			if (pick(5) === 0) {
				for (let i = 0; i < 6; i++) {
					events.push(cc(tick + Math.floor((i * length) / 6), channel, 11, 127 - i * 15));
				}
			}

			tick += pick(3) === 0 ? length + pick(ppq) : length;
		}

		tracks.push(events);
	}

	const kit: Ev[] = [];
	for (let tick = 0; tick < bars * bar; tick += ppq / 2) {
		kit.push(...note(tick, 9, [36, 38, 42, 46, 49, 45, 54, 75][pick(8)], ppq / 8 + pick(ppq / 4), 40 + pick(88)));
		if (pick(3) === 0) {
			kit.push(...note(tick, 9, 42, ppq / 8));
		}
	}

	tracks.push(kit);
	return smf(tracks, 1, ppq);
}

/** The kit's keys on another stock drum, on pitched instruments in and out of their range, and one left stock. */
const DRUM_MAP: ReadonlyMap<number, DrumSound> = new Map([
	[36, { instrument: 26 }],
	[38, { instrument: 10, key: 60 }],
	[42, { instrument: 2, key: 24 }],
	[45, { instrument: 8, key: 93 }],
	[49, { instrument: 12, key: 55 }],
	[54, { instrument: 0 }],
]);

section("stress: busy songs at every grid");

for (const seed of [1, 2, 3, 4, 5, 6]) {
	const ppq = [96, 120, 480, 192, 384, 960][seed - 1];
	const bytes = busySong(seed, ppq);
	const shared = imported(bytes, { share: true }).written.channels;
	check(
		`seed ${seed}: sharing puts more parts than channels`,
		shared.flat().length > shared.length,
		JSON.stringify(shared),
	);
	for (const grid of [1, 2, 3, 4, 6, 12]) {
		for (const [loop, share] of [
			["markers", false],
			["song", false],
			["markers", true],
		] as const) {
			const { song } = imported(bytes, { grid, loop, share, drums: share ? DRUM_MAP : new Map() });
			check(
				`seed ${seed} at ${ppq} a quarter, a grid of ${grid}, looping ${loop}${share ? ", shared, on a drum map" : ""}: no problems`,
				song.result.ok && problems(song).length === 0,
				problems(song).slice(0, 4).join("; "),
			);
		}
	}

	// Programs changing inside the parts, every other sound on an instrument of the porter's.
	const switching = busySong(seed, ppq, true);
	const { parts } = imported(switching).midi;
	check(
		`seed ${seed}: program changes give a part several sounds`,
		parts.some((part) => part.sounds.length > 2),
	);
	const chosen = new Map(
		parts.flatMap((part) => part.sounds.filter((_, i) => i % 2 === 0).map((s, i) => [s.id, [6, 21, 2, 8][i % 4]])),
	);
	for (const [grid, share, bank] of [
		[1, false, null],
		[3, true, null],
		[4, false, onBank(GM_BANK, { factors: allAt(GM_BANK, 0.3) })],
	] as const) {
		const { song } = imported(switching, { grid, share, bank, instruments: chosen });
		check(
			`seed ${seed} switching programs, a grid of ${grid}${bank ? ", on a bank" : ""}: no problems`,
			song.result.ok && problems(song).length === 0,
			problems(song).slice(0, 4).join("; "),
		);
	}

	// On a bank, at one sample an instrument and at every one, and shrunk as a full song's are.
	for (const [ranges, factor, grid] of [
		[1, 1, 3],
		[2, 0.37, 1],
		[Infinity, 0.6, 4],
	] as const) {
		const share = grid === 4;
		const { song, written } = imported(bytes, {
			grid,
			share,
			bank: onBank(GM_BANK, { ranges, factors: allAt(GM_BANK, factor) }),
		});
		check(
			`seed ${seed} on a bank, ${ranges} a sound at ${factor}, a grid of ${grid}: no problems`,
			song.result.ok && problems(song).length === 0,
			problems(song).slice(0, 4).join("; "),
		);
		check(`seed ${seed}: and it plays the bank's samples`, written.samples.length >= 3);
	}
}
