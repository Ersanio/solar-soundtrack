---
paths:
  - 'web/src/app/editor/views/tracker/**'
---

# Tracker

Read before changing the Tracker tab: its patterns and rows, its cells, the loop gutter and the
pattern matrix, its toolbar, or the keys it writes with.

## It reads what the roll reads

The tracker works out nothing about the song for itself. Its notes are `SongTimeline.notes` by
channel (`notesByChannel`). Its commands are `EditorStore.commandTimeline` plus what `definedAt`
gives at a note and the timeline cannot hold — `q`, `h` and the drum `@21`–`@29`, which emit no
byte and fold into the note after them (`effectsOf`). Its loops are `SongTimeline.loops` joined to
the text (`loopPasses`). A fact a cell shows that the roll does not already know is a bug in one of
the two.

`tracker-rows.ts`, `tracker-loops.ts` and `tracker-edit.ts` are Angular-free so `trackertest` can
reach them; `tracker-view.ts` turns their output into the view models the three components draw,
with no method called per row.

## Patterns and rows

- A row is `rowTicks` driver ticks, one of `ROW_TICKS`. Every one divides 48, so a beat and a bar
  are whole rows, counted from the pattern's start.
- `patternsOf` lays patterns of `patternRows` rows over `Playback.durationTicks`, the song's one
  pass. **The loop point always opens a pattern**, so the intro's last one may be short. **The last
  pattern is always whole**, running past the end, so there is always a row to type a note into; an
  empty song is one empty pattern.
- The cursor is `{channel, tick}` in `tracker-camera.ts`, which outlives the view, so a new row
  length or pattern size keeps it on the same music and a tab switch keeps it at all.
- All eight channels are columns whether the song uses them or not. An unused one has a dashed
  header and takes notes like any other; the first one typed opens it (`rollTarget`'s
  `channelOpening`).

## Cells

