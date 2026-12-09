/** `trackertest`: the tracker's stored settings read back field by field, a recording's two among them. */

import "../localize";
import { readTrackerSettings } from "../../web/src/app/editor/views/tracker/tracker-settings";
import { check, section } from "../harness";

const KEY = "solar-soundtrack.tracker";
const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
	configurable: true,
	value: {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => store.set(key, value),
		removeItem: (key: string) => store.delete(key),
	},
});

function readWith(stored: unknown): ReturnType<typeof readTrackerSettings> {
	store.set(KEY, JSON.stringify(stored));
	return readTrackerSettings();
}

section("recording");

const fresh = readWith(null);
check("Play the song starts off, as the roll's does", fresh.playSong === false);
check("a chord starts on no other channel", fresh.chordChannels.length === 0);

check("Play the song is read back", readWith({ playSong: true }).playSong === true);
check("a Play the song that is not a boolean is not", readWith({ playSong: "yes" }).playSong === false);

const chord = readWith({ chordChannels: [5, 2, 5] }).chordChannels;
check("chord channels are read back once each, ascending", chord.join() === "2,5", chord.join());
for (const junk of [[1, 8], [1, -1], [1, 2.5], [1, "2"], "1,2"]) {
	const read = readWith({ chordChannels: junk }).chordChannels;
	check(`chord channels ${JSON.stringify(junk)} are not read in part`, read.length === 0, read.join());
}

check("the other settings still read beside them", readWith({ playSong: true, octave: 5 }).octave === 5);
