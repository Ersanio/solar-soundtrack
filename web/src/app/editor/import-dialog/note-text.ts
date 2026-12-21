/** What the Import dialogs say an import could not take over: the notes about a file, and the ones a part's or a sample's own row carries. */

import type { ImportWarning } from '@amk/import/midi';
import type { SpcImportWarning, TraceImportWarning } from '@amk/import/spc';
import type { TrackerImportWarning } from '@amk/import/tracker';

/** What became of something in the file, then why. */
export interface ImportNote {
  text: string;
  detail: string | null;
}

/** A MIDI import's warning about one part, which its row says. */
export type PartWarning = Extract<ImportWarning, { part: string }>;

/** A tracker import's warning about one sample, which its row says. */
export type SampleWarning = Extract<TrackerImportWarning, { sample: number }>;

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

/** As {@link partsNote}, for a module's samples. */
export function samplesNote(count: number): ImportNote[] {
  return count === 0
    ? []
    : [
        {
          text:
            count === 1
              ? $localize`:@@import.notes.samples.one:import.notes.samples.one`
              : $localize`:@@import.notes.samples.other:import.notes.samples.other ${count}:count:`,
          detail: $localize`:@@import.notes.rows.detail:import.notes.rows.detail`,
        },
      ];
}

/** A warning about a tracker module as a whole. */
export function trackerNote(warning: Exclude<TrackerImportWarning, SampleWarning>): ImportNote {
  switch (warning.code) {
    case 'offsets':
      return {
        text:
          warning.count === 1
            ? $localize`:@@import.mod.warn.offsets.one:import.mod.warn.offsets.one`
            : $localize`:@@import.mod.warn.offsets.other:import.mod.warn.offsets.other ${warning.count}:count:`,
        detail: $localize`:@@import.mod.warn.offsets.detail:import.mod.warn.offsets.detail`,
      };
    case 'arpeggio':
      return {
        text:
          warning.count === 1
            ? $localize`:@@import.mod.warn.arpeggio.one:import.mod.warn.arpeggio.one`
            : $localize`:@@import.mod.warn.arpeggio.other:import.mod.warn.arpeggio.other ${warning.count}:count:`,
        detail: $localize`:@@import.mod.warn.arpeggio.detail:import.mod.warn.arpeggio.detail`,
      };
    case 'unsupported':
      return {
        text:
          warning.count === 1
            ? $localize`:@@import.mod.warn.unsupported.one:import.mod.warn.unsupported.one`
            : $localize`:@@import.mod.warn.unsupported.other:import.mod.warn.unsupported.other ${warning.count}:count:`,
        detail: $localize`:@@import.mod.warn.unsupported.detail:import.mod.warn.unsupported.detail`,
      };
    case 'mod-truncated':
      return {
        text: $localize`:@@import.mod.warn.truncated:import.mod.warn.truncated`,
        detail: $localize`:@@import.mod.warn.truncated.detail:import.mod.warn.truncated.detail`,
      };
    case 'too-long':
      return {
        text: $localize`:@@import.mod.warn.too-long:import.mod.warn.too-long`,
        detail: $localize`:@@import.mod.warn.too-long.detail:import.mod.warn.too-long.detail`,
      };
    case 'mod-tempo-clamped':
      return tempoNote(warning);
  }
}

/** What became of a sample's notes, on its row. */
export function sampleNote({ code, count }: SampleWarning): string {
  switch (code) {
    case 'dropped-notes':
      return count === 1
        ? $localize`:@@import.mod.warn.dropped.one:import.mod.warn.dropped.one`
        : $localize`:@@import.mod.warn.dropped.other:import.mod.warn.dropped.other ${count}:count:`;
    case 'mod-folded':
      return count === 1
        ? $localize`:@@import.mod.warn.folded.one:import.mod.warn.folded.one`
        : $localize`:@@import.mod.warn.folded.other:import.mod.warn.folded.other ${count}:count:`;
  }
}

