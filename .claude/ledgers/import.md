# Decisions already made: `.claude/rules/import.md`

The ledger of `.claude/rules/import.md`: each entry is a design that was built or considered there
and moved away from, with the reason. The rule carries one index line per entry.

- **A channel's settings written at its first note only** — the writer once wrote `@`, `v`, `y`,
  `$DE` and `q` in front of the note that needed them and nowhere else. A channel that opens on a
  rest then starts the song under nothing and its repeat under whatever its last note set, which is
  `SST0511` on nearly every imported song, and a vibrato left on at the end ran into the repeat.
  `ChannelText.settings` states the next note's settings in front of the first rest and right after
  `/`, and a channel that ever turns vibrato on states it at the start, so the repeat opens on what
  the first pass opened on.
- **A kit opening on `@21`-`@29` before a rest** — the drum instruments emit no byte (the drum note
  `$D0`-`$D8` selects the sound), so writing the first hit's `@2x` ahead of a rest stated nothing and
  the repeat still inherited the last hit's drum (`SST0511`). A kit states `@0` there, which emits
  `$DA $00`; every hit still writes its own `@2x`.
- **Note lengths from `@amk/core`'s `spellLength`** — it spells any count it can as `N.` or `N..`,
  and halves with a floor as `getNoteLengthModifier` does, so `32..` is a valid 10 ticks; but
  AddmusicK warns AMK0200 for a dot that halves an odd count, and the stress songs raised it at
  every fine grid. `spellTicks` takes a dot only where it halves exactly and writes `=ticks`
  otherwise; `spellRestTicks` ties rests from lengths that all halve exactly.
- **Drum hits struck together sharing a voice** — the overlap allowance a legato line needs was
  applied to a kit too, where a hit occupies its voice for that same allowance, so the two cancelled
  and a kick and snare struck together landed on one voice, the second dropped as a note already
  there. A kit's allowance is 0.
- **Each note of a chord to the free voice nearest its pitch** — taken one note at a time, highest
  first, so the top note took the best voice and the rest took what was left: two ten-note chords in
  turn left one part leaping from o5 e to o2 a while its neighbours held still. A chord is matched to
  the free voices as a whole without crossing (`match`), and opening a voice costs more than any
  move, since a texture of ten split into eleven parts spends a channel on nothing.
- **The parts that sound the most suggested by weight alone** — sustained pad voices outweighed a
  kit's short hits, so a song's drums were left out of its first preview. Every channel's and every
  kit family's first voice comes before any second voice; weight orders within that.
- **BRR encoded inside `@amk/import`** — the MOD importer could have returned finished `.brr` files,
  which would have needed the lint boundary to let the package reach `@amk/spc`'s encoder, or a second
  encoder written beside the decoder it must match. The encoder sits beside `brr.ts` in `@amk/spc`,
  where `brrtest` holds it to the decoder; the package plans each sample's PCM, loop and tuning
  (`planSample`), and the dialog and `modtest` encode it.
- **A short loop widened by raising the factor** — a loop under a block at its factor was made one
  block by raising the factor until it was, which raises it for the whole sample: an S3M's 1-frame
  loop holding its last value made a 30000-frame sample sixteen times longer than ARAM. The loop is
  laid end to end until it fills a block (`loopRepeats`), and the factor stays where it was asked.
- **The song's bytes taken to be the same at every factor** — the dialog measured the room once, on
  a write with every Auto sample at 1, and took the factor that filled it. Each instrument's tuning,
  and so the octave its notes are written in, moves with the factor, and an S3M's song came out 19
  bytes longer at the factor found than at 1, past the room. The room is measured again at that
  factor and the factor lowered where it no longer fits (`firstFactor`, `autoFactor`).
- **Songs found by an order walk apart from the player** — a walk of the order list following only
  Bxx and Cxx would find a module's songs without playing them, but it disagrees with the player
  wherever a format's jump rules, pattern loops or end markers differ, and the player is what gets
  written. Each song is found by its format's player started at its order (`findSongs`), which
  takes well under a second on a game's module.
