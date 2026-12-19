---
paths:
  - 'packages/song-import/**'
  - 'web/src/app/editor/import-dialog/**'
  - 'web/src/app/editor/mod-import-dialog/**'
---

# Import

Read before changing an importer in `@amk/import` or an Import dialog. The package's own
`CLAUDE.md` explains each step of reading and writing a MIDI or a MOD file; this is what must stay
true.

## The package

- **It writes text, and a module's samples as PCM.** No encoder, compile, walk or player: the
  dialogs, `miditest`, `modtest`, `s3mtest`, `xmtest` and `ittest` do that with what it returns. It reads
  `@amk/spc/adsr`, `@amk/spc/instruments`, `@amk/spc/pitch` and `@amk/spc/volume` for a sound bank's envelopes, the stock instruments' ranges and the driver's pitch
  and volume arithmetic, and the lint boundary allows nothing more, so a module's samples are planned here (`planSample`) and encoded by the
  caller (`@amk/spc/brr-encode`).
- **Codes, not words.** A refusal is an `SmfError`, `ModError`, `S3mError`, `XmError`, `ItError`, `UmxError`, `WavError` or `BankError` code, a warning an
  `ImportWarning` or `TrackerImportWarning`; `import-text.ts` words them under the `import` i18n group.
- **A `.wav` is a sample, not a song** (`wav.ts`): `detectFormat` answers `null` for one, so only the Samples
  page takes it (`samples.md`).
- **Read once, write often.** `readMidi` does the parsing and the split into parts and takes no
  options; `writeMidi` takes the grid, the parts kept and their instruments and runs on every
  change. A part's `id` does not depend on any option, so a choice survives a new grid.
- **A written song raises no problem.** Whatever the file, the song compiles and the editor's
  diagnostics — `SST0500`, `SST0602`, `SST0511`, `SST0800`-`SST0803`, `SST0811`, `SST0812`, `AMK0141`/`AMK0142`, `AMK0200`
  — stay quiet. `miditest`'s `stress` section is the net for that; a fix to the writer that a
  diagnostic catches belongs there as well as in the section it is about.
- **Every note written is heard.** One the driver would square to nothing is raised to the quietest
  it plays (`audibleVolume`), and one the file plays at a volume of 0 is a rest rather than a `v0`
  note, which `SST0812` would report.
- **Ticks.** Times are file ticks until the writer and driver ticks after it; the snap grid is in
  driver ticks.
