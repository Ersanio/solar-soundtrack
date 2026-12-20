# Piano roll

With the Piano Roll editor, you can take a more visual approach to editing your song. You can insert notes, drag and resize them, and perform various actions, such as copy/pasting, transposing, splitting, and more.

The piano roll consists of a settings bar, a channels chip-view, and the piano roll itself.

## Settings bar

![Settings](../images/piano-roll-settings.png)

The settings bar affects the view and interactivity of the piano roll.

### Zoom X/Y

Zoom X and Zoom Y change the horizontal and vertical zoom of the piano roll, respectively. You can also zoom in or out with the mouse wheel (see keyboard shortcuts).

### Follow playback

When enabled, the piano roll will automatically scroll to follow the playhead while the song is playing. When disabled, the piano roll will stay still while the song is playing.

### Scroll the notes

When enabled along with `Follow playback`, the piano roll will smoothly scroll the notes across the screen during playback. It looks visually appealing, perhaps suitable for making video showcases.

### All octaves

When enabled, the piano roll will show all octaves of the keyboard on the left. When disabled, it will only show the octaves used by the song. Disabling it makes more room for the piano roll.

### Grid X/Y

The grid is the set of vertical lines behind the notes. The grid's use is to provide your own time signature to the song. X is the number of beats in a bar, and Y is the note length that counts as one beat. A thicker line marks the start of each bar, and a thin line marks each beat. The scrub bar above the piano roll numbers the bars, starting from 1.

Setting X to 0 turns the grid off.

### Snap

Snap decides where notes land when you draw or move them. The `Bar` and `Beat` options follow the grid, and the other options are fractions of a beat. For example, with the default grid of 4/16, `Beat` will snap notes to every sixteenth note. When set to `Off`, notes can be placed on any tick.

You can also hold `Alt` while drawing or moving a note to ignore the snap temporarily. The snap is also used when using certain keyboard shortcuts that affect the placement of notes (see keyboard shortcuts).

Finally, resizing a note does _not_ use the snap. Instead, the note's length snaps to the nearest note length, such as `4`, `8.` or `16`. Hold `Alt` while resizing to ignore this.

### Edits

Edits decide what happens when you place a note on top of another note on the same channel. Scenarios where this can occur include drawing new notes, moving notes, or resizing notes. This clash has to be resolved somehow, so there are three options:

- `Overwrite` cuts the overlapping part off the notes that were already there. Furthermore, placing a short note in the middle of a long one splits up the long note into two. Overwrite is the default option.
- `Insert` pushes the notes that are in the way, aside. The notes are pushed in the direction you're dragging, or to the right when you draw a new note. If there's no room to push notes, the edit is refused.
- `Strict` refuses the edit, and nothing changes.

While dragging notes, the piano roll previews the result. Parts that will be cut off are marked red. Places where notes will be pushed to, are striped. A note that can't be placed, itself turns red.

The selected setting also applies to pasting notes, recording notes, and the keyboard shortcuts that move notes.

### Record

Record lets you record notes by playing them on your computer keyboard (see keyboard shortcuts) or an actual MIDI keyboard. If you want to use a MIDI keyboard, make sure you click `Connect MIDI Keyboard` at the top, first.

Pressing the record button opens a window with these settings:

- `Play the song` plays the song during the recording session.
- `Key sounds` plays the notes you press. This is especially useful when your keyboard does not have built-in speakers.
- `Chord` allows you to record chords into selected channels. As the SPC-700 is not capable of playing chords in a single channel (unless you use a chorded sample), a "workaround" is by recording multiple channels at once. Excess keys are dropped (e.g. having two channels selected, when pressing three keys at once, the third key registered is dropped).

Pressing `Arm` applies your configuration and readies the recording session. The starting position of the recording is the current position of the playhead, so move that around if needed. As soon as a note key is pressed on your keyboard, the recording starts. Pressing the record button again, or pressing `esc`/`spacebar` stops recording. The editor then trims the silence at the end of the recording.

The played notes snap to the piano roll according to the **snap** setting. If you do not want any snapping, you may turn snap off.

![Record](../images/piano-roll-record.png)

### Channels chip-view

You can directly select which channel you're editing, by clicking the channel number. Channels muted in the channel mixer can still be selected, but no edits can be done in the piano roll for that channel.

![Chips](../images/piano-roll-chip.png)

## The piano roll

The piano roll has quite a bunch of elements that need explaining.

### Selecting a channel

Before editing a channel, you have to select it first. There are three ways to select a channel:

- Use the chip-view at the top left of the Piano Roll
- Using the channel mixer, solo the channel you want to edit
- _Slowly_ double-click a channel's note you want to edit

### Notes lane

![Lanes](../images/piano-roll-lanes.png)

The notes lane is for the notes that play in the song. Each note shows its pitch on the left, such as `C6` or `C+6` (if the zoom allows). Hovering over a note shows a tooltip with more details about it.

