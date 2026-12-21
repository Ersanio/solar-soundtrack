---
paths:
  - 'web/src/app/state/{sample-store,resampler,bank-lists}.ts'
  - 'web/src/app/util/idb.ts'
  - 'web/src/app/editor/resample/**'
  - 'web/src/app/editor/sample-import-dialog/**'
  - 'web/src/app/editor/views/sample-browser/**'
---

# The sample library and resampling

Read before changing `SampleStore`, `Resampler`, `editor/resample/` or the Samples page.

## The library

`SampleStore` never writes the bundle in `packages/spc/assets/driver/`: a replaced stock file is an
override in IndexedDB, and the bundled files keep their order, because `INSTRUMENT_TO_SAMPLE` fixes
which SRCN `@0`-`@29` mean. Its `compilerNames`, `groups`, `importantSamples` and `optimize` are read
inside `compilation`, so the compile tracks the library. `#default` and `#optimized` list the same flat
names, so the compile's `stats.sampleGroups` says which group each entry came from and `resolve`
takes it beside the names: an `#optimized` entry gets the bundle's optimized copy unless the porter
replaced that name. The song decides the set, never a setting: the browser's Use Optimized SMW
Samples toggle reads `EditorStore.stockGroup` and writes the song (`spliceSampleGroup`), and its
rows show `optimizedFiles` while the song takes `#optimized`. The browser's rows are built by free
functions in `sample-rows.ts` as a `computed`, not by methods called per row.

## Originals

