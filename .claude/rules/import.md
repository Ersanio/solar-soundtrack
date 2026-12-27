---
paths:
  - 'packages/song-import/**'
  - 'web/src/app/editor/import-dialog/**'
  - 'web/src/app/editor/mod-import-dialog/**'
  - 'web/src/app/editor/spc-import-dialog/**'
  - 'web/src/app/state/spc-import.worker.ts'
  - 'web/src/app/state/import-writer.ts'
  - 'web/src/app/state/import-writer.worker.ts'
  - 'web/src/app/state/import-writer/**'
  - 'packages/spc/src/dsp-trace.ts'
  - 'packages/spc/src/dsp-compare.ts'
  - 'packages/core/src/dsp-trace.ts'
---

# Import

Read before changing an importer in `@amk/import` or an Import dialog. The package's own
`CLAUDE.md` explains each step of reading and writing each format; this is what must stay
true.

## The package

- **It writes text, and a module's samples as PCM.** No encoder, compile, walk or player: the
  dialogs, `miditest`, `modtest`, `s3mtest`, `xmtest` and `ittest` do that with what it returns. It reads
  `@amk/spc/adsr`, `@amk/spc/instruments`, `@amk/spc/pitch` and `@amk/spc/volume` for a sound bank's envelopes, the stock instruments' ranges and the driver's pitch
  and volume arithmetic, and the lint boundary allows nothing more, so a module's samples are planned here (`planSample`) and encoded by the
  caller (`@amk/spc/brr-encode`).
- **Codes, not words.** A refusal is an `SmfError`, `ModError`, `S3mError`, `XmError`, `ItError`, `UmxError`, `WavError`, `BankError` or `SpcError` code, a warning an
  `ImportWarning`, `TrackerImportWarning`, `SpcImportWarning` or `TraceImportWarning`; `import-text.ts` words them under the `import` i18n group.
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

## How the dialogs are laid out

The three song dialogs and the Samples page's Import are one design, and each is held to these:

- **Every line has an owner.** A fact stands beside the name it is about, an explanation under its control
  (`amk-setting`'s `note`), what became of a part or a sample on its own row (`partNote`, `sampleNote`), and why
  Import cannot be pressed beside Import (`import-outcome/`). No sentence stands on the dialog's ground by itself.
- **One layout.** `amk-modal`'s `xl`: the preview over everything, the lists on the left, the settings on the
  right as the app's sidebar is, and the footer. What they share is in `import-dialog/`: `import-player/`,
  `channel-slots/`, `channel-chip/`, `keep-grid/`, `import-notes/`, `import-outcome/`.
- **Colour is for news.** A kept row is a tick and its channel's chip. Yellow is something the import changed,
  and red is what stops it.
- **The choice first.** What the porter decides on is never cut off; what is only read is muted, and what cannot
  be chosen says why in the place the control would be.
- **Nothing moves under the pointer.** Notes come and go in `amk-import-notes`, pinned under the settings as
  Problems is in the sidebar; a list that opens grows downward, the window hanging from the top.

The lists' rows are grids whose columns are one constant (`COLUMNS`), with container variants (`@3xl:`), since the
room they have is the window's less the settings'. Under `lg` the settings go over the lists.

## The dialog

- `top-bar.html`'s Import is a `<label>` round a file input, so the press is the picker's own. Any
  file opens a dialog: `detectFormat` sends a tracker module (MOD, S3M, XM, IT) or a UMX to `ModImportDialog`, the
  tracker dialog, an `.spc` to `SpcImportDialog`, and everything else to `ImportDialog`, which says why when it cannot read it. The
  tracker dialog unwraps a UMX (`unwrapUmx`) and reads the module inside with the format's reader (`readModule`, shared with the Samples page's
  Import dialog, `samples.md`).
- **A song is written on a worker** (`import-writer.worker.ts`), all three dialogs' alike: written, optimized,
  compiled, assembled and walked for its clock (`import-writer/`: `spc.ts`, `tracker.ts` and `midi.ts` over
  `candidate.ts`). The page reads the file, holds the choices and words what comes back, warnings coming as
  codes. A writer loads nothing of Angular's and compiles through a `SongKit` (`state-and-editor.md`); a
  source, such as a module or a sound bank, is sent when it changes and kept with the writer's caches.
