# Finalize

The `Finalize` button in the top bar makes your song smaller, and optionally lets you use the ARAM which this frees up for better sounding samples.

The song has to be free of errors. Songs which use a hot patch, such as `#option amk109hotpatch`, can't be made smaller this way.

## ATTENTION

I urge you to not blindly submit finalized songs to SMWCentral. Always review your MML manually, and make sure you test your song on an accurate emulator. Check the volume levels as well; you wouldn't want your song to drown out the sound effects. Finally, do the music moderators a favor and read the **[custom music submission guidelines](https://www.smwcentral.net/?p=guidelines&page=1633955-music)**.

## Making the song smaller

Solar Soundtrack looks for music that repeats, and writes it as loops:

- Parts that appear more than once become loops with a label, which are then called from everywhere else. This also works between channels
- Parts that are the same, except for their pitch, are called with a transpose (`$FA $02 $xx`)
- Parts that repeat right after each other become subloops (`[[ ]]`)
- Long rests become subloops as well

The song sounds exactly the same as before. Solar Soundtrack compares every note and command with the original song to make sure of that.

You'll see how many bytes are saved, and how many loops and calls were made. If nothing can be saved, it'll let you know.

### Your loops

This is what happens to the loops which are already in your song:

- `Keep` - Your loops stay the way they are, and only the music outside of them is looped
- `Redo` - Your loops are written out first, and then the whole song is looped again. This may result in a smaller song, but you'll lose your own labels and the way you divided the song

Keep in mind that editing a song with many loops is more difficult, because changing a loop changes every place that calls it.

## Improving the samples

If your song uses samples of your own, they're listed below. With the slider next to each sample, you choose how much it's resampled. Solar Soundtrack always uses the original sample for this, so raising the quality of a sample you resampled before really does bring the quality back.

`Fill free ARAM` does this for you. It starts with the samples that lost the most quality, and continues until ARAM is full. It never lowers the quality of a sample.

The bar at the bottom shows how much of the available ARAM your samples use.

## Apply

Nothing changes in your song until you press `Apply`. Everything is changed at once, so a single undo (`Ctrl+Z`) brings the previous version back. You can also use it for just the samples, even if there's nothing left to loop.
