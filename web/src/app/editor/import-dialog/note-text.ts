/** What the Import dialogs say an import could not take over: the notes about a file, and the ones a part's or a sample's own row carries. */

import type { ImportWarning } from '@amk/import/midi';

/** What became of something in the file, then why. */
export interface ImportNote {
  text: string;
  detail: string | null;
}

/** A MIDI import's warning about one part, which its row says. */
export type PartWarning = Extract<ImportWarning, { part: string }>;

function tempoNote({ bpm, tempo }: { bpm: number; tempo: number }): ImportNote {
  return {
    text: $localize`:@@import.warn.tempo-clamped:import.warn.tempo-clamped ${bpm}:bpm: ${tempo}:tempo:`,
    detail: $localize`:@@import.warn.tempo-clamped.detail:import.warn.tempo-clamped.detail`,
  };
}

/** A warning about a MIDI file as a whole. */
export function midiNote(warning: Exclude<ImportWarning, PartWarning>): ImportNote {
  switch (warning.code) {
    case 'truncated': {
      const track = warning.track + 1;
      return {
        text: $localize`:@@import.warn.truncated:import.warn.truncated ${track}:track:`,
        detail: $localize`:@@import.warn.truncated.detail:import.warn.truncated.detail`,
      };
    }

    case 'tempo-clamped':
      return tempoNote(warning);
    case 'unmapped-drums':
      return {
        text:
          warning.count === 1
            ? $localize`:@@import.warn.unmapped-drums.one:import.warn.unmapped-drums.one`
            : $localize`:@@import.warn.unmapped-drums.other:import.warn.unmapped-drums.other ${warning.count}:count:`,
        detail: $localize`:@@import.warn.unmapped-drums.detail:import.warn.unmapped-drums.detail`,
      };
    case 'smpte':
      return {
        text: $localize`:@@import.warn.smpte:import.warn.smpte`,
        detail: $localize`:@@import.warn.smpte.detail:import.warn.smpte.detail`,
      };
  }
}

/** What became of a part's notes, under its name. */
export function partNote(warning: PartWarning): string {
  switch (warning.code) {
    case 'shifted': {
      const octaves = Math.abs(warning.octaves);
      if (warning.octaves > 0) {
        return octaves === 1
          ? $localize`:@@import.warn.shifted-up.one:import.warn.shifted-up.one`
          : $localize`:@@import.warn.shifted-up.other:import.warn.shifted-up.other ${octaves}:octaves:`;
      }

      return octaves === 1
        ? $localize`:@@import.warn.shifted-down.one:import.warn.shifted-down.one`
        : $localize`:@@import.warn.shifted-down.other:import.warn.shifted-down.other ${octaves}:octaves:`;
    }

    case 'folded':
      return warning.count === 1
        ? $localize`:@@import.warn.folded.one:import.warn.folded.one`
        : $localize`:@@import.warn.folded.other:import.warn.folded.other ${warning.count}:count:`;
    case 'merged':
      return warning.count === 1
        ? $localize`:@@import.warn.merged.one:import.warn.merged.one`
        : $localize`:@@import.warn.merged.other:import.warn.merged.other ${warning.count}:count:`;
  }
}

/** Points from the file's notes to the `count` parts whose rows carry their own. */
export function partsNote(count: number): ImportNote[] {
  return count === 0
    ? []
    : [
        {
          text:
            count === 1
              ? $localize`:@@import.notes.parts.one:import.notes.parts.one`
              : $localize`:@@import.notes.parts.other:import.notes.parts.other ${count}:count:`,
          detail: $localize`:@@import.notes.rows.detail:import.notes.rows.detail`,
        },
      ];
}
