/** A `.bnk` sample bank taken apart into `.brr` files, one for each slot that holds a sample. */

import { hex2 } from '@amk/core/hex';
import { type BrrSample, parseSampleBank, validateBrr } from '@amk/spc/brr';

export interface SplitBank {
  files: { name: string; bytes: Uint8Array; slot: number }[];
  /** The file each of the bank's slots went to, `null` for a blank one. */
  slots: (string | null)[];
}

export const isBankName = (name: string): boolean => name.toLowerCase().endsWith('.bnk');

/** `sample` as a `.brr` file: the loop header, then its blocks. */
export function brrFile(sample: BrrSample): Uint8Array {
  const bytes = new Uint8Array(sample.data.length + 2);
  bytes[0] = sample.loopOffset & 0xff;
  bytes[1] = (sample.loopOffset >> 8) & 0xff;
  bytes.set(sample.data, 2);
  return bytes;
}

/** `zelda.bnk`'s slot 5 as `zelda 05.brr`. `free` refuses a name, and the next of `(2)`, `(3)`… is tried. */
export function splitBank(
  bank: string,
  bytes: Uint8Array,
  free: (name: string, bytes: Uint8Array) => boolean = () => true,
): SplitBank {
  const stem = bank.replace(/\.bnk$/i, '');
  const files: SplitBank['files'] = [];
  const slots = parseSampleBank(bytes, () => '').map((sample, slot) => {
    if (sample.data.length === 0) {
      return null;
    }

    let file = brrFile(sample);
    if (validateBrr(file) !== null) {
      // A bank's loop address is read unchecked, and one outside its sample loops into whatever is
      // beside it. No `.brr` can say that, so the sample loops whole.
      file = brrFile({ ...sample, loopOffset: 0 });
    }

    let name = `${stem} ${hex2(slot)}.brr`;
    for (let n = 2; !free(name, file); n++) {
      name = `${stem} ${hex2(slot)} (${n}).brr`;
    }

    files.push({ name, bytes: file, slot });
    return name;
  });

  return { files, slots };
}
