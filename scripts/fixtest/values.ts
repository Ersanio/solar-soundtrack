/** `fixtest`: a still vibrato's depth zeroed, a fade over 0 ticks given 1, `y`'s surround written as it compiles, an echo delay masked to what the driver plays, a `$F5`'s last coefficient a step off `$80`, a tremolo depth that freezes the song written `$FE`, a tempo of 255 written 254, and a raw `$DA` written as its `@`. */

import { check, section } from "../harness";
import { expectFix, expectNoFix, sameBytes, song } from "./support";

section("a vibrato or tremolo of rate 0 has its depth zeroed where a note keys on next");
expectFix("$DE", "#amk 2\n#0 @0 $DE $00 $00 $40 o4 c4", "SST0610", "#amk 2\n#0 @0 $DE $00 $00 $00 o4 c4");
expectFix("$E5", "#amk 2\n#0 @0 $E5 $00 $00 $40 o4 c4", "SST0610", "#amk 2\n#0 @0 $E5 $00 $00 $00 o4 c4");
expectFix("p, two arguments", "#amk 2\n#0 @0 p0,64 o4 c4", "SST0610", "#amk 2\n#0 @0 p0,0 o4 c4");
expectFix("p, three", "#amk 2\n#0 @0 p24,0,64 o4 c4", "SST0610", "#amk 2\n#0 @0 p24,0,0 o4 c4");

section("but not before a tie, which holds the phase a vibrato before it reached, nor before a bracket");
expectNoFix("before a tie", "#amk 2\n#0 @0 o4 $DE $00 $10 $40 c4 $DE $00 $00 $40 ^4 d4", "SST0610");
expectNoFix("before a loop bracket", "#amk 2\n#0 @0 o4 [c4 $DE $00 $00 $40]2", "SST0610");
expectNoFix("a depth a replacement wrote", '#amk 2\n"dep=$40"\n#0 @0 $DE $00 $00 dep o4 c4', "SST0610");

section("a fade over 0 ticks is given 1, in the spelling it was written in");
expectFix("v", "#amk 4\n#0 @0 v0,200 o4 c4", "SST0611", "#amk 4\n#0 @0 v1,200 o4 c4");
expectFix("t", "#amk 4\n#0 @0 t0,200 o4 c4", "SST0611", "#amk 4\n#0 @0 t1,200 o4 c4");
expectFix("$E8", "#amk 4\n#0 @0 $E8 $00 $C8 o4 c4", "SST0611", "#amk 4\n#0 @0 $E8 $01 $C8 o4 c4");
expectFix("$F2", "#amk 4\n#0 @0 $F2 $00 $10 $10 o4 c4", "SST0611", "#amk 4\n#0 @0 $F2 $01 $10 $10 o4 c4");
expectNoFix("a duration a replacement wrote", '#amk 4\n"dur=$00"\n#0 @0 $E8 dur $C8 o4 c4', "SST0611");

section("y's surround is written as the byte AddmusicK compiles it to, and plays the same");
for (const [name, from, to] of [
	["a 2 on the left", "y10,2,0", "y10,0,0"],
	["a 2 on the right", "y10,0,2", "y10,1,0"],
	["a 2 on both", "y10,2,2", "y10,1,0"],
	["a 2 on the right and a 1 on the left", "y10,1,2", "y10,1,0"],
] as const) {
	const before = `#amk 4\n#0 @0 ${from} o4 c4`;
	const after = expectFix(name, before, "SST0701", `#amk 4\n#0 @0 ${to} o4 c4`);
	check(`${name}: the same bytes`, sameBytes(song(before), after));
}

expectNoFix("an argument a replacement wrote", '#amk 4\n"two=2"\n#0 @0 y10,0,two o4 c4', "SST0701");

section("an echo delay past $0F is written as the four bits the driver plays");
expectFix("$F1 $12", "#amk 4\n#0 @0 $F1 $12 $40 $01 o4 c4", "SST0634", "#amk 4\n#0 @0 $F1 $02 $40 $01 o4 c4");

