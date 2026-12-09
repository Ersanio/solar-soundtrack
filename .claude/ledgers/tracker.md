# Decisions already made: `.claude/rules/tracker.md`

The ledger of `.claude/rules/tracker.md`: each entry is a design that was built or considered there
and moved away from, with the reason. The rule carries one index line per entry.

- **Patterns as loop bodies** — a pattern per `[ ]` would match a tracker's order list, where a
  pattern played twice is a loop. But the channels' loops do not share boundaries: `#0` can loop
  every bar while `#1` plays one long line, so no one cut fits all eight, and a recall would make a
  pattern repeat while the other channels play on. Patterns are fixed lengths of time instead
  (`patternsOf`), the loop point opening one, and each channel's loops are drawn in its own gutter
  (`loopPasses`).
- **Every command in force in every cell** — a cell listing what is in force (`v`, `@`, `q`, `y`)
  prints the same few commands down every row of a passage and buries the one that changed. A cell
  shows what takes effect on its row (`effectsOf`, with `definedAt` for the commands that fold into
  a note); the note inspector shows what is in force.
- **A row length chosen from the song** — a row the length of the song's shortest note never
  crowds, but every edit that wrote a shorter note would re-deal the whole grid under the cursor. The
  row length is a setting (`ROW_TICKS`), and a crowded row says so (`crowded`, the toolbar's line).
- **Effect slots sized per pattern** — fewer slots where a pattern has fewer commands, but the
  columns would re-lay at every page turn, and while following that is several times a minute.
  `effectSlots` sizes them over the whole song.
- **A hand-rolled overflow panel** — a `+n` that opened its own absolutely placed list. The shared
  popover has the outside-click and Escape handling a panel needs, and `.claude/ledgers/ui-and-theme.md`
  turns away hand-rolled panels, so it gained a `compact` trigger (`amk-popover compact`).
- **An edit context shared with the roll's gestures** — moving `roll-gesture.ts`'s `contextFor`
  into `roll-target.ts` for both views to call. It closes over the gesture's own sources and the
  frame it is planning, so the shared half would be a few field reads; the tracker builds its
  `EditContext` from `rollTarget`'s signals where it writes.
- **A tracker-only writer** — splicing a note's text straight into the row's place in the MML. That
  writer would have to know `o`, `l`, `q`, ties, loops and padding, which the roll's planner already
  does and `pianorolltest` already pins. Every key is a `Gesture` through `planFrames` and
  `planGroupEdits` instead (`trackerEdit`).
- **Each key written the moment it is typed** — a key typed before the last one's compile has
  landed is planned against a strip of text that is already gone, and a batch set while the source
  view has not yet taken the one before it replaces that one in `EditorRequests.replace`: a quick
  `z` `e` `1` wrote the `z` and the `1` and lost the `e`. Keys wait in `queued` until the document
  is `settled` and are written one per compile.
- **Furnace's palette for the pattern** — Furnace colours a field by its type: notes white, the
  instrument, the volume and each kind of effect a hue of their own. The commands keep their
  channel's colour here (`CHANNEL_TEXT`), which is what ties a column to its channel across eight
  of them; a palette by type would be a theme group of its own with a light preset to match. The
  font, the field widths, the dots and the row bands are Furnace's.
- **`===` for a note-off** — the spelling FamiTracker and the first tracker grid used. In Furnace
  `===` is a note release, an envelope let go, which the driver has no counterpart for; what a rest
  after a note does is Furnace's note-off, `OFF`.
- **Instrument and volume columns** — Furnace's two hex fields after the note: the last `@` or
  `$DA` on a row, and the last `v` or `$E7` that set the volume outright (`splitRow`, `columnOf`,
  `hexValue`), with a fade and the rest left in the slots. Taken out at the porter's request: the
  columns showed only where a row wrote one, so they read as empty down most of a pattern while
  widening every channel by five characters, and the instrument in force is the Instruments list's
  to show. Both are commands in the slots like any other.
- **A toggle for the piano keys** — a Keys button on the toolbar (`showKeys`, stored with the other
  settings) that hid the key column. Taken out at the porter's request: the column is what a press
  auditions on and what lights for held and playing keys, so it is always shown.
- **A toolbar toggle for key sounds** — a Key sounds button on the toolbar that silenced each note as it
  was typed. Taken out at the porter's request: a typed note always sounds. `keySounds` stays, as
  the Record dialog's Key sounds, which the roll shares and which governs a recording's keys only.
- **Refusing any cut inside the frame a `$DD` follows** — a command or a second bend on a row
  inside the tie piece a `$DD` followed was refused (`bendFollows`), since splitting that piece
  as any other segment is split would put the command between the note and its `$DD` and the
  driver would dispatch the `$DD` as a command. Writing bends one after another then worked only
  where each landed on a piece boundary, and the writer gave each bend the longest piece it
  could, so most rows after a bend were refused. The slide starts at the start of that frame and
  needs only two ticks of it, so `carrierCut` shortens the frame at the same start instead, and
  `bendAnchors` confirms the slide still starts on its tick (`MidNote.bend`).
