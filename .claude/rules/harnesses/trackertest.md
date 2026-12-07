---
paths:
  - 'scripts/trackertest/**'
---

# `trackertest`: what it proves

The tracker: `tracker-rows.ts`, `tracker-loops.ts` and `tracker-edit.ts`, read and driven the way
the tracker view reads and drives them. A song is cut into patterns and rows and each cell is held
to what the walk played there. A key is checked as `pianorolltest` checks a gesture: the text it
wrote is **compiled and walked**, the channel is held to the notes the key asked for, and every
other channel to the notes it played before.

It reads the **walk**, not the note map, since a loop body is heard once per pass and a key in one
pass has to show in every pass. The walk ends the pass at the shortest channel, so its songs keep
their channels one length, or the edited channel the shortest.

`scripts/trackertest/main.ts` runs one section file per subject and `support.ts` holds what they
share: `read` (a song compiled, walked and cut into patterns), `column` (one channel down one
pattern, a row to a string) and `expectKey`. It builds on `pianorolltest/support.ts`'s `build`,
`strip` and `apply`, so both read a song the same way.

## Section files

| File          | What it pins                                                                                                                                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `patterns.ts` | `patternsOf`: the loop point opening a pattern and the short one before it, the whole pattern past the end, the one empty pattern; `rowAt`, `rowEnd` and `stepRow` across pattern edges.                                                                                                               |
| `cells.ts`    | A note's name and octave, sustain, `OFF` only into silence, crowded and off-grid rows, a note reaching in from the pattern before; commands where they take effect, `q` off its note, `commandText`; the instrument and volume columns, a fade and the last of a kind; `effectSlots` less the columns. |
| `loops.ts`    | Each pass of a `[ ]`, a `(n)m`, a `*` and a `[[ ]]` with its tag, kind and depth, the construct's text and the caret on the body's first note in text order; passes cut at the song's end; the matrix.                                                                                                 |
| `edits.ts`    | Each key against the walk: a note into an unused channel, a rest, over a note, into a held note, past the end and into a recall pass; a note-off; a clear that lets the note before ring on; a transpose.                                                                                              |

The caret test in `loops.ts` is load-bearing beyond its name: a `[[ ]]` whose body opens with a
`[ ]` has a call as its first byte, which no map names, so a caret taken by address lands on the
first note after the inner loop.
