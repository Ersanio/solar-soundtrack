/** What the Import dialogs say: why a file could not be read, what the writer changed to fit it, and what each part is called. */

import type { BankErrorCode } from '@amk/import/bank';
import { type DrumFamily, type GmFamily, familyOf } from '@amk/import/midi/gm';
import type { ImportWarning, Part, PartSound, SmfErrorCode } from '@amk/import/midi';
import type { ModErrorCode } from '@amk/import/mod';
import type { S3mErrorCode } from '@amk/import/s3m';
import type { XmErrorCode } from '@amk/import/xm';
import type { TrackerImportWarning } from '@amk/import/tracker';
import type { UmxErrorCode } from '@amk/import/umx';
import type { WavErrorCode } from '@amk/import/wav';
import type { ItErrorCode } from '@amk/import/it';
import type {
  AmkSongProblem,
  SpcErrorCode,
  SpcImportWarning,
  TraceImportWarning,
} from '@amk/import/spc';
import type { TraceDifference } from '@amk/core/dsp-trace';

export const REFUSALS: Readonly<Record<SmfErrorCode, string>> = {
  'not-midi': $localize`:@@import.refuse.not-midi:import.refuse.not-midi`,
  'bad-header': $localize`:@@import.refuse.bad-header:import.refuse.bad-header`,
  'format-2': $localize`:@@import.refuse.format-2:import.refuse.format-2`,
  'no-tracks': $localize`:@@import.refuse.no-tracks:import.refuse.no-tracks`,
  'no-notes': $localize`:@@import.refuse.no-notes:import.refuse.no-notes`,
};

export const BANK_REFUSALS: Readonly<Record<BankErrorCode, string>> = {
  'not-bank': $localize`:@@import.refuse.bank.not-bank:import.refuse.bank.not-bank`,
  compressed: $localize`:@@import.refuse.bank.compressed:import.refuse.bank.compressed`,
  empty: $localize`:@@import.refuse.bank.empty:import.refuse.bank.empty`,
};

const KIT: Readonly<Record<DrumFamily, string>> = {
  'kick-snare': $localize`:@@import.kit.kick-snare:import.kit.kick-snare`,
  cymbals: $localize`:@@import.kit.cymbals:import.kit.cymbals`,
  percussion: $localize`:@@import.kit.percussion:import.kit.percussion`,
};

const FAMILY: Readonly<Record<GmFamily, string>> = {
  piano: $localize`:@@import.family.piano:import.family.piano`,
  'chromatic-percussion': $localize`:@@import.family.chromatic-percussion:import.family.chromatic-percussion`,
  organ: $localize`:@@import.family.organ:import.family.organ`,
  guitar: $localize`:@@import.family.guitar:import.family.guitar`,
  bass: $localize`:@@import.family.bass:import.family.bass`,
  strings: $localize`:@@import.family.strings:import.family.strings`,
  ensemble: $localize`:@@import.family.ensemble:import.family.ensemble`,
  brass: $localize`:@@import.family.brass:import.family.brass`,
  reed: $localize`:@@import.family.reed:import.family.reed`,
  pipe: $localize`:@@import.family.pipe:import.family.pipe`,
  'synth-lead': $localize`:@@import.family.synth-lead:import.family.synth-lead`,
  'synth-pad': $localize`:@@import.family.synth-pad:import.family.synth-pad`,
  'synth-effects': $localize`:@@import.family.synth-effects:import.family.synth-effects`,
  ethnic: $localize`:@@import.family.ethnic:import.family.ethnic`,
  percussive: $localize`:@@import.family.percussive:import.family.percussive`,
  'sound-effects': $localize`:@@import.family.sound-effects:import.family.sound-effects`,
};

