# Import

The `Import...` button in the top bar turns another music file into an AddmusicK `#amk 4` song. The following files are supported:

- MIDI files: `.mid`, `.midi`, `.rmi` and `.kar`
- Tracker modules: `.mod`, `.s3m`, `.xm`, `.it`, and `.umx` files

After picking a file, a window opens where you decide how the song gets imported. You can live preview the imported song in this window as well, while tweaking the import settings.

Using `Import` **replaces the song you have open**. If you did this by accident, undo (`Ctrl+Z`) brings your old song back.

## ATTENTION

I urge you to not blindly submit imported songs to SMWCentral. As comprehensive as the importer may be, the importer is meant to be a _starting point_ for your custom music. Manually review the imported song. Once you are done with that, make sure you [finalize](finalize.md) the song. Finally, do the music moderators a favor and read the **[custom music submission guidelines](https://www.smwcentral.net/?p=guidelines&page=1633955-music)**.

## Choosing the channels

It is recommended that you optimize the source file first before importing it into Solar Soundtrack, keeping the most important SPC limitation in mind: 8 channels can be played at once.

8 channels can be played at once, but some files (especially MIDI with chords) have more than that. Use the `Keep` buttons to choose which channels ends up in your song. Solar Soundtrack already makes a suggestion for you, by trying to spread out the selections over as many unique, non-chord channels as possible.

You may enable `Share channels` to try to fit more channels into one. Parts that don't play at the same time, will take turns on the same channel.

## MIDI files

![MIDI import](../images/shared-import-midi.png)

### Drums

MIDI channel 10 are drums and often multiple drums play at the same time. This too is split across multiple channels. Drums are split into three groups: `Kick & snare`, `Hi-hats & cymbals` and `Toms & percussion`.

### Settings

- `Snap`: The grid that the notes are moved to. A finer grid stays closer to the original timing, but makes the MML longer. Use `1/48 (triplets)` if the song has triplets
- `Loop Repeated Music`: Writes music that repeats as loops, which makes the song data smaller. With a sound bank, this leaves more room for its samples. [Finalize](finalize.md) does the same
- `Echo from reverb`: Adds echo to the channels which have reverb in the MIDI file
- `Share channels`: See [Choosing the channels](#choosing-the-channels)
- `Loop at the markers`: Loops the song where the MIDI file says it should. When disabled, the whole song loops. This only appears if the file has loop markers

### Instruments

By default, the song is played with SMW's own instruments. You can choose another one for each part under `Instrument`. If a part switches between instruments during the song, you can choose for each switched instrument.

### Drum mapper

Click the button in the `Instrument` column of a drum part (`Stock drums`) to open the drum instrument mapper. Here you can map which MIDI instrument plays which SMW drum instrument, and at which pitch. Your changes here are remembered in future sessions. `Reset to stock` brings back the default mapping.

### Sound bank

You can bless your Super Mario World ROM with MIDI soundfonts by using sound banks (`.dls` or `.sf2`). These are imported in your [sample library](../pages/samples.md) and thus take up extra ARAM. You may resample them after importing.

Press `Load Sound Bank...` to load one. Windows comes with a sound bank of its own, and Solar Soundtrack shows you where to find it. It is not bundled with Solar Soundtrack due to copyright reasons. The selected sound bank is saved in your browser, so you only have to do this once.

- `Use Sound Bank`: Turns the sound bank usage on or off
- `Samples per instrument`: The maximum number of samples for each instrument. With more samples, low and high notes sound more natural, but this takes up extra ARAM space
- `Use Optimized SMW Samples`: Uses the smaller versions of SMW's samples, which leaves more room for the sound bank
- `Replace...`: Loads another sound bank
- `Forget`: Removes the sound bank from your browser's memory. Already imported soundbacks remain in your [sample library](../pages/samples.md)

## Tracker modules

![Tracker import](../images/shared-import-tracker.png)

### Samples

Tracker samples are automatically converted to custom instruments with the correct tuning. They will be added to your [sample library](../pages/samples.md) after importing the song. Undoing the import does not remove the samples from the library.

### Settings

- `Song`: Some modules contain more than one song. Here you choose which one to import
- `Stereo separation`: How far the channels are panned to the left and right. `100%` is the same as in the module
- `Loop at the jump`: Loops back to the point that the module jumps back to. When disabled, the whole song loops
- `Use Optimized SMW Samples`: Uses the smaller versions of SMW's samples, which leaves more room for the samples of the module
- `Loop Repeated Music`: Writes music that repeats as loops, which makes the song data smaller and leaves more room for samples. [Finalize](finalize.md) does the same
- `Share channels`: See [Choosing the channels](#choosing-the-channels). Some tracker formats support more than 8 channels

### Resampling

During importing, you can preview the imported samples by playing them. You have the option to play the original and the resampled version to compare them. There are a few options when it comes to resampling:

Every sample the song uses is listed. You can play each of them as it will be imported, and as it is in the module. Under `Resample`, you choose what happens to the sample:

- `Auto`: Solar Soundtrack reduces the quality of all used samples just enough, to make everything fit in ARAM
- `Set by hand`: Manually choose the quality using a slider. The remaining `Auto` samples share what's left of free ARAM
- `Drop`: Drop the sample **along with the notes that use it**
- `Library sample`: Uses a sample from your [sample library](../pages/samples.md) instead. Solar Soundtrack attempts to tune it to much the original sample. You can still shift it by a number of semitones

Solar Soundtrack memorizes the original samples as well, so you can always resample them again to a different quality.

## Limitations

Not everything in these music formats have an equivalent in AddmusicK. The importer mentions what changed or is left out. The [Technical specifications](import-technical.md) has the full list of what becomes what.

The following files can't be imported at all:

- Format 2 MIDI files, and MIDI files without any notes
- Compressed sound banks (`.sf3`)
- `.it` files with instruments from before Impulse Tracker 2.00. Save them again with OpenMPT first
- `.umx` files with recorded audio instead of a module
