/**
 * An XM played tick by tick, the way FastTracker II plays it: what each channel sounds on every tick, and
 * where the song loops.
 *
 * A row is opened on its first tick, channel by channel: the note is read (`openNote`), then the volume
 * column and the effect act (`openEffects`). Every tick after that runs what they go on doing (`carryOn`);
 * a row EEx repeats is not opened again, so its repeats are such ticks from their first. FT2 plays one
 * channel's tick to its end before the next channel's, so a change of global volume reaches only the
 * channels from there on.
 *
 * Pitches are FT2's periods, linear (64 to a semitone) or the Amiga's (1712 at C-4), and slide as periods.
 * The envelopes, the fadeout and the global volume are folded into the volume and the pan recorded; a
 * vibrato, a tremolo, an auto-vibrato and an arpeggio are recorded as the rate and the swing they run
 * at, since the driver makes its own.
 */

import { Memory, PatternLoop, clamp, periodSwing, retriggered } from "../tracker/effects";
import type { Ignored, TrackerPlay } from "../tracker/model";
import { type Onward, type Performance, type Place, SongClock, perform } from "../tracker/perform";
import { STILL, type Swing, Voice } from "../tracker/voice";
import { EnvelopeWalk } from "./envelope";
import type { XmCell, XmFile, XmInstrument, XmSample } from "./file";

const KEY_OFF = 97;
/** The rate an untuned sample plays C-4 at. */
const MIDDLE_RATE = 8363;
/** Sixteen steps of period to a semitone, twelve semitones to an octave. */
const STEPS_AN_OCTAVE = 192;
/** Where C-4 is among the steps, its period on the Amiga table, and the steps there are. */
const MIDDLE_STEP = 784;
const MIDDLE_PERIOD = 1712;
const STEPS = 1936;
const LONGEST_PERIOD = 31999;
const FULL_FADEOUT = 32768;

/** The effects, those with a digit of their own (`Exy`, `Xxy`) as that digit in front of their number. */
const ARPEGGIO = 0;
const SLIDE_UP = 1;
const SLIDE_DOWN = 2;
const GLIDE = 3;
const VIBRATO = 4;
const GLIDE_AND_FADE = 5;
const VIBRATO_AND_FADE = 6;
const TREMOLO = 7;
const PAN = 8;
const OFFSET = 9;
const FADE = 10;
const JUMP = 11;
const VOLUME = 12;
const BREAK = 13;
const EXTENDED = 14;
const TEMPO = 15;
const GLOBAL_VOLUME = 16;
const GLOBAL_FADE = 17;
const KEY_OFF_AT = 20;
const ENVELOPE_POSITION = 21;
const PAN_SLIDE = 25;
const RETRIGGER_AND_FADE = 27;
const TREMOR = 29;
const EXTRA_FINE = 33;
const FINE_UP = 0xe1;
const FINE_DOWN = 0xe2;
const GLISSANDO = 0xe3;
const FINETUNE = 0xe5;
const LOOP = 0xe6;
const RETRIGGER = 0xe9;
const LOUDER = 0xea;
const QUIETER = 0xeb;
const CUT = 0xec;
const DELAY = 0xed;
const REPEAT = 0xee;
const EXTRA_FINE_UP = 0x211;
const EXTRA_FINE_DOWN = 0x212;

/** The volume column's commands, by its first digit; 1 to 5 set the volume. */
const COLUMN_FADE_DOWN = 0x6;
const COLUMN_FADE_UP = 0x7;
const COLUMN_QUIETER = 0x8;
const COLUMN_LOUDER = 0x9;
const COLUMN_VIBRATO_SPEED = 0xa;
const COLUMN_VIBRATO = 0xb;
const COLUMN_PAN = 0xc;
const COLUMN_PAN_LEFT = 0xd;
const COLUMN_PAN_RIGHT = 0xe;
const COLUMN_GLIDE = 0xf;

/** The period of a step, sixteen to a semitone. */
export function xmPeriod(index: number, linear: boolean): number {
	return linear ? (STEPS - index) * 4 : Math.round(MIDDLE_PERIOD * 2 ** (-(index - MIDDLE_STEP) / STEPS_AN_OCTAVE));
}

