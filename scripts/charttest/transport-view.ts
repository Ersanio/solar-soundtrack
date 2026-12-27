/**
 * `charttest`: the transport's mixer and playhead, the playhead dropping what a
 * mid-update read of ARAM invents, the bytes a sounding note was emitted as, and the seconds estimate for a song the walk
 * could not read.
 */

import "../localize";
import {
	channelStates,
	estimatedSecondsAt,
	noteBytes,
	silencedMask,
	silencedReason,
	soleAudible,
	soundingBytes,
	soundingNotes,
	soundingSpans,
} from "../../web/src/app/state/transport-view";
import { check, section } from "../harness";

section("the transport's mixer and playhead, which a browser cannot be made to show");
{
	// Solo clears the mutes outright rather than holding them: what the buttons
	// show is always what is heard.
	check("no mutes and no solo silences nothing", silencedMask(0, null) === 0);
	check("a mute mask passes through", silencedMask(0b0000_0101, null) === 0b0000_0101);
	check(
		"solo silences everything else, mutes included",
		silencedMask(0b1111_1111, 3) === 0b1111_0111,
		silencedMask(0b1111_1111, 3).toString(2),
	);

	const sizes = [40, 0, 12, 0, 0, 0, 0, 9];
	const rows = channelStates(sizes, 0, null);
	check("only channels the song writes to get a row", rows.length === 3, rows.map((r) => r.index).join(","));
	check("and they keep their own indices", rows.map((r) => r.index).join(",") === "0,2,7");
	check(
		"all audible with nothing muted",
		rows.every((r) => r.audible),
	);

	const muted = channelStates(sizes, 0b0000_0001, null);
	check("a muted channel reads muted and inaudible", muted[0].muted && !muted[0].audible);
	check("  and leaves the others alone", muted[1].audible && muted[2].audible);

	const soloed = channelStates(sizes, 0b0000_0001, 2);
	check("under solo only that channel is audible", soloed.filter((r) => r.audible).length === 1);
	check("  and it is the soloed one", soloed.find((r) => r.audible)?.index === 2);
	// The mute survives in the button's state even while solo overrides it.
	check("  while a mute is still shown as set", soloed[0].muted && !soloed[0].audible);

	// An empty channel keeps no row, whatever its mute state.
	check("an empty channel gets no row even when muted", channelStates([0, 0], 0b11, null).length === 0);

	// What the roll adopts as the channel to edit. Soloing and muting every other
	// channel by hand are one answer, which is the point of asking it over the rows.
	check("nothing muted leaves no sole channel", soleAudible(rows) === null);
	check("a solo leaves the soloed channel", soleAudible(soloed) === 2);
	check(
		"muting every other row by hand leaves the same one",
		soleAudible(channelStates(sizes, 0b1000_0001, null)) === 2,
	);
	check("one mute short of that leaves none", soleAudible(muted) === null);
	check("muting every row leaves none", soleAudible(channelStates(sizes, 0b1000_0101, null)) === null);
	check("a song with one channel leaves that one", soleAudible(channelStates([40], 0, null)) === 0);
	check("and a song with no channels at all leaves none", soleAudible(channelStates([], 0, null)) === null);

	check("a mute is reported as a mute", silencedReason(3, null) === "channel 3 is muted");
	check("  and a solo names the channel that has it", silencedReason(3, 5) === "only channel 5 is soloed");
}

section("the playhead drops what a mid-update read of ARAM invents");
{
	// `noteAddressAt` finds the last note *before* the pointer, because the
	// driver's read pointer has already stepped past the note it is sounding —
	// so every pointer below sits just after the entry it should resolve to.
	const span = (start: number) => ({ start, end: start + 1, line: 1 });
	const map = [
		{ address: 0x100, channel: 0, span: span(10), written: 0, note: 0 },
		{ address: 0x200, channel: 1, span: span(20), written: 0, note: 0 },
		{ address: 0x300, channel: 8, span: span(30), written: 0, note: 0 },
	] as unknown as Parameters<typeof soundingSpans>[0];
	const starts = (pointers: number[], silenced = 0) =>
		soundingSpans(map, pointers, silenced)
			.map((s) => s.start)
			.join(",");

	check("each voice decorates its own note", starts([0x150, 0x250, 0, 0, 0, 0, 0, 0]) === "10,20");

	// Voice 1's pointer landing in voice 0's region is the artefact: reading ARAM
	// between the driver's writes, never a real thing to draw.
	check("a pointer in another voice's region is dropped", starts([0, 0x150, 0, 0, 0, 0, 0, 0]) === "");

	// The loop block is the exception, and has to be: a subroutine's notes belong
	// to whichever voice called it.
	check("but the loop block is kept for any voice", starts([0x350, 0, 0, 0, 0, 0, 0, 0]) === "30");

	check(
		"two voices in one subroutine decorate it once",
		soundingSpans(map, [0x350, 0x350, 0, 0, 0, 0, 0, 0], 0).length === 1,
	);

	check("a silenced voice is not drawn", starts([0x150, 0x250, 0, 0, 0, 0, 0, 0], 0b0000_0001) === "20");
	check("a voice that has not started is not drawn", starts([0, 0, 0, 0, 0, 0, 0, 0]) === "");
	check("a pointer before every note resolves to nothing", starts([0x010, 0, 0, 0, 0, 0, 0, 0]) === "");

	// Addresses ascend where the spans do not, so the sort is doing the work.
	const jumbled = [
		{ address: 0x100, channel: 0, span: span(40), written: 0, note: 0 },
		{ address: 0x200, channel: 1, span: span(15), written: 0, note: 0 },
	] as unknown as Parameters<typeof soundingSpans>[0];
	const sorted = soundingSpans(jumbled, [0x150, 0x250, 0, 0, 0, 0, 0, 0], 0).map((s) => s.start);
	check("spans come back in document order", sorted.join(",") === "15,40", sorted.join(","));
}