/** The GM name of each drum key a stock drum stands in for. */
export const DRUM_NAMES: Readonly<Record<number, string>> = {
  27: $localize`:@@import.drum.high-q:import.drum.high-q`,
  28: $localize`:@@import.drum.slap:import.drum.slap`,
  31: $localize`:@@import.drum.sticks:import.drum.sticks`,
  32: $localize`:@@import.drum.square-click:import.drum.square-click`,
  33: $localize`:@@import.drum.metronome-click:import.drum.metronome-click`,
  34: $localize`:@@import.drum.metronome-bell:import.drum.metronome-bell`,
  35: $localize`:@@import.drum.acoustic-bass-drum:import.drum.acoustic-bass-drum`,
  36: $localize`:@@import.drum.bass-drum-1:import.drum.bass-drum-1`,
  37: $localize`:@@import.drum.side-stick:import.drum.side-stick`,
  38: $localize`:@@import.drum.acoustic-snare:import.drum.acoustic-snare`,
  39: $localize`:@@import.drum.hand-clap:import.drum.hand-clap`,
  40: $localize`:@@import.drum.electric-snare:import.drum.electric-snare`,
  41: $localize`:@@import.drum.low-floor-tom:import.drum.low-floor-tom`,
  42: $localize`:@@import.drum.closed-hi-hat:import.drum.closed-hi-hat`,
  43: $localize`:@@import.drum.high-floor-tom:import.drum.high-floor-tom`,
  44: $localize`:@@import.drum.pedal-hi-hat:import.drum.pedal-hi-hat`,
  45: $localize`:@@import.drum.low-tom:import.drum.low-tom`,
  46: $localize`:@@import.drum.open-hi-hat:import.drum.open-hi-hat`,
  47: $localize`:@@import.drum.low-mid-tom:import.drum.low-mid-tom`,
  48: $localize`:@@import.drum.hi-mid-tom:import.drum.hi-mid-tom`,
  49: $localize`:@@import.drum.crash-cymbal-1:import.drum.crash-cymbal-1`,
  50: $localize`:@@import.drum.high-tom:import.drum.high-tom`,
  51: $localize`:@@import.drum.ride-cymbal-1:import.drum.ride-cymbal-1`,
  52: $localize`:@@import.drum.chinese-cymbal:import.drum.chinese-cymbal`,
  53: $localize`:@@import.drum.ride-bell:import.drum.ride-bell`,
  54: $localize`:@@import.drum.tambourine:import.drum.tambourine`,
  55: $localize`:@@import.drum.splash-cymbal:import.drum.splash-cymbal`,
  56: $localize`:@@import.drum.cowbell:import.drum.cowbell`,
  57: $localize`:@@import.drum.crash-cymbal-2:import.drum.crash-cymbal-2`,
  58: $localize`:@@import.drum.vibraslap:import.drum.vibraslap`,
  59: $localize`:@@import.drum.ride-cymbal-2:import.drum.ride-cymbal-2`,
  60: $localize`:@@import.drum.high-bongo:import.drum.high-bongo`,
  61: $localize`:@@import.drum.low-bongo:import.drum.low-bongo`,
  62: $localize`:@@import.drum.mute-high-conga:import.drum.mute-high-conga`,
  63: $localize`:@@import.drum.open-high-conga:import.drum.open-high-conga`,
  64: $localize`:@@import.drum.low-conga:import.drum.low-conga`,
  65: $localize`:@@import.drum.high-timbale:import.drum.high-timbale`,
  66: $localize`:@@import.drum.low-timbale:import.drum.low-timbale`,
  67: $localize`:@@import.drum.high-agogo:import.drum.high-agogo`,
  68: $localize`:@@import.drum.low-agogo:import.drum.low-agogo`,
  69: $localize`:@@import.drum.cabasa:import.drum.cabasa`,
  70: $localize`:@@import.drum.maracas:import.drum.maracas`,
  73: $localize`:@@import.drum.short-guiro:import.drum.short-guiro`,
  74: $localize`:@@import.drum.long-guiro:import.drum.long-guiro`,
  75: $localize`:@@import.drum.claves:import.drum.claves`,
  76: $localize`:@@import.drum.high-wood-block:import.drum.high-wood-block`,
  77: $localize`:@@import.drum.low-wood-block:import.drum.low-wood-block`,
  78: $localize`:@@import.drum.mute-cuica:import.drum.mute-cuica`,
  79: $localize`:@@import.drum.open-cuica:import.drum.open-cuica`,
  80: $localize`:@@import.drum.mute-triangle:import.drum.mute-triangle`,
  81: $localize`:@@import.drum.open-triangle:import.drum.open-triangle`,
  82: $localize`:@@import.drum.shaker:import.drum.shaker`,
  83: $localize`:@@import.drum.jingle-bell:import.drum.jingle-bell`,
  85: $localize`:@@import.drum.castanets:import.drum.castanets`,
  86: $localize`:@@import.drum.mute-surdo:import.drum.mute-surdo`,
  87: $localize`:@@import.drum.open-surdo:import.drum.open-surdo`,
};

