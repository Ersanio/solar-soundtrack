/**
 * How an engine lets its notes go. Most key a voice off and leave the fall to the DSP; some, as Capcom's do, set a
 * falling `GAIN` at the note's gate instead and key off only as the next note is due. That fall is no envelope
 * moving inside a note but its release, which AddmusicK's driver does as well: remote code run at the key-off.
 */

import type { TraceNote } from "@amk/core/dsp-trace";

/** Frames into a note in which its envelope is still being set up. */
const SETTING_UP = 256;
/** Frames before a note's end in which what is written is the next one's. */
const NEXT_NOTE = 640;
/** The notes of a voice, and the share of them, one `GAIN` has to let go to be how the engine does it. */
const LEAST = 4;
const SHARE = 0.1;

type EnvelopeWrite = TraceNote["envelopes"][number];

/** Whether an envelope is a `GAIN` that falls: `$80` to `$BF`, evenly or by a share of itself. */
const falls = ({ adsr1, gain }: EnvelopeWrite): boolean => (adsr1 & 0x80) === 0 && gain >= 0x80 && gain < 0xc0;

/** The write a note is let go with: the first of the falls it closes on, or `null`. */
function closingFall(note: TraceNote): EnvelopeWrite | null {
	const writes = note.envelopes.filter(({ frame }) => frame > note.frame + SETTING_UP && frame < note.end);
	let from = 0;
	writes.forEach((write, i) => {
		if (!falls(write) && write.frame < note.end - NEXT_NOTE) {
			from = i + 1;
		}
	});
	return writes.slice(from).find(falls) ?? null;
}

/**
 * The notes with each one its engine lets go by a fall of `GAIN` ended where that starts, and the `GAIN` of
 * each such note. A fall only a few notes of a voice close on is theirs, and stays in them.
 */
export function letGo(notes: readonly TraceNote[]): { notes: TraceNote[]; releases: Map<TraceNote, number> } {
	const closing = notes.map(closingFall);
	const voices = new Map<number, number>();
	const counts = new Map<string, number>();
	const idOf = (note: TraceNote, gain: number): string => `${note.voice}:${gain}`;
	notes.forEach((note, i) => {
		voices.set(note.voice, (voices.get(note.voice) ?? 0) + 1);
		const fall = closing[i];
		if (fall) {
			const id = idOf(note, fall.gain);
			counts.set(id, (counts.get(id) ?? 0) + 1);
		}
	});

	const releases = new Map<TraceNote, number>();
	const cut = notes.map((note, i) => {
		const fall = closing[i];
		const least = Math.max(LEAST, (voices.get(note.voice) ?? 0) * SHARE);
		if (!fall || (counts.get(idOf(note, fall.gain)) ?? 0) < least) {
			return note;
		}

		const { frame: end, gain } = fall;
		const until = <T extends { frame: number }>(points: readonly T[]): T[] => points.filter(({ frame }) => frame < end);
		const ended: TraceNote = {
			...note,
			end,
			keyedOff: true,
			pitches: until(note.pitches),
			volumes: until(note.volumes),
			envelopes: until(note.envelopes),
			levels: until(note.levels),
		};
		releases.set(ended, gain);
		return ended;
	});
	return { notes: cut, releases };
}
