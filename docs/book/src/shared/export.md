# Export

The `Export...` button in the top bar saves your song as a file. A song with errors can't be exported.

![Export](../images/shared-export.png)

## Export .zip

This exports the song as a .zip bundle with the following files:

- The MML as a `.txt` file
- The song as an `.spc` file
- A `samples` folder with the custom samples used by the song

It is useful for quickly exporting the song to insert with AddmusicK.

## Export .wav

The song is saved as an uncompressed `.wav` file. It plays the intro, the main loop twice, and a 10 second fade-out. A non-looping song is played just once.

## Export .spc

The song is saved as a `.spc` file. It plays the intro, the main loop twice, and a 10 second fade-out. The ID666 information comes from the `#spc` block in your MML.

## Export .bin

This exports just the song MML data as a `.bin`.
