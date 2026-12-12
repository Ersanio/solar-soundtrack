---
paths:
  - 'scripts/walktest/**'
---

# `walktest`: what it proves

The song-data walker, `@amk/spc/song-walk`, which is the only thing the piano roll draws from — and
a walker that mis-frames one command draws a plausible roll that is quietly wrong, with no visual
tell. `scripts/walktest/main.ts` runs one section file per subject, in the order below;
`support.ts` holds what they share (the driver, `build`, the samples by name).

Three assertions carry it:

- **The two packages are pinned together** (`command-lengths.ts`). `@amk/spc` may not reach
  `@amk/tokens`, so each states how long a VCMD is, one about emitted bytes and one about source
  text, and this asserts they agree — the only thing that makes the restatement safe.
- **`$FB`'s arguments are not notes** (`not-notes.ts`). An arpeggio's operands sit in the `$80`
  range without being notes, so pricing `$FB` at a fixed length invents a chord out of nowhere and
  still yields a timeline that reads as reasonable.
- **The emulator is the oracle** (`driver-plays.ts` and the other `driver-*`, `repeat-*` and
  `tempo-shortfall.ts` sections). Tick totals matching `stats` only prove the walk agrees with
  AddmusicK's own prediction and both could be wrong together, so the real driver is run and the
  note the walk predicts is compared against the one each voice's track pointer is actually on.

## Section files

### `command-lengths.ts`

`vcmdLength` against `expectedArgs` at every `$DA`-`$FE`, every `$FB` count and every `$FA $FE`
chain length.

### `song-length.ts`

The walk and the compiler agree on how long the song is, a song per hazard. Among them: a command
above the first `#N` is in force on the lowest channel the song declares and on no other, and a
channel written in two blocks is one track — six notes on `#0` in time order, the second block's
under its own `@`.

### `tempo-map.ts`

A `t` inside a `[ ]` is recorded **once per iteration** — an execution and not a byte, which is the
thing the compiler cannot say and the whole reason the map exists.

### `loops.ts`

The **loop list** (`SongTimeline.loops`), the walk's own record of which voice replays which body,
how many times, entering at which tick:

- a `[ ]n` is one run of n passes; `]]n` plays n and the hex `$E6` byte one more;
- a label recall and a `*` are runs of their own, told from the declaration by the one fact that
  carries it — a `]`'s `$E9` is dropped from the command map where a `(n)m`, `*n` or `$E6` is not;
- a subloop inside a loop is one run per outer pass, so readers multiply nothing;
- a cross-channel recall runs on the calling voice;
- the body range holds exactly the loop block's notes;
- a run whose every pass is past the pass cut is still recorded, the list being a full-walk figure
  like `channelTicks`.

What is _not_ a run is pinned beside what is: an unterminated `$E6 $00`, a remote definition and
its call, and a count-zero `$E9`, which only a hand-built blob can spell (`]0` is AMK0116) and which
plays its body once and ends the phrase on the body's `$00`, as `cmdE9` never tests its count. A
crossed loop and subloop file what really played — one call run and a one-pass sub whose body range
partially overlaps it — so a reader refusing that shape has a stable input.

### `command-list.ts`

The **command list** the roll's lane is drawn from (`SongTimeline.commands`), which records a slot
changing hands rather than a byte being read:

- a command at the top of a channel is on tick 0, one after a note is on that note's end tick, and
  one written before a rest is on the **rest's** own tick — the case a note-anchored reading puts a
  whole rest late, and the reason the list exists at all;
- a `$DA` that moves two slots at once is still one entry; a `[ ]` re-running an unchanged command
  is one entry where one that alternates is an entry every time round; a song-wide `t` is recorded
  once and not once per channel, where `invalidateAll` hands all eight a fresh array; a command
  past the shortest channel never runs;
- a `$DF` that takes vibrato away is recorded where one with nothing to take is not;
- every address in the list is one `commandMap` names, bar the two `$FA` bytes AddmusicK prepends
  to the lowest channel's blob, which nobody wrote and which are pinned by count instead.

