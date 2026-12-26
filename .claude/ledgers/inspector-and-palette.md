# Decisions already made: `.claude/rules/inspector-and-palette.md`

The ledger of `.claude/rules/inspector-and-palette.md`: each entry is a design that was built or
considered there and moved away from, with the reason. The rule carries one index line per entry.

- **Auto-scaling the bend graph to the further end of the bend** — one semitone and two octaves drew
  the same shape. The reach is a fixed octave, stepped by whole octaves.
- **A tone slider in the FIR designer** over `designTone` — a worse route to the presets it
  generates; `Warm`/`Dark`/`Bright` are its output.
- **Clearing the inspector by moving the caret off what it was answering about** — `commandAt` is
  inclusive at **both** ends (`tokens.ts`), so in `c8 d8` the offset that ends `c8` is the offset
  that begins `d8` and there is no position between them belonging to neither. There is nowhere
  neutral to put the caret, and the roll faking one would be contradicted by the next click in the
  text. `EditorRequests.dismissed` holds the caret the question was withdrawn at instead, so the
  silence is one caret's worth and any move at all ends it — not a mode, which would have to be
  turned off by something and would outlive the gesture that set it.
- **The instrument picker normalising every pick to a plain `@n`** — the whole set is then always
  available and one splice serves all three spellings, and it rewrites text the author chose: a
  click on a dropdown turned `$DA $02` into `@2` and `@@5` into `@5`. Only the argument moves, in
  that spelling's own numbering (`instrumentByte`), and an instrument the spelling cannot express is
  not listed — so `@@` and `$DA` offer no drum, neither being able to write one, and `#am4`'s `$DA`
  writes a custom instrument from `$13`. The map and its inverse live in one file so `edittest` can
  round-trip them: a list built on one reading of the bands and a write built on another offers one
  instrument and selects a different one, and nothing about the numbers on either side can see it.
  Not labelled by the sample each instrument resolves to, either — the names are SRCN-indexed and
  a song's own `#samples` moves them, where the number is what the source says. `@19` and `@20` are
  not offered at all, emitting nothing; a caret already on one still shows it, through
  `amk-enum-select`'s unknown-value option, which is what keeps the control from claiming the
  document says something it does not.
- **A note's Length row as a `ParamDescriptor` over `command.args`** — a descriptor is bound to one
  argument of one command, and a note's length is not always in an argument: `c` under a standing
  `l8` writes no digits at all, so `resolveCommand` built no rows and the inspector said "this
  command takes no arguments" about a note plainly 24 ticks long — which is the commonest way a song
  is written, one `l` at the head of each channel and bare notes under it. `c^8` writes one number
  for two segments, so row 0 was labelled `Length`, bound to the tie's `8` and described from the
  head's implied length; and `c0` writes one `getNoteLength` throws away. The subject is the
  **segment**, which `NoteLengthSegment` already is, and `note-length/length-rows.ts` is where the
  eleven spellings are told apart and each one's splice chosen — `insertAt` where no digits were
  written, `spliceRange` over the digits alone where they were. The digits and nothing else, because
  a segment's dots compose rather than add (`Music.cpp:2950`): the number that keeps `l8 c.` at 36
  ticks is `8`, and a span reaching over the dot would write the 4 that 36 ticks is without one.
  `denominatorFor` is what makes that safe in the other direction — it answers only an `n` that,
  written, reproduces the length the segment already plays, and `null` where none does, which is a
  dotted or exact `l` and an `=NN` on the note. Not a per-row write target on `ParamRow` either: the
  generic table is one loop over `command.args` and a note-shaped exception in it would be paid for
  by all sixty commands.
- **Taking the digits back out when a slider lands on the `l`'s own value** — it reads as tidy and
  it is a trapdoor: the note would go back to answering an `l` edited later, so a length the porter
  had chosen by ear would move on its own the next time the default did. Digits are written and
  never removed; `c8` under an `l8` is a note that has been given a length of its own.
