# Tracker

You can edit the song as patterns of rows. Each row represents a step in the song, where you can enter and edit notes and commands. Whereas the Piano Roll is made up of bars, the Tracker is grid-based instead.

## Tool bar

![Toolbar](../images/tracker-toolbar.png)

At the very top of the tracker editor is the toolbar. This contains two views: A pattern view, and an instrument view.

### Pattern view

As SMW's SPC engine does not have a concept of patterns and rows, Solar Soundtrack attempts to make its own interpretation through the `Row` and `Pattern` settings. A typical tracker displays the pattern number for a channel, but Solar Soundtrack has a different approach. A channel can show one of the following:

- ` `&nbsp;- Nothing plays in this pattern
- `•` - Something plays in this pattern
- `[ˣ` - A labelless loop is defined in this channel, with `ˣ` being the iteration count being played
- `(n)[ˣ` - A loop with a label `n` is defined in this channel, with `ˣ` being the iteration count being played
- `(n)ˣ` - A loop with a label `n` is recalled, with `ˣ` being the iteration count being played
- `[[ˣ` - A subloop is defined in this channel, with `ˣ` being the iteration count being played
- `*ˣ` - The last loop is being recalled, with `ˣ` being the iteration count being played

### Instruments

Instruments are divided into two: Stock instruments, which are SMW's `@0` to `@29`, and Custom instruments, which are your own defined instruments. The custom instrument names use the sample name of the sample used by that instrument.

Selecting an instrument immediately affects the instrument of the next note you'll place. It's basically a shortcut for the `@` command.

## Settings bar

![Settings](../images/tracker-settings.png)

The settings bar affects the view and interactivity of the tracker.

### Row X

This setting affects which note length a row represents. For example, an `a1` displayed on a `row l4` makes it take up 4 rows in the tracker view. Setting it higher will increase the amount of patterns in your song.

### Pattern X

This setting allows you to customize the row count within a pattern to your needs. Setting it lower will increase the amount of patterns in your song

### Follow playback

When enabled, the tracker will automatically scroll to follow the playhead while the song is playing. When disabled, the tracker will stay still while the song is playing.

### Commands as text

Enabling this replaces the command glyphs displayed, with the AddmusicK command as text/hex value.

### Octave

This sets the octave for placing down notes. See the keyboard shortcuts for placing down notes.

### Step

This sets how many rows the playhead advances after placing down a note.

### Record

Record lets you record notes by playing them on your computer keyboard (see keyboard shortcuts) or an actual MIDI keyboard. If you want to use a MIDI keyboard, make sure you click `Connect MIDI Keyboard` at the top, first.

Pressing the record button opens a window with these settings:

- `Play the song` plays the song during the recording session.
- `Key sounds` plays the notes you press. This is especially useful when your keyboard does not have built-in speakers.
- `Chord` allows you to record chords into selected channels. As the SPC-700 is not capable of playing chords in a single channel (unless you use a chorded sample), a "workaround" is by recording multiple channels at once. Excess keys are dropped (e.g. having two channels selected, when pressing three keys at once, the third key registered is dropped).

Pressing `Arm` applies your configuration and readies the recording session. The starting position of the recording is the current position of the playhead, so move that around if needed. As soon as a note key is pressed on your keyboard, the recording starts. Pressing the record button again, or pressing `esc`/`spacebar` stops recording. The editor then trims the silence at the end of the recording.

The played notes snap to the piano roll according to the **Row** setting. If you do not want any snapping, you may set `Row` to 192.

## Keyboard shortcuts

The keyboard shortcuts also work on a Mac; Pretend `Cmd` is written instead of `Ctrl`.

### Pattern grid

| Key                         | Action                      |
| --------------------------- | --------------------------- |
| Ctrl+click a channel header | Solo or unsolo that channel |

### Moving the cursor

Any of these first brings the cursor to the playing row and turns Follow playback off.

| Key                           | Action                                        |
| ----------------------------- | --------------------------------------------- |
| ↑ / ↓                         | Up or down one row                            |
| Page Up / Page Down           | Up or down one bar                            |
| Ctrl+Page Up / Ctrl+Page Down | The first row of the previous or next pattern |
| Home / End                    | The first or last row of the pattern          |
| ← / →                         | The previous or next channel                  |
| Tab / Shift+Tab               | The next or previous channel, wrapping around |

### Selecting rows

| Key                                            | Action                                          |
| ---------------------------------------------- | ----------------------------------------------- |
| Shift+↑ / ↓ / Page Up / Page Down / Home / End | Extend the selection from the cursor            |
| Shift+click a cell                             | Extend the selection to that row (same channel) |
| Ctrl+A                                         | Select every row of the cursor's channel        |

Any plain move or typed note drops the selection.

### Effect slots

| Key                | Action                                             |
| ------------------ | -------------------------------------------------- |
| Delete / Backspace | Delete the selected command (before anything else) |
| Esc                | Step back one level of your selection              |

### Note slots

The computer keyboard plays as a piano, the octave determined by the `Octave` setting:

| Keys                    | Notes                           |
| ----------------------- | ------------------------------- |
| Z S X D C V G B H N J M | One octave, naturals and sharps |
| , L . ; /               | Carry that octave on upward     |
| Q 2 W 3 E R 5 T 6 Y 7 U | The octave above                |
| I 9 O 0 P [ = ]         | Carry that octave on upward     |

| Key                         | Action                                       |
| --------------------------- | -------------------------------------------- |
| 1                           | Note `OFF`                                   |
| Delete / Backspace          | Clear the row                                |
| Ctrl+↑ / Ctrl+↓             | Transpose the note on this row by a semitone |
| Ctrl+Shift+↑ / Ctrl+Shift+↓ | Transpose the note on this row by an octave  |

### Editing a range

With rows selected:

| Key                         | Action                                                         |
| --------------------------- | -------------------------------------------------------------- |
| Delete / Backspace          | Delete the notes in the range                                  |
| Ctrl+↑ / Ctrl+↓             | Transpose the pitched notes by a semitone (except drums) drums |
| Ctrl+Shift+↑ / Ctrl+Shift+↓ | Transpose the pitched notes by an octave (except drums)        |
| Alt+Q                       | Quantize                                                       |
| Alt+L                       | Legato: stretch each note to where the next one starts         |
| Ctrl+J                      | Glue: join notes that touch into one                           |
| Ctrl+B                      | Copy the range a bar later and select the copy                 |
| Ctrl+L                      | Wrap the range in a loop                                       |

### Copy and paste

| Key    | Action                    |
| ------ | ------------------------- |
| Ctrl+C | Copy the selected rows    |
| Ctrl+X | Cut the selected rows     |
| Ctrl+V | Paste at the cursor's row |

The clipboard is shared with the Piano roll.

### Playback

| Key         | Action                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------ |
| Space       | Play and stop the song. It also stops a note preview that is currently playing             |
| Space / Esc | (While recording) stop the piano roll recording and commit the recording to the piano roll |