A `$DD` is the one entry that is not a slot changing hands and the one raised outside
`recordOrigin`, so four checks pin it apart from the rest: it is on the tick of the note that reads
it and not on the note's end tick, where every other command in that position sits; a tie in front
of it takes the tick with the slide; one inside a `[ ]` is an entry **every pass**, since a slide is
an execution where a `v200` rewritten to the value already in the slot is not; and one with no note
to ride is still recorded, at the tick the command loop reaches it and jumps to the `$0000` its
dispatch slot holds — nothing is left off the lane.

Each entry says whether a note **begins** on its own tick and sounds with it in force (`onANote`) —
the walk's description of where a bar stands relative to a command. The lane does not filter on it
and nothing else reads it, so this section is the only thing holding it correct. Seven songs,
because the ways a bar and a tick can disagree do not look alike: a command the next note keys on
with, one read while the channel rests, one read inside a tie, which sounds no note of its own, one
replaced before the next note sounds, one with no note left after it on its channel, one whose only
note the pass never reaches, and a `$DF`, which empties a slot and so is in no note's `origins` at
any tick. Told off the **entry** and not the address, which `[[ v100 v200 ]]2 c4` is what catches:
both `v200`s are written once, run at tick 0 on one channel and share a span, and only the second
is in force at the note.

### `command-lane.ts`

The **rule** the lane is drawn by (`state/command-timeline.ts`), which is the walk's list, the
command map, the scanner's spelling and `commandScope` joined, and which nothing but the join can
exercise. The lane holds every command that takes effect, so what these pin is the tick each lands
on and what is not a command it can speak for at all:

- one written straight before the note that reads it is on the lane **and** on that note's bar, at
  the one tick, and one read while the channel rests is on the lane a rest earlier than the bar
  that names it — both pairs asserted together, the first because a command drawn twice is the
  ordinary case and the second because that is where the two positions come apart;
- a replacement puts both halves on it, in the order the driver ran them, where the one replaced
  reaches no bar at all;
- a `$DF` is on it wherever it runs, having emptied a slot rather than taken one;
- `t` and the echo unit are on it needing no rest to qualify;
- an `o`, an `l`, a `>` and a `[ ]` are on it never.

And the note a lane glyph is **heard on** (`noteHeardOn`), which is what a value committed for it
replays: the bar that would draw the command as a chip, reached across a rest, past a note the
command was read inside a tie of, and back to the note a `$DD` rides; a `t`, which no bar draws,
and a command replaced before the next note keyed on take the next note to begin, and one past the
channel's last note takes none.

### `clock-agrees.ts`

The clock retimes no ordinary song relative to `stats.playback`, with the one class that does
differ pinned as the exact ratio 55/54 rather than left to be found later.

### `no-loop.ts`

A song that does not loop.

### `notes-mapped.ts`

Every note the walk finds is a note the compiler mapped.

### `written-pitch.ts`

The note map's **written** pitch beside the byte — `@2 o5 g` is `$B2` on the wire and `$B7` as
written, `h12 o0 c` is `$80` and `$74` — which is the row the roll draws on and the one thing the
walk cannot recover from bytes; that `$FA $02` is reported as a channel's tune and moves no byte;
and that a song-wide `t` or `$E4` on one channel is reported by the next note on every channel, not
only the one that ran it.

### `not-notes.ts`

The commands that must not be walked as notes: the song writes two notes round a `$FB` and must
yield exactly two.

### `percussion.ts`

`@29 o2a1b2c3` is one drum then two pitched notes on `#0` but three drums on `#6`, which is the
channel-dependent behaviour that makes walking bytes worth doing at all.

### `ties-gates-range.ts`

Ties, gates and the pitched range. `noteSoundingTicks`, which the note inspector prices a length
being dragged with rather than walking bytes, is held to the walk at every length to 300 under
every gate, and again under `#halvetempo`, which shrinks the pieces with the notes.

### `slide-read-ahead.ts`

