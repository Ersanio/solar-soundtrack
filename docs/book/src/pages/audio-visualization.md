# Audio Visualization

The audio visualization shows the song's spectrum, stereo field and the waveform of each channel during playback.

![Audio Visualization](../images/tool-audio-visualization.png)

Clicking the small waveform in the top bar also opens this tab.

The [channel mixer](../components/channel-mixer.md) affects what's displayed in this page. The volume slider doesn't affect anything here, so you can turn down the volume and still read the same levels.

## Spectrum

This shows how loud the song is at each frequency, from 31.5 Hz (bass) at the left to 16 kHz (treble) at the right. The horizontal lines are 12 dB apart. The thin line above each bar is the recent peak of that frequency, which slowly falls back down.

## Stereo

This shows how the song is spread between the left and right speakers. It consists of two meters.

### Vectorscope

The square on the left draws the left and right speakers against each other. The shape tells you how the song is panned:

- A vertical line - The sound is mono (center panning)
- A line leaning 45° to the left or right - The sound only plays on that side
- A cloud - The left and right sides play different things, so the song sounds wide
- A shape that's stretched horizontally - The left and right sides are out of phase

### Correlation

The bar on the right puts a number on how similar the left and right sides are:

- `+1` - Both sides are identical (mono)
- `0` - Both sides have nothing in common (wide)
- Below `0` - Both sides are out of phase. The bar turns red

When the sides are out of phase, they (partially) cancel each other out when the song is played on a mono speaker, making parts of the song quieter or even silent. This can happen when you use surround sound in the `y` command, or a negative echo volume on one side.

The horizontal mark holds the lowest value of the last two seconds, so that you don't miss short dips.

## Channels

This shows the waveform of each channel, `#0` to `#7`, in the color of that channel. The waveforms include the channel's volume, so a quiet channel also looks quiet. All eight channels use the same scale, which makes it easy to compare their volumes. A very loud channel is cut off at the edge of its box. This does _not_ mean that the song itself is clipping.
