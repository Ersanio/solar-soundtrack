# Samples

This is your samples library. Here you can import samples and see how much ARAM each sample costs. You can also preview, resample and download the samples.

## Add samples...

This allows you to upload your own samples for use in your song. Allowed file types are: `.spc`, `.brr`, `.bnk`, `.wav`, `it`, `.mod`, `s3m`, `umx` and `xm`. A collection of samples are imported as individual samples.

If you're importing samples from `.spc`, `it`, `.mod`, `s3m`, `umx` and `xm` files as a means to converting those tracker songs to AddmusicK, it is highly recommended to use the song import function instead, as the song import automatically creates and tunes custom instruments for you.

Samples are always preserved at their original quality as well, so that they can be resampled later on. This is especially useful for when you finalize your song and more ARAM space frees up for samples to use.

Samples that require conversion to `.brr` will have a dialogue where you can preview the samples and resample them. You can always resample them again later, after importing. The importer ignores the current ARAM budget, so you might have to manually resample again after an import.

`.wav` files with a loop point will automatically set their loop point during import. For samples without any loop point, you get the option to set the loop point to the start of the sample.

![Import samples](../images/samples-import-sample.png)

## Sample View

Each sample has a sample view with various buttons and options. Custom samples are sorted alphabetically by their filename.

![Samples View](../images/samples-view.png)

### Play Sampled/Original

This plays the preview of the sample in question. "Sampled" plays the resample of the original, while "Original" plays the sample at the original imported quality.

### Resample

Samples can be resampled to use up less space, but they will also have lower quality as a result.

The original SMW samples (original or optimized) can also be resampled. In that case, a copy of the original sample is made. Instruments `@0` to `@29` are automatically reassigned to a custom instrument using this new sample, at `@30` or higher in the MML. Keep in mind that the original SMW sample is _not_ removed from the sample library and will still be included in the ARAM budget, if it's locked in the sample library.

## Sample visualization

The sample is visualized as a waveform. Samples with loop points will have their loop point shown as a white vertical line. Playing this sample will continue playing the loop until you press the stop button.

## Exclude unused samples

This allows you to trim stock SMW samples that are not used (the `-u` flag in AddmusicK). Samples that are locked are not trimmed. This affects the available ARAM budget.

## Use Optimized SMW Samples

Enabling this adds `#samples { #optimized }` to your song, making use of the community-made default SMW samples that are smaller in size. Disabling it again changes this to `#samples { #default }`.

## Reset All

This clears all samples that are not marked as `Used` in the samples viewer. You can excempt samples from being cleared, by pinning them.