- **A `Write byte` button, and then deleting the row to take it away** — two shapes, both wrong,
  and the second is the one worth naming. `$F7`'s body is commented out (`Commands.asm:633`) and
  its dispatch slot is `$0000`, so the button offered a command with no working form: every use of
  it was a dead SPC, and `SST0600` reporting that afterwards does not make offering it reasonable.
  But the catalogue is two tables in one — `glyphOf` reads the same rows _backwards_ to name and
  draw a command already in a song, and `palettetest` counts them to prove every VCMD `$DA`-`$FE`
  is covered — so deleting the row would have blanked a hand-written `$F7` in the command lane and
  on a roll bar, orphaned the `chipWrite` glyph, and turned a coverage proof into a hole. The row
  stays and carries `withheld: true`; `OFFERED` is what the two strips read and `ENTRIES` is what
  every reverse lookup reads. It carries no `caveat` either, nothing being able to hover a button
  that is not drawn, and `palettetest` holds a withheld byte to raising a diagnostic — so a byte
  cannot quietly leave the palette with nothing put in its place.
- **Yellow on a palette button, for a `caution` availability and for a `caveat`** — it painted an
  alarm the button could not stand behind, and it was wrong in both directions at once. A `caution`
  is a warning AddmusicK itself prints the moment the text exists — `palettetest` pins that there is
  one — so the colour was a dimmer second copy of a finding already in Problems; and the three
  caveats were the palette carrying a driver fact nothing checked, which is the arrangement
  `packages/mml-tokens/CLAUDE.md` itself called a rule that drifts. The colour was also the _only_
  channel either way, so a `$F7` typed by hand, pasted, or clicked once and forgotten was never
  mentioned at all. Only `blocked` keeps a treatment, which is grey and is the disabled button; the
  three facts are `SST0600`, `SST0602` and `SST0700` (`command-hazards.ts`), raised on the byte as written. The
  `caveat` field stays as the readout's prose, since it can speak before there is any text to raise
  a diagnostic against and it is the only home for `$E4`'s dialect-conditional note, and
  `palettetest` holds the two to each other in both directions. The readout line keeps the amber for
  a **dead** button's reason alone (`muted`), which is one rule with one meaning and a fact the
  greyed face already shows — the same standing `roll-toolbar.html`'s `cannot edit:` has.
- **Answering “is this `$DD` armed” with a tick count and a `null`** — it could not say that a `v`
  stood between the note and the command, so the inspector priced a slide that never arms at “95
  ticks to run in” while the song jumped to `$0000`; and it summed a tied note's segments where the
  driver reloads its counter per frame (`main.asm:2440-2441`) and `accumulateTiedLength` rewinds the
  tie out of a `$DD`'s way (`parser.ts:2940-2954`), so `c4^8 $DD` read 72 where the read-ahead gets 24. `bendAnchor` answers with the four ways it fails and the one way it works, which is
  `COMMANDS.html`'s own enumeration, and one pass serves the panel and the diagnostic so the two
  cannot disagree. A rest is an anchor like any note, `$C7` being a note byte to the driver — the
  reading that excluded it would have called a song that plays fine a dead SPC. And “nothing before
  it” is asked ahead of “something in the way”, since nothing can stand _between_ the command and a
  note that is not there: that is what the head of a `(!n)[ … ]` body answers.
- **A `$DD` behind another read as having nothing in front of it** — the reasoning was that the
  first one's four bytes stand between the note and the second, and that a written target keys
  nothing on, so the second was `SST0602`'s "nothing" and a working chain of slides was called a
  dead SPC. The peek does not look once per note: it runs on every tick that fetches nothing while
  `$90+x` is zero (`main.asm:3247-3249`), so when one slide has used up its delay and its steps the
  next byte at the track pointer is the next `$DD`, and it arms inside the same frame — the running
  driver arms a `g+2 $DD $00 $0C a $DD $0C $12 g` chain on the frame's 1st and 13th ticks. The same
  reading left ties out, a `$C6` being no `Command`, though the peek runs in a tie's frame as in a
  note's; `bendAnchor` walks the notes, rests, `TokenIndex.ties` and slides forward instead, and
  `crowded` is the chain that does not fit, the fetch at the frame's end reaching the `$DD` first.
