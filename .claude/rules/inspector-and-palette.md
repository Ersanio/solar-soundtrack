---
paths:
  - 'web/src/app/output/command-inspector/**'
  - 'web/src/app/editor/command-palette/**'
  - 'web/src/app/editor/palette-toggle/**'
  - 'packages/mml-tokens/src/{command-hazards,edits}.ts'
  - 'packages/mml-tokens/src/commands/{param,hex-params,letter-params,units,describe,remote,instruments}.ts'
---

# Inspector and palette

Read before changing the command inspector, a note's Length row, the instrument picker, the
command palette, the `$DD` and `q` readouts, the bend graph or the FIR designer.

The inspector's rows come from the descriptor tables in `@amk/tokens/commands` and its writes from
`@amk/tokens/edits`, which is why those files load this rule; `packages/mml-tokens/CLAUDE.md`
describes both. Adding or changing a command is the `add-command` skill.

**There is one command palette**, `editor/command-palette/`, under the toolbar of the source, the
piano roll and the tracker, shown or hidden in all three at once by the Commands toggle after undo
and redo (`palette-toggle/`, `paletteOpen`, stored). It aims at the note the inspector is showing —
the same gating, and the same pass, through `note-aim.ts`, which `NoteCommand` reads too — and writes in
front of that note's unit (`unitStartBefore`), a `$DD` after it. A command that note already puts
in force **opens in the inspector** instead of being written twice (`definedEntries`, `press`), its plate lit in the corner; one that
cannot be written is **disabled, never hidden**, and says why. With no note, the
source's palette (`atCaret`) types at the caret and the roll's and the tracker's are greyed out but
for the two bracket forms.

**Inside a held note** `EditorRequests.midNote` overrides the aim: the command goes between the
note and a `^` on the tracker cursor's row (`tracker.md`, Commands mid-note) or at the roll's
lane marker (`piano-roll-architecture.md`), both written by `roll-mid-note.ts`. The marker can sit
in a rest, which is split the same way (`MidNote.rest`), and there a command the next note hears is
offered too, and a `$DD` is not. Only a command
the sounding voice takes at the tie is offered (`midNoteEffect`): the read-ahead steps over a
command to the `$C6` behind it (`main.asm:2949-3186`) and a tie keys nothing on, so vibrato,
tremolo, volume, pan, `q`, the envelope, echo, tempo, noise and `$F4 $01` legato, whose bit the
held note's own key-off checks, act at once. A command heard only at
the next key-on is greyed with its reason: `@`, the pitch envelope, the transposes, `$EE`, most
`$F4` switches, and `o`, `l`, `<`, `>`. So is one that keys the note off or crashes the SPC: a
loop or call, a dead `$F4` or `$FA` slot, `$F7`, and a tremolo depth of `$80`-`$D9`. A `$DD`
(`bend`) goes after a tie piece starting on the row instead (`MidNote.bend`), greyed only where
that place refuses it, such as a slide before it still running.

`fir-graph`'s frequency axis is **linear**, DC to Nyquist, which is not what an audio plot usually
does. Eight taps at 32 kHz have no authority below a couple of kHz, so a log axis would spend most
of its width on the part of the spectrum the filter cannot address, and push the nulls and ripple
that actually distinguish one filter from another into a corner. The cost is that hearing is
logarithmic and this is not.

## How the palette is laid out

- **One bar, one category at a time.** Favorites and seven categories on `bg-inset`, closed off by a `border-control` rule as thick as the one over the selected tab, each a glyph, a name and a chevron. A press fades the
  others out, glides the pressed one to the left end and sweeps its commands in from the left; a second press puts it all
  back. The layout changes in one step between the two halves (`toggle`), and `palette-motion.ts` animates from where things
  stood, so nothing waits on a width; `prefers-reduced-motion` skips to the end. The open one is stored
  (`solar-soundtrack.palette-filter`), `none` for the bar. The bar's right end is left for a command search.
