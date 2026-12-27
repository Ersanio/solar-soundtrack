/** `miditest`: the song the MIDI Import dialog's worker writes — on the stock instruments, on a sound bank resampled into the room left, off the bank again, and with its repeats looped, from copies of what it is sent. */

import { readMidi } from "@amk/import/midi";
import { alike } from "../../web/src/app/util/alike";
import { MidiWriter } from "../../web/src/app/state/import-writer/midi";
import { check, section } from "../harness";
import { kitOf, writtenAlike } from "../import-writers";
import { GM_BANK } from "./bank-options";
import { driver, note, problems, program, smf, song } from "./support";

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
	loopRepeats: false,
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

section("writer: Loop Repeated Music");
{
	const phrase = (bar: number) =>
		[60, 64, 67, 64, 62, 65, 69, 65].flatMap((key, i) => note((bar * 8 + i) * (Q / 2), 0, key, Q / 2));
	const repeating = readMidi(smf([[program(0, 0, 0), ...Array.from({ length: 12 }, (_, bar) => phrase(bar)).flat()]]));
	const source = { midi: repeating, fileName: "song.mid", bank: GM_BANK };
	const choices = { ...CHOICES, keep: repeating.suggested };
	const flat = new MidiWriter(source).write(kit, choices);
	check("off, the song is written flat", flat.saved === 0 && !flat.text.includes("]"));
	for (const onBank of [false, true]) {
		const where = onBank ? "on a bank" : "on the stock instruments";
		const { written: looped } = writtenAlike(`looped ${where}`, MidiWriter, kit, source, {
			...choices,
			onBank,
			loopRepeats: true,
		});
		check(
			`${where} a phrase that comes round is looped`,
			looped.saved > 0 && looped.text.includes("]"),
			`${looped.saved}`,
		);
		check(
			`${where} it plays as many notes`,
			looped.candidate.channelNotes.get(0) === flat.candidate.channelNotes.get(0) &&
				flat.candidate.channelNotes.get(0) === 96,
			`${looped.candidate.channelNotes.get(0)}`,
		);
		const raised = problems(
			song(
				looped.text,
				looped.brrs.map((brr) => brr.name),
			),
		);
		check(`${where} it raises nothing`, raised.length === 0, raised.join("; "));
	}
}

section("writer: choices that say the same");
{
	const said = () => ({ ...CHOICES, programs: new Map([["0", 3]]), stockDrums: new Set([36]) });
	check("a copy says the same", alike(said(), structuredClone(said())));
	check(
		"another map, set, list or number does not",
		[{ programs: new Map([["0", 4]]) }, { stockDrums: new Set([36, 38]) }, { keep: [] }, { grid: 6 }].every(
			(change) => !alike(said(), { ...said(), ...change }),
		),
	);
	check(
		"nor one that leaves something out, or says it as undefined",
		!alike({ a: 1, b: undefined }, { a: 1 }) && !alike({ a: 1, b: undefined }, { a: 1, c: undefined }),
	);
	check(
		"nor an empty map for an empty set or list",
		!alike(new Map(), new Set()) && !alike([], new Set()) && !alike([], {}),
	);
}