/** The family a part's program belongs to, or the kit piece it plays. */
export function kindOf(part: Part, family: GmFamily): string {
  return part.family ? KIT[part.family] : FAMILY[family];
}

/** One of the sounds a part switches between, with its bank where the part plays that program from another too. */
export function soundLabel(sound: PartSound, sounds: readonly PartSound[]): string {
  const program = sound.program + 1;
  const family = FAMILY[familyOf(sound.program)];
  return sounds.some((other) => other !== sound && other.program === sound.program)
    ? $localize`:@@import.part.program.bank:import.part.program.bank ${program}:program: ${sound.bank}:bank: ${family}:family:`
    : $localize`:@@import.part.program:import.part.program ${program}:program: ${family}:family:`;
}

/** Where the part came from: its channel, and which of the channel's voices it is. */
export function sourceOf(part: Part): string {
  const channel = part.channel + 1;
  const voice = part.voice + 1;
  return part.voices > 1
    ? $localize`:@@import.part.voice:import.part.voice ${channel}:channel: ${voice}:voice: ${part.voices}:voices:`
    : $localize`:@@import.part.channel:import.part.channel ${channel}:channel:`;
}

/** A warning in words, naming the part it is about by `label`. */
export function warningText(warning: ImportWarning, label: (id: string) => string): string {
  switch (warning.code) {
    case 'truncated': {
      const track = warning.track + 1;
      return $localize`:@@import.warn.truncated:import.warn.truncated ${track}:track:`;
    }

    case 'tempo-clamped':
      return $localize`:@@import.warn.tempo-clamped:import.warn.tempo-clamped ${warning.bpm}:bpm: ${warning.tempo}:tempo:`;
    case 'shifted': {
      const part = label(warning.part);
      const octaves = Math.abs(warning.octaves);
      if (warning.octaves > 0) {
        return octaves === 1
          ? $localize`:@@import.warn.shifted-up.one:import.warn.shifted-up.one ${part}:part:`
          : $localize`:@@import.warn.shifted-up.other:import.warn.shifted-up.other ${part}:part: ${octaves}:octaves:`;
      }

      return octaves === 1
        ? $localize`:@@import.warn.shifted-down.one:import.warn.shifted-down.one ${part}:part:`
        : $localize`:@@import.warn.shifted-down.other:import.warn.shifted-down.other ${part}:part: ${octaves}:octaves:`;
    }

    case 'folded': {
      const part = label(warning.part);
      return warning.count === 1
        ? $localize`:@@import.warn.folded.one:import.warn.folded.one ${part}:part:`
        : $localize`:@@import.warn.folded.other:import.warn.folded.other ${warning.count}:count: ${part}:part:`;
    }

    case 'merged': {
      const part = label(warning.part);
      return warning.count === 1
        ? $localize`:@@import.warn.merged.one:import.warn.merged.one ${part}:part:`
        : $localize`:@@import.warn.merged.other:import.warn.merged.other ${warning.count}:count: ${part}:part:`;
    }

    case 'unmapped-drums':
      return warning.count === 1
        ? $localize`:@@import.warn.unmapped-drums.one:import.warn.unmapped-drums.one`
        : $localize`:@@import.warn.unmapped-drums.other:import.warn.unmapped-drums.other ${warning.count}:count:`;
    case 'smpte':
      return $localize`:@@import.warn.smpte:import.warn.smpte`;
  }
}

