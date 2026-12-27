/** The hex dump's rows: the song's bytes cut into runs, and recut where a note being played is marked. */

import { hex2, hex4 } from '../../util/format';

const COLUMNS = 16;

/** Bytes drawn alike, the spaces between them included. */
export interface DumpRun {
  text: string;
  /** Empty for a byte in no region and under no mark. */
  class: string;
  title: string | null;
}

export interface DumpRow {
  address: string;
  /** Where the row starts in the song data. */
  offset: number;
  runs: readonly DumpRun[];
}

/** A stretch of the data and the look of its bytes, `end` exclusive. */
export interface DumpRegion {
  start: number;
  end: number;
  class: string;
}

/** Bytes to draw over their region's look, `end` exclusive. */
export interface DumpMark extends DumpRegion {
  title: string;
}

/** The song data as rows, each byte in the look of its region, and bare where it is in none. */
export function dumpRows(
  data: Uint8Array,
  base: number,
  regions: readonly DumpRegion[],
  maxRows: number,
): DumpRow[] {
  const total = Math.min(Math.ceil(data.length / COLUMNS), maxRows);
  return Array.from({ length: total }, (_, row) => {
    const offset = row * COLUMNS;
    return {
      address: hex4(base + offset),
      offset,
      runs: cutRow(data, offset, onRow(regions, offset), []),
    };
  });
}

/**
 * The same rows with `marks` drawn on them.
 *
 * A row no mark touches is returned as the object it was, so a playhead moving
 * ten times a second changes the few rows it is on and no others.
 */
export function markRows(
  rows: readonly DumpRow[],
  data: Uint8Array,
  regions: readonly DumpRegion[],
  marks: readonly DumpMark[],
): readonly DumpRow[] {
  if (marks.length === 0) {
    return rows;
  }

  return rows.map((row) => {
    const here = onRow(marks, row.offset);
    return here.length === 0
      ? row
      : { ...row, runs: cutRow(data, row.offset, onRow(regions, row.offset), here) };
  });
}

function onRow<T extends DumpRegion>(stretches: readonly T[], offset: number): T[] {
  return stretches.filter(({ start, end }) => start < offset + COLUMNS && end > offset);
}

/**
 * One row's runs. A space is a mark's only between two of its bytes, so a mark
 * ends at its last digit.
 */
function cutRow(
  data: Uint8Array,
  offset: number,
  regions: readonly DumpRegion[],
  marks: readonly DumpMark[],
): DumpRun[] {
  const runs: DumpRun[] = [];
  const push = (text: string, look: string, title: string | null): void => {
    const last = runs.at(-1);
    if (last?.class === look && last.title === title) {
      last.text += text;
    } else {
      runs.push({ text, class: look, title });
    }
  };

  const end = Math.min(offset + COLUMNS, data.length);
  let lastMark: DumpMark | undefined;
  for (let index = offset; index < end; index++) {
    const holds = (stretch: DumpRegion): boolean => index >= stretch.start && index < stretch.end;
    const region = regions.find(holds);
    const mark = marks.find(holds);
    if (index > offset) {
      const between = mark === lastMark ? mark : undefined;
      push(' ', (between ?? region)?.class ?? '', between?.title ?? null);
    }

    push(hex2(data[index]), (mark ?? region)?.class ?? '', mark?.title ?? null);
    lastMark = mark;
  }

  return runs;
}
