/**
 * An IT played tick by tick, the way Impulse Tracker 2 plays it: what each channel sounds on every tick,
 * and where the song loops.
 *
 * A row is opened on its first tick: every channel's note and volume column are read (`readCell`), then
 * every channel's command acts (`open`). Both leave motions, what they go on doing on each later tick:
 * a command's slides, the volume column's, then the rest of the command. SEx opens the commands again
 * for each repeat, but not the notes.
 *
 * Pitches are rates in Hz and slide by 768ths of an octave, or as an Amiga period would without linear
 * slides. The volumes a note plays through (its own, its channel's, its sample's, its instrument's, the
 * song's, the envelope's and the fadeout's) are folded into one, the pan envelope and the separation into
 * the pan and the pitch envelope into the pitch. A vibrato, a tremolo and an arpeggio are recorded as the
 * rate and the swing they run at, since the driver makes its own. One voice plays on a channel, so a New
 * Note Action that would keep the last note sounding is counted, as is what has no counterpart.
 */

import { Memory, PatternLoop, clamp, periodSwing, retriggered } from "../tracker/effects";
import type { Ignored, TrackerPlay } from "../tracker/model";
import { type Onward, type Performance, type Place, SongClock, perform } from "../tracker/perform";
import { STILL, type Swing, Voice } from "../tracker/voice";
import { EnvelopeWalk } from "./envelope";
import type { ItCell, ItEnvelope, ItFile, ItInstrument, ItSample } from "./file";

const MIDDLE_NOTE = 60;
const NOTES = 120;
const NOTE_CUT = 254;
const NOTE_OFF = 255;
/** The first order that is no pattern, and the one that is passed over. */
const NO_PATTERN = 200;
const SKIP = 254;
const CENTRE = 32;
/** A pan that is no place between the sides; it is played in the centre. */
const SURROUND = 100;
const FULL_FADEOUT = 1024;
const STEPS_AN_OCTAVE = 768;
/** A period of 1712 plays at 8363 Hz: a rate and its period multiply to this. */
const RATE_BY_PERIOD = 1712 * 8363;
const HIGHEST_RATE = 0x7fffffff;
/** What the volume column's G1 to G9 glide by, in Gxx's units. */
const COLUMN_GLIDES = [1, 4, 8, 16, 32, 64, 96, 128, 255];

/** The rate a note plays a sample at. */
export function itHz(c5Speed: number, note: number): number {
	return c5Speed * 2 ** ((note - MIDDLE_NOTE) / 12);
}

/** The commands that remember one parameter between them, by the slot they share. */
const FADES = "DKL";
const BENDS = "EFG";

interface Channel {
	voice: Voice;
	/** What the instrument column last named: a sample in sample mode. */
	named: number;
	sample: ItSample | null;
	instrument: ItInstrument | null;
	note: number;
	hz: number;
	/** The rate a tone portamento heads for. */
	glideTo: number;
	volume: number;
	channelVolume: number;
	/** The sample's global volume and the instrument's, of 128. */
	sampleVolume: number;
	pan: number;
	/** The pan a note goes back to where its instrument or sample sets none. */
	channelPan: number;
	released: boolean;
	fading: boolean;
	fadeout: number;
	walks: { volume: EnvelopeWalk | null; pan: EnvelopeWalk | null; pitch: EnvelopeWalk | null };
	memory: Memory<string>;
	vibrato: Swing;
	tremolo: Swing;
	tremor: { on: boolean; left: number };
	ticksToStrike: number;
	loop: PatternLoop;
	/** The cell SDx holds back, and the ticks until it is read. */
	held: { cell: ItCell; ticks: number } | null;
	motions: { slide: Motion; column: Motion; command: Motion };
	/** The row's volume column asks for a vibrato. */
	columnVibrato: boolean;
}

type Motion = (() => void) | null;

/** What a row asks of the song once it has played. */
interface Row {
	place: Place;
	jump: { order: number | null; row: number | null };
	back: number | null;
	repeats: number;
	extraTicks: number;
}

const walkOf = (envelope: ItEnvelope | null | undefined): EnvelopeWalk | null =>
	envelope ? new EnvelopeWalk(envelope) : null;

class ItPerformance implements Performance {
	readonly clock: SongClock;
	readonly ignored: Ignored = { offsets: 0, unsupported: 0 };
	readonly home: number | null;
	private readonly channels: Channel[];
	private globalVolume: number;

