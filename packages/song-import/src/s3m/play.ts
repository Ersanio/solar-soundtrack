/**
 * An S3M played tick by tick, the way Scream Tracker 3 plays it: what each channel sounds on every tick,
 * and where the song loops.
 *
 * A row is opened on its first tick: every channel's note is read (`readNote`), then every channel's
 * command acts (`open`) and leaves its motion, what it goes on doing on the later ticks. SEx opens the
 * commands again for each repeat, but not the notes. A command written with no info plays the last info
 * the channel had, whichever command that was for; H and U remember their own, as does G for L.
 *
 * Pitches are ST3's periods, which run opposite to frequency at 14317056 a second, and slide as
 * periods. A vibrato, a tremolo and an arpeggio are recorded as the rate and the swing they run at,
 * since the driver makes its own.
 */

import { PatternLoop, approach, clamp, periodSwing, retriggered } from "../tracker/effects";
import type { Ignored, TrackerPlay } from "../tracker/model";
import { type Onward, type Performance, type Place, SongClock, perform } from "../tracker/perform";
import { STILL, type Swing, Voice } from "../tracker/voice";
import type { S3mCell, S3mFile, S3mSample } from "./file";

/** ST3's clock: a period of P plays `ST3_HZ / P` frames a second. */
export const ST3_HZ = 14_317_056;

const ROWS = 64;
const LOUDEST = 63;
const LONGEST_PERIOD = 32767;
/** The rate a sample plays C-4 at untuned. */
const MIDDLE_RATE = 8363;

/** The lowest octave's periods, C to B, sixteen times the ones `TECH.DOC` lists. */
const NOTE_PERIODS = [1712, 1616, 1524, 1440, 1356, 1280, 1208, 1140, 1076, 1016, 960, 907].map((p) => p * 16);
/** What a damaged note plays: ST3 reads on past its table for a semitone of 12 to 15, */
const PAST_B = [13696, 0x0100, 0x0802, 0x0a09];
/** and past its octaves for how often to halve one of 8 to 15. */
const PAST_OCTAVE_7 = [0, 5, 11, 17, 27, 0, 10, 15];
/** S2x's rates for C-4. */
const FINETUNES = [8363, 8413, 8463, 8529, 8581, 8651, 8723, 8757, 7895, 7941, 7985, 8046, 8107, 8169, 8232, 8280];

/** The period a note byte, octave over semitone, plays at under a C-4 rate. */
export function notePeriod(note: number, c2spd: number): number {
	const [octave, semitone] = [note >> 4, note & 15];
	const lowest = NOTE_PERIODS[semitone] ?? PAST_B[semitone - 12];
	const base = lowest >> (octave < 8 ? octave : PAST_OCTAVE_7[octave - 8]);
	return Math.min(LONGEST_PERIOD, Math.floor((base * MIDDLE_RATE) / c2spd));
}

interface Channel {
	voice: Voice;
	/** The instrument the pattern last named, and the one struck. */
	named: number;
	playing: number;
	c2spd: number;
	period: number;
	/** Where G heads, or `null` after a cut. */
	glideTo: number | null;
	volume: number;
	/** The volume a tremor comes back to. */
	setVolume: number;
	pan: number;
	info: number;
	vibratoInfo: number;
	glideInfo: number;
	offset: number;
	ticksSinceStrike: number;
	tremor: { on: boolean; left: number };
	/** The row SDx holds back, and the ticks until it is read. */
	held: { cell: S3mCell; ticks: number } | null;
	motion: (() => void) | null;
}

/** What a row asks of the song once it has played. */
interface Row {
	place: Place;
	jump: Place | null;
	back: number | null;
	repeats: number;
}

class S3mPerformance implements Performance {
	readonly clock: SongClock;
	readonly ignored: Ignored = { offsets: 0, unsupported: 0 };
	readonly home: number | null;
	private readonly channels: Channel[];
	private readonly loop = new PatternLoop();
	private globalVolume: number;