/** The rate a period plays at. */
export function xmHz(period: number, linear: boolean): number {
	return linear
		? MIDDLE_RATE * 2 ** ((xmPeriod(MIDDLE_STEP, true) - period) / (STEPS_AN_OCTAVE * 4))
		: (MIDDLE_RATE * MIDDLE_PERIOD) / period;
}

/** The rate a sample plays C-4 at: its relative note and finetune above 8363 Hz. */
export function xmBaseHz(sample: XmSample): number {
	return MIDDLE_RATE * 2 ** ((sample.relativeNote + sample.finetune / 128) / 12);
}

interface Channel {
	voice: Voice;
	/** The instrument the pattern last named; the one playing, its sample and the note it was given. */
	named: number;
	instrument: XmInstrument | null;
	sample: XmSample | null;
	note: number;
	finetune: number;
	period: number;
	/** Where a tone portamento heads. It counts as falling only until it first arrives. */
	glide: { to: number; way: "falling" | "rising" | null; step: number };
	/** The volume, and what is heard of it: a tremor turns that off and leaves the volume. */
	volume: number;
	heard: number;
	pan: number;
	/** The sample's own volume and pan, which naming an instrument goes back to. */
	own: { volume: number; pan: number };
	released: boolean;
	fadeout: number;
	fadeoutStep: number;
	volumeWalk: EnvelopeWalk;
	panWalk: EnvelopeWalk;
	memory: Memory<number | string>;
	vibrato: Swing;
	tremolo: Swing;
	ticksSinceStrike: number;
	tremor: { on: boolean; left: number };
	loop: PatternLoop;
	/** The row EDx holds back. */
	held: XmCell | null;
}

class XmPerformance implements Performance {
	readonly clock: SongClock;
	readonly ignored: Ignored = { offsets: 0, unsupported: 0 };
	/** The order list never runs out: the last order is followed by the restart one. */
	readonly home = null;
	private readonly channels: Channel[];
	private globalVolume = 64;
	/** The row the next pattern is entered at. A pattern loop sets it as well, and FT2 leaves it set. */
	private entry = 0;
	/** The order a jump or a break goes on after, or `null` for back to the start. */
	private jump: { after: number | null } | null = null;
	private back: number | null = null;
	private repeats: number | null = null;
	private stops = false;

	constructor(
		private readonly xm: XmFile,
		private readonly start: number,
	) {
		this.clock = new SongClock(xm.speed, xm.bpm);
		this.channels = Array.from({ length: xm.channels }, () => ({
			voice: new Voice(),
			named: 0,
			instrument: null,
			sample: null,
			note: 0,
			finetune: 0,
			period: 0,
			glide: { to: 0, way: null, step: 0 },
			volume: 0,
			heard: 0,
			pan: 128,
			own: { volume: 0, pan: 128 },
			released: false,
			fadeout: FULL_FADEOUT,
			fadeoutStep: 0,
			volumeWalk: new EnvelopeWalk(),
			panWalk: new EnvelopeWalk(),
			memory: new Memory(),
			vibrato: { ...STILL },
			tremolo: { ...STILL },
			ticksSinceStrike: 0,
			tremor: { on: false, left: 0 },
			loop: new PatternLoop(),
			held: null,
		}));
	}

	get voices(): Voice[] {
		return this.channels.map((ch) => ch.voice);
	}

	settle(order: number): number {
		return order;
	}

	repeating(): boolean {
		return this.channels.some((ch) => ch.loop.running);
	}

	play(place: Place): Onward | null {
		const { clock } = this;
		const pattern = this.xm.patterns[this.xm.orders[place.order]];
		const cells = pattern?.[place.row] ?? [];
		this.jump = null;
		this.back = null;
		this.repeats = null;
		for (let pass = 0; pass <= (this.repeats ?? 0); pass++) {
			for (let tick = 0; tick < clock.speed; tick++) {
				this.channels.forEach((ch, i) => {
					const cell = cells[i] ?? null;
					if (cell && pass === 0 && tick === 0) {
						this.open(ch, cell, place);
					} else if (cell) {
						this.carryOn(ch, cell, tick);
					}

					this.record(ch, cell);
				});
				clock.tick++;
			}
		}

		return this.stops ? null : this.onward(place, pattern?.length ?? 64);
	}