A cell is laid out as Furnace lays one, in its font (`--font-pattern`, 13px on `ROW_HEIGHT` 15,
Furnace's line height and two): note `C-4`, then the command slots, half a character apart. Empty
fields are dots (`...`, `..`) and every slot is drawn, so the columns line up
down the pattern. The cursor is its cell's note field filled; the channel headers are flat and the
column's width.

- **Only what takes effect on the row.** The note starting there, `OFF` where a note ends into
  silence, a sustain bar on every row a note sounds across, and the commands that run in the row. A
  note that runs straight into the next has no `OFF`, and neither has one the song's end stops.
- **No instrument or volume column.** An `@` or a `v` is a command in the slots like any other;
  which instrument is in force is what the Instruments list shows.
- **Crowded rows.** Where several notes start in one row the first is shown with `+n`, and the
  toolbar says a shorter row shows them all. A note starting inside its row is marked as off-grid.
- **Effect slots** are per channel, its busiest row over **the whole song**, from 1 to `MAX_SLOTS` (`effectSlots`), so turning a page never re-lays the columns. A row with
  more keeps one slot back for a `+n` that opens an `amk-popover compact` listing every command,
  each one a press away from the command inspector.
- **Commands as text** draws `commandText`: the head as written — `t`, `$ED`, a replacement's own
  name — and the sub-command byte after `$F4` and `$FA`, since that byte is what the glyph is chosen
  by. Sliced from the compiled text, which is what the commands' spans name.

## Loops

A body is never unrolled: it is one text however many passes play it, and a key in any pass edits
them all (`.claude/rules/loops.md`). Each pass is a bracket in its channel's gutter, one lane per
depth of nesting — dashed for a `[ ]` playing where it is written, dotted for a `(n)m` or `*`
recalling one, solid for a `[[ ]]` — with a tag on its first row. The tag (`shortTag`) tells a loop
from a call to it: `[`, `(1)[` and `[[` where one is written, `(1)` and `*` for a call, each with its
pass's number raised after it, from 1. `TAG_WIDTH` is the tag's room here and in the matrix, whose
cells wear the same tags. A press on either sets
`EditorRequests.inspectingLoop` and reveals `LoopPass.caret` quietly, which brings up the loop
inspector on that construct and not its twin.

The join is `roll-strip.ts:discoverLoops`'s: a run whose call the command map names is a recall or a
`[[ ]]`'s close, and one it cannot name is a `[ ]` played in place, found by the body's first mapped
byte. The caret is the body's first note or command **in text order**, since a body's first byte
can be a call to a loop inside it, which no map names.

The matrix sits top left, above the toolbar, where Furnace keeps its orders, and is always shown: the one view whose
toolbar is not its first child (`web/CLAUDE.md`, Adding a view). It is `PATTERN_LIST_ROWS` tall and
scrolls to keep the pattern on show in view. It names, per pattern and channel, the outermost
loop playing at the pattern's start or else the first starting inside it, and a dot where the
channel strikes a note.

## Keys write through the roll's planner

Every key becomes a `Gesture` on the cursor channel's strip and goes through `planFrames` and
`planGroupEdits` in `overwrite` mode, then `EditorRequests.applyAll` — one undo step, and never a
splice the tracker spells itself. The strip, the silenced-channel refusal and opening a channel come
from `rollTarget`, the same as the roll's.

| Key                          | What it writes                                                                                                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A note (`Z`–`M`, `Q`–`]`)    | Over a note starting in the row, a new pitch for it. Elsewhere a new note to the next note, the end of the note it cuts, the next loop pass, the loop point or the song's end; past the end one row. |
| `1`                          | A note-off: a held note ends at the row; a note starting there is taken away.                                                                                                                        |
| `Delete`, `Backspace`        | The inspected command if there is one. Else a note the one before runs into is cleared and that one rings on over it; any other is taken away; an `OFF` lets the note before ring to the next.       |
| `Ctrl`+`↑`/`↓`, with `Shift` | The note starting in the row, else the one held across it, a semitone or an octave.                                                                                                                  |
| `Ctrl`+`V`                   | The clipboard, written over the rows from the cursor's, which become the selection.                                                                                                                  |
| A MIDI keyboard's key        | As a typing key's note, at the key's own pitch: the toolbar's Octave moves only the typing keys.                                                                                                     |

**Commands mid-note.** With the cursor on a row a note is held across, not the row it starts on,
the command palette writes there instead of in front of the note: `midNoteAt`
(`piano-roll/roll-mid-note.ts`, which the roll's lane marker uses too) splits the segment
the row falls in into its head and a `^`, and `midNoteEdit` puts the command between them, so
`c1^1` becomes `c1 $DE $00 $18 $20 ^1`. On the boundary of two segments it goes in front of the
`^` and nothing is split. The tracker publishes the landing as `EditorRequests.midNote` while
settled with no selection or take. Both halves are spelled as tied common lengths (`spellTied`), `c4^16` rather
than `c=60`, which the compiler folds into the one length. A `$DD` cannot stand between a note
and its `^`, so the landing carries a second place for one (`MidNote.bend`, written by
`midNoteBendEdit`): the segment rewritten so a tie piece starts on the row, then the `$DD`, then a
`^` for the rest, `c1` at 60 becoming `c4^16 ^2 $DD … ^8.`. The piece is one length token of
under `$80` ticks, since the compiler gives a `$DD` only the last `^` step before it as a frame
and `emitNote` cuts a longer one into pieces; the candidate is asked of `bendAnchor`, so a slide
still running there, or one that would hold the new slide off past its row, is refused rather than
written. **Bends chain** as vibratos do. A `$DD` slides from the start of the frame in front of it
and needs only `MIN_BEND_TICKS` of it, so a cut inside that frame (`carrierCut`) shortens it to
end at or before the row and ties the rest on after the `$DD`: `c4 ^2 $DD …` cut at 120 is
`c4 ^4. $DD … ^8 X ^8`, and a second `$DD` there is written the same way. The rewrite is asked
of `bendAnchors` before it is offered: the slide must still start on the tick it did, and with
no new bend still fit its room; otherwise the place is refused as one between a note and its
`$DD`. Which buttons are offered there is
`command-palette/mid-note.ts` (`inspector-and-palette.md`).

**Keys wait for the compile before them.** A key is planned against the strip the last compile
made, so one typed before that compile lands waits in `queued` until the document is `settled` —
no batch on its way in `EditorRequests.replace` or `history`, and the compiled text the same as
the source — and the queue is written one entry per compile, in order. Undo and redo wait in the
same line, so they undo what was typed before them. The cursor moves at once; only the writing
waits.

A refusal latches on the toolbar until the document changes. The typing keyboard's octave is the
toolbar's Octave, which is the octave `Z` plays, and the cursor moves on by Step after a note, a
note-off or a clear. The listener is on `window` and skips fields, dialogs and the source editor, as
the roll's does; `Space`, `Escape` and `Ctrl`+`Z`/`Y` do what they do in the roll.

## Selection

A selection is a range of rows on one channel, `{channel, anchor, head}` in song ticks, so it
outlives every recompile with nothing to carry. `Shift` with a vertical cursor key or on a press
runs it out from the cursor, `Ctrl`+`A` takes the channel's every row, and `Escape`, a plain move
or click, another channel or a typed key drops it. The grid tints its cells (`picked`).

Its keys are the roll's selection keys (`roll-shortcuts.ts`), bar the arrows, which stay the
cursor's. Each is `rangeEdit` in `tracker-edit.ts`: the roll's gesture over every note with a pass
starting in the rows (`notesInRange`), planned as the roll's `run` plans one and queued like a key.

| Key                              | What it does to the range                                                        |
| -------------------------------- | -------------------------------------------------------------------------------- |
| `Delete`, `Backspace`            | Takes its notes away.                                                            |
| `Ctrl`+`↑`/`↓`, with `Shift`     | Transposes its pitched notes a semitone or an octave; a drum stays.              |
| `Alt`+`Q`, `Alt`+`L`, `Ctrl`+`J` | Quantize to the row, legato, glue.                                               |
| `Ctrl`+`B`                       | A copy a bar later, and the range moves onto it.                                 |
| `Ctrl`+`C`, `Ctrl`+`X`           | Copies its rows onto the clipboard the roll shares (`clipOfRange`); cut deletes. |
| `Ctrl`+`L`                       | Wraps its notes in a loop played twice (`wrapVerdict`), the loop button's work.  |

A copy is every note starting in the rows, cut at their end. A paste goes through `takeEdits` in
overwrite, as a recorded take does, so notes on a loop are left out and counted on the toolbar.

The range is published as the roll's selection is: the text its notes cover is
`EditorRequests.selectedRun`, so the command palette's `[ ]` and `[[ ]]` buttons wrap it, and where
none of its notes is being inspected its first one is, so that palette has a note to aim at.

## Recording

Record is the roll's (`piano-roll-architecture.md`, Recording from a MIDI keyboard): the same
`rollRecord`, the same `roll-record-dialog/` and the same take written by `takeEdits` as one undo
step. What the tracker hands it is what makes it a tracker's:

- **A take starts at the cursor's row.** `RollRecord.arm(tick)` stops the transport and seeks it
  there first, so Play the song cues from the cursor; while following, the cursor is taken to the
  playing row before that (`grab`).
- **It snaps to the row** (`rowTicks` as the snap) and is written in `overwrite`, as every tracker
  key is.
- **It follows the record pointer** whatever Follow says: `playPlace` reads `RollRecord.tick` while
  there is one.
- **The take is drawn in the cells** as it is played (`takeCells`), in `text-danger`, or
  `text-warn` on a loop it will not be written into: a name where a note starts and a sustain down
  the rows it covers, drawn over the song's own cell since overwrite takes that away. Between its
  notes the song is left standing, so its `OFF` is drawn only where the song is silent too, and a
  key still held has none.
- **Keys during a take**: the typing piano keys play into it in the toolbar's Octave, `Space` and
  `Escape` end it, and nothing else edits, moves, selects or undoes. Idle, a MIDI key is typed in at the
  cursor (`RecordSources.idleKey`) rather than only sounded.

`playSong` and `chordChannels` are the tracker's own settings, read as the roll reads its own.
`rollCheckpoints` keeps the previewer ready at the pattern on show, the cursor and the pointer.

## Instruments

`tracker-instruments/` sits right of the pattern list in the band over the toolbar, as Furnace keeps
its instrument list. It lists every stock instrument and drum (`@0`-`@18`, `@21`-`@29`) whether the
song uses it or not, every `#instruments` entry, and any other instrument a note plays on, such as an
`@19` reached by a raw `$DA` (`instrumentList` in `tracker-instruments.ts`). A stock one or a drum is
named by `STOCK_NAMES`, and a custom one by its sample: the file name without folders or `.brr`,
the driver sample a copy form names, or its noise clock. A sample several share is told apart as
`kick`, `kick (2)`, `kick (3)`, in instrument order. Stock instruments and drums are one tab and
`@30` up the other (`amk-tabs compact`); the tab follows the selection, a `linkedSignal` on it, so
a tab pressed stays until the selection moves to another instrument. The rows run down columns as tall as the band, as many as it needs, and the
list scrolls sideways only once they are wider than it; each column is as wide as its longest name, up
to 32 characters.

The selected instrument is a `linkedSignal` on the instrument of the note on the cursor's row
(`noteAtRow`), so moving onto a note selects its instrument and a rest keeps the selection. A
press selects one too, and a press on a custom one reveals its entry quietly, which opens
`amk-instrument-entry` in the inspector; a double press opens it in the source.

A typed note is written with the selection. A drum is always its own `@21`-`@29 c`. Any other is
written `@N` in front of the note only where `instrumentAt` says another is in force on the row,
and the notes after it keep it, as MML's `@` does: nothing puts the old one back. Over a note
starting on the row that means writing the note again rather than retuning it. `@19` and `@20`
have no `@` to write and are refused (`writableInstrument`). The choice is made in `perform`,
against the compile the key is planned on. A typed key, a MIDI key and a press on the key column
are heard on the selection (`NotePlay.instrument`), and a drum selection sounds the drum on any key.

## The keys

`tracker-keys/` is the roll's own key column (`RollKeys`) on the tracker's far left, always
shown. Its lanes are the whole o1–o6 keyboard plus the song's drum
and noise lanes (`laneStack` with `all`), at the pattern's `ROW_HEIGHT`. A press sounds the key
through `Audition.playNote` on the cursor's channel at the cursor's row, as the roll's
`onKeyPress` does, and writes nothing. Keys light for the song while it plays and the editor shows
what is playing (`heldRowsAt`), for a press, and for typed, MIDI and recorded keys held down,
each in the colour of the channel sounding it (`LitRows`), as the roll's do. The
column scrolls to centre the toolbar's Octave whenever that setting changes.

## Follow and seek

The play row comes from `rollClock`, wired as the Song Inspector's timeline wires it. Follow shows
the playing pattern and keeps the play row centred; a matrix pick, a wheel over the rows, or a
cursor key turns it off, and a cursor key first moves the cursor to the playing row. The row-number
gutter is the tracker's only seek: `scrubTo` while dragged, `commitScrub` on release.

`trackertest` pins `tracker-rows.ts`, `tracker-loops.ts`, `tracker-edit.ts` and `tracker-settings.ts`.

## Decisions already made

Designs built or considered here and moved away from, one line each: the entry's title and the
identifiers it names. The full entries are in `.claude/ledgers/tracker.md` — read it before
proposing a redesign in this area, or when a title below matches what you are about to do. A new
entry goes there, with its line here, in the same change.

- **Patterns as loop bodies** — `patternsOf`, `loopPasses`
- **Every command in force in every cell** — `effectsOf`, `definedAt`
- **A row length chosen from the song** — `ROW_TICKS`, `crowded`
- **Effect slots sized per pattern** — `effectSlots`
- **A hand-rolled overflow panel** — `amk-popover compact`
- **An edit context shared with the roll's gestures** — `contextFor`, `rollTarget`
- **A tracker-only writer** — `trackerEdit`, `planGroupEdits`
- **Each key written the moment it is typed** — `queued`, `settled`, `EditorRequests.replace`
- **Furnace's palette for the pattern** — `CHANNEL_TEXT`
- **`===` for a note-off** — `OFF`
- **Instrument and volume columns** — `splitRow`, `columnOf`, `hexValue`
- **A toggle for the piano keys** — `showKeys`
- **A toolbar toggle for key sounds** — `keySounds`, `enterNote`
- **Refusing any cut inside the frame a `$DD` follows** — `carrierCut`, `bendFollows`,
  `MidNote.bend`
