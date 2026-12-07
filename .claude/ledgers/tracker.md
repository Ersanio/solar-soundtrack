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