- **A file with no record is its own original, at 100%.** That is every `.brr` a porter adds and every
  one stored before records were kept, so nothing is migrated. A `SampleRecord` holds the original
  (an import's PCM, or a whole `.brr`), the factor asked for and the tunings a retune rounded.
- **Every encoding starts from the original**, never from the `.brr` standing now. A `.brr` at 100%, or
  one resampling would not shrink, is its original bytes untouched (`plannedSize`).
- **The factor asked for is not the factor made.** A loop is rounded to whole blocks, so everything that
  plays or retunes a sample reads `plannedSize(…).factor`.
- **The sliders stop at sizes, not percents** (`sizeStops`): a looped sample has few, since its loop
  comes to whole blocks, and a percent between two of them would move the thumb and nothing else.
- **A sample resampled while it sounds starts again as it now is**, in `audition-button` and the tracker
  Import dialog, since a loop never ends by itself. Its original, which has not changed, plays on.
- A record read back is dropped unless its factor makes a file as long as the one stored
  (`isRecordOf`): the two are separate writes.
- `persist` writes what changed and nothing else, by the identity of each value, so a change to a file
  or a record is always a new object.

## The song follows its samples

- **A sample and the song change in one undo step, or not at all.** `Resampler` hands both to
  `EditorRequests.applyAll`, whose `library` is a `StateEffect` in the source view; `invertedEffects`
  swaps it, and `SampleStore.swap` makes it only where the files are still the ones it names.
- **`rewriteSong` either reaches everything that plays the sample or refuses** (`Refusal`): an
  `#instruments` entry's two tuning bytes, an `@n`, a `$DA`, a drum hit, a channel that never writes an
  `@`, and a `$F3` in either spelling. A refused song and its samples stay as they were.
- **A stock sample is resampled as a copy under another name**, its `@n` given an `#instruments` entry
  with the driver's own bytes and, for the five `DEFAULT_TRANSPOSE` moves, a `tuning[n]=`. A drum's
  hit is written at the drum's fixed note. The untuned rewrite is compiled and held to the song with
  `compareSongs` before any tuning is scaled.
- **A stock sample the song does not play is copied into the library alone**, the text left as it is:
  listed in `#samples`, the copy would cost ARAM for nothing.
- **Copies go last in `#samples`**, so no other sample's number moves.
- **A tuning is scaled from the value it stood for**, kept as `ExactTuning`, so 100% to 5% and back is
  the bytes it was. A tuning the porter has changed since is taken as it is written.
- A file is shared by every song that names it, and only the open one is retuned.

## The Samples page

Added files come after the bundled ones in the order they were added, a replaced one keeping its place. The
order is `overrides`' own, and is kept in the settings because IndexedDB reads back sorted by name.

Every row has the same controls in the same places, whatever the song makes of it: Sampled over
Original, or over Resample for a bundled file, then the lock (a pin on an added file) and the download menu. That the song plays
a sample is its row's background and its `used` badge, so no row has a hover background that would
look the same. Download all takes every row, bundled files included; the top bar's Export .zip is the one
that holds only the song's own files.

**A row asked for from the source is centred and outlined** until the next press in the list
(`EditorRequests.revealSample`, set by Ctrl+click on a sample's name). An outline, since the background is
what says the song plays it.

**The lock is for bundled names, the pin for added files.** The lock is AddmusicK's `!`, which keeps a group's
sample through Exclude unused samples. A file a song names itself is always loaded, as AddmusicK loads it
(`pushSample` in the compiler), so it has nothing to lock; its pin says whether Reset all leaves it, and
nothing about ARAM.

**Reset all leaves what is pinned and what the song plays** (`EditorStore.filesInUse`), its bytes, record,
lock and bank. While the song has errors the compiler may not have reached every `@`, so every file
the text names is left.

## Importing samples

Add samples takes `.brr` files straight into the library and opens `SampleImportDialog` on the banks,
tracker modules, SPCs and `.wav` recordings among the files picked, all of them in one table, the recordings
under one heading.

- **The library only.** Nothing is listed in the song, so there is no budget and no Auto: a sample starts
  at the largest size it can have, a bank's being its bytes untouched, and a recording's at most 32 kHz
  (`startFactor`), past which it only takes more ARAM.
- **A recording has two versions**, played once and looped (`SourceSample.other`), since a `.wav` may save
  its loop (`smpl`) or not: the Loop toggle swaps them, and each has its own library match. It starts in the
  one its file saves, or the one the library holds. It is never written under a bundled file's name.
- **A sample is listed once** (`readSources`, `sameSample`): the same audio and loop, whatever it is
  called and whichever file holds it. A module's is compared as PCM and a bank's as BRR, never one with
  the other. One the library holds already starts with Keep off. A `.brr` that repeats another of the same
  pick is left out and said so, unless the song or the library goes by its name (`withoutRepeats`).
- **A repeated bank slot goes to the file kept for it** (`SampleStore.addBank`), which must play at 100%
  for the slot to sound as the bank has it; a slot whose sample is left out stays with the file it had.
- **The open song stays in tune.** A file the library holds starts at the factor it stands at. One that
  takes its place at another rate (`rateRatio`: another factor, recorded rate or loop rounding) while the
  song may play it goes in through `Resampler.replace`, with the song, and stays out where the song cannot be
  retuned. A new bank's slots play at 100%, so a sample of one the song names is added at that and then
  replaced. A `.brr` does not say its rate, so between one and a recording the two are taken to hold the same
  frames.
- A module is read by `import-dialog/read-module.ts`, as the tracker Import dialog reads it.
- **An SPC gives its directory, not what its song plays** (`listSamples` in `@amk/import/spc/sample-list`): no trace, so
  it is read at once, and samples the song leaves alone are there too. The directory has no length anywhere, so
  entries with a fault are passed over and two on end are its end, but not an unused one (`$0000`, `$FFFF`). A
  file with no program counter still gives its samples, which the SPC Import dialog refuses.
- **SMW's samples in an SPC start with Keep off**, known by the library's own copies, also where the SPC's has the
  silence on its end that AddmusicK's leaves out (`stockSet`).

## Banks

A `.bnk` is never kept. It is taken apart into a `.brr` a slot as it is imported or read back
(`splitBank`), and `banks` remembers which file each slot went to, so a song that names the bank still
compiles: the compiler keeps its bank support and is told the bank's name, and `fileOf` turns one of
its slot names into the file. `SST0591` says to list the files instead, and its fix writes all 64
places, `EMPTY.brr` for a blank one, so every sample number stays the same. What a bank's slot is
called is the compiler's business: everything in the app that names a sample goes through `fileOf`,
`requestedFiles` or `playedFiles`.

## Where it is pinned

`resampletest` holds the originals, the rewriting, the banks, the `.wav` reader, what picked files list and Fill. What the app does with them
(storage, undo, the zip) is seen only by driving it.

## Decisions already made

Designs built or considered here and moved away from, one line each: the entry's title and the
identifiers it names. The full entries are in `.claude/ledgers/samples.md` — read it before
proposing a redesign in this area, or when a title below matches what you are about to do. A new
entry goes there, with its line here, in the same change.

- **A slider in whole percent** — `sizeStops`, `amk-resample-slider`
- **A bank kept whole as one library file** — `splitBank`, `SST0591`
- **A stock sample resampled under its own name** — `copyStock`
- **The song retuned by `$EE` or `h` in front of its notes** — `rewriteSong`
- **The unrounded tuning worked out from the original each time** — `ExactTuning`
- **An Auto share of ARAM in the sample Import dialog** — `SampleImportDialog`, `fitFactor`, `amk-sample-budget`
- **An SPC's samples from a trace of its song** — `listSamples`, `readSamples`
