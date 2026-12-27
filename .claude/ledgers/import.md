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
- **A replayer's or a library's source ported for a module format** — the IT, S3M, XM and MOD players
  followed 8bitbubsy's replayers (`it2play`, `st3play`, FT2's and ProTracker's) and the MOD, S3M and
  UMX readers OpenMPT's loaders, IT's decompression and envelopes nearly line for line. Those are BSD
  3-Clause, whose notice has to go with the source and with the deployed app, and the project would
  rather hold only its own code. They were written again round one walk (`perform`, `Performance`) and
  one voice, in this project's own structure, and held value for value to the ones they replaced over
  231 modules and tens of thousands of generated ones. It was not a clean room: they were written
  with the earlier importers at hand, so what they play was learned from those replayers.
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
- **A switch between decoding and rebuilding** — the SPC Import dialog had an Import by control, with Decode
  picked where it could be and disabled where it could not. A decoded song is the original byte for byte, so
  rebuilding one only loses, and every other SPC had the one choice. A decoded song that does not build is a
  fault in the reader to be mended there, not a reason to offer the approximation.
- **`KON` read to find key-ons** — the register holds the last byte an engine wrote, so a voice keyed
  on twice with the same byte reads as one note, and clearing it to see the next would be writing to the
  emulator. The chip logs each key-on as it takes it (`takeLog`).
- **Key-ons read off each voice's countdown** — with an emulator that logs nothing, `kon_delay` was read
  out of its private struct every four frames, and register writes found by comparing. It also had to
  find itself on an SPC Solar built before it played another engine's (`primeSpc`).
- **What is written shortly after a key-on taken for the note's own** — for a pitch or a volume within
  8 or 16 frames it changed no score of the 41 SPCs it was tried on, and within 112 it cost Mega Man 7 more than a point.
- **An SPC decoded with `song-walk`'s command lengths** — it would add an import edge to the walk, and its
  lengths are 1.0.11's: a patched build or an older tool whose table differs would be read wrong from the
  first such command on. The decoder reads the SPC's own `CommandLengthTable`, found by signature.
- **Every decoded dialect written as `#amk 4`** — under `#amk 4` every `q` plays against N-SPC's velocity
  table rather than SMW's, so a song compiled as `#amk 1`, `#am4` or `#amm` would change loudness on every
  note, and under `#am4` `@`, `$DA`, `$ED`, `$E5` and `$E6` mean other things too. The prefix names the
  dialect, and the text is written in it.
- **A rebuilt song placed on a fitted tick that the driver cannot play** — notes were snapped to the
  least-squares tick and the nearest `t` written, which plays up to half a step faster or slower, so the
  import drifted from the original by a note within a minute and the loop search saw no repeat. The loop is
  looked for in frames, the lengths written are the song's, and the comparison is told how the import's time
  runs beside the original's (`paceOf`).
- **A tempo chosen by its error in frames round the fitted unit** — the tempos either side of the
  least-squares tick were tried and the one the key-ons sat nearest in frames taken. The fitted unit can
  span two or more of the driver's ticks, so the song's tempo was often not among them (t60 came out
  t31), and a finer grid always wins in frames, since no key-on can be further than half its tick from
  it. A tempo is chosen by how musical the ticks it puts the key-ons on are (`follow`).
- **AddmusicK's late first key-ons taken for a fixed lead** — the driver counts its first ticks
  irregularly, so a song's first key-ons sit off the grid the rest are on, and a constant of 128
  frames moved every later note to match. The lag is 130 frames in one song and 370 in another with
  echo set up at its start, so the constant was a tick wrong as often as right. The song's first
  key-ons are left out of the fit and the grid numbered from the first, and every channel of the
  rebuilt song opens with a two-tick rest (`LEAD_IN`) that its own irregular ticks fall in, so its
  notes keep the spacing the trace heard.
- **A rebuilt song on the engine's own loops** — the trace found the word where each voice keeps its place in
  the song data, and two notes read from one place were folded into one `(n)[ ]` or `[[ ]]`. It worked, on
  tables an engine splits into bytes 1, 8 or 16 apart too, and was not worth its size: over 98 game SPCs it
  matched as well as the flat song looped by `@amk/optimize` (99.2% both) and came out larger in 79 (a median
  2,690 bytes to 2,455), since an engine's phrases are cut for its composer and not to be short. The loops are the
  optimizer's alone.