	constructor(
		private readonly it: ItFile,
		start: number,
	) {
		this.clock = new SongClock(it.speed, it.tempo);
		this.globalVolume = it.globalVolume;
		// Back to its own start, so a song after a `---` stays itself.
		this.home = this.settle(start);
		this.channels = Array.from({ length: it.channels }, (_, i) => {
			const stated = it.channelPans[i] & 0x7f;
			const pan = stated <= 64 || stated === SURROUND ? stated : CENTRE;
			return {
				voice: new Voice(),
				named: 0,
				sample: null,
				instrument: null,
				note: MIDDLE_NOTE,
				hz: 0,
				glideTo: 0,
				volume: 0,
				channelVolume: it.channelVolumes[i],
				sampleVolume: 128,
				pan,
				channelPan: pan,
				released: false,
				fading: false,
				fadeout: FULL_FADEOUT,
				walks: { volume: null, pan: null, pitch: null },
				memory: new Memory(),
				vibrato: { ...STILL },
				tremolo: { ...STILL },
				tremor: { on: false, left: 0 },
				ticksToStrike: 0,
				loop: new PatternLoop(),
				held: null,
				motions: { slide: null, column: null, command: null },
				columnVibrato: false,
			};
		});
	}

	get voices(): Voice[] {
		return this.channels.map((ch) => ch.voice);
	}

	settle(order: number): number | null {
		const { orders } = this.it;
		while (orders[order] === SKIP) {
			order++;
		}

		return orders[order] < NO_PATTERN ? order : null;
	}

	repeating(): boolean {
		return this.channels.some((ch) => ch.loop.running);
	}

	play(place: Place): Onward {
		const { it, clock, channels } = this;
		const pattern = it.patterns[it.orders[place.order]];
		// A channel the header turns off (+128) plays nothing.
		const cells = channels.map((_, i) => (it.channelPans[i] >= 0x80 ? null : (pattern?.[place.row]?.[i] ?? null)));
		const row: Row = { place, jump: { order: null, row: null }, back: null, repeats: 0, extraTicks: 0 };
		const eachCell = (act: (ch: Channel, cell: ItCell) => void): void =>
			cells.forEach((cell, i) => {
				if (cell) {
					act(channels[i], cell);
				}
			});

		for (const ch of channels) {
			// The volume column acts on its own row alone, one SDx holds back not until it is read.
			ch.motions.column = null;
			ch.columnVibrato = false;
		}

		eachCell((ch, cell) => this.openCell(ch, cell));
		for (let pass = 0; pass <= row.repeats; pass++) {
			eachCell((ch, cell) => this.open(ch, cell, row, pass === 0));
			const ticks = clock.speed + (pass === 0 ? row.extraTicks : 0);
			for (let tick = 0; tick < ticks; tick++) {
				if (tick > 0) {
					eachCell(({ motions }) => {
						motions.slide?.();
						motions.column?.();
						motions.command?.();
					});
				}

				channels.forEach((ch, i) => this.record(ch, cells[i]));
				clock.tick++;
			}
		}

		return this.onward(row, pattern?.length ?? 64);
	}

	private onward({ place: { order, row }, back, jump }: Row, rows: number): Onward {
		if (back !== null) {
			return { to: { order, row: back }, jumped: false };
		}

		if (jump.order !== null) {
			const entry = jump.row ?? 0;
			const there = this.it.patterns[this.it.orders[jump.order] ?? 0]?.length ?? 64;
			return { to: { order: jump.order, row: entry < there ? entry : 0 }, jumped: true };
		}

		const next = row + 1;
		return { to: next < rows ? { order, row: next } : { order: order + 1, row: 0 }, jumped: false };
	}

	// --- Notes -------------------------------------------------------------------------

	/** Reads a row's cell, or holds it back for SDx to read. */
	private openCell(ch: Channel, cell: ItCell): void {
		const info = letterOf(cell) === "S" ? cell.param || ch.memory.recall("S") : 0;
		const ticks = info >> 4 === 0xd ? info & 15 : 0;
		ch.held = ticks > 0 ? { cell, ticks } : null;
		if (ticks === 0) {
			this.readCell(ch, cell);
		} else if (ticks >= this.clock.speed) {
			this.ignored.unsupported++;
		}
	}