	private onward({ order, row }: Place, rows: number): Onward {
		const next = this.back ?? row + 1;
		if (!this.jump && next < rows) {
			return { to: { order, row: next }, jumped: false };
		}

		const { orders, patterns, restart } = this.xm;
		const after = this.jump ? this.jump.after : order;
		// FT2 goes back to order 0 or the restart order; a song that starts past there goes back to its own
		// start instead, since what is before it is another song's.
		let to = after === null ? this.start : after + 1;
		if (to >= orders.length) {
			to = Math.max(restart, this.start);
		}

		const entry = this.entry < (patterns[orders[to]]?.length ?? 64) ? this.entry : 0;
		this.entry = 0;
		return { to: { order: to, row: entry }, jumped: true };
	}

	// --- The first tick of a row -----------------------------------------------------

	private open(ch: Channel, cell: XmCell, place: Place): void {
		const [effect, value] = effectOf(cell);
		ch.named = cell.instrument || ch.named;
		ch.held = null;
		if (effect === DELAY && value > 0) {
			ch.held = cell;
			this.ignored.unsupported += value >= this.clock.speed ? 1 : 0;
			return;
		}

		this.openNote(ch, cell, effect, value);
		this.openColumn(ch, cell.volume);
		this.openEffect(ch, effect, value, place);
		// Rxy counts the first tick as well, but only where the volume column is empty.
		if (effect === RETRIGGER_AND_FADE && cell.volume === 0) {
			this.retrigger(ch);
		}
	}

	private openNote(ch: Channel, cell: XmCell, effect: number, value: number): void {
		const glides = effect === GLIDE || effect === GLIDE_AND_FADE || cell.volume >> 4 === COLUMN_GLIDE;
		const strikesAgain = effect === RETRIGGER && value === 0;
		let restarts = cell.note !== KEY_OFF;
		if (glides && !strikesAgain) {
			const step = cell.volume >> 4 === COLUMN_GLIDE ? (cell.volume & 15) * 16 : effect === GLIDE ? value : 0;
			ch.glide.step = step * 4 || ch.glide.step;
			if (cell.note === KEY_OFF) {
				this.release(ch);
			} else if (cell.note > 0) {
				this.aim(ch, cell.note);
			}
		} else if (effect === KEY_OFF_AT && value === 0 && !strikesAgain) {
			this.release(ch);
			restarts = false;
		} else if (cell.note === KEY_OFF) {
			this.release(ch);
		} else if (cell.note > 0 || strikesAgain) {
			const played = this.strike(ch, cell.note, effect === FINETUNE ? value * 16 - 128 : null);
			// 9xx starts the sample part of the way in, which AddmusicK cannot.
			if (played && effect === OFFSET && ch.memory.recall(OFFSET, value) > 0 && ch.voice.struck) {
				this.ignored.offsets++;
			}
		}

		if (cell.instrument > 0) {
			this.restore(ch);
			if (restarts) {
				this.restart(ch);
			}
		}
	}

	private openColumn(ch: Channel, column: number): void {
		const value = column & 15;
		switch (column >> 4) {
			case 1:
			case 2:
			case 3:
			case 4:
			case 5:
				this.setVolume(ch, column - 16);
				break;
			case COLUMN_QUIETER:
				this.setVolume(ch, ch.volume - value);
				break;
			case COLUMN_LOUDER:
				this.setVolume(ch, ch.volume + value);
				break;
			case COLUMN_VIBRATO_SPEED:
				ch.vibrato.rate = value * 4 || ch.vibrato.rate;
				break;
			case COLUMN_PAN:
				ch.pan = value * 16;
				break;
		}
	}

