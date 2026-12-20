# Song Inspector

The song inspector shows various visual information about the song, including the loudness of certain channels, a spectogram of the song (why not), and sample usage statistics.

![Song Inspector](../images/tool-song-inspector.png)

## Analysis

Solar Soundtrack analyzes the song and this may take up some time. There is a progress bar at the top that shows the progress. The analysis only runs whenever you switch to this tab. A song with errors can't be analyzed, so an analysis will be out of date until you fix the errors.

The [channel mixer](../components/channel-mixer.md) affects the analysis. Muting a channel excludes it from everything except from the build statistics.

## Summary

- `Loudness` - The average loudness of the entire song, in [LUFS](https://en.wikipedia.org/wiki/LUFS). Closer to 0 is louder. If you manage to go over 0, that is really impressive, and is likely caused by a runaway FIR filter
- `Peak` - The loudest point of the song, in [dBFS](https://en.wikipedia.org/wiki/DBFS). `0` is the loudest the SNES can output
- `Clipped samples` - How many times your samples clipped due to a too high volume
- `Most voices` - The maximum number of channels that can be heard simultaneously
- `Echo heard` - The percentage of the song where the echo can be heard

## Build statistics

This shows the sizes of the compiled song. Sizes and addresses are in hexadecimal.

- `Total size` - The size of the compiled song data, excluding samples and echo
- `ARAM range` - The location of the song data in ARAM
- `Header` - The size of the song's pointers and custom instruments
- `Loop block` - The size of all the loops in the song
- `Echo buffer` - How much ARAM is reserved for the echo buffer
- `Length` - The duration of the song (intro + 1x main loop)
- `Intro` - Whether the song has an intro or not (the `/` command)
- `Channel` - Channel size and tick statistics per channel

## Whole song

This is a timeline of the entire song. Every row uses the same timeline, so you can look straight down to see everything that happens at a certain moment. The vertical line is the playhead, and the dashed vertical line is where the intro ends and the main loop starts. You can seek the song by clicking anywhere in the graphs.

### Channels

The volume of each channel throughout the song. Muted channels are hidden.

### Samples

The volume of each sample throughout the song. Only the samples that are heard are shown. If the song uses noise, it has its own row.

### Loudness and stereo

- `Loudness` - The line is the loudness, and the shaded area behind it is the peak. Red marks show where the song is clipping due to a too high volume
- `Correlation` - How similar the left and right sides are. Top indicates mono, imddle indicates wide or silent. Below the middle means that the sides are out of phase, and will (partially) cancel each other out on a mono speaker.

Here's a little correlation demo:

```
#amk 4

#0 t40 @0 v200 o4 l4
y10     c e g e   ; in phase
y10,1,0 c e g e   ; out of phase
```

If you set your OS sound settings to mono, you'll notice that the out of phase notes cannot be heard.

### Echo

- `Buffer` - How much sound is in the echo buffer.
- `Volume · feedback` - The solid line is the echo volume, and the dashed line is the echo feedback. The middle is 0, and below the middle is negative
- `Sends` - Which channels have echo enabled at what point in time

### Spectrogram

This shows which frequencies are heard throughout the song, from 31.5 Hz (bass) at the bottom to 16 kHz (treble) at the top. The brighter the color, the louder that frequency is.

## Sample usage

This table lists every sample that is included in the song.

- `SRCN` - The sample number
- `Sample` - The filename of the sample
- `ARAM` - The size of the sample, in bytes
- `Heard` - How much of the song the sample is heard in
- `Peak` - The volume of the sample at its loudest moment

Samples that take up ARAM but are never heard are highlighted, and the total amount of ARAM they take up is shown below the table. You can save ARAM by removing these samples from your song. Be mindful that some SMW stock samples are also used by sound effects.

Keep in mind that muted channels count as not heard. Unmute all channels before you decide to remove a sample.