	private readCell(ch: Channel, cell: ItCell): void {
		ch.named = cell.instrument || ch.named;
		if (cell.note >= 0 && cell.note < NOTES) {
			this.readNote(ch, cell);
		} else if (cell.note === NOTE_CUT) {
			ch.voice.silence();
		} else if (cell.note === NOTE_OFF) {
			this.release(ch);
		} else if (cell.note >= NOTES) {
			ch.fading = this.it.instrumentMode;
		} else if (cell.instrument > 0 && ch.sample) {
			// An instrument alone sets its sample's volume again.
			ch.volume = (this.soundOf(ch, ch.note).sample ?? ch.sample).volume;
		}

		this.readColumn(ch, cell.volume);
	}

	/** What `note` plays on the channel: through the instrument's keymap, or the sample named in sample mode. */
	private soundOf(
		ch: Channel,
		note: number,
	): { sample: ItSample | null; note: number; instrument: ItInstrument | null } {
		const { it } = this;
		const instrument = it.instrumentMode ? (it.instruments[ch.named - 1] ?? null) : null;
		const key = it.instrumentMode ? (instrument?.keymap[note] ?? { note, sample: 0 }) : { note, sample: ch.named };
		return { sample: it.samples[key.sample - 1] ?? null, note: key.note, instrument };
	}

	private readNote(ch: Channel, cell: ItCell): void {
		const { voice } = ch;
		const { sample, note, instrument } = this.soundOf(ch, cell.note);
		const command = letterOf(cell);
		const glides = command === "G" || command === "L" || columnOf(cell.volume)[0] === "glide";
		if (glides && voice.sounding && ch.sample) {
			ch.glideTo = itHz((sample ?? ch.sample).c5Speed, note);
			return;
		}

		if (!sample || sample.pcm.length === 0) {
			voice.silence();
			return;
		}

		if (voice.sounding && ch.instrument && ch.instrument.newNoteAction !== 0) {
			this.ignored.unsupported++;
		}

		ch.sample = sample;
		ch.instrument = instrument;
		ch.note = cell.note;
		ch.hz = ch.glideTo = itHz(sample.c5Speed, note);
		ch.volume = sample.volume;
		ch.sampleVolume = instrument ? (sample.globalVolume * instrument.globalVolume) >> 6 : sample.globalVolume * 2;
		ch.pan = this.panOfNote(ch, cell.note, sample, instrument);
		ch.released = false;
		ch.fading = false;
		ch.fadeout = FULL_FADEOUT;
		ch.walks = {
			volume: walkOf(instrument?.volumeEnvelope),
			pan: walkOf(instrument?.panEnvelope),
			// One that drives the filter leaves the pitch alone.
			pitch: walkOf(instrument?.pitchEnvelope?.filter ? null : instrument?.pitchEnvelope),
		};
		voice.struck = voice.strike(sample);
		if (command === "O" && ch.memory.recall("O", cell.param) > 0) {
			this.ignored.offsets++;
		}
	}

	/** The sample's pan before the instrument's before the channel's, moved by how high the note is. */
	private panOfNote(ch: Channel, note: number, sample: ItSample, instrument: ItInstrument | null): number {
		if (!instrument) {
			ch.channelPan = sample.pan ?? ch.channelPan;
			return ch.channelPan;
		}

		const pan = sample.pan ?? instrument.pan ?? ch.channelPan;
		const moved = ((note - instrument.pitchPanCenter) * instrument.pitchPanSeparation) >> 3;
		return pan === SURROUND ? pan : clamp(pan + moved, 0, 64);
	}

	private release(ch: Channel): void {
		ch.released = true;
		if (this.it.instrumentMode) {
			// An envelope that ends fades the note by itself; one that loops, or none, has to be told.
			ch.fading ||= ch.instrument?.volumeEnvelope?.loop !== null;
		} else if (!ch.sample?.sustain) {
			ch.voice.silence();
		}
	}

	private readColumn(ch: Channel, column: number): void {
		const { memory, motions } = ch;
		const [command, value] = columnOf(column);
		motions.column = null;
		ch.columnVibrato = command === "vibrato";
		switch (command) {
			case null:
				break;
			case "volume":
				ch.volume = value;
				break;
			case "pan":
				this.setPan(ch, value);
				break;
			case "fine up":
				this.fade(ch, memory.recall("column", value));
				break;
			case "fine down":
				this.fade(ch, -memory.recall("column", value));
				break;
			case "up":
			case "down": {
				const by = memory.recall("column", value) * (command === "up" ? 1 : -1);
				motions.column = () => this.fade(ch, by);
				break;
			}

			case "bend down":
			case "bend up": {
				const direction = command === "bend up" ? 1 : -1;
				memory.recall(BENDS, value * 4);
				motions.column = () => this.bend(ch, direction * memory.recall(BENDS) * 4);
				break;
			}

			case "glide":
				memory.recall(this.glideSlot, value > 0 ? COLUMN_GLIDES[value - 1] : 0);
				motions.column = () => this.glide(ch);
				break;
			case "vibrato":
				this.setVibrato(ch, 0, value * 4);
				break;
		}
	}

