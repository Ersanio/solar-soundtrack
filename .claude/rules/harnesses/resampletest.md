---
paths:
  - 'scripts/resampletest/**'
---

# `resampletest`: what it proves

Samples resampled after they are in: `web/src/app/editor/resample/` and the bank list fix. Files are
built in memory by `support.ts`, and the stock ones are the bundle's.

Two things here are load-bearing in ways the name does not suggest:

- **The oracle is not `compareSongs`.** `rewriteSong` proves itself with it, so a rewritten song is
  walked here and each note's pitch, envelope and sample read from the driver's tables instead.
- **`stock` runs every stock instrument and drum**, in a loop, under a label call, under `h` and with no
  `@` at all. A new place an instrument can be named belongs in that list.

| Section     | What it pins                                                                                                                                                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `originals` | a `.brr` as its own original, 100% giving its bytes back, the size planned being the size made, every size a slider stops at, records read back and refused, and the files and folders the samples' zip holds                                                                                                                     |
| `retune`    | `#instruments` entries and `$F3` loads scaled, 100% to 5% and back to the same bytes, a tuning changed by hand since taken as written, a file another of a different rate or loop takes the place of, the cents reported, and each refusal                                                                                        |
| `stock`     | `@0`-`@18` and `@21`-`@29` each given an entry of their own and walked as they were, then at another factor, with `#samples` and `#instruments` blocks present and not                                                                                                                                                            |
| `banks`     | a bank taken apart byte for byte, a song naming it compiled alike, `SST0591`, and its fix leaving every sample number where it was                                                                                                                                                                                                |
| `wav`       | a `.wav` read at every width, its channels mixed, its chunks walked, its loop either way, and each refusal                                                                                                                                                                                                                        |
| `sources`   | the samples picked banks, modules and recordings list, their names and notes, where a recording starts and its two versions, duplicates within a file, across files and against the library, the file each bank slot goes to, and why a file gives none; an SPC's samples, SMW's own among them known, and a second SPC's repeats |
| `fill`      | the most resampled raised first, none lowered, and the room never passed                                                                                                                                                                                                                                                          |
