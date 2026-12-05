/** `fixtest`: a setting that carries into the repeat, written again where the loop starts, reset, or switched back. */

import { section } from "../harness";
import { expectFix, expectNoFix } from "./support";

section("the first pass's tempo is written again after the /");
expectFix("tempo", "#amk 4\n#0 t60 / o4 c4 t80 c4", "SST0510", "#amk 4\n#0 t60 / t60 o4 c4 t80 c4");
expectFix("default tempo", "#amk 4\n#0 / o4 c4 t80 c4", "SST0510", "#amk 4\n#0 / t53 o4 c4 t80 c4");
expectFix(
	"tempo, two channels",
	"#amk 4\n#0 t60 / o4 c4 c4\n#1 / o4 c4 t80 c4",
	"SST0510",
	"#amk 4\n#0 t60 / t60 o4 c4 c4\n#1 / o4 c4 t80 c4",
);

section("the first pass's channel or song setting is written again after its /");
expectFix("volume", "#amk 4\n#0 v200 / o4 c4 v150 c4", "SST0511", "#amk 4\n#0 v200 / v200 o4 c4 v150 c4");
expectFix("master volume", "#amk 4\n#0 w200 / o4 c4 w150 c4", "SST0512", "#amk 4\n#0 w200 / w200 o4 c4 w150 c4");
expectNoFix("back to the start value", "#amk 4\n#0 / o4 c4 v150 c4", "SST0511");

section("a transposition is written on the channel whose first note of the loop hears it");
expectFix(
	"an $E4 $00 another channel runs too late",
	"#amk 4\n#0 o4 c4 $E4 $05 d4\n#1 $E4 $00 r4 r4",
	"SST0512",
	"#amk 4\n#0 o4 $E4 $00 c4 $E4 $05 d4\n#1 $E4 $00 r4 r4",
);
expectFix(
	"an $E4 another channel runs too late",
	"#amk 4\n#0 o4 c4 d4\n#1 $E4 $05 r4 r4",
	"SST0512",
	"#amk 4\n#0 o4 $E4 $05 c4 d4\n#1 $E4 $05 r4 r4",
);
expectFix(
	"an $E4 partway through",
	"#amk 4\n#0 o4 c4 d4\n#1 r4 $E4 $05 r4",
	"SST0512",
	"#amk 4\n#0 o4 $E4 $00 c4 d4\n#1 r4 $E4 $05 r4",
);

section("a velocity table is written where the channel reads its q");
expectFix(
	"a velocity table another channel sets too late",
	"#amk 4\n#0 q7F o4 c4 / q7F d4 e4\n#1 r4 / $FA $06 $00 r4 r4",
	"SST0512",
	"#amk 4\n#0 q7F o4 c4 / $FA $06 $00 q7F d4 e4\n#1 r4 / $FA $06 $00 r4 r4",
);
expectFix(
	"a velocity the loop's first note keeps",
	"#amk 4\n#0 q7F o4 c4 / d4 $FA $06 $00 q7E e4 q7F f4",
	"SST0512",
	"#amk 4\n#0 q7F o4 c4 / $FA $06 $01 q7F d4 $FA $06 $00 q7E e4 q7F f4",
);
expectNoFix(
	"a kept velocity whose table changed before the loop",
	"#amk 4\n#0 q7F o4 c4 $FA $06 $00 / d4 e4 q7E f4 q7F f4",
	"SST0512",
);

section("remote code carried over is cancelled with the reset the message names");
expectFix(
	"remote key-on",
	"#amk 4\n(!1)[$E7 $FF]\n#0 / o4 c4 (!1, -1) c4",
	"SST0511",
	"#amk 4\n(!1)[$E7 $FF]\n#0 / (!!-1) o4 c4 (!1, -1) c4",
);

section("a toggle switched an odd number of times is switched again at the song's end");
expectFix("legato", "#amk 4\n#0 / o4 c4 $F4 $01 c4", "SST0511", "#amk 4\n#0 / o4 c4 $F4 $01 c4\n$F4 $01");