section("the bytes a sounding note was emitted as");
{
	const base = 0x1000;
	type Entry = Parameters<typeof noteBytes>[2];
	const entryAt = (at: number, note: number, channel = 0) =>
		({ address: base + at, note, channel }) as unknown as Entry;
	/** The extent of the note at `at`, among the entries at `others`. */
	const extent = (bytes: number[], at: number, note: number, others: number[] = []) => {
		const notes = new Map([at, ...others].map((n) => [base + n, entryAt(n, note)]));
		const range = noteBytes(Uint8Array.from(bytes), base, entryAt(at, note), notes);
		return range ? `${range.start}-${range.end}` : "none";
	};

	check("a duration and its note", extent([0x18, 0xa4, 0x00], 0, 0xa4) === "0-2");
	check("a duration, a q and its note", extent([0x18, 0x7f, 0xa4, 0x00], 0, 0xa4) === "0-3");
	check("a note under the last duration is one byte", extent([0x18, 0xa4, 0xa6, 0x18, 0xa7], 2, 0xa6, [3]) === "2-3");
	check("a long note keeps its ties", extent([0x60, 0xa4, 0xc6, 0x30, 0xc6, 0x18, 0xa6], 0, 0xa4, [5]) === "0-5");
	check("a tie with an entry of its own is left out", extent([0x18, 0xa4, 0x18, 0xc6, 0x00], 0, 0xa4, [2]) === "0-2");
	check("a command after a note is left out", extent([0x18, 0xa4, 0xdd, 0x00, 0x0c, 0xa6], 0, 0xa4) === "0-2");
	check("the $00 that ends the data is no duration", extent([0x18, 0xa4, 0x00, 0xc6], 0, 0xa4) === "0-2");
	check("a note at the end of the data stops there", extent([0x18, 0xa4], 0, 0xa4) === "0-2");
	check("a note of no ticks has no bytes", extent([0xe7, 0xff, 0x18, 0xa6], 0, 0xa4) === "none");

	// Voices 1 and 3 inside one subroutine, voice 0 on a note of its own.
	const data = Uint8Array.from([0x18, 0xa4, 0x00, 0x18, 0xa6, 0x00]);
	const map = [entryAt(0, 0xa4), entryAt(3, 0xa6, 8)];
	const sounding = soundingNotes(map, [base + 2, base + 5, 0, base + 5, 0, 0, 0, 0], 0);
	const lit = soundingBytes(data, base, new Map(map.map((entry) => [entry.address, entry])), sounding);
	check(
		"voices on one note are one run of bytes that names them all",
		lit.map((note) => `${note.start}-${note.end}:${note.voices.join("+")}`).join(" ") === "0-2:0 3-5:1+3",
	);
}

section("the seconds estimate for a song the walk could not read");
{
	const pass = { introTicks: 96, loopTicks: 192, introSeconds: 2, mainSeconds: 6 };

	check("tick 0 is second 0", estimatedSecondsAt(pass, 0) === 0);
	check("the intro is exact at its end", estimatedSecondsAt(pass, 96) === 2);
	check("and the pass is exact at its end", estimatedSecondsAt(pass, 288) === 8);
	check("halfway through the intro is half its seconds", estimatedSecondsAt(pass, 48) === 1);
	check("halfway round the loop is half of the main", estimatedSecondsAt(pass, 192) === 5);

	// Two straight lines, so it never runs backwards even though it bends.
	let backwards = "";
	for (let tick = 1; tick <= 288; tick++) {
		if (estimatedSecondsAt(pass, tick) < estimatedSecondsAt(pass, tick - 1)) {
			backwards += ` ${tick}`;
		}
	}

	check("it never runs backwards", backwards === "", backwards);

	// A song with no loop stops at the intro rather than extrapolating past it.
	const once = { introTicks: 96, loopTicks: 0, introSeconds: 2, mainSeconds: 0 };
	check("a song that does not loop holds at its end", estimatedSecondsAt(once, 500) === 2);
	check(
		"an intro-less song is all loop",
		estimatedSecondsAt({ introTicks: 0, loopTicks: 100, introSeconds: 0, mainSeconds: 4 }, 50) === 2,
	);
}
