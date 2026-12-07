# @amk/tokens

The MML scanner and the command model built on it: syntax highlighting, the command inspector, and
the splices that write an edit back into the source.

Depends on `@amk/core`, and on exactly two modules of `@amk/spc` — `adsr` and `fir` — because
explaining what a byte _means_ needs to know what the hardware does with it: noise in hertz, whether
an echo will run away. Nothing else. No CodeMirror, no Angular, no third-party dependency at all;
`TOKEN_TAGS` holds `@lezer/highlight` tag _names_ as plain strings so the adapter can live in the
app.

| Module                     | What it is                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `tokens.ts`                | The scanner: `step`, `tokenize`, `Command`, `InstrumentDefinition`                                               |
| `edits.ts`                 | Splices that rewrite a command in the source it was scanned from                                                 |
| `dialect.ts`               | What was in force at a point in the song — dialect, tempo, v-table                                               |
| `echo-hazards.ts`          | Diagnostics for an echo that compounds instead of decaying, and a `$F5` the DSP's own sums can wrap on           |
| `command-hazards.ts`       | Bytes that compile clean and then break the song: `$F7`, a stranded or cut-off `$DD`, `$E4`, `$FB`'s loop points |
| `value-hazards.ts`         | One command whose values do nothing or break the song: a rate of 0, a fade over 0, a dead `$F4`/`$FA`, and more  |
| `fir-override.ts`          | Which `$F5`s a later `$F1` loads over, and whether a note plays first                                            |
| `remote-hazards.ts`        | A remote call or `$FC` of no type, a call whose body holds nothing, and one that runs a label loop's body        |
| `arpeggio-count.ts`        | An `$FB` sequence whose count disagrees with the notes written after it, and the count that fits them            |
| `commands/`                | What each argument _means_, in a form a panel can render and edit                                                |
| `commands/availability.ts` | Which dialects will take a command, for a palette asking before the text exists                                  |
| `commands/loops.ts`        | Where a song's brackets are, what each construct repeats, and what it names                                      |
| `commands/remote.ts`       | Remote code calls and resets, read off the text, and the body a call runs                                        |

## A resumable scanner, not a second parser

Two things want to know what is written where: the command inspector, asking "what is under the
caret", and syntax highlighting. Rather than write that twice, the core is a line-oriented stepper
carrying a small copyable state — the shape CodeMirror's `StreamLanguage` wants. `tokenize` is one
wrapper over it; the editor's `mmlLanguage` is the other.

Two properties are load-bearing, and `tokentest` checks both:

1. `step` never looks behind its own `at`, and never at another line. All context crosses a line
   boundary inside `ScanState`. That is what lets CodeMirror restart scanning at any line it likes —
   and a state machine that secretly depended on having seen the top of the file would pass a
   whole-document test and mis-colour text much later.
2. `copyState` is a real copy. CodeMirror keeps one state per line and would otherwise see them all
   mutate together.

**This deliberately does not go through the compiler.** The parser works on preprocessed text —
`preprocess.ts` drops the `#amk` marker, `#define` lines and comments — and maps its spans back to
what the user typed through `origins`, but there are spans to map only once a compile has run.
Scanning the raw text keeps working while the song does not compile, which is most of the time while
someone is typing.

## Where it mirrors the parser, and where it cannot