- **Favorites come first.** `SHELVES` is that and then `CATEGORIES`. The star at the right of the inspector's title
  (`favoriteKey`) stars the palette entry `glyphOf` reads the command as, and `state/favorites.ts` stores its `entryKey`, so a
  key is never renamed. A favorite stands alone under its whole name, in the order starred. What has no button has no star:
  a note, an `#instruments` entry, a withheld byte; nor has a loop, whose panel is `amk-loop-inspector`.
- **It says where a click goes.** The line under the bar names the note a command goes in front of, or the cursor, or
  the held note, until the pointer is on a button; then it is that command as written, its name, and what it does or why it
  cannot (`readout`, `landingNote`, `landingText`). With nothing to write to, the reason is there without a hover.
- **A family is one housing.** A catalogue entry with `joined` stands beside the one before it under that shorter name: Volume,
  then Fade. The readout has the name in full, and `palettetest` holds a joined entry to following its family.
- **Nothing moves the song.** The line is one line tall, or two in a pane under 60rem, whatever it says, and a category is
  one row at a laptop's width.
- **A command's one mark is news.** The light is a command the note has already. Yellow is a dead button's reason, read off the
  line and never worn by the button.

## How a panel is laid out

The command inspector's panels and the loop inspector are one design, and each is held to these:

- **One grammar for a value.** The name on the left with what the number means after it, muted; the value as the song
  writes it on the right; the track under both. `amk-slider`, `amk-number-field`, `amk-enum-select`, `amk-bit-toggles`
  and `amk-note-picker` all draw it, so a panel passes `note` and `valueLabel` and lays out nothing itself. A value's own
  words are short ("held", "instant"); the reason goes in the note.
- **The subject is the title.** What is selected, as written and by name, heads the panel in the largest type there, the
  same in the sidebar and in the drawer below `lg`. The section's bar says Inspector and no more.
- **Each thing is said once.** A replacement is named once under the panel (`argLockedBecause` leaves it out), and a rest
  shows its length and nothing more.
- **What is changed comes first,** then what acts on it, then what is only read. An explanation of the command as a whole
  is the panel's last line.
- **A fact has a name.** What a note plays and what an instrument holds are `dl[amk-fact-list]` rows, never sentences one
  under another, and a command chip carries its text from the song (`written`).
- **Colour is for news.** A lit recess is a bit of a byte that is set. Choosing which controls are shown is a segment
  (`ui-and-theme.md`, Toggles).

## Decisions already made

Designs built or considered here and moved away from, one line each: the entry's title and the
identifiers it names. The full entries are in `.claude/ledgers/inspector-and-palette.md` — read it
before proposing a redesign in this area, or when a title below matches what you are about to do.
A new entry goes there, with its line here, in the same change.

- **Auto-scaling the bend graph to the further end of the bend**
- **A tone slider in the FIR designer** — `designTone`, `Warm`, `Dark`, `Bright`
- **Clearing the inspector by moving the caret off what it was answering about** — `commandAt`,
  `tokens.ts`, `EditorRequests.dismissed`
- **The instrument picker normalising every pick to a plain `@n`** — `instrumentByte`, `edittest`
- **A note's Length row as a `ParamDescriptor` over `command.args`** — `resolveCommand`, `Length`,
  `getNoteLength`, `NoteLengthSegment`, `note-length/length-rows.ts`, `insertAt`, `spliceRange`,
  `Music.cpp:2950`
- **Taking the digits back out when a slider lands on the `l`'s own value**
- **A `Write byte` button, and then deleting the row to take it away** — `Commands.asm:633`,
  `SST0600`, `glyphOf`, `palettetest`, `chipWrite`, `OFFERED`, `ENTRIES`, `caveat`
- **Yellow on a palette button, for a `caution` availability and for a `caveat`** — `palettetest`,
  `packages/mml-tokens/CLAUDE.md`, `blocked`, `SST0600`, `SST0700`, `command-hazards.ts`, `muted`,
  `roll-toolbar.html`
- **Answering “is this `$DD` armed” with a tick count and a `null`** — `accumulateTiedLength`,
  `bendAnchor`, `COMMANDS.html`