export const MOD_REFUSALS: Readonly<Record<ModErrorCode, string>> = {
  'not-mod': $localize`:@@import.refuse.not-mod:import.refuse.not-mod`,
};

export const WAV_REFUSALS: Readonly<Record<WavErrorCode, string>> = {
  'not-wav': $localize`:@@import.refuse.wav.damaged:import.refuse.wav.damaged`,
  compressed: $localize`:@@import.refuse.wav.compressed:import.refuse.wav.compressed`,
  empty: $localize`:@@import.refuse.wav.empty:import.refuse.wav.empty`,
};

export const UMX_REFUSALS: Readonly<Record<UmxErrorCode, string>> = {
  'not-umx': $localize`:@@import.refuse.umx.damaged:import.refuse.umx.damaged`,
  'no-music': $localize`:@@import.refuse.umx.no-music:import.refuse.umx.no-music`,
  audio: $localize`:@@import.refuse.umx.audio:import.refuse.umx.audio`,
};

export const S3M_REFUSALS: Readonly<Record<S3mErrorCode, string>> = {
  'not-s3m': $localize`:@@import.refuse.not-s3m:import.refuse.not-s3m`,
};

export const XM_REFUSALS: Readonly<Record<XmErrorCode, string>> = {
  'not-xm': $localize`:@@import.refuse.not-xm:import.refuse.not-xm`,
};

export const IT_REFUSALS: Readonly<Record<ItErrorCode, string>> = {
  'not-it': $localize`:@@import.refuse.not-it:import.refuse.not-it`,
  'old-instruments': $localize`:@@import.refuse.it-old-instruments:import.refuse.it-old-instruments`,
};

/** A MOD import's warning in words, naming the sample it is about by `label`. */
export function modWarningText(
  warning: TrackerImportWarning,
  label: (index: number) => string,
): string {
  switch (warning.code) {
    case 'offsets':
      return warning.count === 1
        ? $localize`:@@import.mod.warn.offsets.one:import.mod.warn.offsets.one`
        : $localize`:@@import.mod.warn.offsets.other:import.mod.warn.offsets.other ${warning.count}:count:`;
    case 'arpeggio':
      return warning.count === 1
        ? $localize`:@@import.mod.warn.arpeggio.one:import.mod.warn.arpeggio.one`
        : $localize`:@@import.mod.warn.arpeggio.other:import.mod.warn.arpeggio.other ${warning.count}:count:`;
    case 'unsupported':
      return warning.count === 1
        ? $localize`:@@import.mod.warn.unsupported.one:import.mod.warn.unsupported.one`
        : $localize`:@@import.mod.warn.unsupported.other:import.mod.warn.unsupported.other ${warning.count}:count:`;
    case 'mod-truncated':
      return $localize`:@@import.mod.warn.truncated:import.mod.warn.truncated`;
    case 'too-long':
      return $localize`:@@import.mod.warn.too-long:import.mod.warn.too-long`;
    case 'dropped-notes': {
      const sample = label(warning.sample);
      return warning.count === 1
        ? $localize`:@@import.mod.warn.dropped.one:import.mod.warn.dropped.one ${sample}:sample:`
        : $localize`:@@import.mod.warn.dropped.other:import.mod.warn.dropped.other ${warning.count}:count: ${sample}:sample:`;
    }

    case 'mod-folded': {
      const sample = label(warning.sample);
      return warning.count === 1
        ? $localize`:@@import.mod.warn.folded.one:import.mod.warn.folded.one ${sample}:sample:`
        : $localize`:@@import.mod.warn.folded.other:import.mod.warn.folded.other ${warning.count}:count: ${sample}:sample:`;
    }

    case 'mod-tempo-clamped':
      return $localize`:@@import.warn.tempo-clamped:import.warn.tempo-clamped ${warning.bpm}:bpm: ${warning.tempo}:tempo:`;
  }
}