/** A decoded SPC's warning: what could not be written as read, and where it sits in ARAM. */
export function spcNote(warning: SpcImportWarning): ImportNote {
  const address = `$${warning.address.toString(16).toUpperCase().padStart(4, '0')}`;
  const bytes = warning.bytes
    .map((byte) => `$${byte.toString(16).toUpperCase().padStart(2, '0')}`)
    .join(' ');
  const where =
    warning.channel < 0
      ? $localize`:@@import.spc.where.body:import.spc.where.body ${address}:address:`
      : $localize`:@@import.spc.where.channel:import.spc.where.channel ${warning.channel}:channel: ${address}:address:`;
  switch (warning.code) {
    case 'unknown-command':
      return {
        text: $localize`:@@import.spc.warn.unknown-command:import.spc.warn.unknown-command ${bytes}:bytes:`,
        detail: where,
      };
    case 'unwritable-command':
      return {
        text: $localize`:@@import.spc.warn.unwritable-command:import.spc.warn.unwritable-command ${bytes}:bytes:`,
        detail: where,
      };
    case 'unwritable-note':
      return {
        text: $localize`:@@import.spc.warn.unwritable-note:import.spc.warn.unwritable-note`,
        detail: where,
      };
    case 'unwritable-length':
      return {
        text: $localize`:@@import.spc.warn.unwritable-length:import.spc.warn.unwritable-length`,
        detail: where,
      };
    case 'unwritable-q':
      return {
        text: $localize`:@@import.spc.warn.unwritable-q:import.spc.warn.unwritable-q`,
        detail: where,
      };
    case 'unwritable-loop':
      return {
        text: $localize`:@@import.spc.warn.unwritable-loop:import.spc.warn.unwritable-loop`,
        detail: where,
      };
    case 'unwritable-remote':
      return {
        text: $localize`:@@import.spc.warn.unwritable-remote:import.spc.warn.unwritable-remote`,
        detail: where,
      };
    case 'unwritable-instrument':
      return {
        text: $localize`:@@import.spc.warn.unwritable-instrument:import.spc.warn.unwritable-instrument ${bytes}:bytes:`,
        detail: null,
      };
    case 'loop-order':
      return {
        text: $localize`:@@import.spc.warn.loop-order:import.spc.warn.loop-order`,
        detail: where,
      };
    case 'echo-size':
      return {
        text: $localize`:@@import.spc.warn.echo-size:import.spc.warn.echo-size`,
        detail: $localize`:@@import.spc.warn.echo-size.detail:import.spc.warn.echo-size.detail`,
      };
  }
}

/** A rebuilt SPC's warnings of one kind, with how many notes they touch. */
export function traceNote(code: TraceImportWarning['code'], count: number): ImportNote {
  switch (code) {
    case 'folded-note':
      return {
        text:
          count === 1
            ? $localize`:@@import.spc.warn.folded.one:import.spc.warn.folded.one`
            : $localize`:@@import.spc.warn.folded.other:import.spc.warn.folded.other ${count}:count:`,
        detail: $localize`:@@import.spc.warn.folded.detail:import.spc.warn.folded.detail`,
      };
    case 'pitch-modulation':
      return {
        text:
          count === 1
            ? $localize`:@@import.spc.warn.pitch-modulation.one:import.spc.warn.pitch-modulation.one`
            : $localize`:@@import.spc.warn.pitch-modulation.other:import.spc.warn.pitch-modulation.other ${count}:count:`,
        detail: null,
      };
    case 'surround':
      return {
        text:
          count === 1
            ? $localize`:@@import.spc.warn.surround.one:import.spc.warn.surround.one`
            : $localize`:@@import.spc.warn.surround.other:import.spc.warn.surround.other ${count}:count:`,
        detail: null,
      };
    case 'missing-sample':
      return {
        text:
          count === 1
            ? $localize`:@@import.spc.warn.missing-sample.one:import.spc.warn.missing-sample.one`
            : $localize`:@@import.spc.warn.missing-sample.other:import.spc.warn.missing-sample.other ${count}:count:`,
        detail: $localize`:@@import.spc.warn.missing-sample.detail:import.spc.warn.missing-sample.detail`,
      };
  }
}