	// --- Commands ------------------------------------------------------------------------

	/** A command's work on the first tick of the row, or of a repeat of it, and the motions it leaves. */
	private open(ch: Channel, cell: ItCell, row: Row, firstPass: boolean): void {
		const { clock, ignored } = this;
		const { memory, motions } = ch;
		const { param } = cell;
		const command = letterOf(cell);
		motions.slide = null;
		motions.command = null;
		switch (command) {
			case null:
				break;
			case "A":
				clock.speed = param || clock.speed;
				break;
			case "B":
				row.jump = { order: param, row: row.jump.row ?? 0 };
				break;
			case "C":
				// A pattern loop going back on a channel before this one outranks it.
				if (row.back === null) {
					row.jump = { order: row.jump.order ?? row.place.order + 1, row: param };
				}

				break;
			case "D":
			case "K":
			case "L": {
				const info = memory.recall(FADES, param);
				// A slide by fifteen moves on the first tick too.
				if (info === 0xf0 || info === 0x0f) {
					this.fade(ch, info === 0xf0 ? 15 : -15);
				}

				motions.slide = slide(info, (by) => this.fade(ch, by));
				if (command === "L") {
					motions.command = () => this.glide(ch);
				}

				break;
			}

			case "E":
			case "F": {
				const direction = command === "F" ? 1 : -1;
				const info = memory.recall(BENDS, param);
				// From E0 up a slide is a step once a row, a quarter as far under F0.
				if (info >= 0xe0) {
					this.bend(ch, direction * (info & 15) * (info >= 0xf0 ? 4 : 1));
				}

				motions.command = () => {
					const now = memory.recall(BENDS);
					this.bend(ch, now < 0xe0 ? direction * now * 4 : 0);
				};
				break;
			}

			case "G":
				memory.recall(this.glideSlot, param);
				motions.command = () => this.glide(ch);
				break;
			case "H":
				this.setVibrato(ch, param >> 4, (param & 15) * 4);
				break;
			case "U":
				this.setVibrato(ch, param >> 4, param & 15);
				break;
			case "I":
				memory.recall("I", param);
				this.tremor(ch);
				motions.command = () => this.tremor(ch);
				break;
			case "J":
				memory.recall("J", param);
				break;
			case "M":
				ch.channelVolume = param <= 64 ? param : ch.channelVolume;
				break;
			case "N":
				motions.slide = slide(memory.recall("N", param), (by) => {
					ch.channelVolume = clamp(ch.channelVolume + by, 0, 64);
				});
				break;
			case "O":
				memory.recall("O", param);
				break;
			case "P":
				// Its high digit goes left, where every other slide's goes up.
				motions.slide = slide(memory.recall("P", param), (by) => {
					if (ch.pan !== SURROUND) {
						this.setPan(ch, clamp(ch.pan - by, 0, 64));
					}
				});
				break;
			case "Q":
				memory.recall("Q", param);
				if (firstPass && cell.note >= 0) {
					ch.ticksToStrike = memory.recall("Q") & 15;
				} else {
					this.retrigger(ch);
				}

				motions.command = () => this.retrigger(ch);
				break;
			case "R":
				ch.tremolo.rate = (param >> 4) * 4 || ch.tremolo.rate;
				ch.tremolo.depth = (param & 15) * 2 || ch.tremolo.depth;
				break;
			case "S":
				this.openSpecial(ch, memory.recall("S", param), row, firstPass);
				break;
			case "T":
				if (param >= 0x20) {
					clock.bpm = param;
				} else {
					const by = memory.recall("T", param);
					motions.slide = () => {
						clock.bpm = by === 0 ? clock.bpm : clamp(clock.bpm + (by >= 0x10 ? by - 0x10 : -by), 32, 255);
					};
				}

				break;
			case "V":
				this.globalVolume = param <= 128 ? param : this.globalVolume;
				break;
			case "W":
				motions.slide = slide(memory.recall("W", param), (by) => {
					this.globalVolume = clamp(this.globalVolume + by, 0, 128);
				});
				break;
			case "X":
				this.setPan(ch, (param + 2) >> 2);
				break;
			case "Y":
				ignored.unsupported += firstPass ? 1 : 0;
				break;
		}
	}