The `$DD` a note's read-ahead picks up (`WalkNote.bend`), which is the one command the walk reports
as part of a note rather than on its own: it is on the note in front of it and on no note after, a
legacy `&` reads identically to the hex form, and a tie written before the command moves when the
slide starts. That last is what `afterTicks` is for, telling `[len note $DD]` from
`[len note $C6 $DD]`; the operands alone are equal in both, so a walk without it would call two
different songs the same, and `Music.cpp:2224` rewinds a tie out of the way of a `$DD` precisely
because they are not. A tie written _after_ the command is the shape `frameTicks` is for: in
`f+2 $DD $00 $D6 a+^2` the `^` emits a frame of its own and keys nothing on, so the arm stays at
the head of a 192-tick note with 96 ticks of it behind the four bytes, and the frame the peek read
them in is not the note's last one.

### `slide-start.ts`

The note the bend inspector draws a slide from: `slideStart` reads the byte the note map gives the
note `bendAnchor` names, which is the walk's own `bend.target - note` interval, the emitted byte
under `h` rather than the written one, and an answer that survives an edit after that note and not
one before it — the window a slider's commit opens until the recompile lands. A slide on a tie is
drawn from the note the tie extends, and one behind another from that one's target, or from nothing
where the target is written as a note.

### `longer-channel.ts`

A channel longer than the song is reported (`SST0500`), not drawn. A loop that repeats too many
times kills no _written_ note: the same notes sound in the iterations that survive, so none of them
is underlined.

### `repeat-tempo.ts`

`tempoAtEnd`, which `SST0510` compares the repeat against, held to the running driver: `$51` a few
ticks into the repeat is the tempo the walk carried, including a `t` at the very end of `#0`, which
runs before the `$00` that ends the phrase, and not the same `t` at the end of `#1`, which never
runs.

### `repeat-settings.ts`

`SST0511`/`SST0512`, held to the driver the same way for every setting `repeat-settings.ts` models:
each warns where changed inside the loop and is quiet where written at the loop start, a toggle at
the loop start fixes nothing, and the running driver's volume, instrument, legato, echo, master
volume, transpose, fine tune and tremolo registers a few ticks into the repeat are what the walk
says carried, and so is a glissando's count, which only a pitched note under `$FB $81` takes down,
from 1 under the 1.0.9 hot patch. An `$E4` a higher channel runs on the tick a lower one keys its
first note of the loop on reaches that note only on the repeat, held to voice 0's pitch register
on both passes, and a reset written on the lower channel, or one that channel starts on a rest
for, is quiet. The velocity table is held to `$0211` on both passes: a table no `q` byte reads is
quiet, one a `[ ]` in the loop reads or the loop's first note keeps is reported, and so is one a
higher channel sets after `#0` reads its `q` at the loop start, while a song with no `/` is quiet
on `#amk 2` and up, whose leading `$FA $06 $01` puts it back each pass, and reported under
`#amk 1`. Remote code a rest cannot run is judged at the loop's first note, held to the driver
the same way: a rest runs no key-on code, and a type 3 keeps a voice on through the loop's first
rest only under legato or on a channel the phrase change cuts short. `echoHeard`, which decides
whether the mixer offers Echo only, is folded from the same `echo` setting: true for `$EF` with
`$F1` in either order, for a voice brought in by `$F4 $03` and a volume by `$F2`, and after an
`$F0`; false for either command alone, an `$EF` sending no voice or at no volume, and one past
the shortest channel's end.

### `malformed-data.ts`

Malformed data is contained, not thrown.

### `driver-plays.ts`

The driver plays what the walk says it will: at every poll the note the walk says is sounding
against the one the voice's track pointer is on. And a compiled `]2` patched to a count of zero:
the running driver never reaches the notes after the call, where the unpatched song does, and the
walk stops at the body's end with it.

### `driver-key-off.ts`

**Where a note is keyed off**, which is not `q`'s fraction of it: the read-ahead keys off at the
gate counter or at `!WaitTime` ticks before the frame ends, whichever is first, so `q7F` cuts a
quarter to 46 and not 47, and `$F4 $02` flips that for every channel at once. The running driver is
the oracle — each note is timed from key-on to key-off through `!PlayingVoices`, which nothing else
writes, across lengths that reach every branch of the rule, 193 among them, whose last 96-tick
piece is a single tick with no read-ahead tick to key off on.

