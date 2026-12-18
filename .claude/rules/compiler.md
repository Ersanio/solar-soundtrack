---
paths:
  - 'packages/mml-compiler/**'
  - 'packages/mml-tokens/src/{tokens,dialect,echo-hazards,value-hazards,fir-override,remote-hazards,arpeggio-count}.ts'
  - 'packages/mml-tokens/src/commands/availability.ts'
  - 'packages/core/src/messages/**'
  - 'scripts/selftest/**'
---

# Compiler, scanner and diagnostics

Read before changing `packages/mml-compiler`, the `@amk/tokens` scanner, a diagnostic, or the
scanner-side files that restate the parser's conditions or raise findings of their own
(`commands/availability.ts`, `echo-hazards.ts`, `value-hazards.ts`, `fir-override.ts`,
`remote-hazards.ts`, `arpeggio-count.ts`). Adding a diagnostic is the
`add-diagnostic` skill; adding or changing a command is `add-command`.

## `#path`, the one deliberate divergence

**`#path` is the one deliberate divergence, and the bar it had to clear is high.** It is read,
validated and applied to nothing (`parsePath`, `SST0590`), because the reference behaviour has
nothing to mean here: `basepath` is a directory prefix resolved against a filesystem, and the host's
library is one flat list of filenames matched verbatim, so a prefixed name resolves to nothing and
every sample under a `#path` fails with AMK0058. That is not the same as finding the reference
unhelpful — an unknown `#directive` read as music and a `*` that calls nowhere are unhelpful and
were kept (root `CLAUDE.md`). Nothing else earns this: a second divergence needs the reference
behaviour to be undefined here, not merely inconvenient.

## Diagnostics

**Diagnostics carry source spans and stable codes**, and are carried on failure paths too, so
partial UI stays populated. **The prefix says whose finding it is, not which file raises it**:
`AMK####` is a condition AddmusicK itself reports, ported from `AddmusicKsrc/` with the `Music.cpp`
line cited; `SST####` is one `Music.cpp` does not produce at all, so a porter is never told
AddmusicK objects to something it has no opinion about. A new diagnostic takes the prefix of the
tool that found it.

**An `SST` code's band says what kind of finding it is**, and a decade inside the band groups it
with its neighbours, so a new code takes the next free number in its decade. The band is picked by
what went wrong, not by severity, which is each finding's own:

| Band      | What goes there                                                                                                                                                                                                                                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SST03xx` | `compile()`'s own ARAM argument (`SST0301`), beside AMK03xx                                                                                                                                                                                                                                                                                  |
| `SST05xx` | The song as a whole. `050x` its length and pace: a channel longer than the song, the tempo shortfall. `051x` a tempo, channel setting or song setting that carries into the repeat. `059x` this editor's own notices: `#path`, a bank the library took apart (`bank-lists.ts`)                                                               |
| `SST06xx` | A command AddmusicK writes as asked that **the driver or the DSP** plays wrong. `060x` the song stops or freezes (`$F7`, dead `$F4`/`$FA` sub-commands, a `$DD` no read-ahead reaches, `$E5` depths, a tempo of 255). `061x` a value that does nothing or reads past a table. `062x` slides and arpeggios. `063x` echo. `064x` remote code   |
| `SST07xx` | Covering for **AddmusicK's** shortcomings: it writes bytes other than the MML says, or refuses, hangs or crashes. `070x` a value written differently (`#am4`'s transpose, `y`'s surround, a `[[ ]]` count, `#halvetempo`, `@19`). `071x` loops, calls and structure. `072x` samples. `073x` the song refused, a runaway replacement, a crash |
| `SST08xx` | A note that does not sound as written. `080x` pitched past what its instrument or the driver can play, by itself or by a vibrato, arpeggio or slide. `081x` silent or cut short: an arpeggio never keyed on, an `$EC` cut off, a volume of 0                                                                                                 |

The test between `06xx` and `07xx` is the bytes: if what AddmusicK writes is what the MML says, the
driver is at fault. `SST0731`, `SST0732` and `SST0733` are errors because AddmusicK does not
_finish_ on those songs rather than not object: a replacement that expands into itself grows
AddmusicK's buffer forever, so there is no run to be faithful to and nothing to divide with `#path`,
a raw `$DA` in an `#am4` song read while no custom instrument is defined crashes AddmusicK when
sample optimisation is on, and a `/` inside a loop is reported by AddmusicK without end, because it
never moves past it. `SST0730`, an `$FB` whose count disagrees with its notes, stands beside the
AMK0151, AMK0152 or AMK0155 AddmusicK raises there without saying why.

Spans are mapped back to the source the author wrote —
`spanAt` is the single choke point, and anything that bypasses it will be wrong. Constructs this
compiler does not implement are reported as errors, never silently mis-compiled.

A diagnostic's entry is in `@amk/core/messages/amk.ts` or `sst.ts`, keyed by code and variant
(`AMK["0096.rate"]`), and its words are under the same ID in `web/src/locale/messages.en.json`
(`amk.0096.rate`); the call site states the code and calls the entry. Where one code says several
things each gets an entry of its own, and a text that varies by form — `"a dot"` or `"N dots"`,
`is` or `are`, the five leftover-directive articles — is one whole message per form. `report`
keys its de-duplication on the English, as every page and harness sees it. The ID scheme and how to
add one: `.claude/rules/i18n.md`.

## Decisions already made

Designs built or considered here and moved away from, one line each: the entry's title and the
identifiers it names. The full entries are in `.claude/ledgers/compiler.md` — read it before
proposing a redesign in this area, or when a title below matches what you are about to do. A new
entry goes there, with its line here, in the same change.

- **Mirroring the parser's `$DD` lookahead in `step` as a lookahead** — `parseHexCommand`,
  `skipSpaces`, `tokentest`, `ScanState.ddTarget`, `getInt`, `ddTargetOctave`, `awaitingAmkVersion`
- **Filing every parser diagnostic, a repeat of the same finding at the same span included** —
  `SST0731`, `spanAt`, `report`
- **A Normalize button, and the parse trace and walk-comparison oracle behind it**
- **Refusing a `(!n, type)` whose body was never recorded, as AMK0115** — `Music.cpp:290`,
  `Music.cpp:1178`, `SST0712`, `parseLoopStart`
- **One code per setting that carries into the repeat, worded for that setting** — `SST0511`,
  `SST0512`, `repeat-settings.ts`, `SST0510`
- **Judging remote code at the loop's first rest, as every other setting is**
- **Judging the transposition at the loop tick, as the other song settings are** — `songCarries`,
  `KEY_ON_SONG_SETTINGS`
- **Judging the velocity table at the loop tick, as a setting every note reads** — `velocityCarry`,
  `$0211+x`
- **Counting a raw `$DA`'s sample as used, on every target** — `SST0720`, `optimizeSamples`,
  `EMPTY.brr`
- **A sample's importance taken from the host alone** — `pushSample`, `importantSamples`
