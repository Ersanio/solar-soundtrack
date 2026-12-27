/**
 * The voice behind a module's channel: whether its sample is still sounding, and the record of what it
 * sounded on every tick, in `tracker/model.ts`'s terms.
 *
 * Every format's player strikes and silences it by its own rules and hands it one tick at a time. A
 * one-shot runs out by itself, at the rate and the tempo each tick was played at.
 */

import { type ChannelTicks, channelTicks } from "./model";
import type { SongClock } from "./perform";

/** A vibrato or a tremolo: its phase step in 256ths of a cycle a tick, and its swing either way. */
export interface Swing {
	rate: number;
	depth: number;
}

export const STILL: Swing = { rate: 0, depth: 0 };

/** What a voice sounds on one tick. */
export interface TickOfVoice {
	/** The sample heard, its pitch in semitones from the reference note and its rate, or `null` in silence. */
	heard: { sample: number; pitch: number; hz: number } | null;
	volume: number;
	pan: number;
	vibrato: Swing;
	tremolo: Swing;
	arpeggio: number;
}

export class Voice {
	readonly ticks: ChannelTicks = channelTicks();
	sounding = false;
	/** A note is struck on the tick being played. */
	struck = false;
	private framesLeft = 0;

	/** Plays `sample` from its start. Returns whether there is anything of it to hear. */
	strike(sample: { pcm: { length: number }; loopLength: number } | null | undefined): boolean {
		const frames = sample?.pcm.length ?? 0;
		this.framesLeft = sample && sample.loopLength > 0 ? Infinity : frames;
		this.sounding = frames > 0;
		return this.sounding;
	}

	silence(): void {
		this.sounding = false;
	}

	/** Writes the tick down and plays the sample on by as much of it as the tick lasts. */
	record(tick: TickOfVoice, clock: SongClock): void {
		const { ticks } = this;
		ticks.sample.push(tick.heard?.sample ?? 0);
		ticks.pitch.push(tick.heard?.pitch ?? 0);
		ticks.volume.push(tick.volume);
		ticks.pan.push(tick.pan);
		ticks.keyOn.push(this.struck && tick.heard ? 1 : 0);
		ticks.vibratoRate.push(tick.vibrato.rate);
		ticks.vibratoDepth.push(tick.vibrato.depth);
		ticks.tremoloRate.push(tick.tremolo.rate);
		ticks.tremoloDepth.push(tick.tremolo.depth);
		ticks.arpeggio.push(tick.arpeggio);
		this.struck = false;
		if (tick.heard) {
			this.framesLeft -= tick.heard.hz / clock.ticksPerSecond;
			this.sounding &&= this.framesLeft > 0;
		}
	}
}
