/** The `.brr` each of a sound bank's samples is written to by a song. */

import type { SoundBank } from '@amk/import/bank';
import { stemOf } from '../read-module';

/** `text` without what MML reads in a name or a file system refuses. */
const clean = (text: string): string =>
  [...text]
    .filter((c) => c >= ' ' && !'#;"/\\:*?<>|'.includes(c))
    .join('')
    .trim();

/**
 * A name for every sample of `bank`, by index: the song's file name, then the sample's own, numbered
 * where two would be the same file.
 */
export function bankSampleNames(bank: SoundBank, fileName: string): string[] {
  const taken = new Set<string>();
  const stem = clean(stemOf(fileName, 'MIDI')) || 'MIDI';
  return bank.samples.map((sample, index) => {
    const own = clean(sample.name) || String(index);
    let name = `${stem} ${own}.brr`;
    for (let copy = 2; taken.has(name.toLowerCase()); copy++) {
      name = `${stem} ${own} (${copy}).brr`;
    }

    taken.add(name.toLowerCase());
    return name;
  });
}
