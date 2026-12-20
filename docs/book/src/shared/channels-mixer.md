# Channel mixer

At the bottom of the editor is the channel mixer. This channel mixer does not only control which channels are heard during playback, but also affect other aspects of Solar Soundtrack, such as when using the piano roll or the tracker editors.

![Channel mixer](../images/view-channel-mixer.png)

Only the channels which are used by your song are shown. All changes apply immediately, and don't interrupt the song while it's playing.

## Mute

Click the light of a channel to mute or unmute it. You can mute as many channels as you want.

## Solo

Click the `S` of a channel to only hear that channel. Click it again to hear the whole song.

In the piano roll and the tracker, you can also `Ctrl`+click a channel number to solo it.

## Echo only

This button only appears if your song has echo. When enabled, you only hear the echo of the song. Muting channels also affect the echo that is being played, so if you solo a channel with echo only, you'll only hear that channel's echo, for example.

## Reset

Unmutes all channels and turns off `Echo only`.

## What else it affects

Besides what is heard, the channel mixer also affects other parts of Solar Soundtrack:

- Note previews: Notes of a muted channel can't be previewed
- Piano roll: Notes and loops of muted channels are dimmed, and can't be clicked or edited
- Tracker: You can't enter or edit notes in muted channels
- [Song Inspector](../pages/song-inspector.md): Muted channels are ignored during analysis
- [Audio Visualization](../pages/audio-visualization.md): Muted channels are ignored
