/** A sample as the files a porter can take away: its `.brr`, and itself and its original as `.wav`. */

import { encodeWav } from '@amk/spc/render';

/** What {@link sampleWav} is made from, as `SampleStore.pcm` answers it. */
export interface PlayedPcm {
  pcm: Int16Array;
  rate: number;
}

/** A mono `.wav` at the rate the frames play at, to the nearest whole hertz, which is all its header holds. */
export function sampleWav({ pcm, rate }: PlayedPcm): Uint8Array {
  return encodeWav(pcm, Math.round(rate), 1);
}

/** A sample's name without its `.brr`. */
export const sampleStem = (name: string): string => name.replace(/\.brr$/i, '');

/** A sample in every form {@link sampleFolders} writes, its two sounds `null` where it cannot be read. */
export interface SampleForms {
  name: string;
  bytes: Uint8Array;
  sample: PlayedPcm | null;
  original: PlayedPcm | null;
}

/** `samples` as a `.zip`'s entries, a folder to each form. */
export function sampleFolders(
  samples: readonly SampleForms[],
): { name: string; bytes: Uint8Array }[] {
  const wavs = (folder: string, of: 'sample' | 'original') =>
    samples.flatMap((each) => {
      const pcm = each[of];
      return pcm ? [{ name: `${folder}/${sampleStem(each.name)}.wav`, bytes: sampleWav(pcm) }] : [];
    });

  return [
    ...wavs('original wav', 'original'),
    ...samples.map(({ name, bytes }) => ({ name: `samples brr/${name}`, bytes })),
    ...wavs('samples wav', 'sample'),
  ];
}