- **Tempo changes only where each stretch is an exact `t`** — a song no one tempo fits was split where its
  key-ons left the grid, each stretch on an exact `t` of its own. None of 308 songs was ever split, since their
  engines' ticks match no `t`. Stretches are at the nearest `t`, and are cut where the beat itself bends (`bendsOf`).
- **Every note of a rebuilt song on one tempo's grid** — each key-on was rounded to the tick of one exact or
  estimated `t`. Nothing drifted and the replay scored well, but held to the community's own MML of 65 SMW songs
  half the lengths were odd (`=23`, `=25`) and one in eight right, since an engine drops ticks and a grid counts
  them. Following the beat gets six in ten right and one in six odd, at the same replay score.
- **Each note moved to the nearest sixteenth** — for even lengths, by a path through the followed ticks that paid for an odd
  place and an odd gap, two or three ticks either way. It put a song that was on sixteenths right and dragged one on
  triplets to sixteenths: Mega Man X3 fell from 97% to 89% and below. The song's own spacing is found first, and that
  does what the one tempo's grid above could not, since its places follow the tempo as it wavers.
- **The beat judged by its loop, or by how many ms the notes are off it** — a loop of 4, 8, 16, 32 or 64 beats was
  preferred to one of another count. It changed the beat of 10 songs in 237 and took a right one from most of them, loops of
  24, 66, 136 and 152 beats, and none of the SMW songs with a known tempo needed it. A limit of 7.5 ms root mean square turned
  away the right beat of a quarter of those songs once they were played 23 ms unevenly, and let in real songs that lost 10
  points. What random key-ons would cost at the same tempo tells the two apart (`BY_CHANCE`).
- **`#halvetempo` put on the song as it is written at the whole tempo** — most such songs do not compile, their odd lengths being
  no whole ticks at half. One that does sounds different: every note is let go two ticks before the next, now twice
  as long (14 ms more silence at t72), `t` is rounded down (1.4% fast there), gates are coarser, and a note past
  63 ticks is gated by its last split piece. Planned at half first, 217 songs of 217 convert, 0.07 points apart in the mean,
  but the song then sounds and measures as it does at half, so only its written lengths differ.
- **Every song with a beat evened out, or written at double or half the one found, by default** — evened out, 128 of 225 songs came out no
  evener, their driver being even already, and lost 0.4 points as a few notes were moved that need not be. Double the beat, where the
  driver keeps up, scored 0.09 points less in the mean with a fifth more bytes, and half of a fast one 0.35 less. Picking by the comparison's score
  would have kept Capcom's unevenness, and playing each candidate costs half a second more a song.
- **A switch for evening out, how many notes it moved, and the MML in the dialog** — the dialog offered both timings, told why one
  was picked and how far notes were moved, and showed the text it would import. The importer picks as well as the porter can, so they were
  only more to read. The size of the song data stayed.
- **A BPM box with Half and Double in the dialog** — half and double the tempo are one beat, so the porter could give the one
  they tapped. It was three controls and two messages for a choice that seldom helps: over the game SPCs, double
  scored 0.16 points under the tempo found and half 0.55, and ten songs of 225 gained half a point or more from either.
  Trying all three on each import would take about three times as long.
- **A loop's length as the mean of its passes** — meant to average out dropped ticks. The tempos of a later pass can be
  heard differently, and the import only ever plays the first's, so the loop came round at the wrong moment:
  one song went from 97% to 56%. The length is the first pass's, and the comparison's clock repeats it.
- **The passes of a loop averaged, or the beat fitted to the first alone** — each pass is played up to 20 ms unlike the
  others, so notes were lined up over all of them and each chord put at its median. Over 160 looping songs that took the notes off
  in time from 1732 to 1032 counting every pass, and from 278 to 414 in the first, the only one written; it broke the
  metre of two Mega Man X songs, and moving notes one by one split chords. Fitting to the first pass alone came to 307. The beat is fitted to every note heard, the loop is the first pass, and the comparison is about that pass.
- **A late note held to an even tempo at a tighter limit** — a note may be 1.25 ticks off, over 16 ms in a slow song. A cap at 15 or
  16 ms against the stretch's even tempo also caught passages that drift together, whose bars were then no two alike: Final
  Fantasy VI songs grew by up to 43% for a note or two. The cap is against the key-ons before it.
- **A gate a tick off on any note** — a tick is nothing on a quarter and a third of a three-tick hit, which was cut
  before its attack was up. Under eight ticks the gate has to be exact.
