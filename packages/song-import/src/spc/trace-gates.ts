/**
 * How long each note of a rebuilt channel is written and under which gate: the lengths a song is written
 * in, `q3F d8`, in place of the ticks a voice was heard for and the rest after them.
 *
 * An engine lets a note go some share of the way through its length, as AddmusicK's `q` does, and a trace
 * hears only the sounding part. Any number of lengths and gates sound alike, so the channel is planned as
 * a whole: each note takes one that sounds within a tick or so of what was heard, and of those the ones
 * that spell plainly, leave no rest and stay under one `q` cost least.
 */

import { NOTE_DURATIONS, noteSoundingTicks } from "@amk/core/hardcoded-tables";
import { FULL_GATE, soundingLength, spellRestTicks, spellTicks } from "../mml/lengths";

/** A note as it was heard: the ticks to the next one, and how many of them it sounds. */
export interface HeardLength {
	ticks: number;
	sounds: number;
	/** What moves inside it is written on ties, whose last frame alone is gated: it keeps the full gate. */
	moves: boolean;
}

export interface WrittenLength {
	ticks: number;
	gate: number;
}

/** The longest a note under a gate may be, since the gate counts from the last frame of one. */
export const ONE_FRAME = 0x7f;
/** The lengths tried for a note that does not fill the time to the next. */
const LENGTHS: readonly number[] = [6, 8, 9, 12, 16, 18, 24, 32, 36, 48, 64, 72, 96];
/** How far, in proportion, a note may sound off what was heard; a tick in one of this many or more. */
const SHARE_OFF = 0.08;
const TICK_IN = 8;

/** What a channel's text pays for a change of `q`, a rest, and each tick a note sounds off. */
const GATE_COST = 1;
const REST_COST = 0.6;
const TICK_COST = 0.15;

/** What a length costs to read: nothing for a plain one. */
function spelling(text: string): number {
	return text.split("^").reduce((sum, part, i) => {
		const dots = part.length - part.replace(/\./g, "").length;
		const plain = part.startsWith("=") ? 1.2 : Number.parseInt(part, 10) > 32 ? 0.6 : 0;
		return sum + plain + dots * 0.1 + (i > 0 ? 0.4 : 0);
	}, 0);
}

interface Choice extends WrittenLength {
	cost: number;
}

function choicesOf({ ticks, sounds, moves }: HeardLength): Choice[] {
	const costOf = (written: number, off: number): number =>
		spelling(spellTicks(written)) +
		off * TICK_COST +
		(written < ticks ? REST_COST + spelling(spellRestTicks(ticks - written)) : 0);
	const exact = soundingLength(sounds, ticks - sounds, false);
	const choices: Choice[] = [{ ticks: exact.ticks, gate: exact.gate, cost: costOf(exact.ticks, 0) }];
	if (moves) {
		return choices;
	}

	const allowed = Math.max(sounds < TICK_IN ? 0 : 1, sounds * SHARE_OFF);
	// Two ticks go to the key-off under every gate, so a note that sounds to the next is off by them and no more.
	const heard = Math.min(sounds, noteSoundingTicks(ticks, NOTE_DURATIONS[FULL_GATE]));
	for (const written of new Set([ticks, ...LENGTHS])) {
		if (written > ticks || written > ONE_FRAME) {
			continue;
		}

		NOTE_DURATIONS.forEach((duration, gate) => {
			const off = Math.abs(noteSoundingTicks(written, duration) - heard);
			if (off <= allowed) {
				choices.push({ ticks: written, gate, cost: costOf(written, off) });
			}
		});
	}

	return choices;
}

/** The lengths and gates a channel's notes are written at, in order. */
export function gateLengths(notes: readonly HeardLength[]): WrittenLength[] {
	const gates = NOTE_DURATIONS.length;
	let costs = Array.from({ length: gates }, (_, gate) => (gate === FULL_GATE ? 0 : Infinity));
	const steps: { choice: Choice; from: number }[][] = [];
	for (const note of notes) {
		const cheapest = costs.indexOf(Math.min(...costs));
		const next = new Array<number>(gates).fill(Infinity);
		const step: { choice: Choice; from: number }[] = [];
		for (const choice of choicesOf(note)) {
			const { gate } = choice;
			const from = costs[gate] <= costs[cheapest] + GATE_COST ? gate : cheapest;
			const cost = costs[from] + (from === gate ? 0 : GATE_COST) + choice.cost;
			if (cost < next[gate]) {
				next[gate] = cost;
				step[gate] = { choice, from };
			}
		}

		costs = next;
		steps.push(step);
	}

	let gate = costs.indexOf(Math.min(...costs));
	const written: WrittenLength[] = [];
	for (let i = steps.length - 1; i >= 0; i--) {
		const { choice, from } = steps[i][gate];
		written.unshift({ ticks: choice.ticks, gate: choice.gate });
		gate = from;
	}

	return written;
}
