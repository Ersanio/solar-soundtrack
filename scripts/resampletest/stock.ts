/** Stock instruments given entries of their own: every one of them, in every place an `@` can stand. */

import { check, section } from "../harness";
import { STOCK, TABLES, difference, move, refusal, rewritten, song } from "./support";

const COPY = "copy.brr";
/** The stock file an instrument plays under `#default`. */
const fileOf = (n: number): string => STOCK[(n < 21 ? TABLES.melodic[n] : TABLES.percussion[n - 21]).srcn];

/** Rewrites `text` both ways, in place and onto a copy, and holds it to what it played. */
function holds(name: string, text: string, file: string, files: readonly string[] = [COPY]): void {
	const before = song(text, files);
	check(`${name}: the song compiles`, before.result.ok, before.result.diagnostics.map((d) => d.message).join("; "));
	if (!before.result.ok) {
		return;
	}

	for (const to of [file, COPY]) {
		const label = `${name}${to === file ? "" : ", onto a copy"}`;
		const done = rewritten(label, text, files, [move(file, 1, to)]);
		if (!done) {
			continue;
		}

		const off = difference(before, done.song, { file, to });
		check(`${label}: plays the same`, off === "", off);
		check(
			`${label}: no stock instrument is left on it`,
			done.song.timeline!.notes.every((note) => {
				const n = note.state.instrument ?? 0;
				return (
					n >= 30 ||
					(done.song.result.sampleList ?? [])[(n < 21 ? TABLES.melodic[n] : TABLES.percussion[n - 21]).srcn] !== file
				);
			}),
		);
		const tuned = rewritten(`${label}, at half`, text, files, [move(file, 0.5, to)]);
		if (tuned) {
			const cents = difference(before, tuned.song, { file, to, ratio: 0.5, cents: 8 });
			check(`${label}, at half: keeps its pitch`, cents === "", cents);
		}
	}
}

section("@0-@18");
for (let n = 0; n <= 18; n++) {
	holds(`@${n}`, `#amk 4\n#0 t40 o4 l8 @${n} c d+ [ e f ]3 (1)[ @${n} o3 g ]2 a\n#1 (1)2 @1 o4 c2\n`, fileOf(n));
	holds(`@${n} under h`, `#amk 4\n#0 t40 o4 l8 @${n} c h3 d e\n`, fileOf(n));
}

section("@21-@29");
for (let n = 21; n <= 29; n++) {
	holds(
		`@${n}`,
		`#amk 4\n#0 t40 o4 l8 @${n}c d @${n} c @0 e > f [ @${n}c8 r8 ]4 (1)[ @${n}a @1 g ]2 < b\n#1 (1)2 o5 c2\n`,
		fileOf(n),
	);
	holds(`@${n} kept on #6`, `#amk 4\n#6 t40 o4 l8 @${n} c d e4^8 r > c [ d e ]2 @1 f < g\n`, fileOf(n));
	holds(`@${n} under h`, `#amk 4\n#0 t40 o4 l8 h-5 @${n}c @2 d h0 @${n}c e\n`, fileOf(n));
}

section("The text a drum is left as");
{
	const done = rewritten("a kit", `#amk 4\n#7 o4 l8 @29c c c4 r c\n`, [], [move(fileOf(29))]);
	const line = done?.song.text.split("\n").find((each) => each.startsWith("#7"));
	check(
		"the instrument and the octave are stated once",
		line === "#7 o4 l8 @30f+ f+ f+4 r f+" || /^#7 o4 l8 @30 ?(o\d)?\S+ \S+ \S+4 r \S+$/.test(line ?? ""),
		line,
	);
}

section("Elsewhere an instrument is named");
{
	const lead = fileOf(8);
	holds("$DA", `#amk 4\n#0 t40 o4 $DA $08 c4 [ $DA $01 d8 $DA $08 e8 ]2\n`, lead);
	holds("an @@", `#amk 4\n#0 t40 o4 @@8 c4\n`, lead);
	holds("an envelope of its own", `#amk 4\n#0 t40 o4 @8 $ED $7F $E0 c4 d4 @8 e4\n`, lead);
	holds("a drum's envelope between hits", `#amk 4\n#6 t40 o4 @29 c8 $ED $7F $E0 c8 c8\n`, fileOf(29));
	holds("no @ at all", `#amk 4\n#0 t40 o4 c4 d4\n#1 o3 e2\n`, fileOf(0));
	holds("a slide to a note", `#amk 4\n#0 t40 o4 @2 c4 $DD $00 $18 e d4\n`, fileOf(2));
	holds(
		"a load and a copied entry",
		`#amk 4\n#instruments\n{\n\t@8 $FF $E0 $7F $1E $00\n}\n#0 t40 o4 @30 c4 (@8, $1E) d4 @8 e4\n`,
		lead,
	);
	holds("a list of its own", `#amk 4\n#samples { #default "copy.brr" }\n#0 t40 o4 @8 c4 @21c4 @13 d4\n`, lead);
	holds("CRLF", `#amk 4\r\n#samples\r\n{\r\n\t#default\r\n}\r\n#0 t40 o4 @8 c4\r\n`, lead);
	holds("a repeat", `#amk 4\n#0 t40 o4 @8 c4 / @8 d4 @1 e4\n`, lead);
	holds("remote code", `#amk 4\n(!1)[ $DA $08 ]\n#0 t40 o4 @1 (!1, 1, 24) c4 d4\n`, lead);
}

section("What is refused");
{
	const macro = `#amk 4\n"KICK=@21c8"\n#0 t40 o4 KICK KICK\n`;
	check("a hit out of a replacement", refusal(macro, [], [move(fileOf(21), 0.5)]) === "unreachable");
	const gone = `#amk 4\n#0 o4 @8 c4 d\n`;
	check("a song naming a sample it has not got", refusal(`${gone}@99`, [], [move(fileOf(8), 0.5)]) === "errors");
}