- **Pan mapped straight onto y** — `panOf` read the tracker's pan off a straight line from y20 to
  y0, but `PanValues` is an S-curve, so a quarter-left pan came out 85:15 and a centred note louder
  than a hard-panned one. The `y` is the one whose left share through the curve is nearest the
  module's, and the volume is scaled by `$7F` over the two sides' sum (it2amk's `accurate` panning).
  The MIDI writer read CC10 off the same straight line; its `y` is matched to GM's constant-power
  balance through the curve (`yForBalance`), CC10 32 giving y13 where the line gave y15.
- **Every sample slot its own BRR** — a module that lists one sample under several slots wrote it to
  ARAM once a slot. Copies share the first's file (`copiesOf`) and keep instruments of their own,
  since a copy's rate can differ (XMSNES merges them the same way).
- **A sample's factor from a list of fractions** — a select of 1/1 down to 1/8 beside Auto's own
  thousandths. ARAM fills at whatever the song leaves, so the factor wanted was nearly always between two
  of them. The slider stops at each size the sample can come to (`sizeStops`).
- **A drum hit taken to end where the file ends it** — the clashes were computed once, at read time, from
  the file's note lengths, as a melodic part's are. A kit's key-off comes a few ticks after the hit
  whatever it strikes, while the writer lets it ring to the next hit or a half note, so a bank's crash
  shared a channel with a note that cut it off. Counting every hit as the half note it may be written cuts
  nothing either, but keeps apart parts that SMW's drums, most silent within a tenth of a second, leave
  room for. How long a hit is heard is taken from the sound it is played on (`drumRings`).
- **One factor for every sample of a sound bank** — `fitFactor` shared one between a module's Auto samples
  and was used for a bank's. A bank holds crash cymbals seconds long beside tones of a few hundred
  frames, so the cymbals set the factor and every instrument was dulled for them. The factor falls with
  the square root of a sample's length (`shareRoom`).
- **A sound bank's samples kept whole** — every sample went in with its whole lead-in, loop and tail,
  though a hit rings for a half note at most and many notes end before a loop starts. A large SF2 did
  not fit at the lowest factor. Each is cut to what its longest note plays (`heardFrames`).
- **A bank's release left to the DSP's key-off** — the readers took no release, the key-off being a fixed
  fast one, so a music box written as twelve-tick notes with a bar of silence between them was a row of
  clicks. A note is now held into the silence for as long as its release is heard, with a `v` fade where
  that is faster than its own fall.
- **A bank's envelope fitted over a note's first seconds** — three seconds, by level, with the DSP's fall
  taken for an exponential. A pad that falls 6.7 dB and stays there was matched by one that went on
  falling, 4 dB off at three seconds and silent by ten of a 42-second note. The fit runs over the
  longest note the song holds on the voice (`adsrFor`), compares loudness, and steps the fall as the DSP
  does (`FALL`).
- **A note before a silence written at the file's own length** — `e32 r32` for a one-row note cut by
  `C00` at speed 3 states the module's rows and plays four ticks of six, since the driver keys off two
  ticks early. `$F4 $02` halves the loss and no more, for every channel at once, and raises `SST0512`.
  `e16` at `q3F`, as a hand-made port of the same song has it, plays seven. The note takes the key-off's
  two ticks from the silence, or is written twice as long at `q2F` (`soundingLength`), and both are exact.
- **One instrument chosen for a whole part** — a choice kept by part id overrides every note, so a channel
  that switches program (an SMB3 arrangement has five on its first) sounds right until it is touched and
  then plays one instrument throughout, with nothing on screen saying it had more. Splitting the part by
  program instead would spend a channel on each sound. The choice is kept by `soundId`, and the part's own
  select is a shortcut that sets them all and can put them back.
