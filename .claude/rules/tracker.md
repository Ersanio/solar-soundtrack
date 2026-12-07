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
Furnace's line height and two): note `C-4`, instrument, volume, then the command slots, half a
character apart. Empty fields are dots (`...`, `..`) and every slot is drawn, so the columns line up
down the pattern. The cursor is its cell's note field filled; the channel headers are flat and the
column's width.

- **Only what takes effect on the row.** The note starting there, `OFF` where a note ends into
  silence, a sustain bar on every row a note sounds across, and the commands that run in the row. A
  note that runs straight into the next has no `OFF`, and neither has one the song's end stops.
- **Instrument and volume columns** (`splitRow`) hold an `@` or `$DA`, and a `v` or `$E7` that sets
  the volume outright (`columnOf`; a fade stays a command), as two hex digits (`hexValue`). The
  last of each kind on a row takes the column, being what is in force after it; an earlier one stays
  in the slots. A press on either opens the command inspector, as a glyph does.
- **Crowded rows.** Where several notes start in one row the first is shown with `+n`, and the
  toolbar says a shorter row shows them all. A note starting inside its row is marked as off-grid.
- **Effect slots** are per channel, its busiest row over **the whole song** less the two columns,
  from 1 to `MAX_SLOTS` (`effectSlots`), so turning a page never re-lays the columns. A row with
  more keeps one slot back for a `+n` that opens an `amk-popover compact` listing every command,
  each one a press away from the command inspector.
- **Commands as text** draws `commandText`: the head as written — `t`, `$ED`, a replacement's own
  name — and the sub-command byte after `$F4` and `$FA`, since that byte is what the glyph is chosen
  by. Sliced from the compiled text, which is what the commands' spans name.

## Loops

A body is never unrolled: it is one text however many passes play it, and a key in any pass edits
them all (`.claude/rules/loops.md`). Each pass is a bracket in its channel's gutter, one lane per
depth of nesting — dashed for a `[ ]` playing where it is written, dotted for a `(n)m` or `*`
recalling one, solid for a `[[ ]]` — with a tag on its first row. A press on either sets
`EditorRequests.inspectingLoop` and reveals `LoopPass.caret` quietly, which brings up the loop
inspector on that construct and not its twin.

The join is `roll-strip.ts:discoverLoops`'s: a run whose call the command map names is a recall or a
`[[ ]]`'s close, and one it cannot name is a `[ ]` played in place, found by the body's first mapped
byte. The caret is the body's first note or command **in text order**, since a body's first byte
can be a call to a loop inside it, which no map names.

The matrix names, per pattern and channel, the outermost loop playing at the pattern's start or
else the first starting inside it, and a dot where the channel strikes a note.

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

## Follow and seek

The play row comes from `rollClock`, wired as the Song Inspector's timeline wires it. Follow shows
the playing pattern and keeps the play row centred; a matrix pick, a wheel over the rows, or a
cursor key turns it off, and a cursor key first moves the cursor to the playing row. The row-number
gutter is the tracker's only seek: `scrubTo` while dragged, `commitScrub` on release.

`trackertest` pins `tracker-rows.ts`, `tracker-loops.ts` and `tracker-edit.ts`.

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
