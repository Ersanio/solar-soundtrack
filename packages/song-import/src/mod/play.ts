/**
 * A MOD played tick by tick, the way ProTracker plays it: what each channel sounds on every tick, and
 * where the song loops.
 *
 * A row is opened on its first tick, channel by channel: the note is read and the once-a-row effects
 * act. What an effect goes on doing is its motion (`motionOf`), run on every tick after that and again
 * from the top of each repeat EEx makes of the row. Pitches are Amiga periods and slide as periods; the
 * record is in semitones from the sample's C-2. A vibrato, a tremolo and an arpeggio are recorded as
 * the rate and the swing they run at, since the driver makes its own.
 */

import { Memory, PatternLoop, approach, clamp, periodSwing } from "../tracker/effects";
import type { Ignored, TrackerPlay } from "../tracker/model";
import { type Onward, type Performance, type Place, SongClock, perform } from "../tracker/perform";
import { STILL, Voice } from "../tracker/voice";
import type { ModCell, ModFile } from "./file";

/** PAL Paula's clock over two: a period of P plays `PAULA_HZ / P` frames a second. */
export const PAULA_HZ = 3_546_895;

/** The period ProTracker's C-2 has at finetune 0: a sample's default note. */
export const C2_PERIOD = 428;

const ROWS = 64;

/** The effects, an extended one (`Exy`) as `0xe0 | x` with `y` its parameter. */
const ARPEGGIO = 0x0;
const SLIDE_UP = 0x1;
const SLIDE_DOWN = 0x2;
const GLIDE = 0x3;
const VIBRATO = 0x4;
const GLIDE_AND_FADE = 0x5;
const VIBRATO_AND_FADE = 0x6;
const TREMOLO = 0x7;
const PAN = 0x8;
const OFFSET = 0x9;
const FADE = 0xa;
const JUMP = 0xb;
const VOLUME = 0xc;
const BREAK = 0xd;
const TEMPO = 0xf;
const FINE_UP = 0xe1;
const FINE_DOWN = 0xe2;
const GLISSANDO = 0xe3;
const FINETUNE = 0xe5;
const LOOP = 0xe6;
const COARSE_PAN = 0xe8;
const RETRIGGER = 0xe9;
const LOUDER = 0xea;
const QUIETER = 0xeb;
const CUT = 0xec;
const DELAY = 0xed;
const REPEAT = 0xee;
const INVERT_LOOP = 0xef;

const signedNibble = (y: number): number => (y < 8 ? y : y - 16);

/** The period a cell's note plays at under a finetune, an eighth of a semitone a step. */
const finetuned = (period: number, finetune: number): number =>
	finetune === 0 ? period : Math.round(period * 2 ** (-finetune / 96));

/** What an effect does on a tick after the row's first: `tick` ticks into its `pass`th time through. */
type Motion = (tick: number, pass: number) => void;

interface Channel {
	voice: Voice;
	/** The sample the pattern last named, and the one struck. */
	named: number;
	playing: number;
	period: number;
	finetune: number;
	volume: number;
	pan: number;
	glideTo: number;
	/** The speeds and depths the effects were last given. */
	memory: Memory<string>;
	loop: PatternLoop;
	/** The note EDx holds back this row. */
	held: number | null;
}

/** What a row asks of the song once it has played. */
interface Row {
	place: Place;
	jump: Place | null;
	back: number | null;
	repeats: number;
	stops: boolean;
}

class ModPerformance implements Performance {
	readonly clock = new SongClock(6, 125);
	readonly ignored: Ignored = { offsets: 0, unsupported: 0 };
	readonly home: number;
	private readonly channels: Channel[];
	private readonly highest: number;
	private readonly lowest: number;

	constructor(private readonly mod: ModFile) {
		this.home = mod.restart;
		this.highest = mod.amiga ? 113 : 14;
		this.lowest = mod.amiga ? 856 : 6848;
		this.channels = Array.from({ length: mod.channels }, (_, i) => ({
			voice: new Voice(),
			named: 0,
			playing: 0,
			period: 0,
			finetune: 0,
			volume: 0,
			// The Amiga's hard panning: left, right, right, left, and so on across the channels.
			pan: i % 4 === 0 || i % 4 === 3 ? 0 : 255,
			glideTo: 0,
			memory: new Memory(),
			loop: new PatternLoop(),
			held: null,
		}));
	}