- **A slide's room read off the note in front of it alone** — that note's last segment less one, so
  a tie written after the `$DD`, which keys nothing on and is how a porter gives a slide more room,
  counted for nothing, and `c1 $DD` read 191 where the driver gives 95. The slide steps only on ticks
  that fetch nothing (`main.asm:2337-2339`) until a key-on overwrites it (`main.asm:465-466`), so its
  room is every frame from the one it arms in to that key-on, one tick fewer each — and a frame is
  `emitNote`'s, a note of `$80` ticks or more going out in `$60`-tick pieces, which is also what
  makes `c=193 $DD` arm nothing. `BendAnchor.window` is that sum, read off `TokenIndex.ties` since a
  `^` no note opened is no `Command`. Not the note's length plus its ties either, which is a tick
  over per frame: `a96 $DD $00 $FF $80^1^4^16^192` reads 255 that way and the driver gives it 251. A
  rest ends the count although the slide runs on under it, the voice being keyed off.
- **`q`'s high nybble read as a percentage of the note**, and a note's gate as
  `frame × NoteDurations >> 8` alone — the inspector called `q7x` "100% of the note" and the roll
  drew a `q7F` quarter 47 ticks long, and both were wrong the same way. The read-ahead keys off at
  that counter or at `!WaitTime` ticks before the frame ends, whichever is first
  (`main.asm:3212-3243`), `!WaitTime` being 2 until a `$F4 $02` flips it; and only the last of a long
  note's `$60`-tick pieces is cut, the read-ahead never keying off in front of a tie
  (`main.asm:2983-2984`). So no one percentage describes a `q` — `q0x` is 19% of a quarter and 60%
  of a whole note — and the note inspector says what the selected note comes to instead. `noteFrames`,
  `frameSoundingTicks` and `noteSoundingTicks` in `@amk/core` are the one statement of it, read by
  the walk and the inspector both, and `walktest` times every note's key-on and key-off on the
  running driver through `!PlayingVoices`.
- **The `$DD` bend graph drawn against `o4 c` as a stand-in** — `$DD $00 $18 $B0` after an `o4 e`
  read "+12 semitones" for a slide of eight, and a caption owning up to it did not stop the picture
  saying the wrong interval. It is drawn from `NoteAddress.note` of the note `bendAnchor` names
  (`slide-start.ts`): the emitted byte, which is what the driver compares the target against. Not
  from `WalkNote.bend` — the walk names a slide only where it arms inside the pass, and the note map
  names every note compiled. The compile counts while it agrees with the document up to the end of
  that note, since nothing after a note changes its byte, so a commit to the slide's own operands
  does not blank the graph for the recompile it causes. And no stand-in where there is no byte — a
  rest, a drum, no compile — because a curve from a made-up note is the guess that looks exact.
- **The vibrato readout measured from the emitted byte**, as the bend graph is — `@2 o5 g` under a
  `$F2` would read o5 e and o5 c, naming neither the note written nor the one heard, since `@2`'s
  five semitones off the byte are there to cancel its sample's tuning. `vibrato-swing.ts` measures
  from `NoteAddress.written`, the row the roll draws the bar on. The bend graph takes the byte only
  because the driver compares a `$DD`'s target against it; a vibrato has no target, only a swing
  either side of whatever is playing.