	constructor(
		private readonly s3m: S3mFile,
		start: number,
	) {
		this.clock = new SongClock(s3m.speed, s3m.tempo);
		this.globalVolume = s3m.globalVolume;
		// Back to its own start, so a song after a `---` stays itself.
		this.home = this.settle(start);
		this.channels = s3m.pans.map((pan) => ({
			voice: new Voice(),
			named: 0,
			playing: 0,
			c2spd: MIDDLE_RATE,
			period: 0,
			glideTo: 0,
			volume: 0,
			setVolume: 0,
			pan,
			info: 0,
			vibratoInfo: 0,
			glideInfo: 0,
			offset: 0,
			ticksSinceStrike: 0,
			tremor: { on: false, left: 0 },
			held: null,
			motion: null,
		}));
	}

	get voices(): Voice[] {
		return this.channels.map((ch) => ch.voice);
	}

	settle(order: number): number | null {
		const { orders } = this.s3m;
		while (orders[order] === 254) {
			order++;
		}

		return order < orders.length && orders[order] !== 255 ? order : null;
	}

	repeating(): boolean {
		return this.loop.running;
	}

	play(place: Place): Onward {
		const { clock, channels, loop } = this;
		const cells = this.s3m.patterns[this.s3m.orders[place.order]]?.[place.row] ?? [];
		const row: Row = { place, jump: null, back: null, repeats: 0 };
		channels.forEach((ch, i) => this.openNote(ch, cells[i] ?? null));
		for (let pass = 0; pass <= row.repeats; pass++) {
			channels.forEach((ch, i) => this.open(ch, cells[i] ?? null, row, pass === 0));
			for (let tick = 0; tick < clock.speed; tick++) {
				if (tick > 0) {
					channels.forEach((ch) => ch.motion?.());
				}

				channels.forEach((ch, i) => this.record(ch, letterOf(cells[i] ?? null)));
				clock.tick++;
			}
		}

		const { order } = place;
		if (row.back !== null) {
			return { to: { order, row: row.back }, jumped: false };
		}

		// ST3 will not leave a pattern while a loop in it has rows to repeat.
		if (row.jump && !loop.running) {
			loop.start = -1;
			return { to: row.jump, jumped: true };
		}

		if (place.row + 1 < ROWS) {
			return { to: { order, row: place.row + 1 }, jumped: false };
		}

		loop.start = -1;
		return { to: { order: order + 1, row: 0 }, jumped: false };
	}

	private sample(index: number): S3mSample | undefined {
		return this.s3m.samples[index - 1];
	}

	/** Reads a row's note, or holds it back for SDx to read. */
	private openNote(ch: Channel, cell: S3mCell | null): void {
		if (cell) {
			const [command, x, y] = [letterOf(cell), cell.info >> 4, cell.info & 15];
			ch.held = command === "S" && x === 0xd ? { cell, ticks: y } : null;
			if (!ch.held) {
				this.readNote(ch, cell);
			}
		}
	}

	private readNote(ch: Channel, cell: S3mCell): void {
		const command = letterOf(cell);
		const sample = this.sample(cell.instrument);
		if (cell.instrument > 0 && cell.instrument < 100) {
			ch.named = cell.instrument;
			if (sample) {
				ch.c2spd = sample.c2spd;
				ch.volume = ch.setVolume = sample.volume;
			}
		}

		if (command === "O") {
			ch.offset = cell.info || ch.offset;
		}

		if (cell.note === 254) {
			ch.voice.silence();
			ch.period = 0;
			ch.volume = 0;
			ch.glideTo = null;
		} else if (cell.note !== 255 && ch.named > 0) {
			const period = notePeriod(cell.note, ch.c2spd);
			const glides = command === "G" || command === "L";
			ch.glideTo = period;
			if (!glides || ch.period === 0) {
				ch.period = period;
			}

			if (!glides) {
				this.strike(ch);
				this.ignored.unsupported += this.sample(ch.named)?.adlib ? 1 : 0;
				this.ignored.offsets += ch.voice.struck && command === "O" && ch.offset > 0 ? 1 : 0;
			}
		}

		if (cell.volume !== 255) {
			ch.volume = ch.setVolume = Math.min(LOUDEST, cell.volume);
		}
	}

	private strike(ch: Channel): void {
		ch.playing = ch.named;
		ch.voice.struck = ch.voice.strike(this.sample(ch.named));
	}