export const SPC_REFUSALS: Readonly<Record<SpcErrorCode, string>> = {
  'not-spc': $localize`:@@import.refuse.not-spc:import.refuse.not-spc`,
  truncated: $localize`:@@import.refuse.spc-truncated:import.refuse.spc-truncated`,
  'not-running': $localize`:@@import.refuse.spc-not-running:import.refuse.spc-not-running`,
};

/** Why an SPC on an AddmusicK driver gave no song to decode, which sends it to the catch-all. */
export const SPC_SONG_PROBLEMS: Readonly<Record<AmkSongProblem, string>> = {
  'no-song': $localize`:@@import.spc.problem.no-song:import.spc.problem.no-song`,
  'phrase-list': $localize`:@@import.spc.problem.phrase-list:import.spc.problem.phrase-list`,
  'instrument-table': $localize`:@@import.spc.problem.instrument-table:import.spc.problem.instrument-table`,
  'channel-layout': $localize`:@@import.spc.problem.channel-layout:import.spc.problem.channel-layout`,
  'no-prefix': $localize`:@@import.spc.problem.no-prefix:import.spc.problem.no-prefix`,
  'track-overrun': $localize`:@@import.spc.problem.track-overrun:import.spc.problem.track-overrun`,
};

/** Decibels the two sides may be off unlike by and be told as one. */
const SIDES_ALIKE = 1;

function timeText({ milliseconds, ticks }: TraceDifference): string {
  const by = Math.abs(milliseconds);
  const count = Math.abs(ticks);
  if (milliseconds < 0) {
    return count === 1
      ? $localize`:@@import.spc.difference.early.one:import.spc.difference.early.one ${by}:milliseconds:`
      : $localize`:@@import.spc.difference.early.other:import.spc.difference.early.other ${by}:milliseconds: ${count}:ticks:`;
  }

  return count === 1
    ? $localize`:@@import.spc.difference.late.one:import.spc.difference.late.one ${by}:milliseconds:`
    : $localize`:@@import.spc.difference.late.other:import.spc.difference.late.other ${by}:milliseconds: ${count}:ticks:`;
}

function volumeText({ left, right, volumeOf }: TraceDifference): string {
  if (volumeOf === 'moves') {
    return $localize`:@@import.spc.difference.volume-moves:import.spc.difference.volume-moves`;
  }

  const off = Math.abs(left) > Math.abs(right) ? left : right;
  const by = Math.abs(off);
  if (volumeOf === 'envelope') {
    return off < 0
      ? $localize`:@@import.spc.difference.envelope-quiet:import.spc.difference.envelope-quiet ${by}:decibels:`
      : $localize`:@@import.spc.difference.envelope-loud:import.spc.difference.envelope-loud ${by}:decibels:`;
  }

  if (Math.abs(left - right) > SIDES_ALIKE) {
    const signed = (side: number): string => `${side > 0 ? '+' : ''}${side}`;
    return $localize`:@@import.spc.difference.sides:import.spc.difference.sides ${signed(left)}:left: ${signed(right)}:right:`;
  }

  return off < 0
    ? $localize`:@@import.spc.difference.quiet:import.spc.difference.quiet ${by}:decibels:`
    : $localize`:@@import.spc.difference.loud:import.spc.difference.loud ${by}:decibels:`;
}

function echoText({ echoOf, echoLevel }: TraceDifference): string {
  const by = Math.abs(echoLevel);
  switch (echoOf) {
    case 'dry':
      return $localize`:@@import.spc.difference.echo-dry:import.spc.difference.echo-dry`;
    case 'wet':
      return $localize`:@@import.spc.difference.echo-wet:import.spc.difference.echo-wet`;
    case 'level':
      return echoLevel < 0
        ? $localize`:@@import.spc.difference.echo-quiet:import.spc.difference.echo-quiet ${by}:decibels:`
        : $localize`:@@import.spc.difference.echo-loud:import.spc.difference.echo-loud ${by}:decibels:`;
    case 'setup':
    case null:
      return $localize`:@@import.spc.difference.echo-setup:import.spc.difference.echo-setup`;
  }
}