section("a $F5's last coefficient of $80 is written $81, and only for that finding");
expectFix(
	"$80",
	"#amk 2\n#0 @0 $F5 $7F $00 $00 $00 $00 $00 $00 $80 o4 c4",
	"SST0632",
	"#amk 2\n#0 @0 $F5 $7F $00 $00 $00 $00 $00 $00 $81 o4 c4",
);
expectNoFix("a sum past SMW's", "#amk 2\n#0 @0 $F5 $7F $7F $00 $00 $00 $00 $00 $00 o4 c4", "SST0632");
expectNoFix(
	"a last tap a replacement wrote",
	'#amk 2\n"lt=$80"\n#0 @0 $F5 $7F $00 $00 $00 $00 $00 $00 lt o4 c4',
	"SST0632",
);

section("a tremolo depth that freezes the song is written $FE, which the read-ahead steps over in line");
expectFix("$FF", "#amk 2\n#0 @0 o4 a8 $E5 $00 $12 $FF a8", "SST0603", "#amk 2\n#0 @0 o4 a8 $E5 $00 $12 $FE a8");
expectFix(
	"a depth that lands on v255's $FF",
	"#amk 2\n#0 @0 o4 a8 $E5 $00 $12 $E7 v255 a8",
	"SST0603",
	"#amk 2\n#0 @0 o4 a8 $E5 $00 $12 $FE v255 a8",
);
expectNoFix("a depth a replacement wrote", '#amk 2\n"dep=$FF"\n#0 @0 o4 a8 $E5 $00 $12 dep a8', "SST0603");

section("a tempo the driver stores as 0 is written 254, in the spelling it was written in");
expectFix("t", "#amk 4\n#0 @0 t255 o4 c4", "SST0605", "#amk 4\n#0 @0 t254 o4 c4");
expectFix("$E2", "#amk 4\n#0 @0 $E2 $FF o4 c4", "SST0605", "#amk 4\n#0 @0 $E2 $FE o4 c4");
expectFix("a t fade's target", "#amk 4\n#0 @0 o4 c4 t60,255 c1", "SST0605", "#amk 4\n#0 @0 o4 c4 t60,254 c1");
expectFix("$E3's target", "#amk 4\n#0 @0 o4 c4 $E3 $30 $FF c1", "SST0605", "#amk 4\n#0 @0 o4 c4 $E3 $30 $FE c1");
expectNoFix("a tempo a replacement wrote", '#amk 4\n"fast=$FF"\n#0 @0 $E2 fast o4 c4', "SST0605");

section("a raw $DA whose sample AddmusicK drops is written as its @, and plays the same");
{
	const before = "#amk 4\n#0 o4 $DA $0E c2";
	const after = expectFix("$DA $0E", before, "SST0720", "#amk 4\n#0 o4 @14 c2");
	check("$DA $0E: the same bytes", sameBytes(song(before), after));
	// On #0 the first note after @21 folds it and clears it, so the @ replaces nothing.
	const cleared = "#amk 4\n#0 o4 @21 c4 $DA $0E d2";
	check(
		"after a drum a note has cleared: the same bytes",
		sameBytes(song(cleared), expectFix("after a cleared drum", cleared, "SST0720", "#amk 4\n#0 o4 @21 c4 @14 d2")),
	);
}

expectNoFix("under #amm, where an @ also clears h", "#amm\n#0 o4 $DA $0E c2", "SST0720");
expectNoFix("a $DA a replacement wrote", '#amk 4\n"ins=$DA $0E"\n#0 o4 ins c2', "SST0720");
expectNoFix(
	"where the next note folds into a drum, which an @ would clear",
	"#amk 4\n#6 o4 @21 c4 $DA $0E d2",
	"SST0720",
);
expectNoFix("nor where a ] brings the drum back from before the [", "#amk 4\n#6 o4 @21 $DA $0E [@0 c4]2 d4", "SST0720");