- **A module is two driver ticks to a tracker tick**, so its BPM is the song's quarter-note BPM and its
  per-tick effects land on whole ticks. `#default` is always listed first (`#optimized` with the
  dialog's Use Optimized SMW Samples, `TrackerSongOptions.optimized`), so the song is safe beside
  SMW's sound effects, and the module's samples come after it at `@30` up. A sample offset (9xx, Oxx)
  has no AddmusicK equivalent and is counted, its note played from the sample's start. Arpeggio is `$FB`
  under legato, which is on only from an arpeggio note's key-on to a tracker tick before its end, so it
  never crosses a loop point; tremolo is `$E5` only in front of a key-on; each channel takes one
  `$EE` (the package's `CLAUDE.md`). Pan is matched through `PanValues`'s curve and the volume
  scaled so the two sides sum alike at every pan (`panOf`, `heardAt`); a centred song is about 2 dB
  under a hard-panned one's full volume, the price of never clipping. A slot that copies an earlier
  one shares its file (`copiesOf`), and a one-shot's end fades to silence.
- **Pan goes through `PanValues`' curve in both importers** (`yForBalance`): a module's balance is
  linear, so its volume is also scaled to even the two sides' sum; a MIDI's is GM's constant power,
  which the curve already comes within a decibel of, so its volume is left alone.
- **A note sounds as long as its file sounds it.** The driver keys off two ticks before a note's
  written end, so both writers give one with silence after it a length reaching into the silence
  (`soundingLength`), two ticks longer at full gate or twice as long at `q2X`; the `timing` sections
  of `modtest` and `miditest` hold the walk's `gateTicks` to the file. A MIDI kit's hit is left alone, and
  a note on a bank whose release is slow is held on into the silence as it dies away (`tailOf`, `ringOut`). A length read off the text is not the length heard.
- **Formats meet at the tracker model.** A format's reader and player are the only code that knows
  its units: they hand `tracker/model.ts`'s `TrackerSong` and `TrackerPlay` (pitch in semitones from
  a sample's reference note, `baseHz`, 16-bit PCM, the vibrato's and tremolo's phase step and swing)
  to `tracker/samples.ts` and `tracker/write-mml.ts`, which never branch on the format. A change for
  one format belongs in its player, not in the writer.
- **A MOD's repeated passes are label loops** only where a pass and the one after it open on no
  tie, and each pass states its octave afresh, so two passes alike in text and in the driver state
  they start under play alike. A pass that strikes no note is never one, and the passes written
  out between loops are one run with their rests and ties joined (`joinHeld`), never the piece a
  `$DD` follows. `TrackerSongOptions.passLoops: false` turns them off, for the
  dialog's Loop Repeated Music, which loops the flat text through `@amk/optimize` instead
  (`.claude/rules/optimizer.md`).
- **At most eight channels are written**, on `#0` up: one part (or module channel) each, or with
  `share` the ones `mml/channels.ts`'s `packChannels` puts together, which never cut one another
  short (`clashes`). `CHANNEL_LIMIT` and `TRACKER_CHANNEL_LIMIT` are where the number is stated. A
  MIDI hand-over between parts is the only overlap allowed, and the writer trims it as it trims one
  within a part; module channels share only where their notes never overlap at all, and a shared
  channel is written from one merged `ChannelTicks` (`mergeChannels`). A module's clashes are computed
  once, at read time, from notes that every later write's are a subset of in time. A MIDI's are asked for
  with the bank and the drum map (`clashesOf`), since a drum hit holds its channel for as long as its
  sound is heard (`drumRings`), never for the file's note length.
- **A module's songs are found by its own player**, started at each order no song before has
  played (`findSongs`), so what is listed is what the writer gets. A reader plays them all once;
  choosing one is `withSong`, which sums it up again and replays nothing.
- **No sound bank is in the repository, nor fetched.** A bank's samples are its maker's (Windows'
  `gm.dls` is Roland's), so the porter loads their own, and `miditest` builds its banks in memory
  (`bank-files.ts`). With `SongOptions.bank` absent or `null`, the text is what it is without the feature.

## The dialog

- `top-bar.html`'s Import is a `<label>` round a file input, so the press is the picker's own. Any
  file opens a dialog: `detectFormat` sends a tracker module (MOD, S3M, XM, IT) or a UMX to `ModImportDialog`, the
  tracker dialog, and everything else to `ImportDialog`, which says why when it cannot read it. The
  tracker dialog unwraps a UMX (`unwrapUmx`) and reads the module inside with the format's reader (`readModule`, shared with the Samples page's
  Import dialog, `samples.md`).
- The candidate is a `computed` chain: written, compiled with `EditorStore.compileText`, assembled
  with `EditorStore.spcFor`, walked for its clock. Import is held back while it has no SPC.
- **The preview is a third `AudioContext`** (`import-preview.ts`), not `Playback` or `Audition`:
  the candidate is not the document. It is made when the dialog opens and disposed when it closes,
  however it closes (`Modal.closed`). Pressing play stops the transport and the previewer first
  (`stopAll`). Its position and seek bar are ticks; seconds only label them.
- **Share channels**, in both dialogs, is off until pressed. Pressing it keeps the porter's choice
  and adds the parts (or module channels) that now fit (`addWhileFits`); releasing it keeps the
  first eight by priority (`oneEach`; a module's by notes struck). While it is on, a Keep toggle is
  disabled only where it would need a ninth channel (`fits`, `fitsShared`), and each row's `#N`
  chip is read from the written song's `channels`. The MIDI dialog's `keep` is a `computed` over the
  porter's choice (`chosen`, `null` while the suggestion stands) and the clashes, so a bank or a drum that
  rings longer leaves out what no longer fits and gives it back when it does.
- **The drum map** (`import-drums.ts`) is a write option, `SongOptions.drums`: it changes the
  instrument and pitch a GM drum key is written with, never the kit's families or its parts, which
  `GM_DRUMS` fixes at read time. It holds only what differs from stock and is kept in storage
  across imports (`solar-soundtrack.import-drums`), each entry checked as it is read.
- **An instrument is chosen for each sound of a part** (`Part.sounds`, keyed by `soundId`): a program the
  channel switches to, under its bank. A part with more than one lists them under its row while it is kept, and its own select
  sets them all, shows As in the file while none is chosen (picking it drops the choices) and Several once
  they differ.
- **The sound bank** (`sound-bank/`, `SoundBankStore`) is one `.dls` or `.sf2`, kept in IndexedDB's
  `banks` and read back when the dialog first opens; whether it is on and the samples an instrument may
  take are kept in storage (`solar-soundtrack.sound-bank`). The panel shows the bank's own copyright
  line, and with none loaded where the system keeps one (`bankLocation`), since a page cannot open it
  by path. A sound's choice of the bank's instrument is `programs`, dropped with the bank, and of a stock
  one `instruments`; a drum put back on the drum map is in `stockDrums`, for this file only, so the
  stored map is not touched by the bank. The room is measured with the samples empty and shared
  (`shareRoom`), then again on the song those factors make (`factors`), as the tracker dialog does
  for Auto; `freeAram` is the one measurement both use. Import adds each sample with what the song
  hears of the bank's beside it, so it can be resampled later.
- Import replaces the whole document through `EditorRequests.applyAll` with `show`, one undo step
  back to the song that was open, as `held-song-banner.ts` does.
- Both dialogs hold the preview's transport, the ARAM bar and every message over the scrolling part
  (`modalTop`), so the song can be heard from any row.
- **The tracker dialog** (`mod-import-dialog/`), for any tracker module, is the MIDI dialog's shape on the same preview and
  candidate chain (`import-candidate.ts`), with the song's samples passed beside the library
  (`EditorStore.compileText`'s extra names, `SampleStore.resolveWith`) until Import adds them
  (`SampleStore.add`); Undo brings the old song back and leaves the samples. Every sample on Auto
  shares the one factor that fills what ARAM has left once the song, its stock set and the samples with a
  factor of their own are in. The room is measured on a write with every Auto sample at 1 and the
  factor found from it (`fitFactor`), then measured again on a write at that factor and the factor
  lowered where it no longer fits, since each instrument's tuning, and so the octave its notes are
  written in, moves with the factor (`firstFactor`, `autoFactor`). A sample's own factor is a slider
  over the sizes it can come to (`amk-resample-slider`, shared with the Samples page and Finalize), which stops where its BRR
  would pass 64 KB; moving it is what sets the sample by hand. Each sample joins the library with the
  module's PCM beside it (`SampleRecord`, `samples.md`), and can be heard as the module holds it. With **Loop Repeated Music** (on by default) every one of those writes is
  written flat and optimized (`write`, memoised by text), so the room is measured on the song as it
  will be; one the optimizer cannot shorten, such as one too long to compile even flat, is written
  with the pass loops and optimized from there. Each encoding is
  kept per sample and factor while the dialog is open, encoded with `encodeBrrWithHeadroom` so no
  sample wraps the DSP's interpolation. A sample can instead be played on any valid library `.brr`
  but the import's own names (`libraryOptions`): it is neither encoded nor added, its rate comes
  from `libraryFactor` over the pitch heard in both and the porter's semitones (`replacements`), and
  a stock name is not listed again in `#samples`; the room and the budget count its real bytes
  through `SampleStore.resolveWith`'s fall-back to the library. A module holding more than one song shows
  a Song select; choosing another suggests its channels afresh and keeps each sample's choice. Only the
  channels that strike a note in the chosen song are listed or suggested (`used`, `byNotes`), so a
  song that leaves some of the module's channels silent, as a UMX's often do, writes none of them.

## Decisions already made

Designs built or considered here and moved away from, one line each: the entry's title and the
identifiers it names. The full entries are in `.claude/ledgers/import.md` — read it before
proposing a redesign in this area, or when a title below matches what you are about to do. A new
entry goes there, with its line here, in the same change.

- **A channel's settings written at its first note only** — `settings`, `SST0511`
- **A kit opening on `@21`-`@29` before a rest** — `@0`, `settings`
- **Note lengths from `@amk/core`'s `spellLength`** — `spellTicks`, `AMK0200`
- **Drum hits struck together sharing a voice** — `allocate`, `allowance`
- **Each note of a chord to the free voice nearest its pitch** — `allocate`, `match`, `NEW_VOICE`
- **The parts that sound the most suggested by weight alone** — `suggestedParts`
- **BRR encoded inside `@amk/import`** — `planSample`, `brr-encode`, `eslint.config.js`
- **A short loop widened by raising the factor** — `loopRepeats`, `plannedFrames`
- **The song's bytes taken to be the same at every factor** — `firstFactor`, `autoFactor`
- **Songs found by an order walk apart from the player** — `findSongs`
- **Pan mapped straight onto y** — `panOf`, `heardAt`, `yForBalance`
- **Every sample slot its own BRR** — `copiesOf`, `sameAs`
- **A sample's factor from a list of fractions** — `sizeStops`, `amk-resample-slider`
- **A drum hit taken to end where the file ends it** — `drumRings`, `heardSeconds`, `stockRing`, `hitEnd`
- **One factor for every sample of a sound bank** — `shareRoom`, `fitFactor`
- **A sound bank's samples kept whole** — `heardFrames`, `heardSample`
- **A bank's release left to the DSP's key-off** — `tailOf`, `ringOut`
- **A bank's envelope fitted over a note's first seconds** — `adsrFor`, `FALL`
- **A note before a silence written at the file's own length** — `soundingLength`, `WAIT_TIME`, `$F4 $02`, `q3F`
- **One instrument chosen for a whole part** — `soundId`, `Part.sounds`, `setInstrument`