/** What a difference between the SPC and its import is, each kind of it with its size. */
export function spcDifferenceText(difference: TraceDifference): string {
  const { cents, pitchMoves } = difference;
  return difference.kinds
    .map((kind) => {
      switch (kind) {
        case 'missing':
          return $localize`:@@import.spc.difference.missing:import.spc.difference.missing`;
        case 'extra':
          return $localize`:@@import.spc.difference.extra:import.spc.difference.extra`;
        case 'time':
          return timeText(difference);
        case 'pitch':
          if (pitchMoves) {
            return $localize`:@@import.spc.difference.pitch-moves:import.spc.difference.pitch-moves`;
          }

          return cents < 0
            ? $localize`:@@import.spc.difference.flat:import.spc.difference.flat ${-cents}:cents:`
            : $localize`:@@import.spc.difference.sharp:import.spc.difference.sharp ${cents}:cents:`;
        case 'volume':
          return volumeText(difference);
        case 'sample':
          return $localize`:@@import.spc.difference.sample:import.spc.difference.sample`;
        case 'echo':
          return echoText(difference);
      }
    })
    .join('; ');
}

/** A decoded SPC's warning in words: what could not be written as read, and where it sits in ARAM. */
export function spcWarningText(warning: SpcImportWarning): string {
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
      return $localize`:@@import.spc.warn.unknown-command:import.spc.warn.unknown-command ${where}:where: ${bytes}:bytes:`;
    case 'unwritable-command':
      return $localize`:@@import.spc.warn.unwritable-command:import.spc.warn.unwritable-command ${where}:where: ${bytes}:bytes:`;
    case 'unwritable-note':
      return $localize`:@@import.spc.warn.unwritable-note:import.spc.warn.unwritable-note ${where}:where:`;
    case 'unwritable-length':
      return $localize`:@@import.spc.warn.unwritable-length:import.spc.warn.unwritable-length ${where}:where:`;
    case 'unwritable-q':
      return $localize`:@@import.spc.warn.unwritable-q:import.spc.warn.unwritable-q ${where}:where:`;
    case 'unwritable-loop':
      return $localize`:@@import.spc.warn.unwritable-loop:import.spc.warn.unwritable-loop ${where}:where:`;
    case 'unwritable-remote':
      return $localize`:@@import.spc.warn.unwritable-remote:import.spc.warn.unwritable-remote ${where}:where:`;
    case 'unwritable-instrument':
      return $localize`:@@import.spc.warn.unwritable-instrument:import.spc.warn.unwritable-instrument ${bytes}:bytes:`;
    case 'loop-order':
      return $localize`:@@import.spc.warn.loop-order:import.spc.warn.loop-order ${where}:where:`;
    case 'echo-size':
      return $localize`:@@import.spc.warn.echo-size:import.spc.warn.echo-size`;
  }
}

/** A rebuilt SPC's warnings of one kind in words, with how many notes they touch. */
export function traceWarningText(code: TraceImportWarning['code'], count: number): string {
  switch (code) {
    case 'folded-note':
      return $localize`:@@import.spc.warn.folded:import.spc.warn.folded ${count}:count:`;
    case 'pitch-modulation':
      return $localize`:@@import.spc.warn.pitch-modulation:import.spc.warn.pitch-modulation ${count}:count:`;
    case 'surround':
      return $localize`:@@import.spc.warn.surround:import.spc.warn.surround ${count}:count:`;
    case 'missing-sample':
      return $localize`:@@import.spc.warn.missing-sample:import.spc.warn.missing-sample ${count}:count:`;
  }
}
