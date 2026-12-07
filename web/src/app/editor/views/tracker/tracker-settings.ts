/** The tracker's own settings — row length, pattern length and its toggles — kept in storage and checked field by field. */

import { readStored, writeStored } from '../../../util/storage';

const STORAGE_KEY = 'solar-soundtrack.tracker';

/**
 * Ticks per row. Every one divides a quarter note (48), so a beat and a bar are
 * a whole number of rows at any of them.
 */
export const ROW_TICKS = [48, 24, 16, 12, 8, 6, 4, 3, 2, 1] as const;

/** Rows per pattern. */
export const PATTERN_ROWS = [16, 32, 48, 64, 96, 128, 192, 256] as const;

/** The octave the typing keyboard's `Z` plays, as MML writes it. */
export const OCTAVE_MIN = 1;
export const OCTAVE_MAX = 6;

/** How many rows the cursor moves after a note is typed. */
export const STEP_MAX = 16;

export interface TrackerSettings {
  rowTicks: number;
  patternRows: number;
  /** Commands drawn as the text they are written as, rather than as glyphs. */
  commandsAsText: boolean;
  follow: boolean;
  showPatterns: boolean;
  octave: number;
  step: number;
  keySounds: boolean;
}

type Stored = Partial<Record<keyof TrackerSettings, unknown>>;

export function readTrackerSettings(): TrackerSettings {
  const settings: TrackerSettings = {
    // A sixteenth: a tracker module imports at two driver ticks a tracker tick
    // and six of those a row, so its rows line up with these.
    rowTicks: 12,
    patternRows: 64,
    commandsAsText: false,
    follow: true,
    showPatterns: true,
    octave: 4,
    step: 1,
    keySounds: true,
  };

  let stored: Stored | null;
  try {
    const raw = readStored(STORAGE_KEY);
    stored = raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    stored = null;
  }

  if (!stored || typeof stored !== 'object') {
    return settings;
  }

  if (ROW_TICKS.includes(stored.rowTicks as (typeof ROW_TICKS)[number])) {
    settings.rowTicks = stored.rowTicks as number;
  }

  if (PATTERN_ROWS.includes(stored.patternRows as (typeof PATTERN_ROWS)[number])) {
    settings.patternRows = stored.patternRows as number;
  }

  for (const flag of ['commandsAsText', 'follow', 'showPatterns', 'keySounds'] as const) {
    if (typeof stored[flag] === 'boolean') {
      settings[flag] = stored[flag];
    }
  }

  if (isWhole(stored.octave, OCTAVE_MIN, OCTAVE_MAX)) {
    settings.octave = stored.octave;
  }

  if (isWhole(stored.step, 0, STEP_MAX)) {
    settings.step = stored.step;
  }

  return settings;
}

export function writeTrackerSettings(settings: TrackerSettings): void {
  writeStored(STORAGE_KEY, JSON.stringify(settings));
}

function isWhole(value: unknown, low: number, high: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high;
}