	get voices(): Voice[] {
		return this.channels.map((ch) => ch.voice);
	}

	settle(order: number): number | null {
		return order < this.mod.orders.length ? order : null;
	}

	repeating(): boolean {
		return this.channels.some((ch) => ch.loop.running);
	}

	play(place: Place): Onward | null {
		const { clock, channels } = this;
		const cells = this.mod.patterns[this.mod.orders[place.order]][place.row];
		const row: Row = { place, jump: null, back: null, repeats: 0, stops: false };
		cells.forEach((cell, i) => this.open(channels[i], cell, row));
		const motions = cells.map((cell, i) => this.motionOf(channels[i], cell));
		for (let pass = 0; pass <= row.repeats; pass++) {
			for (let tick = 0; tick < clock.speed; tick++) {
				channels.forEach((ch, i) => {
					if (pass > 0 || tick > 0) {
						motions[i]?.(tick, pass);
					}

					this.record(ch, cells[i]);
				});
				clock.tick++;
			}
		}

		if (row.stops) {
			return null;
		}

		// A jump or a break leaves any pattern loop behind it.
		if (row.jump) {
			return { to: row.jump, jumped: true };
		}

		const { order } = place;
		const next = row.back ?? place.row + 1;
		return { to: next < ROWS ? { order, row: next } : { order: order + 1, row: 0 }, jumped: false };
	}

	/** The row's first tick on a channel: its sample, its note and what its effect does once. */
	private open(ch: Channel, cell: ModCell, row: Row): void {
		const [effect, value] = effectOf(cell);
		ch.held = null;
		if (cell.sample > 0) {
			const sample = this.mod.samples[cell.sample - 1];
			ch.named = cell.sample;
			ch.volume = sample?.volume ?? 0;
			ch.finetune = sample?.finetune ?? 0;
		}

		if (effect === FINETUNE) {
			ch.finetune = signedNibble(value);
		}

		if (cell.period > 0) {
			if (effect === GLIDE || effect === GLIDE_AND_FADE) {
				ch.glideTo = finetuned(cell.period, ch.finetune);
			} else if (effect !== DELAY || value === 0) {
				this.strike(ch, cell.period);
				this.ignored.offsets += effect === OFFSET ? 1 : 0;
			} else if (value < this.clock.speed) {
				ch.held = cell.period;
			} else {
				this.ignored.unsupported++;
			}
		}

		this.act(ch, effect, value, row);
		if (effect === RETRIGGER && value > 0 && cell.period === 0) {
			this.strikeAgain(ch);
		}
	}

	/** What an effect does once a row. */
	private act(ch: Channel, effect: number, value: number, row: Row): void {
		const { clock } = this;
		switch (effect) {
			case GLIDE:
				ch.memory.recall("glide", value);
				break;
			case VIBRATO:
				ch.memory.recall("vibrato rate", value >> 4);
				ch.memory.recall("vibrato depth", value & 15);
				break;
			case TREMOLO:
				ch.memory.recall("tremolo rate", value >> 4);
				ch.memory.recall("tremolo depth", value & 15);
				break;
			case PAN:
				ch.pan = value;
				break;
			case COARSE_PAN:
				ch.pan = value * 17;
				break;
			case VOLUME:
				ch.volume = Math.min(64, value);
				break;
			case JUMP:
				row.jump = { order: value, row: 0 };
				break;
			case BREAK: {
				// The row is written in decimal, a digit a nibble.
				const to = (value >> 4) * 10 + (value & 15);
				row.jump = { order: row.jump?.order ?? row.place.order + 1, row: to < ROWS ? to : 0 };
				break;
			}

			case TEMPO:
				if (value === 0) {
					row.stops = true;
				} else if (value < 32) {
					clock.speed = value;
				} else {
					clock.bpm = value;
				}

				break;
			case LOOP:
				if (value === 0) {
					ch.loop.start = row.place.row;
				} else {
					row.back = ch.loop.back(value) ?? row.back;
				}

				break;
			case REPEAT:
				row.repeats = value;
				break;
			case CUT:
				if (value === 0) {
					ch.volume = 0;
				}

				break;
			case GLISSANDO:
			case INVERT_LOOP:
				this.ignored.unsupported += value > 0 ? 1 : 0;
				break;
			default:
				this.nudge(ch, effect, value);
		}
	}