Clicking a note selects it, plays it (along with other notes on the same position, affected by the channels mixer), and shows it in the inspector on the right. Double-clicking a note jumps to it in the MML source. Notes of muted channels are dimmed, and can't be clicked or edited.

There are also other ways of selecting notes:

- `ctrl+click` multiple individual notes
- `shift+click` two notes to select a range
- `ctrl+left click drag` to draw a box around notes

Clicking an empty spot draws a new note on the channel you're editing. The new note has the same length as the last note you clicked or edited. You can keep the mouse button held to drag the new note into place before letting go. You can also scroll while dragging to resize the note you're placing. If you hold `Shift` before drawing instead, the end of the note follows your mouse cursor, so you can draw it at the length you want.

You can move notes by clicking and dragging them. Dragging vertically transposes them, and dragging horizontally moves them in time. If several notes are selected, dragging one of them moves all of them.

You can resize notes by placing your mouse cursor on the left or right edge of the note, and dragging them.

Right-clicking a note deletes it. You can also hold the right mouse button and drag your mouse over several notes to delete all of them.

A note can have a command acting upon them, in which case, they are shown at the right inside the note. When a note has more commands than it can show, the commands are truncated to `[...]` instead. A note can also define commands, in which case they show the same command icon, but with a dark backdrop.

If you want to edit a note's defined commands, click the command chip and use the command inspector at the right to edit its parameters. If a note inherits commands instead, the note inspector is shown, and from there, you can select the inherited command.

If you want to add a new command to a note, use the command palette above the piano roll after selecting a note.

Finally, there are keyboard shortcuts for various actions, such as copy pasting, transposing, glueing, and so on. See the keyboard shortcuts chapter.

### Percussion lane

If your song uses instruments `@21` to `@29`, they get lanes of their own at the top of the piano roll. Each drum instrument gets its own lane. Each lane is labelled with the drum's instrument number and the pitch it plays at, such as `@23 o3 a`.

Clicking an empty spot on a drum lane draws a hit of that drum, written as `@23 c` in the MML for example. Dragging a drum note up or down onto another drum lane changes which drum it plays, not the pitch. Drum notes can't be dragged onto the keyboard, and regular notes can't be dragged onto a drum lane.

Note that only the first note after a `@21` to `@29` is the drum itself. The notes after it, play the drum's sample at the pitch they're written at, so they're shown on the main keyboard instead. Channels `#6` and `#7` are an exception: there, every note after a `@21` to `@29` is a drum hit. That's just how AMK works.

Drum samples you load yourself through `#instruments` are shown on the keyboard like any other instrument, as their pitch matters, so the drum lanes really are just for `@21` to `@29`.

Notes played with noise (the `n` command, or a custom instrument that uses noise) are shown on a separate noise lane at the very top. You can't draw new notes on the noise lane; you'll have to use a different editor for that.

### Command lane

![Command Lane](../images/piano-roll-command-lane.png)

The command lane, below the piano roll, shows every command in the song at the exact moment it takes effect. Unlike the command chips on notes, it also shows commands that affect the whole song, such as `t`, `w` and echo, and commands that never reach a note at all. `q`, `h` and `@21` to `@29` are the exception: they're only shown on the notes.

The commands are shown in the order of importance: Commands of the channel you're editing are shown at the top, and the other channels' commands below them. Commands of muted channels are hidden, except for the ones that affect the whole song, which are dimmed instead.

Hovering over a command shows what it is, which channel it's on, and on what tick it runs. Clicking a command opens it in the command inspector, and double-clicking it jumps to it in the MML source. Most commands can be deleted by right-clicking them. You can also drag a command left or right to move it to the start of a different note or rest on its channel. Some commands can't be moved, such as a command inside a loop. For that, you'll have to edit the MML.

Clicking an empty spot in the command lane places a marker there on the channel you're editing, shown as a dashed line. The marker follows the Snap setting. You can then use the command palette to add a new command at that exact spot, even in the middle of a note, in which case the note is split up. Pressing `Esc` or clicking the marker again removes it.

You can increase or decrease the vertical size of the command lane panel by dragging the top edge of the command lane. If there are more commands than that can fit vertically, you can vertically scroll to see the rest.

### Loops

Notes inside a loop or subloop have a gray outline around them. Each repeat of the loop gets its own outline:

- A dashed outline is the loop as it's written in the MML, such as `(1)[c d e]4`.
- A dotted outline is a repeat of that loop, or a loop call such as `(1)2`.

![Loop MML](../images/piano-roll-loop-mml.png)
![Loop](../images/piano-roll-loop.png)

Editing the notes inside a loop, or a repeat of a loop, affects the notes inside the original loop. This way, it is possible to edit every iteration of a loop at once.

To make a new loop, select the notes you want to repeat and press `Ctrl+L`, or use the loop button in the command palette. If the notes are already inside a loop, a subloop (`[[]]`) is made within that loop, instead.

Clicking the outline of a loop or its repeat selects all notes in it, plays that selection, and shows the loop in the loop inspector. After selecting a loop, You can also drag the outline to edit the loop:

