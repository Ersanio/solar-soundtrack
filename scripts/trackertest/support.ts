/** What every `trackertest` section shares: a compiled song read as the tracker reads it, and a key written through the roll's planner and read back off the walk. */

import "../localize";
import { commandTimeline } from "../../web/src/app/state/command-timeline";
import type { PlaceContext } from "../../web/src/app/editor/views/piano-roll/percussion";
import { isRefusal, type Refusal } from "../../web/src/app/editor/views/piano-roll/refusal";
import type { EditContext } from "../../web/src/app/editor/views/piano-roll/roll-edit";
import type { Strip } from "../../web/src/app/editor/views/piano-roll/roll-strip";
import { type TrackerKey, trackerEdit } from "../../web/src/app/editor/views/tracker/tracker-edit";
import {
	type CellEffect,
	commandText,
	effectsOf,
	notesByChannel,
	type PatternGrid,
	patternsOf,
	rowsOf,
} from "../../web/src/app/editor/views/tracker/tracker-rows";
import type { WalkNote } from "@amk/spc/song-walk";
import type { Edit } from "@amk/tokens/edits";
import { check } from "../harness";
import { apply, type Built, build, introOf, playable, strip, tailsOf } from "../pianorolltest/support";

export interface Reading {
	source: string;
	built: Built;
	grid: PatternGrid;
	notes: WalkNote[][];
	effects: CellEffect[][];
	context: PlaceContext;
}

/** A song compiled, walked and cut into patterns the way the tracker cuts it. */
export function read(source: string, rowTicks = 12, patternRows = 16): Reading | string {
	const built = build(source);
	if (typeof built === "string") {
		return built;
	}

	const notes = notesByChannel(built.timeline.notes);
	const timed = commandTimeline({
		timeline: built.timeline,
		index: built.index,
		commands: new Map((built.result.commandMap ?? []).map((entry) => [entry.address, entry])),
	});
	return {
		source,
		built,
		grid: patternsOf(playable(built), built.timeline.loopTick, rowTicks, patternRows),
		notes,
		effects: effectsOf(notes, timed, (note) => built.inForce(note.address) ?? []),
		context: {
			noisy: new Set<number>(),
			written: new Map((built.result.noteMap ?? []).map((entry) => [entry.address, entry.written])),
		},
	};
}

/**
 * One channel down one pattern, a row to an entry: the note's name (`>` where it
 * starts inside the row, `+n` where more start there), `OFF` for a note-off, `|`
 * where a note sounds on, `.` for silence; then each command as written, so a
 * row with no commands is its note alone.
 */
export function column(reading: Reading, channel: number, pattern = 0): string[] {
	const rows = rowsOf({ ...reading, pattern });
	return rows.map((row) => {
		const cell = row.cells[channel];
		const name = cell.note
			? `${cell.note.name}${cell.note.offset ? ">" : ""}${cell.crowded > 0 ? `+${cell.crowded}` : ""}`
			: cell.off
				? "OFF"
				: cell.sustain
					? "|"
					: ".";
		const effects = cell.effects.map((effect) => commandText(reading.source, effect.command));
		return [name, ...effects].join(" ");
	});
}

export function expectColumn(
	name: string,
	source: string,
	channel: number,
	want: readonly string[],
	options: { rowTicks?: number; pattern?: number } = {},
): void {
	const reading = read(source, options.rowTicks);
	if (typeof reading === "string") {
		check(`${name}: compiles`, false, reading);
		return;
	}

	const got = column(reading, channel, options.pattern).slice(0, want.length);
	check(name, got.join(" | ") === want.join(" | "), `want ${want.join(" | ")}\n        got  ${got.join(" | ")}`);
}

/**
 * What a channel plays, off the walk: `tick+ticks $written` per note, the
 * written byte off the note map. The walk rather than the map, so a loop body is
 * read once per pass, where it is heard.
 */
export function heard(built: Built, channel: number): string[] {
	const written = new Map((built.result.noteMap ?? []).map((entry) => [entry.address, entry.written]));
	return built.timeline.notes
		.filter((note) => note.channel === channel)
		.map((note) => `${note.tick}+${note.ticks} $${(written.get(note.address) ?? note.note).toString(16)}`);
}

