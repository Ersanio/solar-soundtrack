# Feature overview

Solar Soundtrack compiles your MML, builds a playable SPC, plays it back, and has three different editors: A **MML editor**, a **Piano Roll editor**, and a **Tracker editor**. Solar Soundtrack also has various inspectors with detailed information about your song. Solar Soundtrack can also manage your samples. Finally, Solar Soundtrack can import music files of various formats, and export your song in various formats as well.

This page gives a brief overview of the features of Solar Soundtrack. For more detailed information, please refer to the other pages in this documentation.

## AddmusicK configuration

Solar Soundtrack uses the default AddmusicK SPC configuration: Songs `01-09` as globals, sound effects are not excluded, and both `#default` and `#optimized` samples are available for use. Sample trimming (`-u`) can be toggled and is set to optimize by default (`Exclude unused samples` in the Samples view). The "ARAM budget" is calculated based on this.

## Top bar

![Top bar](images/top-bar.png)

The top bar has controls for song playback, a preview of the song's ARAM usage, a preview of the song's waveform during playback, a control for suppressing reported problems, a button for connecting a MIDI keyboard, a button for optimizing the song, and buttons for importing and exporting the song in various formats. There are also buttons, one of which links to this documentation, one of which is for editing Solar Soundtrack's color theme, one with the latest changelog, and one linking to the source code of Solar Soundtrack.

## Editors

You're free to choose which editor to use. All three edit the same MML source and share the same undo history, so you can freely switch between them at any moment.

### MML editor (Source)

![MML editor](images/editor-mml.png)

With the MML editor, you can edit the song as text, with syntax highlighting for easier readability. During playback, the played notes of every channel are highlighted.

### Piano Roll

![Piano Roll](images/editor-piano-roll.png)

With the Piano Roll editor, you can take a more visual approach to editing your song. You can insert notes, drag and resize them, and perform various actions, such as copy/pasting, transposing, splitting, and more.

### Tracker

![Tracker](images/editor-tracker.png)

You can edit the song as patterns of rows. Each row represents a step in the song, where you can enter and edit notes and commands. Whereas the Piano Roll is made up of bars, the Tracker is grid-based instead.

## Views

Solar Soundtrack has various views shared between all three editors. Although many music porters are used to editing MMLs, these views allow one to edit the song in a more visual way. These views are a **must-have** for the Piano Roll and Tracker editors, so it's best to get used to them.

### Command palette

![Command Palette](images/view-command-palette.png)

Above every editor is a command palette, which allows you to quickly insert commands. The buttons are context-aware and will automatically disable, when the command would otherwise cause an error when inserted.

### Note inspector

![Note Inspector](images/view-note-inspector.png)

To the right of editor is the note inspector. When selecting a note in any editor, the note inspector shows all the information about that note, including its length, ties and commands applied to that note.

### Command inspector

![Command Inspector](images/view-command-inspector.png)

To the right of the editor is also the command inspector. When selecting a command in any editor, the command inspector shows an interactive view of that command and. You may edit the parameters from within this view.

### Loop inspector

![Loop Inspector](images/view-loop-inspector.png)

Also to the right of the editor is the loop inspector. When selecting a loop command, or a loop call in any editor, the loop inspector shows an interactive view of the loop. You can edit the loop's repeats, labels, or which loop the loop call is calling.

### Build

![Build](images/view-build.png)

Here you can see the size of each channel in bytes, how many ticks are in each channel, the ARAM budget, and a hex dump of the song.

### Problems

![Problems](images/view-problems.png)

At the bottom-right of the editor is the problems view, which shows a list of all issues with the song. You may also get presented with two options: An auto-fix, or an option to suppress the error code.

### Channel mixer

![Channel mixer](images/view-channel-mixer.png)

At the bottom of the editor is the channel mixer. This channel mixer does not only control which channels are heard during playback, but also affect other aspects of Solar Soundtrack, such as when using the piano roll or the tracker editors.

## Shared Tabs

Besides the three editors, Solar Soundtrack also has three shared tabs: The Song Inspector, the Audio Visualization, and the Samples view.

### Song Inspector

![Song Inspector](images/tool-song-inspector.png)

The song inspector shows various visual information about the song, including the loudness of certain channels, a spectogram of the song (why not), and sample usage statistics.

### Audio Visualization

![Audio Visualization](images/tool-audio-visualization.png)

The audio visualization shows the song's spectrum, stereo field and the waveform of each channel during playback.

### Samples

![Samples](images/tool-samples.png)

This is your samples library. Here you can import samples and see how much ARAM each sample costs. You can also preview and download the samples.