- **The choices are one object, `job`, and the song standing answers one** (`ImportWriter.pending`). While they are not
  the same, the last song stays on show and goes on playing, and Import is held back, so what is imported is
  always what the choices say. The newest job waits for the one being written, and those between are never
  written. What a control shows is the choice, never the song's own value: a slider told the last song's factor
  would go back under the pointer.
- **Every song written is remembered while the dialog is open** (`ImportWriter.remembered`, `sameJob`), and an SPC's comparison with it, so
  choices gone back to are answered at once. The kit and the source are compared by identity and the choices by what they say.
- **Work under way is told beside Import** (`ImportOutcome.working`): a label with a bar, once it has gone on for
  150 ms, in room the footer always keeps. An SPC's trace and its comparison say how far they are; the writer
  cannot, and its bar sweeps. An SPC's Import waits for the
  comparison too (`unjudged`), so its score is seen before it is taken, but never for one that failed.
  Only an import's first pass is played for it (`comparedFrames`), which is all the score is about.
- **The preview is a third `AudioContext`** (`import-preview.ts`), not `Playback` or `Audition`:
  the candidate is not the document. It is made when the dialog opens and disposed when it closes,
  however it closes (`Modal.closed`). Pressing play stops the transport and the previewer first
  (`stopAll`). Its position and seek bar are ticks; seconds only label them.