- **The arpeggio inspector stating that several loop points are written** — it was read only with
  the `$FB` selected, nothing in the source or the Problems list said so, and the sentence had no
  answer to press. The driver passes over every marker before the last without taking a step
  (`Commands.asm:1211-1220`), so deleting them is a fix that leaves the music alone: it is
  `SST0621` (`command-hazards.ts`) on the whole run, with that fix in `hazard-fixes.ts`. A list that
  ends in a marker or is nothing else is `SST0622`'s, and `SST0621` leaves both to it.
- **The arpeggio inspector warning of a loop point in the last slot, and of a list of nothing
  else** — the panel's `hazard` said these as two sentences, the second claiming the driver hangs.
  It does not: the last marker sets the loop point to the count (`Commands.asm:1216-1220`), so at
  the wrap the driver reads the song after the list as offsets (`:1196-1213`), and a list of
  nothing but markers is that same shape on its first step. Said only with the `$FB` selected, with
  nothing in the source or the Problems list and no answer to press, as the several-loop-points
  sentence was. It is `SST0622` (`trailingLoopPoints`, `command-hazards.ts`), severe on the whole
  run, whose fix deletes the markers the list ends in and lowers the count; a list left empty keeps
  its duration and is Off. `hazard` is gone, and `canMark` still keeps the last slot from offering
  a marker.
- **A panel repeating what the Problems list says** — the `$DD` panel's `reachability` printed
  each of `SST0602`'s seven sentences and both of `SST0620`'s (`bendShortfall`), the note
  inspector `SST0810`'s silent arpeggio, the `$FB` rows a "loop point is overwritten" label for
  `SST0621`, the echo and FIR panels `SST0630`/`SST0631`'s runaway, the remote panel `SST0712`'s
  missing body, and five panels an AddmusicK error (`AMK0071`, `AMK0074`, `AMK0087`/`AMK0088`,
  `AMK0089`, `AMK0163`). Two copies drift — the `l` row said an out-of-range length "is kept"
  where AddmusicK refuses the song — and the panel's copy could not be suppressed and had no fix
  beside it. The finding is said once, in Problems, against the text as written; a panel shows
  what a command does and says nothing about one the driver never arms (`note()` and the graph are
  `null` for a `$DD` that does not ride), since naming the note it would ride on says the
  opposite of `SST0602`. What the panels lose is the warning during a drag, before the commit:
  the scan findings arrive on the commit's own keystroke. The runaway interlock
  (`runaway-guard.ts`) stays, being an action rather than a sentence.
- **A panel warning of a value that does nothing or breaks the song** — the parameter rows and
  panels said in red what one command's values did wrong: a vibrato or tremolo rate of 0
  (`RATE`'s `stillAtZero`, `vibrato-graph`, and the note inspector's vibrato and tremolo lines), a
  fade over 0 ticks (`NO_FADE` on every fade's duration, `$DD`'s and `$EA`'s included, where a 0
  is no such thing), a `$F4` or `$FA` sub-byte with no handler, a pan past `PanValues`, `y`'s
  surround argument of 2 (`overflowed`, which said the right speaker's 2 was lost where it sets the
  left's bit), an echo delay past `$0F`, a noise clock or pitch multiplier of 0 (the `$F3` row
  calling it silence, where the fraction the last instrument set carries over), and a `$DD` riding a
  rest. Each was read only with the command selected, with no fix and no suppression. They are
  `SST0620`'s rest variant and `SST0601`, `SST0610`-`SST0613`, `SST0634` and `SST0701` (`value-hazards.ts`, raised through
  `commandHazards`), with a fix where one edit keeps or restores what was written (`value-fixes.ts`,
  `hazard-fixes.ts`); the rows read out plain values. `$EA`'s 0 has a row of its own,
  `VIBRATO_FADE_DURATION`, since it means no fade-in, and the echo delay's ARAM readout counts the
  byte as written, which is what AddmusicK reserves.
