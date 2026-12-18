import { BRR_BLOCK_BYTES } from '@amk/spc/brr';

import type { SampleFile } from '../../../state/sample-store';

/**
 * The library's rows, with everything a template draws already resolved.
 *
 * Free functions rather than methods the components call per row: a method runs
 * on *every* change-detection pass, ten times a second while a song plays. Built
 * here, the work happens when the library or the compile result actually changes.
 */

/** A library entry as the template draws it. */
export interface FileRow {
  file: SampleFile;
  used: boolean;
  /** Empty when this row does not draw one. */
  waveform: string;
  /** Where the loop point sits across the waveform, 0..1, or `null` if the sample does not loop. */
  loop: number | null;
  detail: string;
  /** What it takes in ARAM, as the slider counts it: the file less its header. Empty for an unreadable one. */
  size: string;
}

/**
 * Turns the min/max envelope into a single closed SVG path, top edge left to
 * right and bottom edge back again, in a 0..1 by -1..1 viewBox.
 */
export function waveform(file: SampleFile): string {
  const envelope = file.envelope;
  const buckets = envelope.length / 2;
  if (buckets === 0) {
    return '';
  }

  const step = 1 / buckets;
  let top = '';
  let bottom = '';
  for (let bucket = 0; bucket < buckets; bucket++) {
    const x = (bucket * step).toFixed(5);
    top += `${bucket === 0 ? 'M' : 'L'}${x},${(-envelope[bucket * 2 + 1]).toFixed(4)}`;
    bottom = `L${x},${(-envelope[bucket * 2]).toFixed(4)}${bottom}`;
  }

  return `${top}${bottom}Z`;
}

/** The loop point's place on the waveform's 0..1 axis, where the frames are spread evenly. */
function loopAt(file: SampleFile): number | null {
  const bytes = file.blocks * BRR_BLOCK_BYTES;
  return file.loopOffset === null || bytes === 0 ? null : file.loopOffset / bytes;
}

function detailLabel(file: SampleFile): string {
  if (file.error) {
    return file.error;
  }

  const seconds = (file.frames / 32000).toFixed(2);
  const loop =
    file.loopOffset === null
      ? $localize`:@@samples.does-not-loop:samples.does-not-loop`
      : $localize`:@@samples.loop:samples.loop ${file.loopOffset.toLocaleString()}:count:`;
  return $localize`:@@samples.blocks-s:samples.blocks-s ${file.blocks.toLocaleString()}:count: ${seconds}:seconds: ${loop}:loop:`;
}

/**
 * One library entry, `used` being the files the song plays. Its waveform is empty for a file that
 * could not be read.
 */
export function fileRow(file: SampleFile, used: ReadonlySet<string>): FileRow {
  return {
    file,
    used: used.has(file.name),
    waveform: file.error === null ? waveform(file) : '',
    loop: loopAt(file),
    detail: detailLabel(file),
    size: file.error === null ? `${(file.blocks * BRR_BLOCK_BYTES).toLocaleString()} B` : '',
  };
}