- Dragging the **top or bottom edge up or down** transposes the whole loop, including all of its repeats and loop calls.
- Dragging the **top or bottom edge left or right** moves that repeat, along with everything after it on the same channel. If you drag a later repeat to the right, the loop is split in two, with a rest in between. Dragging to the left only works on the first repeat of a loop or loop call, and only if there are rests in front of it. If you drag a loop call all the way back against the same loop, the two are joined into one again.
- Dragging the **right edge** makes the loop longer or shorter, by adding or removing rests at the end of it. It can't be made shorter than the notes inside it.
- Dragging the **left edge** does the same at the start of the loop, but only works on the very first repeat. Making the loop longer this way uses up the rests in front of it.

Dragging left or right follows the Snap setting. Hold `Alt` to ignore it.

There are some things you can't do with loops in the piano roll. Notes outside of a loop can't be moved onto it, and notes inside and outside of a loop can't be moved left or right together. A subloop can't be split in two, and a loop inside another loop can't be moved left or right on its own. For those, you'll have to edit the MML.

Finally, it is also possible that a loop-heavy song stacks in an unreadable way

![Stacked Loops 1](../images/piano-roll-stacked-loops-1.png)

If you solo the channel you want to edit in the channels mixer, other channels will fade into the background, making the loop you're editing more visible:

![Stacked Loops 1](../images/piano-roll-stacked-loops-2.png)

## Keyboard shortcuts

The keyboard shortcuts also work on a Mac; Pretend `Cmd` is written instead of `Ctrl`.

### Playback

| Key         | Action                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------ |
| Space       | Play and stop the song. It also stops a note preview that is currently playing             |
| Space / Esc | (While recording) stop the piano roll recording and commit the recording to the piano roll |

### Zoom

| Key                      | Action                      |
| ------------------------ | --------------------------- |
| Ctrl+wheel               | Zoom in or out horizontally |
| Alt+wheel                | Zoom in or out vertically   |
| Shift+wheel              | Scroll sideways             |
| Middle mouse button+drag | Pan the piano roll          |

### Channel chip-view

| Key               | Action                                            |
| ----------------- | ------------------------------------------------- |
| Ctrl+click a chip | Solo or unsolo that channel in the channels mixer |

### Selecting notes

| Key                     | Action                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| Ctrl+A                  | Select every note on the edited channel                                                                       |
| Ctrl+click a note       | Add or remove from selection                                                                                  |
| Shift+click a note      | Select a range of notes from the last clicked note to the newly clicked note                                  |
| Ctrl+drag on empty grid | Select the notes inside the selection box                                                                     |
| Esc                     | Step back a selection level: First the selected command, then the selected note, finally the selected channel |

### Drawing and editing notes

| Key                                   | Action                                                          |
| ------------------------------------- | --------------------------------------------------------------- |
| Delete / Backspace                    | Delete the selected notes                                       |
| ← / →                                 | Move the selection by one snap step                             |
| ↑ / ↓                                 | Transpose the selection by a semitone                           |
| Shift+↑ / Shift+↓                     | Transpose the selection by an octave                            |
| Alt+Q                                 | Quantize the selection to the snap                              |
| Alt+L                                 | Legato: stretch each selected note to where the next one starts |
| Ctrl+J                                | Glue: join selected notes that touch into one                   |
| Ctrl+B                                | Duplicate the selection one bar later                           |
| Shift+click drag on empty grid        | Draw a note whose end follows the pointer                       |
| Shift+click drag a note               | X/Y lock when moving a note                                     |
| Ctrl+drag a note                      | Copy a note                                                     |
| Alt while drawing, moving or resizing | Ignore snaps to work with tick-accuracy                         |
| Scroll wheel while drawing            | Change the new note's length                                    |
| Alt+scroll wheel while drawing        | Change the new note's length by a tick at a time                |

### Loops

| Key    | Action                               |
| ------ | ------------------------------------ |
| Ctrl+L | Wrap the note(s) selection in a loop |

### Command lane

| Key                | Action                                                  |
| ------------------ | ------------------------------------------------------- |
| Delete / Backspace | Delete the selected command (before any selected notes) |
| Esc                | Remove the command marker                               |

### Copy and paste

| Key    | Action                                        |
| ------ | --------------------------------------------- |
| Ctrl+C | Copy the selected notes                       |
| Ctrl+X | Cut the selected notes                        |
| Ctrl+V | Paste on the selected channel at the playhead |

The clipboard is shared with the Tracker editor.

### Computer keyboard

The computer keyboard plays as a piano:

| Keys                    | Notes                                         |
| ----------------------- | --------------------------------------------- |
| Z S X D C V G B H N J M | One octave from middle C, naturals and sharps |
| , L . ; /               | Carry that octave on upward                   |
| Q 2 W 3 E R 5 T 6 Y 7 U | The octave above                              |
| I 9 O 0 P [ = ]         | Carry that octave on upward                   |