### `vibrato.ts`

The vibrato a note sounds under (`NoteState.vibrato`): `$DE`'s three values, `p` with three
arguments and with two, and none after a `$DF` or a `$DE` of depth 0. Then **how often it steps
before the key-off** (`WalkNote.vibratoTicks`), held to the running driver: at a rate of 1 the
phase at `$0330` counts the steps, so it is read at each key-off over the key-off section's lengths
and four delays. The `$60`-tick pieces are what this catches, each frame's first tick fetching and
so stepping nothing. Last, the note inspector's line (`note-command/vibrato-swing.ts`) on real
compiles: `$F2` a cent short of two semitones at each end, a sub-semitone depth in cents, a half
reading the same both ways, the written pitch rather than `@2`'s byte, the steady lines for a delay
the note does not outlast and a rate of 0, and nothing for a drum or under noise.

### `tremolo.ts`

The tremolo a note sounds under (`NoteState.tremolo`): `$E5`'s three values, a delay with the high
bit still a tremolo, and none after a `$FD` or a `$E5` of depth 0; and `$FA $03`'s volume
multiplier, 0 until one runs. Then **how often it steps before the key-off**
(`WalkNote.tremoloTicks`), held to the running driver over `vibrato.ts`'s lengths: at a rate of 1
the phase at `$0360` counts the steps, read at the last poll the voice is keyed on, since the
tremolo steps on after the key-off. Unlike the vibrato it steps on every tick, a frame's first
included, so a tied note with no delay moves on every tick it sounds.

### `read-ahead-hang.ts`

The key-off read-ahead steps by the driver's own `CommandLengthTable`, `READ_AHEAD_LENGTHS`, held
byte for byte to the shipped image at `$13B6`: `$E5` is 3 of its 4 bytes, and `$FF` is 0, which
the read-ahead adds to its pointer forever. So `SST0603` (`state/read-ahead-hang.ts`), severe on
the `$E5`: a depth of `$FF` at any rate, a `$E7` depth that steps onto `v255`'s `$FF`, and a
`[ ]2` once; not `$FE`, a depth below `$80`, a `$E7` with no `$FF` where it lands, a `$FF`
argument stepped over in line, an `$E5` with no frame before it, or one past a call under the hot
patch that sends the read-ahead into it, which the walk does not follow. The running driver is the
oracle: the `$FF` song stops ticking at the fifth note's key-off and never ticks again, as does the
one through `v255`, where `$FE` plays on.

And `SST0604`, a warning on the `$E5` whose depth the read-ahead reads as the next event where
stepping all four bytes would answer the tie question the other way: `$90` before a `^` keys the
note off, `$C6` before a rest holds it, a `[ ]2` once, recorded in `SongTimeline.readAheadMisreads`;
not a depth below `$80`, one read as a note before a note, an `$E5` after a rest, a `$FF`, which is
`SST0603`'s, or one past a call under the hot patch.

### `voice-volume.ts`