	private openEffect(ch: Channel, effect: number, value: number, place: Place): void {
		const { clock, ignored } = this;
		const { memory } = ch;
		switch (effect) {
			case VIBRATO:
				setSwing(ch.vibrato, value);
				break;
			case TREMOLO:
				setSwing(ch.tremolo, value);
				break;
			case PAN:
				ch.pan = value;
				break;
			case JUMP: {
				// A jump past the list goes to its start, whatever other jumps the row has; one to just past its
				// end goes where the song goes from there.
				const inside = value > 0 && value <= this.xm.orders.length && this.jump?.after !== null;
				this.jump = { after: inside ? value - 1 : null };
				this.entry = 0;
				break;
			}

			case VOLUME:
				this.setVolume(ch, value);
				break;
			case BREAK: {
				// The row is written in decimal, a digit a nibble.
				const row = (value >> 4) * 10 + (value & 15);
				this.jump ??= { after: place.order };
				this.entry = row < 64 ? row : 0;
				break;
			}

			case TEMPO:
				if (value === 0) {
					this.stops = true;
				} else if (value < 32) {
					clock.speed = value;
				} else {
					clock.bpm = value;
				}

				break;
			case GLOBAL_VOLUME:
				this.globalVolume = Math.min(64, value);
				break;
			case FINE_UP:
			case EXTRA_FINE_UP:
				this.bend(ch, -memory.recall(effect, value) * (effect === FINE_UP ? 4 : 1));
				break;
			case FINE_DOWN:
			case EXTRA_FINE_DOWN:
				this.bend(ch, memory.recall(effect, value) * (effect === FINE_DOWN ? 4 : 1));
				break;
			case LOUDER:
				this.setVolume(ch, ch.volume + memory.recall(LOUDER, value));
				break;
			case QUIETER:
				this.setVolume(ch, ch.volume - memory.recall(QUIETER, value));
				break;
			case CUT:
				if (value === 0) {
					this.setVolume(ch, 0);
				}

				break;
			case LOOP:
				if (value === 0) {
					ch.loop.start = place.row;
				} else {
					this.back = ch.loop.back(value) ?? this.back;
					this.entry = ch.loop.running ? ch.loop.start : this.entry;
				}

				break;
			case REPEAT:
				this.repeats ??= value;
				break;
			case RETRIGGER_AND_FADE:
				memory.recall("retrigger volume", value >> 4);
				memory.recall("retrigger every", value & 15);
				break;
			case GLISSANDO:
				ignored.unsupported += value > 0 ? 1 : 0;
				break;
			case ENVELOPE_POSITION:
				ignored.unsupported++;
				break;
		}
	}

	// --- The ticks after it ------------------------------------------------------------

	private carryOn(ch: Channel, cell: XmCell, tick: number): void {
		const [effect, value] = effectOf(cell);
		this.carryColumn(ch, cell.volume >> 4, cell.volume & 15);
		switch (effect) {
			case SLIDE_UP:
				this.bend(ch, -ch.memory.recall(SLIDE_UP, value) * 4);
				break;
			case SLIDE_DOWN:
				this.bend(ch, ch.memory.recall(SLIDE_DOWN, value) * 4);
				break;
			case GLIDE:
				this.glideOn(ch);
				break;
			case VIBRATO:
				// Over what the volume column has just set.
				setSwing(ch.vibrato, value);
				break;
			case GLIDE_AND_FADE:
				this.glideOn(ch);
				this.fade(ch, value);
				break;
			case VIBRATO_AND_FADE:
			case FADE:
				this.fade(ch, value);
				break;
			case RETRIGGER:
				if (value > 0 && tick % value === 0) {
					this.strike(ch, 0);
					this.restart(ch);
				}

				break;
			case CUT:
				if (tick === value) {
					this.setVolume(ch, 0);
				}

				break;
			case DELAY:
				if (tick === value && ch.held) {
					this.openHeld(ch, ch.held);
					ch.held = null;
				}

				break;
			case GLOBAL_FADE:
				this.globalVolume = clamp(this.globalVolume + slideOf(ch.memory.recall(GLOBAL_FADE, value)), 0, 64);
				break;
			case KEY_OFF_AT:
				if (tick === (value & 31)) {
					this.release(ch);
				}

				break;
			case PAN_SLIDE:
				ch.pan = clamp(ch.pan + slideOf(ch.memory.recall(PAN_SLIDE, value)), 0, 255);
				break;
			case RETRIGGER_AND_FADE:
				this.retrigger(ch);
				break;
			case TREMOR: {
				const ticks = ch.memory.recall(TREMOR, value);
				const { tremor } = ch;
				if (--tremor.left < 0) {
					tremor.on = !tremor.on;
					tremor.left = tremor.on ? ticks >> 4 : ticks & 15;
				}

				ch.heard = tremor.on ? ch.volume : 0;
				break;
			}
		}
	}

	private carryColumn(ch: Channel, command: number, value: number): void {
		switch (command) {
			case COLUMN_FADE_DOWN:
				this.setVolume(ch, ch.volume - value);
				break;
			case COLUMN_FADE_UP:
				this.setVolume(ch, ch.volume + value);
				break;
			case COLUMN_VIBRATO:
				ch.vibrato.depth = value || ch.vibrato.depth;
				break;
			case COLUMN_PAN_LEFT:
				ch.pan = Math.max(0, ch.pan - value);
				break;
			case COLUMN_PAN_RIGHT:
				ch.pan = Math.min(255, ch.pan + value);
				break;
			case COLUMN_GLIDE:
				this.glideOn(ch);
				break;
		}
	}