	/** A command's work on the first tick of the row, or of a repeat of it, and the motion it leaves. */
	private open(ch: Channel, cell: S3mCell | null, row: Row, firstPass: boolean): void {
		ch.motion = null;
		if (!cell) {
			return;
		}

		if (firstPass && cell.info > 0) {
			ch.info = cell.info;
		}

		// The info as written, and as played where none is written.
		const { info: written } = cell;
		const info = written || ch.info;
		const command = letterOf(cell);
		switch (command) {
			case null:
				ch.ticksSinceStrike = 0;
				break;
			case "A":
				this.clock.speed = written || this.clock.speed;
				break;
			case "B":
				row.jump = { order: written, row: row.jump?.row ?? 0 };
				break;
			case "C": {
				// The row is written in decimal, a digit a nibble; anything else is no command.
				const [tens, ones] = [written >> 4, written & 15];
				if (tens < 10 && ones < 10) {
					const to = tens * 10 + ones;
					row.jump = { order: row.jump?.order ?? row.place.order + 1, row: to < ROWS ? to : 0 };
				}

				break;
			}

			case "D":
				this.fade(ch, info, true);
				ch.motion = () => this.fade(ch, info, false);
				break;
			case "E":
			case "F": {
				const direction = command === "E" ? 1 : -1;
				// From E0 up a slide is fine, a step once a row: of one period unit, or from F1 of four.
				const fine = info > 0xf0 ? 4 : info > 0xe0 ? 1 : 0;
				this.bend(ch, direction * fine * (info & 15));
				if (info < 0xe0) {
					ch.motion = () => this.bend(ch, direction * info * 4);
				}

				break;
			}

			case "G":
				ch.glideInfo = written || ch.glideInfo;
				ch.motion = () => this.glide(ch);
				break;
			case "L":
				ch.motion = () => {
					this.fade(ch, info, false);
					this.glide(ch);
				};
				break;
			case "K":
				ch.motion = () => this.fade(ch, info, false);
				break;
			case "H":
			case "U":
				ch.vibratoInfo = withSpeed(written || ch.vibratoInfo, ch.vibratoInfo);
				break;
			case "I":
				this.tremor(ch, info);
				ch.motion = () => this.tremor(ch, info);
				break;
			case "Q":
				this.retrigger(ch, info);
				ch.motion = () => this.retrigger(ch, info);
				break;
			case "R":
				ch.info = withSpeed(written, ch.info);
				break;
			case "S":
				this.openSpecial(ch, info >> 4, info & 15, row, firstPass);
				break;
			case "T":
				this.clock.bpm = written > 32 ? written : this.clock.bpm;
				break;
			case "V":
				// It takes hold from the second tick.
				ch.motion = () => {
					this.globalVolume = written <= 64 ? written : this.globalVolume;
				};
				break;
			case "X":
				if (written <= 128) {
					ch.pan = Math.min(255, Math.round((written * 255) / 128));
				}

				break;
		}
	}

	/** Sxy. */
	private openSpecial(ch: Channel, x: number, y: number, row: Row, firstPass: boolean): void {
		const { loop } = this;
		switch (x) {
			case 0x1:
				this.ignored.unsupported += y > 0 ? 1 : 0;
				break;
			case 0x2:
				ch.c2spd = FINETUNES[y];
				break;
			case 0x8:
				ch.pan = y * 17;
				break;
			case 0xb:
				if (!firstPass) {
					break;
				}

				if (y === 0) {
					loop.start = row.place.row;
					break;
				}

				// A loop still running from the pattern before has no start in this one, and goes back to a row
				// before its first.
				if (!loop.running) {
					loop.start = Math.max(0, loop.start);
				}

				row.back = loop.back(y) ?? row.back;
				if (!loop.running) {
					loop.start = row.place.row + 1;
				}

				break;
			case 0xc: {
				let left = y;
				ch.motion = () => {
					if (--left === 0) {
						ch.voice.silence();
					}
				};
				break;
			}

			case 0xd:
				if (firstPass && (y === 0 || y >= this.clock.speed)) {
					this.ignored.unsupported++;
				}

				ch.motion = () => {
					if (ch.held && --ch.held.ticks === 0) {
						this.readNote(ch, ch.held.cell);
						ch.held = null;
					}
				};
				break;
			case 0xe:
				if (firstPass) {
					row.repeats ||= y;
				}

				break;
		}
	}