- **A release as `$ED` on a tie of the note** — a fall of `GAIN` was written where it was heard, as an envelope moving
  inside the note: `$ED $80 $B8 ^=10 $ED $7F $E0` round nearly every note of a Mega Man X song. It played right, and it cut
  each note in two, kept it from a `q`, and left the optimizer no two bars alike, so the songs were half as long again.
  The community's port of one says it once a channel, as remote code at the key-off. With those writes gone the tempo cap
  that counted them went too, and songs at t60 dropped ticks: the code takes the driver time of its own, so releases have
  a cap (`FASTEST_RELEASED`). Type 6, which gives the gain and puts the instrument back in one command, is reserved.
- **A metre judged by its loop, or by the best of its bars alone** — SMW's Title is 24 bars long and reads as well at 18, so a
  loop of whole bars says little by itself. How many notes come round a quarter, a half or a whole note later says more, but
  weighed all the way it reads SMW's swamp, a true 6/8, a third too slow, and taking the mean or the least of the three
  does as well. It counts only under `ENOUGH_ROUND`, and the loop only against it (`withLoop`).
- **A detuned voice found by its own notes' spread** — a voice was taken to be detuned where all its notes sat as many cents
  over the rest. An engine that adds a step to the register bends a low note 14 cents and a high one 4, so the voices
  that make a chorus were the ones left out. They are held to each other key by key.
- **A decoder for SMW's own song data** — an SMW SPC holds its song in ARAM, and it matches the community's MML
  almost note for note, so it could be decoded as AddmusicK's is. The project's author does not want a decoder
  dedicated to SMW: its SPCs are rebuilt from a trace as any other engine's are.
- **The echo put back at the end of the song** — a channel that ended in another echo state than it began in
  toggled it back on its last tick, and an `$F2` set the volume back. The first channel to reach its end ends the
  phrase, so a later channel's toggle there was never read and its echo flipped every pass, and `SST0512` said
  so. The loop point is reached in the state the end leaves instead.
- **`v` and `y` fitted one after the other** — the pan nearest the balance, then the volume nearest the louder
  side. Both round, so a quiet voice was as much as 6 dB off on one side though a neighbouring pair of values was
  not; the pair is searched together, by the side that is further off (`volumeAndPan`).
- **`@` stated again to put an envelope back** — after a note whose envelope moved, the next one on the same
  instrument wrote its `@`. `song-walk` records a command only where its slot changes address, and `$DA` does not
  count as writing the envelope, so a loop body with one `@` in it reads as fewer commands than the same notes
  written out, and `@amk/optimize` refused every such loop: 50 of 334 game SPCs were left flat. The envelope's own
  `$ED` alternates with the one that moved it, and took 52 KB off the set. Stating it where the instrument changes
  as well was tried: two songs came out about 2.5 KB smaller, and five played worse, one of them half its notes,
  since the driver dropped ticks over the added commands.
- **A loop's start moved back over any notes struck just before it** — meant for songs whose loop falls inside
  their first chord, and it took the engine's set-up into the loop of others, SMW's short ones scoring some 30
  points less. Only a loop that starts among the song's first notes is moved, to the top (`fromTheTop`).
- **A rebuilt song at whatever tempo its key-ons suggest** — the fit was kept to the driver's own range,
  t1 to t254. Capcom's engine strikes a chord's voices 11 ms apart, which came out as the commonest gap and
  a tempo of t139, and the driver, one tick a pass of its main loop, dropped up to a sixth of the ticks: of
  364 game SPCs, 30 scored under 50% and nearly all of those were above t95. An estimate is halved to
  `FASTEST` or slower, less in a song that strikes, fades or moves envelopes more a second.
- **One slide or one vibrato read off a whole note** — a pitch that turned four times was a vibrato of
  half its whole range, and one that moved a single way was a slide. A slur up a semitone with a faint
  vibrato on it came out as a vibrato a semitone wide on the wrong note, a slur up and back as nothing, and
  the next note's pitch, written just before its key-on, spoiled what was left. The comparison looked
  only at the pitch a note was struck at, so it scored all of these as alike. The semitones the note is held
  on are found first (`pitchLevels`), and the vibrato is what swings round them (`vibratoOf`).
- **A loop looked for in ticks, every note coming back** — each key-on had to have its like one period
  earlier, a tick either side. At t70 a tick is 7 ms and Capcom's engine is up to 20 ms late, so one drum
  hit in sixty threw the loop out: 66 of 364 game SPCs were written flat to the end of the trace and
  stopped dead. The search is in frames with a slack of its own (`DRIFT`), and stray notes are weighed
  (`STRAY_COST`, `LEFT_OUT`) rather than forbidden; without that weight a riff repeating but for its fill
  beats the loop four times as long that has the fill in it.