	/** The row EDx held back, of which FT2 keeps the note, the instrument and a set volume or pan. */
	private openHeld(ch: Channel, cell: XmCell): void {
		if (cell.note === KEY_OFF) {
			this.release(ch);
		} else {
			this.strike(ch, cell.note);
		}

		if (cell.instrument > 0) {
			this.restore(ch);
		}

		this.restart(ch);
		if ((cell.volume >= 0x10 && cell.volume <= 0x50) || cell.volume >> 4 === COLUMN_PAN) {
			this.openColumn(ch, cell.volume);
		}
	}

	// --- What they do --------------------------------------------------------------------

	private setVolume(ch: Channel, volume: number): void {
		ch.volume = ch.heard = clamp(volume, 0, 64);
	}

	private bend(ch: Channel, by: number): void {
		ch.period = clamp(ch.period + by, 1, LONGEST_PERIOD);
	}

	private fade(ch: Channel, value: number): void {
		this.setVolume(ch, ch.volume + slideOf(ch.memory.recall(FADE, value)));
	}

	private aim(ch: Channel, note: number): void {
		const step = stepOf(note + (ch.sample?.relativeNote ?? 0), ch.finetune);
		if (step >= 0 && step < STEPS) {
			const to = xmPeriod(step, this.xm.linear);
			ch.glide.to = to;
			ch.glide.way = to === ch.period ? null : to < ch.period ? "falling" : "rising";
		}
	}

	private glideOn(ch: Channel): void {
		const { glide } = ch;
		if (glide.way === null) {
			return;
		}

		const falling = glide.way === "falling";
		const next = ch.period + (falling ? -glide.step : glide.step);
		const arrived = falling ? next <= glide.to : next >= glide.to;
		ch.period = arrived ? glide.to : next;
		glide.way = arrived ? "rising" : glide.way;
	}

	/** Strikes `note`, or with 0 the last one again, on the instrument last named. Returns whether FT2 can play it. */
	private strike(ch: Channel, note: number, finetune: number | null = null): boolean {
		ch.note = note || ch.note;
		if (ch.note === 0) {
			return false;
		}

		const key = Math.min(96, ch.note);
		ch.instrument = this.xm.instruments[ch.named - 1] ?? null;
		ch.sample = ch.instrument?.samples[ch.instrument.keymap[key - 1]] ?? null;
		const { sample } = ch;
		const played = key + (sample?.relativeNote ?? 0);
		// Outside FT2's ten octaves the last note plays on.
		if (played < 0 || played >= 120) {
			return false;
		}

		ch.own = { volume: sample?.volume ?? 0, pan: sample?.panning ?? 128 };
		ch.finetune = finetune ?? sample?.finetune ?? 0;
		if (played > 0) {
			ch.period = xmPeriod(stepOf(played, ch.finetune), this.xm.linear);
		}

		ch.voice.struck = ch.voice.strike(sample);
		return true;
	}

	/** Back to the sample's own volume and pan. */
	private restore(ch: Channel): void {
		this.setVolume(ch, ch.own.volume);
		ch.pan = ch.own.pan;
	}

	/** The envelopes, the fadeout and the counters from their start. */
	private restart(ch: Channel): void {
		ch.released = false;
		ch.fadeout = FULL_FADEOUT;
		ch.fadeoutStep = ch.instrument?.fadeout ?? 0;
		ch.volumeWalk = new EnvelopeWalk();
		ch.panWalk = new EnvelopeWalk();
		ch.ticksSinceStrike = 0;
		ch.tremor = { on: false, left: 0 };
	}

	/** A key off: the envelope let go and the fadeout begun, or silence where there is no envelope. */
	private release(ch: Channel): void {
		ch.released = true;
		const envelope = ch.instrument?.volumeEnvelope;
		if (envelope) {
			ch.volumeWalk.release(envelope);
		} else {
			this.setVolume(ch, 0);
		}
	}

