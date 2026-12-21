<!-- The tables below need more room than mdBook's default column; this applies to this page only. -->
<style>
  :root {
    --content-max-width: 1400px;
  }
</style>

# Technical specifications

This page dives into the technical specifications of the various song importers.

## MIDI files

### Timing

| MIDI           | AddmusicK                                                                 |
| -------------- | ------------------------------------------------------------------------- |
| Quarter note   | 48 ticks, regardless of the resolution of the file                        |
| Tempo          | `t`, which is BPM x 0.4096 - 1, rounded. e.g. 120 BPM is equal to `t48`   |
| Time signature | Used to start a new line for each bar, and to end the song on a whole bar |
| SMPTE timing   | Always 120 BPM                                                            |

The default tempo is assumed to be 120 BPM with a time signature of 4/4, unless the file says otherwise.

The start and end of each note are quantized to the nearest step of the `Snap` setting:

| Snap              | Ticks |
| ----------------- | ----- |
| `1/16`            | 12    |
| `1/32`            | 6     |
| `1/48 (triplets)` | 4     |
| `1/64`            | 3     |
| `1/96`            | 2     |
| `1/192 (exact)`   | 1     |

### Events

| MIDI                              | AddmusicK                                                |
| --------------------------------- | -------------------------------------------------------- |
| Note on, note off                 | A note. See also: [Note lengths](#note-lengths)          |
| Velocity                          | The second digit of `q`. See also: [Velocity](#velocity) |
| Program change                    | `@`. See also: [Programs](#programs-instruments-mapping) |
| Pitch bend at the start of a note | The note itself is written higher or lower               |
| Pitch bend during a note          | `$DD`                                                    |
| Polyphonic and channel aftertouch | Not supported                                            |

`$DD` slides to a note, so pitch bends are rounded to whole semitones. Pitch bends smaller than that are not supported.

### Controllers

| Controller                               | AddmusicK                                                                                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CC0 Bank select                          | Picks the instrument in a [sound bank](#sound-banks). Ignored when importing with SMW's instruments. Bank 127 turns the channel into a drum channel (XG) |
| CC1 Modulation                           | `$DE` (Vibrato) at the start of a note, with a rate of about 5.5 Hz. The depth goes up to `$60`. `$DF` (Vibrato off) once it's back to 0                 |
| CC6, CC38 Data entry                     | Sets the pitch bend range (MIDI's `RPN 0`) or transposes the channel (MIDI's `RPN 2`). Other RPNs and all NRPNs are not supported                        |
| CC7 Volume, CC11 Expression              | Together they become `v` (Volume), which is `255 x CC7 x CC11 / 127²`. If it changes during a note, a `vD,N` (Volume fade) is used instead               |
| CC10 Pan                                 | `y`. If it changes during a note, `$DC` (Pan fade) is used. See also: [Panning](#panning)                                                                |
| CC64 Sustain pedal                       | Notes last until the pedal is released                                                                                                                   |
| CC91 Reverb                              | Turns on echo for the channel if it's 16 or higher at the start of a note. See also: [Echo](#echo-cc91)                                                  |
| CC111                                    | Loop point                                                                                                                                               |
| CC120 All sound off, CC123 All notes off | Ends the notes                                                                                                                                           |
| CC121 Reset all controllers              | Resets expression, modulation, pitch bend and the sustain pedal                                                                                          |
| Any other controller                     | Not supported                                                                                                                                            |

Unless the MIDI specifies otherwise, the volume is calculated from a volume of 100 and expression of 127. The default panning is center, and the default pitch bend range is 2 semitones.

Volume and panning are only looked at when a note starts and ends. A channel which fades out and back in during a single note doesn't do so after import.

The modulation is only looked at when a note starts. Vibrato is also left out for the lowest and highest notes an instrument can play on the SNES.

### Other events

| MIDI                                   | AddmusicK                                                               |
| -------------------------------------- | ----------------------------------------------------------------------- |
| Name of the first track                | Mapped to `#title`. If there is none, the file name is used             |
| Copyright                              | Mapped to `#author`                                                     |
| Other track names, instrument names    | Comments after the channel                                              |
| Marker or cue point `loopStart` or `[` | `/` in every channel, if `Loop at the markers` is enabled during import |
| Marker or cue point `loopEnd` or `]`   | The end of the song, if `Loop at the markers` is enabled during import  |
| GS "use for rhythm part" SysEx         | Turns a channel into a drum channel, or back into a normal one          |
| Any other SysEx, lyrics, text          | Not supported                                                           |

### Note lengths

AddmusicK ends a note two ticks before the next one starts. To make notes last as long as they do in the MIDI file, they're written a bit longer if there's silence after them:

- If the silence is at least as long as the note, the note is often written twice as long with `q2X` (note length of 50%), e.g. a quarter note followed by a quarter rest becomes `q2X c2`
- Otherwise, the note is written up to two ticks longer with `q7X`
- If there's no silence after the note, it's written as is with `q7X`

Tracker modules work the same way, except that they always use `q7F` and `q2F`.

### Velocity

The velocity also affects the `q` command, by setting its second digit:

| Velocity | AddmusicK | Velocity | AddmusicK |
| -------- | --------- | -------- | --------- |
| 1-18     | `qX0`     | 80-85    | `qX8`     |
| 19-31    | `qX1`     | 86-91    | `qX9`     |
| 32-44    | `qX2`     | 92-98    | `qXA`     |
| 45-53    | `qX3`     | 99-104   | `qXB`     |
| 54-60    | `qX4`     | 105-110  | `qXC`     |
| 61-66    | `qX5`     | 111-117  | `qXD`     |
| 67-72    | `qX6`     | 118-123  | `qXE`     |
| 73-79    | `qX7`     | 124-127  | `qXF`     |

### Panning

MIDI goes from left to right, while AddmusicK goes from right to left. The curves are different as well, so the closest `y` is used:

| CC10  | AddmusicK | CC10   | AddmusicK | CC10    | AddmusicK |
| ----- | --------- | ------ | --------- | ------- | --------- |
| 0 (L) | `y20`     | 25-33  | `y13`     | 103-109 | `y6`      |
| 1     | `y19`     | 34-43  | `y12`     | 110-115 | `y5`      |
| 2-3   | `y18`     | 44-56  | `y11`     | 116-120 | `y4`      |
| 4-6   | `y17`     | 57-70  | `y10`     | 121-123 | `y3`      |
| 7-11  | `y16`     | 71-83  | `y9`      | 124-125 | `y2`      |
| 12-17 | `y15`     | 84-93  | `y8`      | 126     | `y1`      |
| 18-24 | `y14`     | 94-102 | `y7`      | 127 (R) | `y0`      |

### Echo (CC91)

With `Echo from reverb` enabled, the first channel gets these commands if any channel has reverb:

```
$EF $XX $28 $28 $F1 $02 $30 $00
```

`$XX` contains the channels which have reverb. The echo is the same for every song, no matter how high CC91 is. You can change it after importing.

### Note ranges

AddmusicK can play `o1 c` to `o6 a`, but not every instrument reaches that far. If certain notes of MIDI doesn't fit this range, these notes are moved by whole octaves until they do fit a range.

| Instrument                 | Lowest note | Highest note |
| -------------------------- | ----------- | ------------ |
| `@0` Flute                 | `o1 c`      | `o6 e`       |
| `@1` String                | `o1 c`      | `o6 a`       |
| `@2` Glockenspiel          | `o1 f`      | `o6 a`       |
| `@3` Marimba               | `o1 c`      | `o6 a`       |
| `@4` Cello                 | `o1 c`      | `o6 a`       |
| `@5` Acoustic Steel Guitar | `o1 c`      | `o6 c+`      |
| `@6` Trumpet               | `o1 c`      | `o6 a`       |
| `@7` Steel Drums           | `o1 c`      | `o6 a`       |
| `@8` Acoustic Bass         | `o1 c`      | `o4 c`       |
| `@9` Piano                 | `o1 c`      | `o6 e`       |
| `@10` Snare Drum           | `o1 f+`     | `o6 f`       |
| `@11` String 2             | `o1 c`      | `o6 a`       |
| `@12` Bongo                | `o1 c`      | `o6 e`       |
| `@13` Electric Piano       | `o1 c`      | `o6 a`       |
| `@14` Slap Bass            | `o1 c`      | `o6 c+`      |
| `@15` Orchestra Hit        | `o1 g+`     | `o6 a`       |
| `@16` Harp                 | `o1 c`      | `o6 a`       |
| `@17` Distortion Guitar    | `o1 c`      | `o6 g`       |
| `@18` String 3             | `o1 c`      | `o6 a`       |

### Programs-Instruments Mapping

These are the instruments used for each General MIDI program, when importing MIDI with SMW's stock instruments. You can always change the mapping during import.

| Program | Name                    | AddmusicK                  |
| ------- | ----------------------- | -------------------------- |
| 1       | Acoustic Grand Piano    | `@9` Piano                 |
| 2       | Bright Acoustic Piano   | `@9` Piano                 |
| 3       | Electric Grand Piano    | `@9` Piano                 |
| 4       | Honky-tonk Piano        | `@9` Piano                 |
| 5       | Electric Piano 1        | `@13` Electric Piano       |
| 6       | Electric Piano 2        | `@13` Electric Piano       |
| 7       | Harpsichord             | `@5` Acoustic Steel Guitar |
| 8       | Clavinet                | `@13` Electric Piano       |
| 9       | Celesta                 | `@2` Glockenspiel          |
| 10      | Glockenspiel            | `@2` Glockenspiel          |
| 11      | Music Box               | `@2` Glockenspiel          |
| 12      | Vibraphone              | `@13` Electric Piano       |
| 13      | Marimba                 | `@3` Marimba               |
| 14      | Xylophone               | `@3` Marimba               |
| 15      | Tubular Bells           | `@2` Glockenspiel          |
| 16      | Dulcimer                | `@16` Harp                 |
| 17      | Drawbar Organ           | `@0` Flute                 |
| 18      | Percussive Organ        | `@0` Flute                 |
| 19      | Rock Organ              | `@0` Flute                 |
| 20      | Church Organ            | `@1` String                |
| 21      | Reed Organ              | `@0` Flute                 |
| 22      | Accordion               | `@6` Trumpet               |
| 23      | Harmonica               | `@0` Flute                 |
| 24      | Tango Accordion         | `@6` Trumpet               |
| 25      | Acoustic Guitar (nylon) | `@5` Acoustic Steel Guitar |
| 26      | Acoustic Guitar (steel) | `@5` Acoustic Steel Guitar |
| 27      | Electric Guitar (jazz)  | `@5` Acoustic Steel Guitar |
| 28      | Electric Guitar (clean) | `@5` Acoustic Steel Guitar |
| 29      | Electric Guitar (muted) | `@5` Acoustic Steel Guitar |
| 30      | Overdriven Guitar       | `@17` Distortion Guitar    |
| 31      | Distortion Guitar       | `@17` Distortion Guitar    |
| 32      | Guitar Harmonics        | `@2` Glockenspiel          |
| 33      | Acoustic Bass           | `@8` Acoustic Bass         |
| 34      | Electric Bass (finger)  | `@8` Acoustic Bass         |
| 35      | Electric Bass (pick)    | `@8` Acoustic Bass         |
| 36      | Fretless Bass           | `@8` Acoustic Bass         |
| 37      | Slap Bass 1             | `@14` Slap Bass            |
| 38      | Slap Bass 2             | `@14` Slap Bass            |
| 39      | Synth Bass 1            | `@14` Slap Bass            |
| 40      | Synth Bass 2            | `@14` Slap Bass            |
| 41      | Violin                  | `@1` String                |
| 42      | Viola                   | `@1` String                |
| 43      | Cello                   | `@4` Cello                 |
| 44      | Contrabass              | `@4` Cello                 |
| 45      | Tremolo Strings         | `@11` String 2             |
| 46      | Pizzicato Strings       | `@16` Harp                 |
| 47      | Orchestral Harp         | `@16` Harp                 |
| 48      | Timpani                 | `@4` Cello                 |
| 49      | String Ensemble 1       | `@1` String                |
| 50      | String Ensemble 2       | `@11` String 2             |
| 51      | Synth Strings 1         | `@18` String 3             |
| 52      | Synth Strings 2         | `@18` String 3             |
| 53      | Choir Aahs              | `@0` Flute                 |
| 54      | Voice Oohs              | `@0` Flute                 |
| 55      | Synth Voice             | `@0` Flute                 |
| 56      | Orchestra Hit           | `@15` Orchestra Hit        |
| 57      | Trumpet                 | `@6` Trumpet               |
| 58      | Trombone                | `@6` Trumpet               |
| 59      | Tuba                    | `@6` Trumpet               |
| 60      | Muted Trumpet           | `@6` Trumpet               |
| 61      | French Horn             | `@6` Trumpet               |
| 62      | Brass Section           | `@6` Trumpet               |
| 63      | Synth Brass 1           | `@6` Trumpet               |
| 64      | Synth Brass 2           | `@6` Trumpet               |
| 65      | Soprano Sax             | `@6` Trumpet               |
| 66      | Alto Sax                | `@6` Trumpet               |
| 67      | Tenor Sax               | `@6` Trumpet               |
| 68      | Baritone Sax            | `@6` Trumpet               |
| 69      | Oboe                    | `@0` Flute                 |
| 70      | English Horn            | `@0` Flute                 |
| 71      | Bassoon                 | `@4` Cello                 |
| 72      | Clarinet                | `@0` Flute                 |
| 73      | Piccolo                 | `@0` Flute                 |
| 74      | Flute                   | `@0` Flute                 |
| 75      | Recorder                | `@0` Flute                 |
| 76      | Pan Flute               | `@0` Flute                 |
| 77      | Blown Bottle            | `@0` Flute                 |
| 78      | Shakuhachi              | `@0` Flute                 |
| 79      | Whistle                 | `@0` Flute                 |
| 80      | Ocarina                 | `@0` Flute                 |
| 81      | Lead 1 (square)         | `@0` Flute                 |
| 82      | Lead 2 (sawtooth)       | `@6` Trumpet               |
| 83      | Lead 3 (calliope)       | `@0` Flute                 |
| 84      | Lead 4 (chiff)          | `@0` Flute                 |
| 85      | Lead 5 (charang)        | `@17` Distortion Guitar    |
| 86      | Lead 6 (voice)          | `@0` Flute                 |
| 87      | Lead 7 (fifths)         | `@6` Trumpet               |
| 88      | Lead 8 (bass + lead)    | `@6` Trumpet               |
| 89      | Pad 1 (new age)         | `@13` Electric Piano       |
| 90      | Pad 2 (warm)            | `@1` String                |
| 91      | Pad 3 (polysynth)       | `@1` String                |
| 92      | Pad 4 (choir)           | `@1` String                |
| 93      | Pad 5 (bowed)           | `@1` String                |
| 94      | Pad 6 (metallic)        | `@13` Electric Piano       |
| 95      | Pad 7 (halo)            | `@1` String                |
| 96      | Pad 8 (sweep)           | `@1` String                |
| 97      | FX 1 (rain)             | `@2` Glockenspiel          |
| 98      | FX 2 (soundtrack)       | `@1` String                |
| 99      | FX 3 (crystal)          | `@2` Glockenspiel          |
| 100     | FX 4 (atmosphere)       | `@13` Electric Piano       |
| 101     | FX 5 (brightness)       | `@2` Glockenspiel          |
| 102     | FX 6 (goblins)          | `@1` String                |
| 103     | FX 7 (echoes)           | `@13` Electric Piano       |
| 104     | FX 8 (sci-fi)           | `@1` String                |
| 105     | Sitar                   | `@5` Acoustic Steel Guitar |
| 106     | Banjo                   | `@5` Acoustic Steel Guitar |
| 107     | Shamisen                | `@5` Acoustic Steel Guitar |
| 108     | Koto                    | `@16` Harp                 |
| 109     | Kalimba                 | `@3` Marimba               |
| 110     | Bagpipe                 | `@0` Flute                 |
| 111     | Fiddle                  | `@1` String                |
| 112     | Shanai                  | `@6` Trumpet               |
| 113     | Tinkle Bell             | `@2` Glockenspiel          |
| 114     | Agogo                   | `@25` High Wood Block      |
| 115     | Steel Drums             | `@7` Steel Drums           |
| 116     | Woodblock               | `@24` Wood Block           |
| 117     | Taiko Drum              | `@21` Bass Drum            |
| 118     | Melodic Tom             | `@12` Bongo                |
| 119     | Synth Drum              | `@12` Bongo                |
| 120     | Reverse Cymbal          | `@22` Light Cymbal         |
| 121     | Guitar Fret Noise       | `@5` Acoustic Steel Guitar |
| 122     | Breath Noise            | `@0` Flute                 |
| 123     | Seashore                | `@22` Light Cymbal         |
| 124     | Bird Tweet              | `@0` Flute                 |
| 125     | Telephone Ring          | `@2` Glockenspiel          |
| 126     | Helicopter              | `@22` Light Cymbal         |
| 127     | Applause                | `@22` Light Cymbal         |
| 128     | Gunshot                 | `@27` Loud Snare           |

### Drums-Instruments Mapping

In MIDI, Channel 10 is the drum channel. Each drum lasts until the next one in its part, with a maximum of a half note. You can change the instruments mapping during import.

SMW's drums always play at the same pitch. Toms and other hand drums are played with SMW's bongo (`@12`) at different pitches.

The note names assume that key 60 is C4. Some software calls it C3 or C5 instead, in which case you should go by the key number.

| Key      | Name               | AddmusicK             | Part              |
| -------- | ------------------ | --------------------- | ----------------- |
| 27 (D#1) | High Q             | `@25` High Wood Block | Toms & percussion |
| 28 (E1)  | Slap               | `@28` Soft Snare      | Kick & snare      |
| 31 (G1)  | Sticks             | `@25` High Wood Block | Toms & percussion |
| 32 (G#1) | Square click       | `@25` High Wood Block | Toms & percussion |
| 33 (A1)  | Metronome click    | `@24` Wood Block      | Toms & percussion |
| 34 (A#1) | Metronome bell     | `@22` Light Cymbal    | Hi-hats & cymbals |
| 35 (B1)  | Acoustic bass drum | `@21` Bass Drum       | Kick & snare      |
| 36 (C2)  | Bass drum 1        | `@21` Bass Drum       | Kick & snare      |
| 37 (C#2) | Side stick         | `@28` Soft Snare      | Kick & snare      |
| 38 (D2)  | Acoustic snare     | `@27` Loud Snare      | Kick & snare      |
| 39 (D#2) | Hand clap          | `@28` Soft Snare      | Kick & snare      |
| 40 (E2)  | Electric snare     | `@27` Loud Snare      | Kick & snare      |
| 41 (F2)  | Low floor tom      | `@12` Bongo, `o2 g`   | Toms & percussion |
| 42 (F#2) | Closed hi-hat      | `@23` Maracas         | Hi-hats & cymbals |
| 43 (G2)  | High floor tom     | `@12` Bongo, `o2 a+`  | Toms & percussion |
| 44 (G#2) | Pedal hi-hat       | `@23` Maracas         | Hi-hats & cymbals |
| 45 (A2)  | Low tom            | `@12` Bongo, `o3 c`   | Toms & percussion |
| 46 (A#2) | Open hi-hat        | `@22` Light Cymbal    | Hi-hats & cymbals |
| 47 (B2)  | Low-mid tom        | `@12` Bongo, `o3 d+`  | Toms & percussion |
| 48 (C3)  | Hi-mid tom         | `@12` Bongo, `o3 f`   | Toms & percussion |
| 49 (C#3) | Crash cymbal 1     | `@22` Light Cymbal    | Hi-hats & cymbals |
| 50 (D3)  | High tom           | `@12` Bongo, `o3 g`   | Toms & percussion |
| 51 (D#3) | Ride cymbal 1      | `@22` Light Cymbal    | Hi-hats & cymbals |
| 52 (E3)  | Chinese cymbal     | `@22` Light Cymbal    | Hi-hats & cymbals |
| 53 (F3)  | Ride bell          | `@22` Light Cymbal    | Hi-hats & cymbals |
| 54 (F#3) | Tambourine         | `@23` Maracas         | Toms & percussion |
| 55 (G3)  | Splash cymbal      | `@22` Light Cymbal    | Hi-hats & cymbals |
| 56 (G#3) | Cowbell            | `@25` High Wood Block | Toms & percussion |
| 57 (A3)  | Crash cymbal 2     | `@22` Light Cymbal    | Hi-hats & cymbals |
| 58 (A#3) | Vibraslap          | `@23` Maracas         | Toms & percussion |
| 59 (B3)  | Ride cymbal 2      | `@22` Light Cymbal    | Hi-hats & cymbals |
| 60 (C4)  | High bongo         | `@12` Bongo, `o4 g`   | Toms & percussion |
| 61 (C#4) | Low bongo          | `@12` Bongo, `o4 d`   | Toms & percussion |
| 62 (D4)  | Mute high conga    | `@12` Bongo, `o4 e`   | Toms & percussion |
| 63 (D#4) | Open high conga    | `@12` Bongo, `o4 c`   | Toms & percussion |
| 64 (E4)  | Low conga          | `@12` Bongo, `o3 g`   | Toms & percussion |
| 65 (F4)  | High timbale       | `@12` Bongo, `o4 f`   | Toms & percussion |
| 66 (F#4) | Low timbale        | `@12` Bongo, `o3 a+`  | Toms & percussion |
| 67 (G4)  | High agogo         | `@25` High Wood Block | Toms & percussion |
| 68 (G#4) | Low agogo          | `@24` Wood Block      | Toms & percussion |
| 69 (A4)  | Cabasa             | `@23` Maracas         | Toms & percussion |
| 70 (A#4) | Maracas            | `@23` Maracas         | Toms & percussion |
| 73 (C#5) | Short guiro        | `@23` Maracas         | Toms & percussion |
| 74 (D5)  | Long guiro         | `@23` Maracas         | Toms & percussion |
| 75 (D#5) | Claves             | `@25` High Wood Block | Toms & percussion |
| 76 (E5)  | High wood block    | `@25` High Wood Block | Toms & percussion |
| 77 (F5)  | Low wood block     | `@24` Wood Block      | Toms & percussion |
| 78 (F#5) | Mute cuica         | `@12` Bongo, `o4 a+`  | Toms & percussion |
| 79 (G5)  | Open cuica         | `@12` Bongo, `o4 d+`  | Toms & percussion |
| 80 (G#5) | Mute triangle      | `@22` Light Cymbal    | Hi-hats & cymbals |
| 81 (A5)  | Open triangle      | `@22` Light Cymbal    | Hi-hats & cymbals |
| 82 (A#5) | Shaker             | `@23` Maracas         | Toms & percussion |
| 83 (B5)  | Jingle bell        | `@22` Light Cymbal    | Hi-hats & cymbals |
| 85 (C#6) | Castanets          | `@25` High Wood Block | Toms & percussion |
| 86 (D6)  | Mute surdo         | `@12` Bongo, `o3 d`   | Toms & percussion |
| 87 (D#6) | Open surdo         | `@12` Bongo, `o2 a`   | Toms & percussion |

Keys 29, 30 (scratches), 71, 72 (whistles) and 84 (bell tree) are left out, as are all keys below 27 and above 87.

### Sound banks

| Sound bank           | AddmusicK                                                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instrument           | One or more custom instruments, starting at `@30`. Each one has its own sample and plays a part of the keyboard. The maximum is set by `Samples per instrument` |
| Drum                 | A custom instrument for each drum sound                                                                                                                         |
| Sample               | `.brr`, converted to mono, resampled to fit in ARAM and cut off where no note plays it any longer                                                               |
| Root key and tuning  | The tuning in `#instruments`                                                                                                                                    |
| Envelope             | The closest ADSR in `#instruments`                                                                                                                              |
| Slow release         | The note is held longer, with a `vD,N` fade if necessary                                                                                                        |
| Volume of the sample | Included in `v`                                                                                                                                                 |
| Velocity layers      | Only the layer for velocity 100 is used                                                                                                                         |

The instrument is looked up by its bank (CC0) and program. If the sound bank doesn't have that bank, only the program is used. If it doesn't have the program or drum at all, SMW's instrument is used.

## Tracker modules

### Timing

| Module                              | AddmusicK                                                                        |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| Tick                                | 2 ticks                                                                          |
| Row                                 | 2 ticks x the speed. A row is a 16th note at speed 6, and a 32nd note at speed 3 |
| Tempo                               | `t`, which is `BPM x 0.4096 - 1`, rounded, e.g. 125 BPM becomes `t50`            |
| Point that the module jumps back to | `/` in every channel                                                             |
| Title                               | `#title`. If there is none, the file name is used                                |

Solar Soundtrack plays the module from start to end and writes down what it hears on every tick. This means that the number of commands in the MML can be very different from the number of effects in the module. Music that repeats is written as loops where possible.

### Effects

A `-` means that the tracker format doesn't have the effect.

| Effect                               | MOD         | XM          | S3M           | IT            | AddmusicK                                                          |
| ------------------------------------ | ----------- | ----------- | ------------- | ------------- | ------------------------------------------------------------------ |
| **Pitch**                            |             |             |               |               |                                                                    |
| Arpeggio                             | `0xy`       | `0xy`       | `Jxy`         | `Jxy`         | `$FB` (Arpeggio), with `$F4 $01` (legato)                          |
| Slide up                             | `1xx`       | `1xx`       | `Fxx`         | `Fxx`         | `$DD` (Pitch bend)                                                 |
| Slide down                           | `2xx`       | `2xx`       | `Exx`         | `Exx`         | `$DD` (Pitch bend)                                                 |
| Slide to note                        | `3xx`       | `3xx`       | `Gxx`         | `Gxx`         | `$DD` (Pitch bend)                                                 |
| Fine slide up                        | `E1x`       | `E1x`       | `FFx`         | `FFx`         | `$DD` (Pitch bend)                                                 |
| Fine slide down                      | `E2x`       | `E2x`       | `EFx`         | `EFx`         | `$DD` (Pitch bend)                                                 |
| Extra fine slide up                  | -           | `X1x`       | `FEx`         | `FEx`         | `$DD` (Pitch bend)                                                 |
| Extra fine slide down                | -           | `X2x`       | `EEx`         | `EEx`         | `$DD` (Pitch bend)                                                 |
| Vibrato                              | `4xy`       | `4xy`       | `Hxy`         | `Hxy`         | `$DE` (Vibrato), then `$DF` (Vibrato off) where it stops           |
| Fine vibrato                         | -           | -           | `Uxy`         | `Uxy`         | `$DE` (Vibrato), then `$DF` (Vibrato off) where it stops           |
| Slide to note and volume slide       | `5xy`       | `5xy`       | `Lxy`         | `Lxy`         | `$DD` (Pitch bend) and `vD,N` (Volume fade)                        |
| Vibrato and volume slide             | `6xy`       | `6xy`       | `Kxy`         | `Kxy`         | `$DE` (Vibrato) and `vD,N` (Volume fade)                           |
| Set finetune                         | `E5x`       | `E5x`       | `S2x`         | -             | Rounded to whole semitones, so it usually does nothing             |
| **Volume**                           |             |             |               |               |                                                                    |
| Set volume                           | `Cxx`       | `Cxx`       | Volume column | Volume column | `v` (Volume)                                                       |
| Volume slide                         | `Axy`       | `Axy`       | `Dxy`         | `Dxy`         | `vD,N` (Volume fade)                                               |
| Fine volume slide                    | `EAx` `EBx` | `EAx` `EBx` | `DxF` `DFx`   | `DxF` `DFx`   | `v` (Volume)                                                       |
| Tremolo                              | `7xy`       | `7xy`       | `Rxy`         | `Rxy`         | `$E5` (Tremolo), then `$FD` (Tremolo off) before a note without it |
| Tremor                               | -           | `Txy`       | `Ixy`         | `Ixy`         | `v0` (Volume) and back                                             |
| Set channel volume                   | -           | -           | -             | `Mxx`         | Included in `v` (Volume)                                           |
| Channel volume slide                 | -           | -           | -             | `Nxy`         | Included in `v` (Volume)                                           |
| Set global volume                    | -           | `Gxx`       | `Vxx`         | `Vxx`         | Included in `v` (Volume) of every channel                          |
| Global volume slide                  | -           | `Hxy`       | -             | `Wxy`         | Included in `v` (Volume) of every channel                          |
| **Panning**                          |             |             |               |               |                                                                    |
| Set panning                          | `8xx` `E8x` | `8xx`       | `Xxx` `S8x`   | `Xxx` `S8x`   | `y` (Pan)                                                          |
| Panning slide                        | -           | `Pxy`       | -             | `Pxy`         | One `y` (Pan) for each step                                        |
| Surround                             | -           | -           | -             | `S91`         | `y10` (Pan)                                                        |
| **Notes**                            |             |             |               |               |                                                                    |
| Retrigger                            | `E9x`       | `E9x` `Rxy` | `Qxy`         | `Qxy`         | The note is written again                                          |
| Note cut                             | `ECx`       | `ECx`       | `SCx`         | `SCx`         | The note ends                                                      |
| Note delay                           | `EDx`       | `EDx`       | `SDx`         | `SDx`         | The note starts later                                              |
| Key off                              | -           | `Kxx`       | -             | -             | The note ends or fades out                                         |
| Sample offset                        | `9xx`       | `9xx`       | `Oxx`         | `Oxx`         | Not supported; The sample plays from its start                     |
| **Song**                             |             |             |               |               |                                                                    |
| Set speed                            | `F01`-`F1F` | `F01`-`F1F` | `Axx`         | `Axx`         | Changes the note lengths                                           |
| Set tempo                            | `F20`-`FFF` | `F20`-`FFF` | `T21`-`TFF`   | `T20`-`TFF`   | `t` (Tempo)                                                        |
| Tempo slide                          | -           | -           | -             | `T0x` `T1x`   | One `t` (Tempo) for each step                                      |
| Jump to order                        | `Bxx`       | `Bxx`       | `Bxx`         | `Bxx`         | Notes are written in the order they're played                      |
| Pattern break                        | `Dxx`       | `Dxx`       | `Cxx`         | `Cxx`         | Notes are written in the order they're played                      |
| Pattern loop                         | `E6x`       | `E6x`       | `SBx`         | `SBx`         | Notes are written in the order they're played                      |
| Pattern delay                        | `EEx`       | `EEx`       | `SEx`         | `SEx` `S6x`   | Changes the note lengths                                           |
| **Left out**                         |             |             |               |               |                                                                    |
| Glissando                            | `E3x`       | `E3x`       | `S1x`         | `S1x`         | Not supported                                                      |
| Vibrato and tremolo waveform         | `E4x` `E7x` | `E4x` `E7x` | `S3x` `S4x`   | `S3x` `S4x`   | Not supported                                                      |
| Invert loop                          | `EFx`       | -           | -             | -             | Not supported                                                      |
| Set envelope position                | -           | `Lxx`       | -             | -             | Not supported                                                      |
| Panbrello                            | -           | -           | -             | `Yxy` `S5x`   | Not supported                                                      |
| New Note Action, envelopes on or off | -           | -           | -             | `S7x`         | Not supported                                                      |
| MIDI macros and filters              | -           | -           | -             | `Zxx` `SFx`   | Not supported                                                      |

A few of them need some more explanation:

- Slides: `$DD` slides to a note, so slides are rounded to whole semitones. Very small slides are lost
- Arpeggio: `0xy` becomes `$F4 $01 $FB $03 $02 $00 $0x $0y`. In `.xm` files, `x` and `y` are swapped, because that's how FastTracker II plays them. If the arpeggio stops before the note does, `$FB $01 $02 $00` brings the note back to its own pitch. Arpeggios are ignored for single tick-notes, and for notes with arpeggiated notes landing outside the playable pitch range
- Vibrato: The rate in `$DE` is twice the speed (`x`). The depth depends on the format. Vibrato is ignored if the pitch at any point lands outside the playable pitch range
- Tremolo: AddmusicK's tremolo can only lower the volume, so `v` is increased to compensate. `$E5` can only be used safely _before_ a note, so a note has the same tremolo from start to end

### Volume column

| Effect                     | XM        | IT          | AddmusicK                   |
| -------------------------- | --------- | ----------- | --------------------------- |
| Set volume                 | `10`-`50` | `v00`-`v64` | `v` (Volume)                |
| Volume slide down, up      | `6x` `7x` | `dx` `cx`   | `vD,N` (Volume fade)        |
| Fine volume slide down, up | `8x` `9x` | `bx` `ax`   | `v` (Volume)                |
| Vibrato speed              | `Ax`      | -           | Used by the next vibrato    |
| Vibrato                    | `Bx`      | `hx`        | `$DE` (Vibrato)             |
| Set panning                | `Cx`      | `p00`-`p64` | `y` (Pan)                   |
| Panning slide left, right  | `Dx` `Ex` | -           | One `y` (Pan) for each step |
| Pitch slide down, up       | -         | `ex` `fx`   | `$DD` (Pitch bend)          |
| Slide to note              | `Fx`      | `gx`        | `$DD` (Pitch bend)          |

### Volume and panning

The volume in a module goes up to 64, compared to SMW's 255. AddmusicK squares the volume, so `v` is `255 x √(volume / 64)`. e.g. a volume of 32 becomes `v180`.

Sounds in the center are louder than sounds on the side in SMW. To make up for this, centered notes get a lower `v`. e.g. A volume of 64 is `v255` on the far left and right, but `v226` in the center.

`w` (Global volume) depends on the number of channels, to prevent the song from clipping. It's `w255` for up to 4 channels, and goes down to `w180` for 8 channels.

`y` (Pan) depends on the `Stereo separation` setting. At `100%`, the far left is `y20` and the far right is `y0`. At the default of `50%`, they become `y13` and `y7`.

### Samples and instruments

| Module                               | AddmusicK                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Sample                               | `.brr`, converted to mono and resampled to fit in ARAM                                                                   |
| Loop                                 | Resampled to a multiple of 16 samples, because BRR loops can't have any other length. Anything after the loop is removed |
| Ping-pong loop                       | The loop, followed by the loop in reverse                                                                                |
| Sustain loop (IT)                    | A normal loop, if the sample doesn't have one already                                                                    |
| Sample rate, finetune, relative note | The tuning in `#instruments`. Each channel also gets an `$EE` if that brings it closer to the correct pitch              |
| Volume envelope, fadeout             | `vD,N` (Volume fade)                                                                                                     |
| Panning envelope                     | One `y` (Pan) for each step                                                                                              |
| Pitch envelope (IT)                  | `$DD` (Pitch bend)                                                                                                       |
| Filter envelope (IT)                 | Not supported                                                                                                            |
| Auto vibrato                         | `$DE` (Vibrato). It starts at full depth right away                                                                      |
| New Note Action (IT)                 | Not supported. A new note always ends the previous note in the same channel                                              |
| AdLib instrument (S3M)               | Not supported, along with its notes                                                                                      |

Custom instruments start at `@30`, and use `$FF $E0 $7F` as their ADSR and GAIN. This means that they don't have an envelope of their own. The envelopes of the module are written as volume commands instead.

The octaves in the MML are usually different from the ones in the module. The octave is chosen together with the tuning, to get as close as possible to the correct pitch.