- **A `$DD` behind another read as having nothing in front of it** — `bendAnchor`,
  `main.asm:3247-3249`, `TokenIndex.ties`, `crowded`, `SST0602`
- **A slide's room read off the note in front of it alone** — `emitNote`, `BendAnchor.window`,
  `TokenIndex.ties`, `Command`
- **`q`'s high nybble read as a percentage of the note** — `noteFrames`, `frameSoundingTicks`,
  `noteSoundingTicks`, `@amk/core`, `walktest`
- **The `$DD` bend graph drawn against `o4 c` as a stand-in** — `NoteAddress.note`, `bendAnchor`,
  `slide-start.ts`, `WalkNote.bend`
- **The vibrato readout measured from the emitted byte** — `vibrato-swing.ts`, `NoteAddress.written`
- **The arpeggio inspector stating that several loop points are written** — `hazard`, `SST0621`,
  `command-hazards.ts`, `hazard-fixes.ts`
- **The arpeggio inspector warning of a loop point in the last slot, and of a list of nothing
  else** — `hazard`, `SST0622`, `trailingLoopPoints`, `canMark`, `Commands.asm:1216-1220`
- **A panel repeating what the Problems list says** — `reachability`, `bendShortfall`, `SST0602`,
  `SST0620`, `SST0810`, `SST0621`, `SST0630`, `SST0631`, `SST0712`, `AMK0071`, `AMK0074`,
  `AMK0087`, `AMK0089`, `AMK0163`, `runaway-guard.ts`
- **A panel warning of a value that does nothing or breaks the song** — `RATE`, `NO_FADE`,
  `overflowed`, `SST0620`, `SST0601`, `SST0610`-`SST0613`, `SST0634`, `SST0701`, `value-hazards.ts`, `value-fixes.ts`,
  `VIBRATO_FADE_DURATION`
- **A panel warning of a filter, a remote call or an instrument that does not play as written** —
  `firOverriddenBefore`, `builtInFilterName`, `headroom`, `UNKNOWN_EVENT_NOTE`, `SST0614`, `SST0632`, `SST0633`, `SST0640`, `SST0704`,
  `remote-hazards.ts`
- **The note inspector warning of a slide past the range, an attack cut off, or a silent note** —
  `slideLines`, `keys-off-at-start`, `note-volume.silent`, `SST0803`, `SST0811`, `SST0812`, `@amk/spc/volume`
- **A second palette in the note inspector, hiding what the note already defines, and a switch to
  hide the source's** — `NotePalette`, `solar-soundtrack.palette`, `solar-soundtrack.note-palette`,
  `definedKeys`, `hasBend`, `atCaret`
- **A lit rim on the buttons that can go mid-note** — `--plate-rim`, `--color-lit`, `midNoteEffect`
- **`$DD` refused mid-note as breaking the note** — `midNoteEffect`, `MidNote.bend`, `bendAnchor`
- **A value's reading on a line of its own under the track** — `amk-slider`, `note`, `valueLabel`, `endLabels`
- **`y`'s surround as two dropdowns** — `pan-command`, `setSurround`, `amk-bit-toggles`
- **The subject in the section's bar** — `sectionSubject`, `command-inspector.html`
- **What a note plays as sentences, over chips that name a command and not its value** — `NoteCommand.facts`,
  `CommandChip.written`, `amk-fact-list`
- **The instrument's bytes in a bordered table above its envelope** — `instrument-inspector`, `kindLabel`
- **Every command a button of its own, in one unbroken strip** — `joined`, `JOINED`, `amk-button-group`, `WIDE`
- **A line under the strip asking for a hover, and the dialect as an amber chip** — `readout`, `landingText`, `assumedText`
- **A command the note already sets greyed out** — `definedEntries`, `DEFINED_CLASS`, `press`
- **`$EE` as a signed slider** — `FineTune`, `semitonesLabel`, `$02B0`
- **The categories as segments over rows of plates, with an All** — `amk-toggle`, `plate`, `well`, `palette-motion.ts`