- **A panel warning of a filter, a remote call or an instrument that does not play as written** —
  the echo panel and the FIR designer each said a `$F5` was replaced by a later `$F1`, from either
  end (`firOverriddenBefore`, `firOverriddenBy`, with `builtInFilterName`'s filter names written
  in English in the code); the FIR designer said three things about its headroom (`headroom`,
  `firHeadroom`), the first from a sum of 128 up, which Super Mario World's own filter passes; the
  remote panel said a type had no event and a body had no commands, and the `$FC` row its own
  no-such-event note (`UNKNOWN_EVENT_NOTE`); and the instrument panel gave `@19` and `@20`, a raw
  `$DA` past the driver's table and a custom instrument the song does not define a band of
  sentences each, with picker labels to match. Each was read only with the command selected, with
  no fix and no suppression. They are `SST0633` (`firOverrides`), `SST0632` (`echoHazards`, from
  past SMW's 135 only), `SST0640` (`remote-hazards.ts`), `SST0614` and `SST0704`
  (`value-hazards.ts`), with a fix where one edit restores what was written: the `$F5` moved after
  the `$F1` where no tick passes between, and a last tap of `$80` written `$81`. An `@n` or `@@n`
  past the song's instruments was `AMK0092` already. The panels show what is there and nothing
  for a value with nothing behind it.
- **The note inspector warning of a slide past the range, an attack cut off, or a silent note** —
  the slide line said a target past the instrument's range wrapped, went silent or sounded
  elsewhere (`inspector.note-slide.{up,down}-{past-instrument,to-silence,misplaced}`, with the
  instrument tables passed in to judge it); the pitch envelope lines said an attack was keyed off at
  its start (`keys-off-at-start`) or before it arrived; and the volume line said a note worked out
  to 0 and played nothing (`inspector.note-volume.silent`). Each was read only with that pass of
  the note selected. They are `SST0803` in `pitchRange`, `SST0811` (`pitch-envelope-cut.ts`) and
  `SST0812` (`silent-notes.ts`, with `sideVolumes` moved to `@amk/spc/volume` so state
  does not import from the inspector and the importers share it), with no fix, since none has one answer. The lines name the
  target, the attack and the volume and nothing more; a release cut short keeps its lines, having
  played the note true first. A slide's `misplaced` reading had no case to reach: seven bits of
  target stop at o11 g, which `SetPitch` places nowhere.
- **A second palette in the note inspector, hiding what the note already defines, and a switch to
  hide the source's** — the source view carried a Commands toggle (`solar-soundtrack.palette`)
  over a palette that typed at the caret, and the note inspector carried an `amk-note-palette` of
  its own (`NotePalette`, folded under `solar-soundtrack.note-palette`) that wrote in front of the
  inspected note and left out every button whose command the note already put in force
  (`definedKeys`, and `hasBend` for `$DD`). A button that is not there cannot say why, the strip
  changed shape from one note to the next, the roll and the tracker had no palette but that one in
  the sidebar, and two components held one catalogue's policy twice. It is one palette under each
  writing view's toolbar, aimed at the inspected note, greying a duplicate with its reason; only the
  source's (`atCaret`) falls back to the caret when no note is selected.
- **A lit rim on the buttons that can go mid-note** — with the tracker's cursor inside a held note,
  every button `midNoteEffect` offered there had its `--plate-rim` set to `--color-lit`, so the
  commands that land mid-note stood out. Every other button is already disabled there with its
  reason on the readout line, so the rim said again what the enabled state says, and it lit two
  dozen buttons at once. Inside a held note the palette is its plain self with the rest greyed.

- **`$DD` refused mid-note as breaking the note** — `midNoteEffect` once classed a bend with the
  commands that break a held note, since the mid-note landing writes between the note and its `^`,
  and a `$DD` there is dispatched into its `$0000` slot. That left a bend from partway through a
  note, which the tracker importer writes all the time, impossible to place by hand. A bend has a
  place of its own, after a tie piece starting on the row (`MidNote.bend`), which the driver arms
  in that piece's frame (`main.asm:3256-3287`); it is checked with `bendAnchor`, the test behind
  `SST0602`, rather than by restating the driver's rules.
- **A value's reading on a line of its own under the track** — a slider's number stood by its name, what it meant stood
  under the track or in the panel's own paragraph, and the ends had captions (`endLabels`), each panel choosing for itself.
  A line under a track reads as the next control's heading, and three of them in a column cannot be scanned. The meaning is
  on the name's line, where the eye already is, the value is flush right, and the controls draw it so no panel can differ.
- **`y`'s surround as two dropdowns** — each side was a select of on and off, two controls and four clicks for two bits,
  and neither said that `y` takes both arguments or neither. They are a byte's bits, so they are `amk-bit-toggles`, and
  `setSurround` writes what the two selects wrote.
- **The subject in the section's bar** — the command and its name stood in the bar and again as a small line under it, and
  then in the bar alone, after the word Inspector. At the bar's size it read as part of the chrome, one of three grey-blue
  rows, when it is the first thing a porter looks for after a click. The drawer's bar is its fold and could not carry it, so
  it was drawn twice for two widths. It is a heading in the body, once, at every width. A loop keeps its text in its bar,
  since loops nest and each needs its own.
- **What a note plays as sentences, over chips that name a command and not its value** — "Vibrato peaks at…", "Plays at…"
  and the rest stood one under another, each to be read through to learn which it was, and a chip said Volume without
  saying `v220`, so finding which volume was in force took a click that moved the caret off the note. The rows are named
  and the chips quote the song. The note's length leads, being what there is to change.
- **The instrument's bytes in a bordered table above its envelope** — the raw bytes and the spelling came first and the
  picker's own envelope last, in a table with lines round every cell. A porter picks by sound: the picker, the envelope,
  then the facts, with how it is written at the end.
- **Every command a button of its own, in one unbroken strip** — "Vibrato", "Vibrato off" and "Vibrato fade" were three plates
  as far apart as any other three, half their faces the same word, and All was five rows broken wherever the window's edge
  fell. A family is one housing now, its first plate named and the rest saying only what differs (`joined`), which also puts
  Pitch on one row, so changing category no longer moves the song. All has a row to a category, with its name.
- **A line under the strip asking for a hover, and the dialect as an amber chip** — the line said "Hover over a command to see
  what it does" for as long as nothing was hovered, and the thing a porter needs before pressing, where the command will land,
  was said nowhere; in the roll with no note picked every button was grey and the reason was behind a hover. The chip was the
  brightest thing in the strip and never news. The line says where a click goes, and names the dialect only
  where the song names none: one the song declares is no news either. It stands beside the categories, which gives the
  strip's third row back to the song. The chip itself stands in the source toolbar, after the caret's line and column, off `EditorStore.dialect`.
- **A command the note already sets greyed out** — its reason read "Click its chip in the inspector to change it", which is an
  errand: the button knew the command and sent the porter elsewhere for it. It opens the command, as the chip does, and
  writes nothing, so a note still cannot be given the same command twice. It keeps its place and its size, with a light in its
  corner, which is what the greying was for: the strip is the same shape for every note.
- **The categories as segments over rows of plates, with an All** — a segmented track, the line beside it, and under both a
  strip of raised plates, all on the toolbar's own `bg-raised`, so the palette read as buttons floating in the chrome. A
  sunk tray under the plates and plates in `--color-control` were each built and turned down by the author. It is one dark
  bar of flat labels, in which a category gives way to its commands. All went with the segments: the bar shows one
  category's commands, and finding a command across them is what the search is for.
- **`$EE` as a signed slider** — it ran -128 to 127, as the transposes do, so `$FF` stood just left of the middle as -1. The
  driver copies the byte into the pitch's fraction, `$02B0+x`, and leaves the note number over it alone (`main.asm:434-435`),
  so `$FF` plays nearly a semitone higher and nothing written there lowers a note. It runs 0 to 255.