- **Share channels**, in both dialogs, is off until pressed. Pressing it keeps the porter's choice
  and adds the parts (or module channels) that now fit (`addWhileFits`); releasing it keeps the
  first eight by priority (`oneEach`; a module's by notes struck). While it is on, a row's check is
  disabled only where it would need a ninth channel (`fits`, `fitsShared`), and each row's `#N`
  chip and the header's eight slots are read from the written song's `channels`. The MIDI dialog's `keep` is a `computed` over the
  porter's choice (`chosen`, `null` while the suggestion stands) and the clashes, so a bank or a drum that
  rings longer leaves out what no longer fits and gives it back when it does.
- **Loop Repeated Music**, in the MIDI and tracker dialogs, is on until pressed: each write is looped by `@amk/optimize`
  before its room is measured (`LoopedTexts`, memoised by text), so what it saves goes to a bank's or a module's samples.
  A MIDI song is written flat, with no loops of the writer's own to fall back to. The note under it says the bytes saved.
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
- All three dialogs hold the preview's transport over the scrolling part (`modalTop`), so the song can be heard from
  any row, and the samples' ARAM bar in the samples' own header, which stays in view as they scroll. Play has the
  focus as the dialog opens, or once an SPC has been heard (`ImportPlayer`).
- **The tracker dialog** (`mod-import-dialog/`), for any tracker module, is the MIDI dialog's shape on the same preview and
  writer (`import-writer/tracker.ts`), with the song's samples passed beside the library
  (`buildCandidate`'s `samples`) until Import adds them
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
  through `resolveSamples`'s fall-back to the library. A module holding more than one song shows
  a Song select; choosing another suggests its channels afresh and keeps each sample's choice. Only the
  channels that strike a note in the chosen song are listed or suggested (`used`, `byNotes`), so a
  song that leaves some of the module's channels silent, as a UMX's often do, writes none of them.

## SPC

- **Two paths, one dialog, the SPC decides** (`spc-import-dialog/`, `decoded`). An SPC whose driver
  the signatures recognise as AddmusicK, and whose song reads as one, is **decoded**: the text
  compiles back to the very bytes it was read from, which `spcimporttest` holds over every construct.
  Any other is **rebuilt** from a trace of the DSP, looped by `@amk/optimize`, with a
  notice at the top of its text. The dialog offers no choice between them, and names the driver only of a song it decodes or
  could not (`songProblem`): that another is rebuilt, looped, or louder as a whole is not told, since the porter can do nothing with it.
- **The engine's own tables decide.** Command lengths are read from the SPC's `CommandLengthTable`,
  never from `song-walk.ts`, so a patched or older build is read as it plays; a command whose length
  differs from 1.0.11's is written as hex and reported (`unknown-command`) with its address.
- **The decoded text is in the dialect its bytes say** (`$FA $06 $01` `#amk 4`; `$FA $7F $02/$04/$05`
  `#amk 1`, `#am4`, `#amm`), since the velocity table and several commands mean other things in each.
- **The writer carries the compiler's state** (`nspc-write.ts`): a duration or `q` byte stands where the
  compiler would write one, and where it would not the text makes it (`qXX`, the channel's `#N`
  again, `@21`-`@29`, `@19`). A named command (`t`, `v`, `w`, `y`, `p`, `n`) is written only where it
  emits the same bytes as the hex.
- **A decoded song is the original, problems and all.** Its bytes are the SPC's, so whatever the editor
  reports of it (an `SST0511` the author left, an `SST0620` slide cut short) the original had too;
  "a written song raises no problem" holds for the rebuilt path, which `spcimporttest` checks, and
  never at the price of a decoded byte. A rebuilt song takes the first stock set it fits beside,
  `#default`, `#optimized`, then none, until the porter picks one. Beside `#optimized` it brings the stock samples it was
  heard on (`besideSet`), since that set's copies are shortened; those stand in for them (`standIns`) only where nothing else fits.
- **An empty slot is `EMPTY.brr`, never the bytes it points at** (`isEmpty`). AddmusicK gives an unplayed
  sample no bytes, so its entry points at the next sample, or past the last one, where reading it runs to the
  end of ARAM and the import no longer fits.
- **BRR is copied, never re-encoded.** A directory entry equal to a `#default` or `#optimized` sample is
  that sample by name; any other is `<file stem> <SRCN>.brr`, added to the library on Import.
- **The trace reads the chip's log** (`SpcCore.watch`, `takeLog`): each register write, key-on, key-off and
  sample's end as the chip takes it, and not `KON`, which keeps the last byte written. Writes within
  `TOGETHER` frames are one change. A few scores move by whole points with a sample's difference (Mega Man
  X 3's between 92 and 97), so a change here is judged by all the SPCs.
- **An SPC may lay its echo over its own samples** (`holdEcho`, `echoOver`). Emulators of the 1990s kept the echo out of
  ARAM, and ports made on them have buffers of up to 30 KB that the chip writes over the
  directory, the samples or the code. A trace that strikes such a sample, whose program runs into the buffer, or that
  stops, is played again with the echo's writes held off (`SpcCore.holdEcho`), `FLG` still reading as the engine wrote it.
- **A file with no program counter is refused** (`not-running`, in `readSpc`), and one the emulator stops on is said to be
  unplayable: neither leaves anything to hear. The `$1A $1A` after the signature is not asked for, since some writers leave it out.
- **A rebuilt song's samples are the ones it was heard on** (`DspTrace.samples`, `withHeard`). An engine may load
  its directory as it plays, so what an entry held when the file was saved can be another sample, or a
  placeholder that loops as a whine. Notes are grouped by the sample's hash, never by `SRCN`, and `customSamples`
  index the list `Reconstructed.samples` returns, not the file's.
- **A voice struck again with no key-on is a note** (`restrike`, in `dsp-trace.ts`): an envelope write that lifts it
  to twice where it had fallen, within 16 ms. Some engines play whole drum parts on one key-on. The rule is
  the trace's, so the comparison judges both sides by it.
- **A note ends where it falls silent for good** (`untilSilent`), whatever the song is written with: an engine can
  leave a voice keyed on for minutes.
- **At most 98 instruments** (`MOST_INSTRUMENTS`, `@30`-`@127`): `SetInstrument` takes a number with its top bit set for a
  drum, though the compiler takes up to `@255`. Past that the envelopes are fitted and the nearest made one.
- **A rebuilt song's ticks are followed, not gridded** (`trace-tempo.ts`). Engines strike late, drop whole ticks when
  busy and change tempo, so no one grid holds a song. `follow` is a path through the key-ons that pays for a tick
  music seldom starts on, for a slip off the beat and for a change of tempo; a dropped tick costs its one slip. A
  voice that copies another a moment later is heard on its leader's beat (`delaysOf`), a stretch that bows from
  an even tempo is cut in steps (`bendsOf`), and a key-on too far off its stretch, or 16 ms off the key-ons before it, goes on the tick it was
  struck on (`strayed`), one a tick off a sixteenth on it (`settle`), and a run of tempos within 3% of each other is one `t`
  (`steadied`). Tempos stop at t80, sooner the more a second the song has the driver do
  (`FASTEST_BUSY`, `FASTEST_MOVING`, `FASTEST_FADING`, `FASTEST_RELEASED`), since it drops the ticks it has no time for. Every channel opens with a
  two-tick rest (`LEAD_IN`) that the driver's irregular first ticks fall in. A sample played at pitches
  between semitones takes an instrument for each (`byDetune`).
- **A song may be put on its beat instead** (`even`, `onBeat`, `trace-beat.ts`).
  The tempo whose ticks the key-ons slip off least is often a faster one than a listener taps, since its ticks are finer:
  Mega Man X's stage, 90 BPM, was followed at 112. `findBeat` tries every tempo from 60 to 190 BPM, as far as the driver
  keeps up, and judges each as music: how near sixteenths, thirty-seconds and triplets (`PLACES`) the key-ons fall _beside
  what key-ons at random would cost there_ (`chanceAt`), where in the beat notes start, how often a voice's sample comes
  round after half a beat, one, two and four (`roundOf`), and the notes' own lengths. The weights were fitted to 41 SMW songs whose
  tempo their ROM tells, as they are and with 12 and 23 ms of unevenness added. A song is on its beat where 98.5% of the
  key-ons are within 25 ms of a place and cost under half what random ones would (`BY_CHANCE`), at one tempo all through, and
  the lengths are about as plain as on an even grid of its own (`oddLengths`). Half and double the tempo are one beat, which the notes do not
  always tell apart; the one found stands, being the better for all but a few songs.
- **The importer decides whether a song is evened out, and the dialog says nothing of it.** `even: 'auto'` does it only
  where it is worth it (`worthEvening`): a millisecond evener as it will be played, or a tenth more of its lengths plain and no less even.
  The score cannot tell, since it holds a song to the SPC's unevenness: Sigma scored 100% and was heard to be choppy. Over the 225 songs
  with a beat, 97 are evened out; they come out as even as when all are (5.9 ms from 8.1), and the songs score 98.2 rather than 98.0.
- **The dialog opens on the best settings for the song.** The porter changes one to have something else, never to repair the
  import: the stock set and the detail are the first that fit ARAM (`TRACE_DETAILS`). A choice the importer can make better by
  measuring is made for the porter and not offered; a new one is told the same way, over the SPCs.
- **A song with no such beat may still have an even grid of its own** (`even`, `trace-grid.ts`), tried where `onBeat` finds none.
  An engine such as Capcom's plays even sixteenths 148 and 125 ms apart; followed, they are 13 ticks and 11. `gridOf`
  finds the coarsest spacing that 98.5% of the key-ons are within 25 ms of, and a song with none, or whose tempo would
  have to change over 3% either way to stay on it, is written as it is followed. The spacing is the song's own: what a
  place is worth comes from the tempo followed, then from what comes round (`isStraight`, one way only, since a waltz
  comes round in threes too), then from a loop that has to be whole beats (`otherUnits`, no faster than t50). The
  comparison's clock then runs by the grid's places, and its score stays that against the SPC, so evening out costs a
  point or two of it. Without `even` nothing of this runs.
- **Swung and straight eighths are told apart by what comes round** (`metreCosts`). A reading three quarters or two thirds
  of another fits the ticks as well. A tempo pays where under 30% of the notes are struck again by their voice a quarter,
  a half or a whole note later, and only in a song that comes round at some tempo at all (`HAS_METRE`). It is a cost, so a
  6/8 stays one, and where the loop comes out a broken number of beats with it and whole without, it is left out
  (`withLoop`).
- **A closing fall of `GAIN` is a release, not an envelope** (`letGo`). Capcom's engine sets one at each note's gate and
  keys off only as the next note is due. The note ends there, so it takes a length and a `q` like any other, and the
  fall is remote code: `$FC $GG $01 $03 $00` in place of the key-off and `(!1000, -1)`, `$F4 $09`, at the next key-on. Both
  are stated when they change and again after `/`, where a channel that starts without clears both slots (`(!!0)`), since
  the pass before may have left them on (`SST0511`). Event types 5 and 6, which do as much in one, are reserved. A fall a
  voice closes on in under four notes, or a tenth of them, stays an envelope.
- **Voices a few cents apart stay so** (`detunes`). A sample's instrument is tuned to its lowest voice and the others take
  `$EE`, which only raises. They are held to each other on the keys both play, since an engine that detunes by a step of
  the register bends low notes further. 4 cents or less is rounding. A pitch in tolerance on every note hides a lost
  chorus, so the comparison counts it apart (`TraceComparison.tuning`).
- **An import runs at the nearest `t`, and the comparison allows for it** (`paceOf`, `CompareOptions.pace`): every
  `compareTraces` of an import passes `pace`. A loop is written once, so each pass of the pace is the first's again, for
  the ticks it is written: one a tick off a whole number of beats is made that many (`wholeLoop`).
- **Lengths are written as a porter would** (`gateLengths`): the length to the next note under a `q` gate where that sounds
  as long, chosen over the whole channel. A note of under eight ticks sounds exactly as long as it was heard, one
  with anything moving inside it keeps the full gate, and velocity is always F.
- **Notes are named by the pitch heard** (`soundedKeys`, `fundamentalHz` over the decoded sample, one tuning offset for the
  song), and a voice that sounds as `@0`-`@18` do, sample, envelope and pitch, is written on that number with no
  instrument of its own (`stockFor`). SMW's driver plays its lowest keys flat, which is allowed for. AddmusicK's
  one-shots leave out the silent blocks SMW's end on, and are the same samples (`sameSample`, `alikeButSilence`).
- **A file can be saved with its sides changed over** (`unmirror`): many of SMW's and Mega Man X's hold every `VxVOL` pair
  swapped, so their first notes play on the wrong side until the engine writes the true ones. The trace swaps
  those back; the engine's own writes are never touched, and left is left everywhere.
- **A rebuilt song goes round for ever** (`findLoop`). The loop is the period after which the voices' key-ons
  repeat to the end of the trace, looked for in frames and not in ticks, each note within 25 ms (`DRIFT`): an
  engine pressed for time plays every pass up to 20 ms differently. One note in ten may not come back, which counts
  against that period, and a repeat is believed after two bars, or five seconds of a long loop. It has to be going on
  as the trace ends, since a drum roll a song ends on repeats too. Where none
  is found the notes are looked for again without their envelopes, since an engine that writes one a few
  milliseconds into a note is late with it by another amount each pass. A song still going with no repeat
  heard (`cutShort`) is traced again for three times as long, up to ten minutes (`spc-import.worker.ts`), and failing that
  starts over from the top; `?` is only for a song that fell silent.
- **A note is held on semitones, and its slurs are written** (`pitchLevels`, `slidesOf`). Engines slur by
  moving `VxPITCH` with no key-on, so a note's pitch is read as the path of whole semitones nearest it, a
  change costing `LEVEL_CHANGE`; each change is a `$DD` on a tie of its own, and only what swings round the
  semitone the note is on is `$DE`, from where it begins to swing. The last frames of a note are the next
  note's pitch, written ahead of its key-on (`NEXT_PITCH`), and are left out.
- **A rebuilt song's loops are the optimizer's.** The writer's text is flat but for `/`; nothing is read from
  the engine's song data.
- **A note's echo counts in the loop** (`findLoop`'s `wet`): music that repeats while its echo comes and goes has
  not come round until that has too. Inside the loop the echo is read a pass later (`settledFrame`), since an
  engine turns it on, or fades it in, as the first notes play.
- **Volumes go through the master volume** (`Loudness`). Each voice is written at `VxVOL` by `MVOL` over the
  loudest `MVOL` a note plays under, brought within the driver's reach by one scale for the whole song, and the
  echo's volume is raised by as much as `$7F` is over that `MVOL`. `MVOL` itself is never written: `$F6` would
  outlast the song in a hack. So an import can be louder than its SPC as a whole, which the comparison reports
  (`louder`) and does not count against a note.
- **What moves inside a note is fitted a tick at a time** (`trace-moves.ts`): volume and pan as sets and straight
  fades (`v`, `$DC`), the envelope as `$ED`, each on a tie, and the note after restates its own `$ED`, `v` and `y`.
  What is written in the last frames of a note is the next one's (`heardTo`). A song that does not
  fit ARAM even with no stock set is tried with less of it (`TRACE_DETAILS`), and the dialog says so: first each
  envelope that moves as the one ADSR nearest the level heard (`fitEnvelopes`), then no volume or pan moving
  either. An envelope is never just dropped: a held note would sound on for ever.
- **A slide stands still on every tick that reads a tie**, and a `$DD` read while one is still on its way is run
  as a command, which the driver has none for: it crashes. `ChannelWriter.held` cuts a slide only as often as
  it has ticks to spare.
- **`$F2` never reaches its target** (`echoFade`). The driver steps one time fewer than the length it divides by,
  in unsigned bytes, so the writer aims past the volume it wants, and drops to nothing by halves, a tick each.
- **A loop is reached in the state the song ends in**: `$F4 $03` and `$F2` are written ahead of `/`, or in the
  opening `$EF` for a song that loops to its top. Nothing is put back on the last tick: the first channel to run
  out ends the phrase, and what the ones after it hold there is never read.
- **Every import is compared with its SPC** (`dsp-compare.ts`) on `spc-import.worker.ts`, which keeps the SPC's trace and is apart from the writer, so a choice
  does not wait for a comparison. It is note by note: onset within
  a driver tick or 16 ms, whichever is more, since the original's own passes differ by as much (`CLOSE`), pitch within 25 cents where it is struck and within 50 through the note (`pitchParts`, by a
  rule of its own rather than the writer's, so a step the writer misses is seen), volume within 3 dB as it leaves the chip, through the
  envelope and `MVOL`, struck and through the note (`levelParts`), with a quiet side floored 18 dB under the louder; the echo's level beside the note, its feedback
  and its filter; sample by its BRR hash, except on noise. A note never heard at all is on neither side. The score is the share of the original's notes played alike, extras
  counted against it, and each difference carries the import's tick.
- **A difference says what it is and by how much** (`TraceDifference`, `spcDifferenceText`): signed ticks and
  milliseconds, cents, decibels a side and what the volume comes of (`volumeOf`: as set, how far the envelope rose, or
  moving later), what is unlike in the echo, and the note as the text spells it (`keyOfDifference`). A note is held to the
  one of its own pitch before a nearer one of another (`OTHER_PITCH`), or a quick run is paired one off. The dialog
  pages through all of them, in a box that scrolls by itself, so how many there are never sets the window's height.
- **A voice's notes are counted in the import, one pass of it** (`Candidate.channelNotes`, `voiceNotes`). The song data holds a
  loop's notes once and its rests and ties beside them, and a trace holds every pass that was heard.
- **A brief note takes the ticks that sound nearest its length** (`CUT_SHORT`, `BRIEF`). The driver plays each
  about 5 ms short of its ticks, which on a slow attack is most of its loudness.
- **An import is judged by the pass it writes** (`passEnd`, `TraceComparison.everyPass`): the loop is the first pass as it was
  heard, and an engine never plays two passes alike, so the score and the differences stop where that pass does. The score over
  every pass is kept beside it for measuring a change to the importer on both, since a loop found too short shows nowhere
  else. The dialog gives the first alone, as the song's estimated accuracy.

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
- **A replayer's or a library's source ported for a module format** — `perform`, `Performance`, `unpack`, `unwrapUmx`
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
- **A switch between decoding and rebuilding** — `SpcImportDialog.decoded`
- **Keep and the import's settings as lit toggles** — `amk-check`, `amk-setting`, `recess-lit`
- **Every message of the import over the scrolling part** — `modalTop`, `ImportNotes`, `ImportOutcome`
- **A warning that names its part or sample, in one list with the rest** — `partNote`, `sampleNote`, `partsNote`
- **A module's or an SPC's channels as a table** — `KeepGrid`
- **The drum map opened by a toggle in each drum part** — `showDrums`, `openDrums`
- **`KON` read to find key-ons** — `takeLog`
- **Key-ons read off each voice's countdown** — `voiceStates`, `kon_delay`, `primeSpc`
- **What is written shortly after a key-on taken for the note's own** — `TOGETHER`, `traceSpc`
- **An SPC decoded with `song-walk`'s command lengths** — `commandLength`, `CommandLengthTable`
- **Every decoded dialect written as `#amk 4`** — `MARKERS`, `$FA $7F`
- **A rebuilt song placed on a fitted tick that the driver cannot play** — `fitTempo`, `tickFrames`
- **A tempo chosen by its error in frames round the fitted unit** — `fitTempo`, `follow`
- **AddmusicK's late first key-ons taken for a fixed lead** — `START_LEAD`, `LEAD_IN`
- **A rebuilt song on the engine's own loops** — `read-pointers.ts`, `trace-structure.ts`, `structure`
- **Tempo changes only where each stretch is an exact `t`** — `fitTempos`, `stretchesOf`
- **Every note of a rebuilt song on one tempo's grid** — `fitTempo`, `follow`
- **Each note moved to the nearest sixteenth** — `gridOf`, `UNITS`
- **The beat judged by its loop, or by how many ms the notes are off it** — `findBeat`, `BY_CHANCE`
- **`#halvetempo` put on the song as it is written at the whole tempo** — `fastestFor`, `gateLengths`
- **Every song with a beat evened out, or written at double or half the one found, by default** — `worthEvening`
- **A switch for evening out, how many notes it moved, and the MML in the dialog** — `even`, `evened`
- **A BPM box with Half and Double in the dialog** — `onBeat`, `findBeat`
- **A loop's length as the mean of its passes** — `paceOf`, `loop.length`
- **The passes of a loop averaged, or the beat fitted to the first alone** — `passEnd`, `everyPass`, `fitTempo`
- **A late note held to an even tempo at a tighter limit** — `strayed`, `STRAYS_MOST`
- **A gate a tick off on any note** — `gateLengths`, `TICK_IN`
- **A release as `$ED` on a tie of the note** — `letGo`, `$FC`, `FASTEST_RELEASED`
- **A metre judged by its loop, or by the best of its bars alone** — `metreCosts`, `withLoop`, `ENOUGH_ROUND`
- **A detuned voice found by its own notes' spread** — `detunes`, `$EE`
- **A decoder for SMW's own song data** — `decoded`, `writeReconstructedSpc`
- **The echo put back at the end of the song** — `sendEcho`, `echoMoves`, `SST0512`
- **`@` stated again to put an envelope back** — `envelopeText`, `ChannelWriter.settings`
- **A loop's start moved back over any notes struck just before it** — `fromTheTop`, `FIRST_NOTES`
- **`v` and `y` fitted one after the other** — `volumeAndPan`
- **A rebuilt song at whatever tempo its key-ons suggest** — `FASTEST`, `FASTEST_BUSY`
- **One slide or one vibrato read off a whole note** — `motionOf`, `pitchLevels`, `vibratoOf`
- **A loop looked for in ticks, every note coming back** — `findLoop`, `LOOP_SLACK`, `DRIFT`
- **An onset held to one driver tick at every tempo** — `compareTraces`, `CLOSE`
- **A rebuilt song's samples read from the file's directory** — `withHeard`, `TraceSample`, `entryOf`
- **Envelopes that move inside notes dropped to fit ARAM** — `plain`, `fitEnvelopes`, `TRACE_DETAILS`
- **`#optimized`'s copies for the stock samples a song was heard on** — `besideSet`, `standIns`
- **A song written on the page, as a `computed` chain** — `ImportWriter`, `buildCandidate`
- **The rhythm of all the voices kept as some are left out, and the score worked out from the first** — `rhythmOf`, `compareTraces`
