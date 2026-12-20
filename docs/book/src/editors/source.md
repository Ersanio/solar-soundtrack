# MML editor

With the MML editor, you can edit the song as text, with syntax highlighting for easier readability. During playback, the played notes of every channel are highlighted.

The MML editor is enhanced with some quality-of-life text editing features, such as find-and-replace, multiple cursors and the option for word wrapping. It uses CodeMirror 6 under the hood.

## Word wrap

There is a button to toggle word wrap. When word wrap is enabled, the text will wrap to the next line when it reaches the edge of the editor. When disabled, the text will continue on a single line, and you will have to scroll horizontally to see it all.

## Problem underlines

MML that cause problems will be underlined. Hovering over the underlined text will show a problem description as a tooltip. The same problem will be reported in the problems view at the bottom right of the program.

![Problems](../images/mml-editor-problems.png)

## Following playback

When the song is playing, the editor will highlight the notes that are currently being played. This applies for each channel in the song that is being played.

![Playback follow](../images/mml-editor-follow-playback.gif)

## Arriving from other editors

It is possible to arrive into the MML editor from the other editors. For example, when you double-click a note in the piano roll. When this happens, the editor will scroll and highlight the note or command that sent you to the MML editor. This is useful for quickly switching between the editors, without losing track of your position, if you need a more low-level editing approach.

## Find and replace

The find-and-replace feature works like the one in VS Code. `Ctrl+F` opens it. In the `Find` input field, there are three toggles: `Match case`, `Match whole word`, and `Use regular expression`. You can expand the bar to show the `Replace` input field, by pressing the `>` at the left, or by pressing `Ctrl+H`. Pressing `Esc` dismisses the bar.

![Problems](../images/mml-editor-find-and-replace.png)

## Multiple cursors

The editor can have more than one cursor at a time. `Ctrl+D` selects the next copy of the selected text, `Ctrl+Shift+L` selects every copy, and `Alt+click` puts a new cursor wherever you click. Clicking anywhere in the editor, or pressing `Esc` dismisses the extra cursors.

![Problems](../images/mml-editor-multiple-cursors.png)

## Keyboard shortcuts

The keyboard shortcuts also work on a Mac; Pretend `Cmd` is written instead of `Ctrl`.

### Finding and replacing

| Key                                     | Action                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Ctrl+F                                  | Open the find panel                                                                                   |
| Ctrl+H                                  | Open the find and replace panel                                                                       |
| Enter / Shift+Enter (in the find field) | Next / previous match                                                                                 |
| F3 / Shift+F3                           | Next / previous match                                                                                 |
| Alt+Enter (in the find field)           | Select every match                                                                                    |
| Alt+C / Alt+W / Alt+R                   | Match case / match whole word / use regular expression toggles                                        |
| Enter (in the replace field)            | Replace and move to the next match                                                                    |
| Ctrl+Alt+Enter (in the replace field)   | Replace every match                                                                                   |
| Esc                                     | Close the find bar                                                                                    |
| Ctrl+G                                  | Go to a line, supports multiple formats (e.g. `12`, `12:4` for a column, `+5`/`-5` to move by, `50%`) |

### Multiple cursors

| Key                    | Action                                                          |
| ---------------------- | --------------------------------------------------------------- |
| Ctrl+D                 | Select the next copy of the selection                           |
| Ctrl+Shift+L / Ctrl+F2 | Select every copy of the selection or of the word at the cursor |
| Alt+click              | Add a cursor                                                    |
| Shift+Alt+drag         | Select a column                                                 |
| Ctrl+Alt+↑ / ↓         | Add a cursor on the line above / below                          |
| Esc                    | Back to one cursor                                              |

### MML Shortcuts

| Key           | Action                                   |
| ------------- | ---------------------------------------- |
| Ctrl+L        | Wrap the text selection in a loop (`[]`) |
| Ctrl+Shift+\\ | Jump to the matching bracket             |

### Editing text

| Key             | Action                                                                       |
| --------------- | ---------------------------------------------------------------------------- |
| Tab             | Insert spaces at the cursor up to the tab stop (a tab stop is 4 spaces wide) |
| Shift+Tab       | Remove spaces at the cursor up to the tab stop                               |
| Ctrl+] / Ctrl+[ | Insert/remove spaces at the start of the line, up to the tab stop            |
| Ctrl+Enter      | Insert a new line below the current line, then jump to it                    |
| Ctrl+/          | Comment or uncomment the line(s) with `;`                                    |
| Alt+↑ / Alt+↓   | Move the line(s) up or down                                                  |
| Shift+Alt+↑ / ↓ | Copy the line(s) up or down                                                  |
| Ctrl+Shift+K    | Delete the line(s)                                                           |
| Alt+L           | Select the line                                                              |
| Ctrl+Backspace  | Delete the word before the cursor                                            |
| Ctrl+Delete     | Delete the word after the cursor                                             |

### Undo and redo

| Key                   | Action                         |
| --------------------- | ------------------------------ |
| Ctrl+Z                | Undo                           |
| Ctrl+Y / Ctrl+Shift+Z | Redo                           |
| Ctrl+U                | Undo the last selection change |
| Alt+U                 | Redo a selection change        |

### Moving around

| Key             | Action                                                                                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ctrl+← / Ctrl+→ | Move by word                                                                                                                                                                                        |
| Ctrl+Home / End | Move to the start or end of the song                                                                                                                                                                |
| Ctrl+A          | Select everything                                                                                                                                                                                   |
| Esc             | Cancel selection                                                                                                                                                                                    |
| Ctrl+click      | Clicking a custom `@30+` instrument takes you to the `#instruments` block, clicking a sample name in `#samples` or `#instruments` takes you to the samples view with the respective sample in focus |
