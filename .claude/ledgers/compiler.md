# Decisions already made: `.claude/rules/compiler.md`

The ledger of `.claude/rules/compiler.md`: each entry is a design that was built or considered there
and moved away from, with the reason. The rule carries one index line per entry.

- **Mirroring the parser's `$DD` lookahead in `step` as a lookahead** — `$DD`'s last parameter may be
  a written note, and `parseHexCommand` settles that by reading ahead over spaces, newlines,
  `o<int>`, `<` and `>` (Music.cpp:2012-2042). Its `skipSpaces` crosses line breaks and `step` may
  not read another line, so a scanner that quietly did would pass a whole-document test and
  mis-colour text after a restart, which is the one property `tokentest` exists to hold. It is a
  deferred flag instead (`ScanState.ddTarget`), raised where the lookahead would begin and answered
  by whichever token arrives, and **cleared by default** — ending at anything the parser's loop does
  not name is the rule itself, so `|`, `{`, a marker and every arm added later are right by
  construction rather than by a list. Not one flag either: `getInt` skips no spaces, so `o5` carries
  the lookahead on where `o 5` and a bare `5` end it, and `ddTargetOctave` is what tells the two
  apart — set only when the digits are the next character, which is what keeps it inside one line
  and out of the approximation `awaitingAmkVersion` has to make.
- **Filing every parser diagnostic, a repeat of the same finding at the same span included** — sound
  while `pos` is advancing, since text the author wrote cannot raise one span twice, and it made the
  problems list the second freeze once `SST0731` stopped the first. A song growing until the
  expansion ceiling stops it reports whatever its expansion is made of once per round, and `spanAt`
  collapses every copy onto the one character that was typed: `"1=[q7F @0 a1]"` filed the same
  "cannot nest" error 6,553 times, which CodeMirror underlines and `amk-diagnostics-list` renders a
  row each of. `report` is the one place a diagnostic is filed and it drops a repeat of the same
  code, span and message — six thousand of those are one finding. Not a cap on how many diagnostics
  a parse may hold, which would lose the six-hundredth real error in a song that has one.
- **A Normalize button, and the parse trace and walk-comparison oracle behind it** — eight
  text-to-text passes over a trace of the parser's state at every dispatch, each result compiled,
  walked and compared against the walk of the original before the document was touched, offered on
  both toolbars and beside every refusal in the roll. It was written to make a song editable in the
  piano roll, and the roll went the other way: it took loops over in place, reads a note's octave
  off its own byte and its length off its own text, and no roll code ever read the trace or the
  oracle. What was left was four refusals it could clear — `&`, `"name=value"`, `{ }` and music
  above the first `#N` — for some 2,800 lines, a trace the parser gathered on request, and a button
  standing beside a dozen refusals it could not clear. The roll edits the song as written and says
  what it refuses; the parser records the command map and nothing else. Its `SST06xx` codes went
  with it; the band now holds the command findings, which is safe because no stored suppression
  is older than the retirement and the renumbering reset them all.
- **Refusing a `(!n, type)` whose body was never recorded, as AMK0115** — it turned away `(!0, 0)`,
  which is how a song switches its remote code off, and AddmusicK has no such check:
  `Music.cpp:1116-1122` writes `loopPointers[i]` unchecked, and that is `$FFFF` for a label with no
  body (`Music.cpp:290`), which relocation lands on the last channel's terminating `$00`. Types 0, 7
  and 8 never read the address (`Commands.asm:1247-1258`), and the readme says "any code can be
  used". AMK0115 is a label-loop finding (`Music.cpp:1178`) and has no remote form. The call writes
  the same bytes AddmusicK writes, and `SST0712` warns for any other type, where the event runs
  that `$00` and does nothing. `(!0)` is always unrecorded, since `parseLoopStart` keeps only
  `loopLabel > 0` (`Music.cpp:1242-1251`), so even a song that defines it is told.
- **One code per setting that carries into the repeat, worded for that setting** — `SST0511` was the
  fine tune ("starts at $EE $20 instead of $EE $10") and `SST0512` the tremolo, with an on and an off
  variant. Carrying is a property of 24 settings (`repeat-settings.ts`), and that shape needed a code,
  a table row and its own grammar for each. `SST0511` is now any channel setting and `SST0512` any
  song setting, each naming the command as it was written, and only the tempo (`SST0510`) keeps its
  own wording, for the default `t53` a song that sets none plays at. Remote code is the one
  exception, worded by type and naming the reset that cancels it, since "set it back" does not
  tell a porter to write `(!!3)`.
- **Judging remote code at the loop's first rest, as every other setting is** — `r1 (!n, -1) a1`
  and `r1 (!n, 3) a1` with no `/` both warned, and the driver plays their two passes alike: a rest
  runs no key-on code (`main.asm:388-429`), and type 3 has nothing to hold through the rest once the
  read-ahead keys the last note off at the channel's `$00` (`main.asm:3125-3149`). Remote code is
  two settings, one per `$FC` slot, judged at a rest only for the types that count through one (1,
  2, 5), or for 3 and 6 where legato or a channel the phrase change cuts short leaves a note
  sounding into it, and otherwise at the loop's first note.
- **Judging the transposition at the loop tick, as the other song settings are** — `songCarries`
  counted every change on or before `loopTick` as in force for every channel, so
  `#0 c d $E4 $05 e f` / `#1 $E4 $00 r r r r` was quiet while the driver played `#0`'s first note of
  the repeat transposed. A note reads `$43` as it keys on (`main.asm:439-440`) and on any tick the
  voices run lowest first, so an `$E4` a higher channel runs on that tick comes after the note.
  `KEY_ON_SONG_SETTINGS` are judged at each channel's first note of the loop in the walk's own
  order, and the message names the channel to write the command on.
- **Judging the velocity table at the loop tick, as a setting every note reads** — the table is read
  only with a frame's `q` byte and the velocity stands in `$0211+x` until the next one
  (`main.asm:2374-2380`), and the compiler writes no `q` byte after a `/`. So a table changed in
  the loop that no `q` byte reads warned and changed nothing heard, and a table `#1` set after `#0`
  read its `q` at the loop start was quiet while `#0` played its whole loop at another velocity on
  the repeat. `velocityCarry` judges each `q` byte read in the loop in driver order, and a loop
  whose first note reads none against the velocity the pass ended on.
- **Counting a raw `$DA`'s sample as used, on every target** — AddmusicK marks the sample an `@`
  selects (`Music.cpp:888-890`) and no raw `$DA`'s (`#am4`'s `:1982` reads the wrong record), so
  optimisation swaps a sample only a raw `$DA` plays for `EMPTY.brr`. Counting it here kept the
  sample: the editor played the song right while the song AddmusicK built played the next sample's
  data, so the one place a porter can hear the fault was the one place it did not happen. The drop
  is reproduced, `SST0720` names it, and `optimizeSamples` keeps only the raw-only sample AddmusicK
  keeps too, one no group lists.
- **A sample's importance taken from the host alone** — every file had a lock in the sample browser, and
  a name written out in `#samples` was reclaimed when unplayed unless its lock was closed, the lock being a
  plainer sign of intent than a typed filename. AddmusicK loads such a file whatever plays it
  (`Music.cpp:2726`, `globals.cpp:614`) and has no way to say otherwise, so the ARAM shown free was more than
  the real build has, and a song could fit here and not there. The host's mark now stands only for a
  group's `!`.