export interface KeyExpectation {
	/** What the channel plays afterwards. */
	plays?: readonly string[];
	/** The key changes nothing. */
	nothing?: boolean;
	/** The key is refused. */
	refused?: boolean;
	/** Substrings the text has to hold afterwards. */
	contains?: string | readonly string[];
	/** The song plays for this many ticks afterwards. */
	playsFor?: number;
	/** The instrument each of the channel's notes plays on afterwards, off the walk. */
	instruments?: readonly (number | null)[];
}

/**
 * A key pressed on a row of a channel, written through `trackerEdit` and the
 * roll's planner, then compiled and walked. Every other channel must play what
 * it played before.
 */
export function expectKey(
	name: string,
	source: string,
	channel: number,
	at: { tick: number; rowTicks?: number },
	key: TrackerKey,
	want: KeyExpectation,
): void {
	expectEdit(
		name,
		source,
		channel,
		(bar, context) => trackerEdit({ strip: bar, context, tick: at.tick, end: at.tick + (at.rowTicks ?? 12), key }),
		want,
	);
}

/** What a writer is handed: the channel's strip and the context a tracker key plans against. */
export type EditWriter = (
	bar: Strip,
	context: Omit<EditContext, "strip" | "frame">,
	source: string,
) => readonly Edit[] | Refusal | null;

/** {@link expectKey} for any writer: what it wrote compiled and walked, every other channel unmoved. */
export function expectEdit(
	name: string,
	source: string,
	channel: number,
	write: EditWriter,
	want: KeyExpectation,
): void {
	const before = build(source);
	if (typeof before === "string") {
		check(`${name}: compiles to begin with`, false, before);
		return;
	}

	const bar = strip(source, before, channel);
	if (typeof bar === "string") {
		check(`${name}: the channel can be edited`, false, bar);
		return;
	}

	const outcome = write(
		bar,
		{
			source,
			targetAMKVersion: before.result.stats?.targetAMKVersion ?? 4,
			songTargetProgram: before.result.stats?.songTargetProgram ?? 0,
			playableTicks: playable(before),
			introTicks: introOf(before),
			channels: tailsOf(source, before),
			inForce: before.inForce,
		},
		source,
	);

	if (want.nothing || want.refused) {
		const what = outcome === null ? "nothing" : isRefusal(outcome) ? `refused: ${outcome.refused}` : "edits";
		check(name, want.nothing ? outcome === null : outcome !== null && isRefusal(outcome), what);
		return;
	}

	if (outcome === null || isRefusal(outcome)) {
		check(`${name}: the key is written`, false, outcome === null ? "nothing to do" : outcome.refused);
		return;
	}

	let after: string;
	try {
		after = apply(source, outcome);
	} catch (error) {
		check(`${name}: the edits apply`, false, String(error));
		return;
	}

	const rebuilt = build(after);
	if (typeof rebuilt === "string") {
		check(`${name}: the result compiles`, false, `${rebuilt}\n        ${JSON.stringify(after)}`);
		return;
	}

	if (want.plays) {
		const got = heard(rebuilt, channel);
		check(
			`${name}: the channel plays what the key asked`,
			got.join(" ") === want.plays.join(" "),
			`want ${want.plays.join(" ")}\n        got  ${got.join(" ")}\n        text ${JSON.stringify(after)}`,
		);
	}

	if (want.instruments) {
		const got = rebuilt.timeline.notes.filter((note) => note.channel === channel).map((note) => note.state.instrument);
		check(
			`${name}: the notes play on the instruments asked`,
			got.join() === want.instruments.join(),
			`want ${want.instruments.join()}
        got  ${got.join()}
        text ${JSON.stringify(after)}`,
		);
	}

	for (let other = 0; other < 8; other++) {
		if (other === channel) {
			continue;
		}

		const was = heard(before, other).join(" ");
		const now = heard(rebuilt, other).join(" ");
		if (was !== "" || now !== "") {
			check(`${name}: channel ${other} is left alone`, was === now, `was ${was}\n        now ${now}`);
		}
	}

	for (const text of typeof want.contains === "string" ? [want.contains] : (want.contains ?? [])) {
		check(`${name}: the text holds ${JSON.stringify(text)}`, after.includes(text), JSON.stringify(after));
	}

	if (want.playsFor !== undefined) {
		check(
			`${name}: the song plays for ${want.playsFor} ticks`,
			playable(rebuilt) === want.playsFor,
			String(playable(rebuilt)),
		);
	}
}