	/** Sxy. */
	private openSpecial(ch: Channel, info: number, row: Row, firstPass: boolean): void {
		const { loop, motions } = ch;
		const [x, y] = [info >> 4, info & 15];
		switch (x) {
			case 0x6:
				row.extraTicks += firstPass ? y : 0;
				break;
			case 0x7:
				// S70 to S72 act on notes kept sounding, of which there are none here.
				this.ignored.unsupported += y > 2 ? 1 : 0;
				break;
			case 0x8:
				this.setPan(ch, (y * 17 + 2) >> 2);
				break;
			case 0x9:
				if (y === 1) {
					this.setPan(ch, SURROUND);
				}

				break;
			case 0xb:
				if (firstPass && y === 0) {
					loop.start = row.place.row;
				} else if (firstPass) {
					row.back = loop.back(y) ?? row.back;
					// Done, so the next one starts below it.
					loop.start = loop.running ? loop.start : row.place.row + 1;
				}

				break;
			case 0xc: {
				let left = y;
				motions.command = () => {
					if (--left === 0) {
						ch.voice.silence();
					}
				};
				break;
			}

			case 0xd:
				motions.command = () => {
					if (ch.held && --ch.held.ticks === 0) {
						this.readCell(ch, ch.held.cell);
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

	// --- What they do --------------------------------------------------------------------

	private fade(ch: Channel, by: number): void {
		ch.volume = clamp(ch.volume + by, 0, 64);
	}

	private setPan(ch: Channel, pan: number): void {
		ch.pan = ch.channelPan = pan;
	}

	/** A digit of 0 leaves what was there; IT's old effects swing twice as far. */
	private setVibrato(ch: Channel, speed: number, depth: number): void {
		ch.vibrato.rate = speed * 4 || ch.vibrato.rate;
		ch.vibrato.depth = depth * (this.it.oldEffects ? 2 : 1) || ch.vibrato.depth;
	}

	/** Moves the pitch by 768ths of an octave, or period units; a note that leaves the range stops. */
	private bend(ch: Channel, by: number): void {
		if (ch.hz <= 0 || by === 0) {
			return;
		}

		if (this.it.linear) {
			ch.hz *= 2 ** (by / STEPS_AN_OCTAVE);
		} else {
			// The rate of the period `by` units shorter.
			const left = RATE_BY_PERIOD - ch.hz * by;
			ch.hz = left > 0 ? (RATE_BY_PERIOD * ch.hz) / left : 0;
		}

		if (ch.hz <= 0 || ch.hz >= HIGHEST_RATE) {
			ch.hz = 0;
			ch.voice.silence();
		}
	}

	/** Gxx's memory is E's and F's, unless the song keeps them apart. */
	private get glideSlot(): string {
		return this.it.compatibleGxx ? "G" : BENDS;
	}

	private glide(ch: Channel): void {
		const by = ch.memory.recall(this.glideSlot) * 4;
		const { glideTo } = ch;
		if (by === 0 || glideTo <= 0 || ch.hz <= 0 || ch.hz === glideTo) {
			return;
		}

		const rising = ch.hz < glideTo;
		this.bend(ch, rising ? by : -by);
		if (ch.hz === 0 || ch.hz > glideTo === rising) {
			ch.hz = glideTo;
		}
	}

	/** Ixy: on for x ticks, off for y, each one longer with IT's old effects. */
	private tremor(ch: Channel): void {
		const { tremor } = ch;
		if (--tremor.left <= 0) {
			const info = ch.memory.recall("I");
			tremor.on = !tremor.on;
			tremor.left = (tremor.on ? info >> 4 : info & 15) + (this.it.oldEffects ? 1 : 0);
		}
	}

	/** Qxy: the note struck again every y ticks, its volume changed by x. */
	private retrigger(ch: Channel): void {
		if (--ch.ticksToStrike > 0) {
			return;
		}

		const info = ch.memory.recall("Q");
		ch.ticksToStrike = info & 15;
		ch.volume = retriggered(ch.volume, info >> 4, 64, (v) => Math.floor((v * 2) / 3));
		if (ch.sample && ch.hz > 0) {
			ch.voice.struck = ch.voice.strike(ch.sample);
		}
	}

	private record(ch: Channel, cell: ItCell | null): void {
		const { it } = this;
		const { voice, instrument, sample, walks } = ch;
		const command = letterOf(cell);
		let envelope = 64;
		if (walks.volume) {
			walks.volume.step(ch.released);
			envelope = clamp(walks.volume.level, 0, 64);
			// One that is over leaves the note to fade, or stops it where it ended on silence.
			if (walks.volume.over && envelope === 0) {
				voice.silence();
			} else {
				ch.fading ||= walks.volume.over;
			}
		}

		walks.pan?.step(ch.released);
		walks.pitch?.step(ch.released);
		if (instrument && ch.fading) {
			ch.fadeout = Math.max(0, ch.fadeout - instrument.fadeout);
			if (ch.fadeout === 0) {
				voice.silence();
			}
		}

		const tremorOff = command === "I" && !ch.tremor.on;
		const volume =
			(tremorOff ? 0 : ch.volume) *
			(ch.channelVolume / 64) *
			(ch.sampleVolume / 128) *
			(ch.fadeout / FULL_FADEOUT) *
			(envelope / 64) *
			(this.globalVolume / 128);
		let pan = ch.pan === SURROUND ? CENTRE : ch.pan;
		// The envelope moves the pan by a share of its distance from the nearer side.
		const reach = CENTRE - Math.abs(pan - CENTRE);
		pan = clamp(pan + (reach * (walks.pan?.level ?? 0)) / 32, 0, 64);
		pan = it.stereo ? ((pan - CENTRE) * it.separation) / 128 + CENTRE : CENTRE;

		let vibrato = STILL;
		if (command === "H" || command === "U" || command === "K" || ch.columnVibrato) {
			const { rate, depth } = ch.vibrato;
			vibrato = { rate, depth: it.linear ? depth / 64 : periodSwing(RATE_BY_PERIOD / Math.max(1, ch.hz), depth) };
		} else if (sample && sample.autoVibrato.depth > 0 && sample.autoVibrato.speed > 0) {
			// The sample's own, at its full depth: how it sweeps in is not followed.
			vibrato = { rate: sample.autoVibrato.speed, depth: sample.autoVibrato.depth / 64 };
		}

		voice.record(
			{
				heard:
					voice.sounding && ch.hz > 0 && sample
						? {
								sample: sample.index,
								// The envelope is in half semitones.
								pitch: 12 * Math.log2(ch.hz / sample.c5Speed) + (walks.pitch?.level ?? 0) / 2,
								hz: ch.hz,
							}
						: null,
				volume,
				pan: clamp(Math.round(pan * 4), 0, 255),
				vibrato,
				tremolo: command === "R" ? { ...ch.tremolo } : STILL,
				arpeggio: command === "J" ? ch.memory.recall("J") : 0,
			},
			this.clock,
		);
	}
}

/** A cell's command as the tracker names it, `null` for none. */
const letterOf = (cell: ItCell | null): string | null =>
	cell && cell.command > 0 ? String.fromCharCode(64 + cell.command) : null;

/** The volume column's bytes: where each command's run of them starts, and how many values it takes. */
const COLUMN = [
	["volume", 0, 65],
	["fine up", 65, 10],
	["fine down", 75, 10],
	["up", 85, 10],
	["down", 95, 10],
	["bend down", 105, 10],
	["bend up", 115, 10],
	["pan", 128, 65],
	["glide", 193, 10],
	["vibrato", 203, 10],
] as const;

type ColumnCommand = (typeof COLUMN)[number][0];

function columnOf(column: number): [command: ColumnCommand | null, value: number] {
	const found = COLUMN.find(([, first, values]) => column >= first && column < first + values);
	return found ? [found[0], column - found[1]] : [null, 0];
}

/**
 * A slide's parameter, whatever it slides: `move` up by its high digit or down by its low one on every
 * later tick, or with the other digit F a fine slide, which moves now and leaves no motion.
 */
function slide(info: number, move: (by: number) => void): Motion {
	const [up, down] = [info >> 4, info & 15];
	if (up === 0 || down === 0) {
		const by = up - down;
		return by === 0 ? null : () => move(by);
	}

	if (down === 15) {
		move(up);
	} else if (up === 15) {
		move(-down);
	}

	return null;
}

/** Plays the song once through from order `start`, to its end or to the first row it comes back to. */
export function playIt(it: ItFile, start = 0): TrackerPlay {
	return perform(new ItPerformance(it, start), start);
}