	/** Dxy on one tick: x up or y down on the later ones, or once by the other where one of them is F. */
	private fade(ch: Channel, info: number, first: boolean): void {
		const [up, down] = [info >> 4, info & 15];
		let by: number;
		if (down === 15 && up > 0) {
			by = first ? up : 0;
		} else if (up === 15 && down > 0) {
			by = first ? -down : 0;
		} else {
			// A slide by fifteen runs on the first tick too, as they all do under fast slides.
			const runs = !first || this.s3m.fastSlides || info === 0x0f || info === 0xf0;
			by = runs ? (down === 0 ? up : -down) : 0;
		}

		ch.volume = clamp(ch.volume + by, 0, LOUDEST);
	}

	private bend(ch: Channel, by: number): void {
		if (ch.period > 0) {
			ch.period = clamp(ch.period + by, 0, LONGEST_PERIOD);
		}
	}

	private glide(ch: Channel): void {
		if (ch.glideTo !== null) {
			ch.period = approach(ch.period, ch.glideTo, ch.glideInfo * 4);
		}
	}

	/** Ixy: the volume on for x ticks and one more, then off for y and one more. */
	private tremor(ch: Channel, info: number): void {
		const { tremor } = ch;
		if (tremor.left > 0) {
			tremor.left--;
			return;
		}

		tremor.on = !tremor.on;
		tremor.left = tremor.on ? info >> 4 : info & 15;
		ch.volume = tremor.on ? ch.setVolume : 0;
	}

	/** Qxy: the note struck again every y ticks, its volume changed by x. */
	private retrigger(ch: Channel, info: number): void {
		const every = info & 15;
		if (every === 0 || every > ch.ticksSinceStrike) {
			ch.ticksSinceStrike++;
			return;
		}

		ch.ticksSinceStrike = 1;
		ch.volume = retriggered(ch.volume, info >> 4, LOUDEST, (v) => (v * 10) >> 4);
		if (ch.playing > 0 && ch.period > 0) {
			this.strike(ch);
		}
	}

	private record(ch: Channel, command: string | null): void {
		const { s3m } = this;
		const { voice } = ch;
		const period = s3m.amigaLimits ? clamp(ch.period, 453, 3424) : clamp(ch.period, 64, LONGEST_PERIOD);
		const sample = this.sample(ch.playing);
		const hz = ST3_HZ / period;
		let vibrato = STILL;
		if (command === "H" || command === "U" || command === "K") {
			// A unit of depth swings the period by just under eight, a quarter of that for U and twice it for ST2.
			const swing = (255 * (ch.vibratoInfo & 15)) >> ((command === "U" ? 7 : 5) - (s3m.oldVibrato ? 1 : 0));
			vibrato = { rate: 4 * (ch.vibratoInfo >> 4), depth: swing > 0 ? periodSwing(period, swing) : 0 };
		}

		const tremolo: Swing = command === "R" ? { rate: 4 * (ch.info >> 4), depth: (255 * (ch.info & 15)) >> 7 } : STILL;
		voice.record(
			{
				heard:
					voice.sounding && ch.period > 0 && sample
						? { sample: ch.playing, pitch: 12 * Math.log2(hz / sample.c2spd), hz }
						: null,
				volume: (ch.volume * this.globalVolume) >> 6,
				pan: ch.pan,
				vibrato,
				tremolo,
				arpeggio: command === "J" ? ch.info : 0,
			},
			this.clock,
		);
	}
}

/** A cell's command as the tracker names it, `null` for none. */
const letterOf = (cell: S3mCell | null): string | null =>
	cell && cell.command > 0 ? String.fromCharCode(64 + cell.command) : null;

/** `info` with the speed, its high digit, taken from `last` where it has none. */
const withSpeed = (info: number, last: number): number => (info >> 4 === 0 ? (last & 0xf0) | info : info);

/** Plays the song once through from order `start`, to its end or to the first row it comes back to. */
export function playS3m(s3m: S3mFile, start = 0): TrackerPlay {
	return perform(new S3mPerformance(s3m, start), start);
}