The volume the note inspector says a note plays at on each side (`@amk/spc/volume`'s `sideVolumes`), held to
voice 0's `VxVOL` pair on the running driver: velocity, `v`, `w`, the pan table at both ends and
between, each surround bit and both, `$FA $03` including the multiplier that carries past eight
bits, and the squaring that rounds `v43` to 0 at the default velocity and master volume where
`v44` is 1, which `audibleVolume`, the importers' floor, finds too. On that, `SST0812` (`state/silent-notes.ts`): `v0`, `v43`, `w0`, a quiet velocity under
a quiet volume, a drum and a surround note are silent, a `[ ]2` once; not where one pass is heard,
where the volume is raised inside the note's tie, under a fade, where another channel changes the
master volume while the note sounds or on its key-on tick, under a pan past the table, or under
remote code.

### `arpeggio.ts`

The steps an `$FB` plays each note at (`WalkNote.arpeggioSteps`, from `@amk/spc/arpeggio`): a
sequence's offsets in turn and from the start on every note, a `$80` loop point, an earlier `$80`
passed over without a step so the last is the one every wrap returns to, a negative offset
read as a signed byte, a trill starting on its other note, a glissando climbing from its first step
and ending itself on the next note — on the first under the 1.0.9 hot patch, unknown under a preset
past the table, never at `$82` and up — a note too short for any step, a trailing `$80` that leaves
nothing known until the next `$FB`, and a drum, which is not followed. Then the running driver is
the oracle: under `$FB $82` with a step of 1, each channel's `!ArpCurrentDelta` (`$0270+x`) counts
every step and each one's value names it, so the steps seen over each note's ticks are held to the
walk's, and a note with none to `!PlayingVoices`, which never shows its voice keyed on. The lengths
straddle a frame too short to step on, the timer held on a keyed-off frame's last `!WaitTime`
ticks, a tie that does not hold it, and a last piece of one tick, at step lengths either side of
`!WaitTime` and under `$F4 $02`, and a trill's parity is carried through the rests between.

The hold turns on one opcode every voice's read-ahead rewrites, and that is the part a single
channel cannot reach: a short note that is silent on `#0` alone steps beside a `#1` whose read-ahead
answers last that a tie follows, and four channels with legato and key-off remote code are held to
the driver too — the legato answer and the remote-code answer each fail them when left out. Last,
`SST0810` (`state/silent-arpeggio.ts`) on the note, named by `!WaitTime`, `$F4 $02` making it 1, a
note one tick longer or under steps of `!WaitTime` raising nothing, a `[ ]3` once, and nothing for
a note another channel's read-ahead keeps stepping or one under legato.

### `pitch-range.ts`

What a note's pitch depends on, as the walk reports it — `$EE`'s fine tune, a `$F3` until the next
`$DA`, an arpeggio on and off, a fade, and a remote body that moves the pitch from its call on where
one that only sets GAIN does not — and then `state/pitch-range.ts` on real compiles. `SST0800` lands
on the note, named in the frame it is written in: `@0` wraps from o6 f, a transposed note past
o7 b or below o1 c plays nothing, every stock drum plays true and a transposed one is judged at its
own entry's pitch, a note in a `[ ]3` is one finding, and `@30` and up are judged by their own
`#instruments` entry, a noise one not at all. `SST0801` lands on each note the
vibrato swings out, a note in a `[ ]2` once: a crest past the instrument's highest true note, one
carried past o7 b by `$EE $10` — the margin `$FF` leaves at o6 a is 15/256 of a semitone — and a dip
below o1 c, but not a slow rate on a short note, a delay the note does not outlast, or a fade.
`SST0802` lands on the note an arpeggio's steps take out — a sequence's, a trill's and a
glissando's, a step past o7 b or below o1 c, one far enough below to sound elsewhere, an instrument
with no true pitch — and the written pitch is judged only where a step plays it, `SST0800` then
saying it and an upward step that also wraps adding nothing. A step the note is too short to reach
and a vibrato under an arpeggio, which each step restarts, are not judged. Under a `$F3`, a drum
under an arpeggio, a glissando under an unknown hot-patch preset or a pitch-moving remote body
nothing is raised.

Last, the pitch envelope a note sounds under (`NoteState.pitchEnvelope`) — `$EB`, `$EC`, none after
`$FE` or a length of 0 — and the note inspector's line naming where each slide goes
(`note-command/slide-target.ts`, over `noteSlides` in `@amk/spc/pitch`), each held to the running
driver: `$02b1+x` from the key-on is read until the repeat keys the note on again, and must end on
the target `noteSlides` names, moving the way it says. A `$DD` up, down and under `$E4`, an `$EB`
away from the note and an `$EC` into it, an `$EB $F4` on o1 c that wraps **up** to o10 g+ and
silence, an `$EC` from below o1 c that starts wrapped and slides **down**, `@2` named from its
written pitch, a target past `@1`'s highest true pitch, and an envelope with a `$DD` behind it
starting from the envelope's end. Nothing for a drum, under noise, or for a `$DD` in a one-tick
frame. The line names the target alone: one past the range is `SST0803`, on the note, named by the
command — the `$EB` and `$DD` to `@1`'s o7 a above, the `$EB` up to o10 g+ silent — once for a
`[ ]2`, and not for a slide in range, off a note `SST0800` already reports, or under an arpeggio.
`SST0811` is an `$EC` the key-off cuts short, held to the driver as well: keyed off before it moves,
`$02b1+x` holds the start until the key-off; keyed off while it slides, it never reaches the note;
and where it arrives, nothing is raised and the driver gets there. A tie lengthens the note judged,
a `[ ]2` is one finding, and an `$EB`, an attack starting below o1 c, a drum and a note under an
arpeggio are not judged.

### `tempo-shortfall.ts`

The **measured** clock, which is the only figure in the app that had to be played to be found:

- an easy song measures within a percent of the prediction;
- eight channels at `t254` fall more than 1.5x short of the rate they ask for;
- a short song whose first tick zeroes a 30 KB echo buffer still measures at tempo — the lead-in
  before the first tick is a cost and not a rate, and stays in the pass length because it is heard;
- a song of one-tick ties and a song of nothing but one-tick notes both measure at tempo, which a
  count taken off the note duration counter reads 8.5% and three times slow — `$70+2n` is reloaded
  with the 1 it was already holding, so the tick that fetched such a note moves nothing to see;
- `measure-clock.ts` prices a driver tick exactly as `@amk/tokens` does — the same restatement
  guard `vcmdLength` lives under, and what `SST0501` rides on.

### `in-force-named.ts`

The exactness the **command** map exists for, which is what makes a glyph on a bar clickable.

- Every entry addresses the byte the scanner says was written at its span — off by one and it
  addresses an argument, and still walks and still draws — and no note is in both maps, which
  would make a note a command in force on itself.
- The two shapes no reading of the source can reach: `v255 (1)[ c8 d8 e8 ]2 v200 (1)5` turns three
  written notes into 21, the first six under `v255` and the rest under `v200`, where the command
  that decides it is not inside the body at all; and a command at the _end_ of a `[ ]` body is in
  force for that body's own notes on the second pass and not the first, where one at the head is
  in force on every pass and would pass under any answer at all.
- `$DF` takes the vibrato slot away rather than filling it. A drum loaded by its own note byte
  leaves no stale `@` behind and names the loading note in `drumFrom` instead — and, through
  `state/commands-in-force.ts`, a note still on a drum's sample is shown under the `@` that loaded
  it, when the loading byte sat inside a `[ ]`, was replayed by a `*`, or was called from another
  channel, where no reading of that note's own text could find it.
- Which of the commands acting on a note the note **puts** in force rather than inherits — the roll
  plates those glyphs and the two mistakes available are both silent: comparing `origins` arrays
  instead of the commands in them lights up every channel's next note after any song-wide `t`,
  since `recordOrigin` invalidates all eight, and taking "the note before" from the note list
  instead of from the channel lights up alternate notes on every song with more than one voice, so
  a song is written for each. Also that a `[ ]` re-running a command that changes nothing is not a
  second definition where one that alternates is a definition every time round, that a slot a
  `$DA` cleared is put back in force by the byte re-enabling it, and that one `v200` inside a
  `(1)[ ]` called from two channels is put in force on both — which is why the colour saying so
  cannot be a channel's own.
- A channel that never writes an `@` plays `@0` (`main.asm:2321`), one song reaches every slot the
  walk tracks, and consecutive notes under unchanged state share one `origins` array — the roll
  builds a view model off those, so a fresh array per note is a fresh view model per note.
- The slide, through `state/commands-in-force.ts`: it is a command acting on the note in front of
  it, so that note's bar draws it and puts it in force and no bar after it draws anything — the
  exact inversion of filing it as a slot, which would have every note after a slide reporting one
  it does not play, and which is silent both ways. The written-note form is one glyph and its
  target sounds no note of its own; a slide inside a `[ ]` is put in force on **both** passes,
  since neither note inherited the other's; and one standing after a rest is on no bar at all, the
  lane being the only place it appears.