- **An onset held to one driver tick at every tempo** — a tick is 24 ms at t20 and 7 at t70, so a faster
  import was judged more harshly for the same music, and the original's own second pass scored 44% against its
  first. A note is on time within 16 ms or a tick, whichever is more (`CLOSE`).
- **A rebuilt song's samples read from the file's directory** — each note's `SRCN` was looked up in the directory
  as the SPC was saved, and samples it did not hold fell back to whatever the entry did (`entryOf`). Sculptured
  Software's engine gives each voice an entry and loads it as the voice changes instrument, so 18 of
  Doom's 19 songs played notes on the wrong sample, six scoring 0%, and a cymbal came out as the
  placeholder at `$FFFF`, nine bytes looping as a whine. The trace keeps the bytes it heard (`TraceSample`).
- **Envelopes that move inside notes dropped to fit ARAM** — a song too big was written with no volume, pan or
  envelope moving in a note (`plain`). An engine that shapes every note by writing `GAIN` then has nothing to end
  one, and Doom's cymbal, one key-on in three minutes, droned to the end of the song. Each such note takes the ADSR
  nearest the level it was heard at (`fitEnvelopes`). Writing one instrument for each fit was tried
  with it: past 98 the driver reads the drum table, and songs with 200 scored 20 points under the same ones merged.
- **`#optimized`'s copies for the stock samples a song was heard on** — a song with no room beside `#default` listed
  `#optimized` and played SMW's instruments through it. Those copies are AddmusicK's shortened ones, with other loops, so
  not one note was on the sample it was heard on and the import scored 0%. The set takes 14 KB and
  what one song plays of `#default` often 11 or less, so both fit: of 186 old ports 26 do and one does not.
- **Keep and the import's settings as lit toggles** — each row had a Keep toggle and each option was one, so a file
  of 28 parts showed eight amber plates and twenty dark ones, louder than Import and than the instruments the
  porter had come to choose. The reason a toggle replaced the checkbox (`ui-and-theme.md`) is that a checkbox is a
  value waiting to be submitted, and that is what these are: Import submits them. They are `amk-check`, a tick in
  the toggle's own recess, and light nothing.
- **Every message of the import over the scrolling part** — the errors, the warnings, the bytes saved, the samples
  replaced, an SPC's size and its score were each a sentence under the seek bar. Nothing said which of them mattered,
  and one coming or going with a setting moved the list under the pointer. A fact is a fact beside its name, a
  saving is the note of the setting that makes it, what changed is in a pinned list with its count, and what Import will
  do, or why it cannot, is beside the button.
- **A warning that names its part or sample, in one list with the rest** — "Synth Bass Layer is moved up an octave" sent
  the porter down 28 rows to find the part, and three parts of a kit are all called Drum Kit. The row says it, and the list
  of changes says how many rows do.
- **A module's or an SPC's channels as a table** — a tick, a channel, a name and a count are four short words, spread
  over the whole window, and fourteen rows of them pushed the samples, which take the work, out of sight. Four
  across, they are four rows.
- **The drum map opened by a toggle in each drum part** — it opened under the whole table, out of view of the toggle
  that had been pressed, and three toggles lit at once for one map. It is a section of its own that folds, always
  in its place under the parts, and a drum part has a button that opens it and brings it up.
- **A song written on the page, as a `computed` chain** — the dialogs wrote, optimized, compiled and walked the song in
  the `computed`s its rows read, which held the page for as long as that took: 0.3 to 1.1 s for a rebuilt SPC, 0.5 to 0.6 s for
  a module and 0.3 s for a MIDI on a bank, on opening and most of it again at each choice. The chain is the same on the worker,
  and the songs are the same to the byte. One worker for the writer and the SPC's comparison was not taken: a voice
  left out while an import is compared would wait a second or two for it.
- **The rhythm of all the voices kept as some are left out, and the score worked out from the first** — both to make a voice
  toggled quick. Finding the tempo and the loop is most of writing an SPC, and they are the song's, so they were kept from the
  first write: over 374 SPCs with their busiest voice, their quietest and half of them left out, writing took a quarter of the time,
  but 14 of 1,064 songs came out over 5 points less alike against 6 more, by up to 14. With them kept, the score was taken from each
  voice's share of the first comparison: over a point off in 65 of 959, by up to 16, since what the driver plays of a voice depends
  on the others. Both are found and measured again; only the pass after the first is left out of the comparison.