The dispatch mirrors `Music::parseHexCommand` / `Music::scan` as ported in `parser.ts` — in
particular the `hexLeft` / `currentHex` / `currentHexSub` state machine, which is why a hex command
split across a line break still resolves. The target-program forks (`#am4`'s `$ED` and `$E5`,
`#amk 1`'s `$FC`) are mirrored too, off the markers scanned in place.

One deliberate difference there: `preprocess.ts` resolves the markers before the parser runs, so the
file's last effective marker governs the _whole_ song, where a resumable scanner can only apply a
marker from its line down. `Command.target` takes the positional reading, and has to — `scanHex`
counts a command's argument bytes as it meets them, and `#am4`'s `$ED` and `#amk 1`'s `$FC` swallow
different numbers of them, so a command already scanned must keep answering for the marker that was
standing when it was scanned or `expectedArgs` would contradict the tokens. `tokentest` pins that.

**Asking about the song rather than about a command is the other question, and `dialect.ts:songTarget`
answers it whole-file**, because that is what the compiler does. A `#amk 2` written on the last line
is what the song compiles as, and the command palette gates its buttons on that — text a porter is
about to write has no scanned tokens to be positional about. It is the last entry in
`TokenIndex.targets`, which is the scanner's own state at the end of the document, so the precedence
rules stay in `scanHash`; `palettetest` pins the orderings with the markers written _below_ the music.

Replacements — `"echo1=$EF"` and then a bare `echo1` — are followed, because writing commands that
way is ordinary and an inspector that went blank on them would be blind to whole songs. `ScanState`
carries the definitions visible at each point as an immutable value, so `copyState` stays a shallow
copy and rule 1 still holds: a state captured at line 40 _is_ the set of replacements in scope at
line 40, with nothing from line 90 leaking back.

Four departures from `parser.ts` follow from that, none of them free, and `tokentest` pins all
four so none gets "fixed":

- **Only a definition that opens and closes on one line registers.** AMK's `getQuotedString` runs
  happily past a newline, but carrying a partial body across lines would put a growing string in the
  copied state, and one stray `"` near the top of a long file would make every keystroke quadratic.
- **Replacements do not expand mid-token.** `getInt` / `getHex` do, so AMK reads `"4=8"` + `c44` as
  `c84` and `"2b=EF"` + `$2b` as `$EF`. Both need a rewrite _inside_ a token, which a model whose
  tokens are spans cannot express.
- **Recursion is bounded by an active set and a character budget**, not by AMK's 500 iterations at
  one position. That count limits chain length; expansion here is a tree, and `"g=g g"` would be
  exponential under any depth-only cap. This runs on every keystroke, so the guard has to bound
  total work.
- **A replacement ends `$DD`'s lookahead.** `Music.cpp:2029` reads the raw character with no
  `doReplacement` in front of it, so AMK decides on the macro's _name_ and then expands it — and
  where the expansion holds no note, the pending flag leaks onto the next real note in the song,
  which then plays nothing. That is a rewrite inside a token again. Erring the other way is the safe
  half: the run stays open and the next `$XX` reads as its argument.

`$DD`'s lookahead is the clearest illustration this file has of rule 1 forcing a re-expression.
`parser.ts:parseHexCommand` settles the last parameter by reading ahead over spaces, newlines,
`o<int>`, `<` and `>` (Music.cpp:2012-2042) — and its `skipSpaces` crosses line breaks, which `step`
may not do. So the question is deferred rather than asked: `ScanState.ddTarget` is raised where the
lookahead would begin and answered by whichever token arrives, and `step` clears it by default,
because ending at anything the parser's loop does not name _is_ the rule. What that buys is the
token the whole thing exists for — `hexNote`, the note that is a command's third byte and plays
nothing — and, before it, the `hexLeft` the run would otherwise be left holding, which made the
next `$XX` anywhere in the document scan as this command's last argument.

`ScanState.remoteCall` is the same shape for a smaller question. A remote call's wait is read with
`getHex` (Music.cpp:1090-1094), so `(!1, 1, $E0)` holds a byte of 224 ticks and not a VCMD — read as
one, it would open a command nobody wrote and take the next real `$XX` as its argument. The flag is
raised at `(!`, put back only by the tokens a call is made of, and cleared by everything else.

## Writing an edit back

`edits.ts` is the inverse of `gather`. The inspector edits MML by replacing text, not by
re-emitting it, and the two rules that make that safe live here rather than in the panels — which is
also what lets `edittest` gate them.

**Only the parts that changed are replaced.** A splice runs from the first changed part to the last,
and the text _between_ the parts is copied out of the source verbatim. Column alignment, tabs and a
`; comment` written mid-run all survive an edit to the byte beside them. Re-rendering the whole
command from its values is two characters shorter to write and destroys all three.

**A part that came through a `"find=value"` replacement is not writable.** Every token from one
expansion is stamped with the use site's span, so two arguments out of one macro share a single span
and writing over either would clobber the other — and, if the expansion carried anything past the
command, delete that too. `Command` carries provenance _per part_ precisely so this can be asked per
part: the common `"ech=$EF"` case, where the command byte is a macro and every argument is literal
text, stays editable. Asking it of the whole command would refuse an edit that is perfectly safe.

## Source order is execution order within one channel only

`echo-hazards.ts`, `fir-override.ts` and `command-hazards.ts` all walk the command list looking
backwards, and all stop at the channel boundary. Within one channel source order is execution order; across channels the
driver interleaves by time, so "later in the file" would not mean "runs afterwards" and the warning
would be guesswork.

Text above the first `#N` is on a channel too: `Command.channel` puts it on the **starting channel**,
the lowest `#N` declared anywhere in the song (0 when there is none), because that is where the
compiler starts writing — `parser.ts:detectStartingChannel`, Music.cpp:385-400 — so a `$F1` or a
`q` written above `#0` heads channel 0's own track and pairs with what `#0` writes below it. Every
module under this rule inherits that from `gather`, which is a whole-document pass and can see the
markers below the line. One departure: the compiler's probe is a substring search over the
preprocessed text, so a `#0` inside a `"…"` string or an untaken `#if` branch counts there and not
here.

One thing up there is not that channel's music: a `(!n)[ … ]` remote definition. AddmusicK tells a
definition from a call by position alone — `channelDefined` latches on the first `#N` and never
clears, Music.cpp:1015 — so every definition is above the marker and its brackets gather on the
starting channel with the rest. The body compiles to the loop block and runs only where a `$FC`
fires it, and `Command.inRemoteDefinition` is what says so. `channel` is left as it is rather than
made 8: a `$F1` written inside a body still belongs with the channel's other echo commands, and a
reader that wants only what the channel itself plays asks for the flag. The piano roll's edit gate
is the one that does (`roll-strip.ts:forbiddenConstruct`).

The cost is real and accepted: the DSP has a single echo unit, so a `$F1` in `#0` and a `$F5` in `#1`
do interact, and that pairing is missed. A diagnostic that contradicted the FIR designer sitting
next to it would be worse than the gap.

`$F5` is invisible to this compiler and to AddmusicK — `Music.cpp` has no `$F5` code at all, only
the length table entry at `Music.cpp:63` — so every instance is copied through verbatim and nothing
upstream has an opinion to report. That is why the echo diagnostics are `SST063x` and not `AMK`
anything: the prefix is the claim that AddmusicK would say nothing here.

What puts every `SST` finding under that prefix is that **`Music.cpp` produces none of them**; the
band it takes says what kind of finding it is (`.claude/rules/compiler.md`). Raised here:
`SST0630`/`SST0631`, `SST0600`, `SST0602`, `SST0700`, `SST0601`, `SST0610`-`SST0614`,
`SST0620`-`SST0622`, `SST0632`-`SST0634`, `SST0640`, `SST0701`, `SST0704`, `SST0730` and `SST0713`;
in the parser, `SST0731`, `SST0712`, `SST0702`, `SST0605`, `SST0703`, `SST0710`, `SST0711`,
`SST0714`, `SST0720`, `SST0732` and `SST0590`, for a `#path` this editor deliberately ignores;
`SST0500` in `@amk/spc`; and `SST0501`, `SST0510`-`SST0512`, `SST0800`-`SST0803`, `SST0810`-`SST0812`,
`SST0603` and `SST0604` in the app. Most are `severe` because what they report compiles cleanly and
then misbehaves on playback, but the severity is a property of each rather than of its band —
`SST0590` is `info`, since nothing about that song misbehaves anywhere, and `SST0700`, `SST0621`,
`SST0730`, `SST0610`, `SST0611`, `SST0620`, `SST0701`, `SST0634`, `SST0632`, `SST0633`, `SST0640`,
`SST0704`, `SST0811`, `SST0812` and `SST0604` are plain warnings, since a song a semitone out plays perfectly
well, an arpeggio's earlier loop points are bytes the driver steps over, an `$FB` count that
disagrees with its notes stands beside the error AddmusicK already raises there, saying why, a
slide cut off by the next note still plays, only short of its target, and a vibrato that never moves,
a fade that never runs, a `y` surround that compiles to another, an echo delay past `$0F`, a `$F5`
a later `$F1` loads over, a filter that may crackle only on a loud echo, a remote call that runs
nothing, an `@19` that changes no instrument, an `$EC` the key-off cuts short and a tremolo depth that
keys one note off early or late each play something the porter can hear and keep, and a note whose volume works out to 0 is as often a part silenced on
purpose as a mistake.

There is one blind spot, left alone deliberately: a replacement collapses everything it expands to
onto its use site, so a `$F5` and a `$F1` written inside the _same_ macro share a `span.start` and
neither check sees the other. The alternative — a secondary order carried on every command just for
this — costs more than the warning is worth.

`commands/in-force.ts` is the third module under that rule, and the one place where it happens to be
the whole truth rather than a compromise. It answers which commands act on a note for the piano
roll's glyphs, and it covers only the ones that emit no bytes at all: `q` folds into each note's
duration byte, `h` and `@21`-`@29` into the note byte itself. `parser.ts` does that folding in one
textual pass with its own per-channel state, so the `q` written before a note on that channel is the
`q` that went into the bytes of **every** pass of it — a loop cannot change the answer, because the
answer was decided before the loop existed. `h` is the one that is not per channel: it is a single
variable the parser resets at every `#N`, the one it is already on included, so `parseTimeInForce`
reads the markers off the token index and clears it at each — an `h` above the first channel reaches
nothing, and a channel written in two blocks does not carry the first block's `h` into the second.
`@21`-`@29` is `instrument[channel]` as the parser keeps it, which only `@` writes: a `[` copies it
into the loop block and a `]` copies nothing back, so `@21 [ @0 c ]2 d` folds `d` into a drum, and
the first pitched note it folds clears it except on `#6`/`#7` under `#amk`, so `@21 c d` is one drum
byte and one pitched one. That is the answer about _folding_. Which drum a later note still _sounds_
on is a fact about execution — the drum byte loads the sample and it stays there however the notes
after it are reached — so the walk carries the note that loaded it
(`WalkNote.drumFrom`) and the editor asks this map about _that_ note
(`web/src/app/state/commands-in-force.ts`). Everything that does emit a byte is the walk's to name,
at the address the driver reads it from, and `CompileResult.commandMap` turns that back into source.
The two sets are disjoint by construction and `tokentest` asserts it, since a command answered twice
would draw two glyphs for one setting.

`commandScope` is the same module's other half, and the first classification of commands in this
package — `param.ts`'s `Role` is about one argument's units and the palette's `Category` is about
which strip a button sits on, so neither could say that `t` reaches every channel while `v` reaches
one.

## The descriptor tables

`commands/` says what each argument means: a codec (how the byte becomes the number a control
edits), a role (what the number _is_), and optionally a control, a range, a set of named choices and
a sentence about the consequence the number does not state.

Every name and sentence in them, and the command names in `tokens.ts`, is a `$localize` message
written by its ID, with its English in `web/src/locale/messages.en.json` — `command.*` for the
vocabulary the hover, palette and inspector share, `inspector.*` for the parameter table's own
words. `Command.name` is therefore display text: nothing may compare it, and
code that needs to know what a command is reads `kind`, `vcmd` or `noteLength`. The
hazards' diagnostics are entries in `@amk/core/messages/sst.ts`, with every other `SST` finding's.

`availability.ts` is the same tables' answer to a different question. The descriptors say what a
command's bytes mean once they are written; this says whether the dialect the song declares will
take that command at all — which is what a palette needs, because it has to grey a button out
_before_ there is any text to diagnose. Every rule in it is a condition `parser.ts` already tests,
restated as a question rather than a check, and `palettetest` compiles every form at every dialect
to hold the two answers together: `blocked` means the compile is not clean, `caution` means there is
a warning to read, `ok` means silence.

**The compiler is the whole of its oracle, and that bounds what it may say.** A byte that compiles
without a word and then jumps the SPC to `$0000` — `$F7`, a `$DD` no note's read-ahead can reach —
has no state here, and neither has `#am4`'s `$E4`, which the parser rewrites in silence. Those are
`command-hazards.ts`'s, raised against the byte as written: `availability.ts` answers about text that
does not exist yet, and all three are facts about where a byte _stands_, which only text can carry.
The palette still says the `$DD` and `$E4` ones in prose under the button; `$F7` has no button to say
it on, being `withheld` from the strip precisely because there is no working form of it to offer, so
there the diagnostic is the whole of the warning. `palettetest` holds all three together — a
`caveat` with no diagnostic behind it, a diagnostic nothing warns of, or a byte withheld with no
diagnostic to withhold it for, all fail there.

Warnings only. Where a dialect refuses a spelling the palette writes the bytes it would have compiled
to instead, and says nothing — a porter asked for a volume fade and gets one, and which of the two
spellings their `#amk` line takes is the palette's business rather than theirs. `palettetest`
compiles both forms and compares them byte for byte, and that proof is what lets the swap stay quiet.

`loops.ts` is the third question over the same stream, and it is there because a descriptor cannot
answer it. A descriptor is bound to **one argument of one command**, and a loop's repeat count is not
reliably either: `]]4` is two `]` commands with the count on the second, a `(n)m` raises no command
at all — `label` is not a letter command kind — and a `$E6` carries one less than the count it means.
So the subject here is the **construct**. `readLoops` walks the token stream once, mirroring the two
variables `parseLoopStart` and `parseLoopEnd` decide nesting with (`channel === 8` and `inE6Loop`),
and hands back every paired construct with its label, its count and where that count is written;
`loopAt`, `loopsAt` and `loopTargets` are the three questions asked of it. The count comes off the
`Command` wherever a spelling gathers one rather than off the digits, because those are not the same
thing — `"n=4"` used as `[ c4 ]n` gathers a 4 the source at that offset does not contain — and that
is also what carries `edits.ts`'s per-part macro interlock through to anything that writes it back.

`palettetest` holds all of it to the compiler in notes played: every count it reads is written back
and the result walked, so a reading one out cannot hide behind a plausible-looking number.

`remote.ts` is the same move for a remote code call. `(!n, type[, wait])` and `(!!n)` raise no
`Command` either, so `readRemote` re-reads each one from its `(` the way `parseRemoteCall` does —
`skipSpaces` crossing lines, `getInt` skipping nothing, a wait read only for types 1 and 2 and
through the scanner's own `getNoteLength` — and leaves out anything that would not compile or that
a replacement reaches into. `remoteBody` is the body the `$FC` points at: the span filed under the
call's slot, which is `LoopSpan.slot` and is `n + 1` for a `(n)` body, so a `(0)[ … ]` answers a
`(!1, …)`. `palettetest` compares each reading with the bytes the compiler emits.

One rule keeps the tables honest: **a descriptor never states how many arguments a command takes.**
`tokens.ts` already carries that twice on purpose — as `scanHex`'s `hexLeft` mutations and as
`expectedArgs`, pinned against each other by `tokentest` — and a third statement here would be
invisible to every harness. Descriptors describe as many parameters as they know about and no more;
`resolveCommand` takes the count from `expectedArgs` and pads the tail with raw rows.
