# MIDI Keyboard

If you have a MIDI keyboard, you have the option to play notes on it in the [piano roll](../editors/piano-roll.md) and the [tracker](../editors/tracker.md), and record them into your song.

## Connecting

Plug in your keyboard, and press `Connect MIDI Keyboard` in the top bar. Your browser asks whether Solar Soundtrack may use your MIDI devices. After allowing it, that button lights up and reads `Connected to MIDI Keyboard`.

The button can also behave in the following way:

- `MIDI Keyboard not detected`: Solar Soundtrack has permission, but your keyboard isn't plugged in. Just plug it in and it'll automatically detect your keyboard.
- If you refused permissions in your browser, the button will not work again unless you reset or allow the MIDI permission in your browser.
- If the button is greyed out, your browser doesn't support MIDI. Use Chrome, Edge or Firefox for this feature.

Pressing the button again disconnects the MIDI keyboard. Solar Soundtrack remembers your keyboard, so next time you visit, it'll automatically connect without asking for permissions again.

Every keyboard you plug in can be used simultaneously. Only the notes you press are registered. Other buttons and knobs are ignored.

## Playing notes

Your keyboard only does something while the Piano Roll or the Tracker is open.

- Piano roll: You hear the note you press, using the channel you're editing, at the position of the playhead.
- Tracker: The note you press is entered at the cursor, as if you typed it

## Recording

Press the record button in the piano roll or the tracker to record what you play. It is explained in the [piano roll](../editors/piano-roll.md#record) and [tracker](../editors/tracker.md#record) chapters.
