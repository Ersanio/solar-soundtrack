# Decisions already made: `.claude/rules/samples.md`

The ledger of `.claude/rules/samples.md`: each entry is a design that was built or considered there
and moved away from, with the reason. The rule carries one index line per entry.

- **A slider in whole percent** — `@17`'s sample can be 1386, 1251 or 1116 bytes and nothing between, so
  nine steps in ten changed the percent and not the sample, while one percent of a long one-shot
  skipped dozens of sizes. `sizeStops` lists the sizes and the slider runs over them.
- **A bank kept whole as one library file** — its row opened onto up to 64 slots, each played and
  locked but with no file to resample, download or replace. One slot resampled would mean writing the
  bank again around it, and 32 KB less its directory is all it could ever hold. Taken apart
  (`splitBank`), each sample is a file like any other, and `SST0591` moves the song to them.
- **A stock sample resampled under its own name** — an override is every song's, and SMW's sound
  effects play the same names, so one song's 50% would detune all of them. The copy (`copyStock`)
  costs ARAM while the stock sample stays locked, which the button says.
- **The song retuned by `$EE` or `h` in front of its notes** — `$EE` reaches a semitone either way and
  `h` whole semitones, both already in use in many songs, where an instrument's tuning is a factor
  over the whole range. A stock instrument has no tuning a song can write, which is why `rewriteSong`
  gives it an `#instruments` entry.
- **The unrounded tuning worked out from the original each time** — a record would hold each tuning at
  100% and scale that. It is wrong as soon as the porter edits a tuning at another factor, or the file
  is played by a second song. `ExactTuning` is matched by what is written now, so an edited one is
  taken as it stands.
- **An Auto share of ARAM in the sample Import dialog** — the tracker dialog's Auto fills what ARAM has
  left, and its budget shows it. Samples imported into the library alone take no ARAM until a song lists
  them, and a porter lists a few of a module's thirty, so a share worked out over all thirty would
  resample the few for nothing. Each starts at its largest size, with its original kept to resample from.
- **An SPC's samples from a trace of its song** — a trace names what is played for certain, but takes a second or two for
  each file, runs on the worker, and leaves out what the song does not play. Over 438 SPCs of ten sources, each of
  the 2,242 samples heard was in the directory the file was saved with, so that is read instead.
