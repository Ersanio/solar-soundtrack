/** What an import calls its samples, from the name of the file they come out of. */

/** The file name, as a sample name can start: no `#`, `;` or `"`, which MML reads (`validateName`). `fallback` where that leaves none. */
export function stemOf(fileName: string, fallback = 'Module'): string {
  const stem = fileName
    .replace(/\.[^.]*$/, '')
    .replace(/[#;"]/g, '')
    .trim();
  return stem === '' ? fallback : stem;
}

/** The `.brr` the module `fileName`'s sample slot `index` is written to. */
export function moduleSampleName(fileName: string, index: number): string {
  return `${stemOf(fileName)} ${String(index).padStart(2, '0')}.brr`;
}