	private retrigger(ch: Channel): void {
		ch.ticksSinceStrike++;
		if (ch.ticksSinceStrike >= ch.memory.recall("retrigger every")) {
			ch.ticksSinceStrike = 0;
			// FT2's two thirds are a half, an eighth and a sixteenth.
			const twoThirds = (v: number): number => (v >> 1) + (v >> 3) + (v >> 4);
			this.setVolume(ch, retriggered(ch.volume, ch.memory.recall("retrigger volume"), 64, twoThirds));
			this.strike(ch, 0);
		}
	}

	private record(ch: Channel, cell: XmCell | null): void {
		const { linear } = this.xm;
		const { voice, instrument, sample } = ch;
		const [effect, value] = cell ? effectOf(cell) : [null, 0];
		if (ch.released) {
			ch.fadeout = Math.max(0, ch.fadeout - ch.fadeoutStep);
		}

		const envelope = instrument?.volumeEnvelope ? ch.volumeWalk.step(instrument.volumeEnvelope, ch.released) : 64;
		let { pan } = ch;
		if (instrument?.panEnvelope) {
			// The envelope moves the pan by as much of its distance from the nearer side as it is off its middle.
			const off = (ch.panWalk.step(instrument.panEnvelope, ch.released) - 32) * 256;
			const reach = 128 - Math.abs(pan - 128);
			pan = clamp(pan + ((off * reach) >> 13), 0, 255);
		}

		const swingOf = (periods: number): number => (linear ? periods / 64 : periodSwing(ch.period, periods));
		let vibrato = STILL;
		if (effect === VIBRATO || effect === VIBRATO_AND_FADE || (cell && cell.volume >> 4 === COLUMN_VIBRATO)) {
			// A unit of depth swings the period by just under eight.
			const periods = (255 * ch.vibrato.depth) >> 5;
			vibrato = { rate: ch.vibrato.rate, depth: periods > 0 ? swingOf(periods) : 0 };
		} else if (instrument && instrument.autoVibrato.depth > 0 && instrument.autoVibrato.rate > 0) {
			// The instrument's own, at its full depth: how it sweeps in is not followed.
			vibrato = { rate: instrument.autoVibrato.rate, depth: swingOf(instrument.autoVibrato.depth) };
		}

		const tremolo = effect === TREMOLO;
		const hz = xmHz(ch.period, linear);
		voice.record(
			{
				heard:
					voice.sounding && ch.period > 0 && sample
						? { sample: sample.index, pitch: 12 * Math.log2(hz / xmBaseHz(sample)), hz }
						: null,
				volume:
					(tremolo ? ch.volume : ch.heard) * (this.globalVolume / 64) * (ch.fadeout / FULL_FADEOUT) * (envelope / 64),
				pan,
				vibrato,
				// A unit of depth swings the volume by just under four.
				tremolo: tremolo ? { rate: ch.tremolo.rate, depth: (255 * ch.tremolo.depth) >> 6 } : STILL,
				// FT2 plays an arpeggio by the ticks left in the row, so its second step comes first.
				arpeggio: effect === ARPEGGIO ? ((value & 15) << 4) | (value >> 4) : 0,
			},
			this.clock,
		);
	}
}

/** A cell's effect and parameter, the number of an `Exy` or an `Xxy` taken out of its parameter. */
function effectOf(cell: XmCell): [effect: number, value: number] {
	const [x, y] = [cell.param >> 4, cell.param & 15];
	switch (cell.effect) {
		case EXTENDED:
			return [0xe0 | x, y];
		case EXTRA_FINE:
			return [0x210 | x, y];
		default:
			return [cell.effect, cell.param];
	}
}

/** The step a note, 1 at C-0, plays at under a finetune, in 128ths of a semitone. */
const stepOf = (note: number, finetune: number): number => note * 16 + Math.floor(finetune / 8);

/** A slide's parameter as what it moves by: up by its high digit, or down by the whole where that is 0. */
const slideOf = (value: number): number => value >> 4 || -value;

/** Takes a vibrato's or a tremolo's speed and depth, a digit of 0 leaving what was there. */
function setSwing(swing: Swing, value: number): void {
	swing.rate = (value >> 4) * 4 || swing.rate;
	swing.depth = value & 15 || swing.depth;
}

/** Plays the song once through from order `start`, to its end or to the first row it comes back to. */
export function playXm(xm: XmFile, start = 0): TrackerPlay {
	return perform(new XmPerformance(xm, start), start);
}
