# Song player

The song player is at the left of the top bar with the big play and stop buttons, you can't miss it. It plays your song through an emulated SPC-700 in your browser. Web technology is amazing.

![Top bar](../images/top-bar.png)

## Play and pause

Plays the song from the position of the playhead, or pauses it. A song with errors can't be played.

## Stop

Stops the song and puts the playhead back to where you started playing from. Press it again to move the playhead to the start of the song.

The stop button also is "universal" for all audio and instantly cuts the audio of anything you're hearing, such as a note preview or a sample preview.

## Loop Song

When enabled, the song keeps on looping until you stop it. When disabled, the song fades out and stops after it has been played once. It's disabled by default.

## Hot Reload

Lets you edit the song while it's playing, without having to start over. See [Hot reload](hot-reload.md).

## Clock

Shows the current position and the length of the song. The calculated length is the song's intro + loop being played once. Click on the clock to switch between time and ticks.

The length is not calculated from a formula, but rather, by silently playing the song in the background to measure any slowdowns in the SPC engine. Therefore, it might be longer than the ID666 `length` shown in the Song Inspector.

## Seek bar

Drag the bar to move to another position in the song.

## Volume

Changes the volume of the song playback _and_ everything else you hear, including note previews. The default is 150%, and it goes up to 500%.

This setting is just for in-browser playback: it doesn't change the song, nor the files you [export](export.md). To change the volume of the song itself, use the `w` command instead.
