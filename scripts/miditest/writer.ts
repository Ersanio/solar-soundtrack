/** `miditest`: the song the MIDI Import dialog's worker writes — on the stock instruments, on a sound bank resampled into the room left, and off the bank again, from copies of what it is sent. */

import { readMidi } from "@amk/import/midi";
import { MidiWriter } from "../../web/src/app/state/import-writer/midi";
import { check, section } from "../harness";
import { kitOf, writtenAlike } from "../import-writers";
import { GM_BANK } from "./bank-options";
import { driver, note, program, smf } from "./support";

const kit = kitOf(driver);
const Q = 96;
const midi = readMidi(
	smf([[program(0, 0, 0), ...[60, 62, 64, 65].flatMap((key, i) => note(i * Q, 0, key, Q))], note(0, 1, 48, 4 * Q)]),
);
const CHOICES = {
	grid: 3,
	keep: midi.suggested,
	instruments: new Map<string, number>(),
	drums: new Map(),
	echo: true,
	share: false,
	loop: "song" as const,
	onBank: false,
	programs: new Map<string, number>(),
	stockDrums: new Set<number>(),
	ranges: Infinity,
	optimized: false,
};

section("writer: on the stock instruments, and on a bank");
{
	const source = { midi, fileName: "song.mid", bank: GM_BANK };
	const { written: stock } = writtenAlike("stock", MidiWriter, kit, source, CHOICES);
	check("a bank that is off plays no part", stock.brrs.length === 0 && stock.candidate.song !== null);
	const without = new MidiWriter({ ...source, bank: null }).write(kit, CHOICES);
	check("and leaves the text what it is with none", without.text === stock.text);

	const { written, writer } = writtenAlike("bank", MidiWriter, kit, source, { ...CHOICES, onBank: true });
	check("on it the song plays its samples", written.brrs.length > 0 && written.candidate.song !== null);
	check(
		"each encoded, named after the file, and all of them fitting",
		written.brrs.every((b) => b.name.startsWith("song ") && b.bytes.length === b.size + 2) &&
			(written.candidate.free ?? -1) >= 0,
		`${written.brrs.map((b) => b.name).join()}, ${written.candidate.free} free`,
	);
	check("off again it is the stock song", writer.write(kit, CHOICES).text === stock.text);
	const none = writer.write(kit, { ...CHOICES, keep: [] });
	check("with no part kept there is no song", none.candidate.song === null && none.candidate.error === null);
}