	/** The fine slides, which move once each time the row is played. */
	private nudge(ch: Channel, effect: number, value: number): void {
		switch (effect) {
			case FINE_UP:
				ch.period = Math.max(this.highest, ch.period - value);
				break;
			case FINE_DOWN:
				ch.period = Math.min(this.lowest, ch.period + value);
				break;
			case LOUDER:
			case QUIETER:
				ch.volume = clamp(ch.volume + (effect === LOUDER ? value : -value), 0, 64);
				break;
		}
	}

	private motionOf(ch: Channel, cell: ModCell): Motion | null {
		const [effect, value] = effectOf(cell);
		// Up by the high digit, or down by the low one where there is no high one.
		const fade = (): void => {
			ch.volume = clamp(ch.volume + (value >> 4 || -(value & 15)), 0, 64);
		};
		const glide = (): void => {
			if (ch.glideTo > 0 && ch.period > 0) {
				ch.period = approach(ch.period, ch.glideTo, ch.memory.recall("glide"));
			}
		};

		switch (effect) {
			case SLIDE_UP:
				return () => {
					ch.period = Math.max(this.highest, ch.period - value);
				};
			case SLIDE_DOWN:
				return () => {
					ch.period = Math.min(this.lowest, ch.period + value);
				};
			case GLIDE:
				return glide;
			case GLIDE_AND_FADE:
				return () => {
					glide();
					fade();
				};
			case VIBRATO_AND_FADE:
			case FADE:
				return fade;
			case FINE_UP:
			case FINE_DOWN:
			case LOUDER:
			case QUIETER:
				return (tick) => {
					if (tick === 0) {
						this.nudge(ch, effect, value);
					}
				};
			case RETRIGGER:
				return (tick) => {
					if (value > 0 && tick % value === 0) {
						this.strikeAgain(ch);
					}
				};
			case CUT:
				return (tick, pass) => {
					if (pass === 0 && tick === value) {
						ch.volume = 0;
					}
				};
			case DELAY:
				return (tick, pass) => {
					if (pass === 0 && tick === value && ch.held !== null) {
						this.strike(ch, ch.held);
					}
				};
			default:
				return null;
		}
	}

	private strike(ch: Channel, period: number): void {
		ch.playing = ch.named;
		ch.period = finetuned(period, ch.finetune);
		ch.voice.strike(this.mod.samples[ch.named - 1]);
		ch.voice.struck = true;
	}

	/** E9x. The period is taken for a cell's, so a finetuned sample moves by its finetune at each strike. */
	private strikeAgain(ch: Channel): void {
		if (ch.playing > 0) {
			this.strike(ch, ch.period);
		}
	}

	private record(ch: Channel, cell: ModCell): void {
		const { voice, period, memory } = ch;
		const [effect, value] = effectOf(cell);
		const finetune = this.mod.samples[ch.playing - 1]?.finetune ?? 0;
		let vibrato = STILL;
		if (effect === VIBRATO || effect === VIBRATO_AND_FADE) {
			// The phase moves four steps a unit of speed; a unit of depth swings the period by just under two.
			const swing = (255 * memory.recall("vibrato depth")) >> 7;
			vibrato = {
				rate: 4 * memory.recall("vibrato rate"),
				depth: swing > 0 && period > 0 ? periodSwing(period, swing) : 0,
			};
		}

		voice.record(
			{
				heard:
					voice.sounding && period > 0
						? {
								sample: ch.playing,
								pitch: 12 * Math.log2(C2_PERIOD / period) - finetune / 8,
								hz: PAULA_HZ / period,
							}
						: null,
				volume: ch.volume,
				pan: ch.pan,
				vibrato,
				// A unit of depth swings the volume by just under four.
				tremolo:
					effect === TREMOLO
						? { rate: 4 * memory.recall("tremolo rate"), depth: (255 * memory.recall("tremolo depth")) >> 6 }
						: STILL,
				arpeggio: effect === ARPEGGIO ? value : 0,
			},
			this.clock,
		);
	}
}

/** A cell's effect and parameter, an extended effect's number taken out of its parameter. */
function effectOf(cell: ModCell): [effect: number, value: number] {
	return cell.effect === 0xe ? [0xe0 | (cell.param >> 4), cell.param & 15] : [cell.effect, cell.param];
}

/** Plays the song once through from order `start`, to its end or to the first row it comes back to. */
export function playMod(mod: ModFile, start = 0): TrackerPlay {
	return perform(new ModPerformance(mod), start);
}
