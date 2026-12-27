/** The transport's readings of the mixer and the walk: silenced channels and why, sounding notes and their spans and bytes, estimated seconds. */

import { NOTE_TIE } from '@amk/core/hardcoded-tables';
import { type NoteAddress, type Span, noteAddressAt } from '@amk/core/types';

/**
 * What the transport shows, as arithmetic. Pure — no signals, no services — so
 * `charttest` can reach the three rules below, none of which a browser can be
 * made to demonstrate reliably: a mid-update read of ARAM, a mute mask under
 * solo, and a song the compiler declined to time.
 */

/** N-SPC songs have eight music channels. */
export const CHANNELS = 8;
export const ALL_CHANNELS = 0b11111111;
/** In the note map, the loop/subroutine block counts as a ninth channel. */
export const LOOP_BLOCK = 8;

export interface ChannelState {
  index: number;
  muted: boolean;
  soloed: boolean;
  /** Audible right now, once solo is taken into account. */
  audible: boolean;
}

/**
 * Which channels are silenced, as a mask.
 *
 * With a channel soloed only that channel is heard, and nothing else applies:
 * engaging solo clears the mutes outright rather than holding them, so what the
 * buttons show is always what is being heard.
 */
export function silencedMask(muted: number, soloed: number | null): number {
  return soloed === null ? muted : ~(1 << soloed) & ALL_CHANNELS;
}

/**
 * One row per channel the song actually writes to.
 *
 * A channel with no data has nothing to mute, so it gets no controls at all and
 * they appear as the song grows into them. The state behind them is untouched by
 * this: a channel that goes empty keeps its mute or solo and resumes it if the
 * channel comes back.
 */
export function channelStates(
  sizes: readonly number[],
  muted: number,
  soloed: number | null,
): ChannelState[] {
  const silenced = silencedMask(muted, soloed);

  return Array.from({ length: CHANNELS }, (_, index) => index)
    .filter((index) => (sizes[index] ?? 0) > 0)
    .map((index) => {
      const bit = 1 << index;
      return {
        index,
        muted: (muted & bit) !== 0,
        soloed: soloed === index,
        audible: (silenced & bit) === 0,
      };
    });
}

/**
 * The one channel left audible, or `null` where more or fewer than one is.
 *
 * A solo and muting every other channel by hand are the same act — {@link
 * silencedMask} already makes them the same mask — so one question answers both.
 *
 * Over the rows rather than the mask, because those are the channels the song
 * writes to and so the only ones with buttons: muting 1 and 2 of a three-channel
 * song is muting everything but one.
 */
export function soleAudible(states: readonly ChannelState[]): number | null {
  const audible = states.filter((state) => state.audible);
  return audible.length === 1 ? audible[0].index : null;
}

/**
 * Why a channel is not being heard, in the words both the note previewer and the
 * roll's toolbar say it in.
 *
 * The mask alone cannot tell the two apart, and they read differently: seven bits
 * set is a solo to a listener and seven separate mutes to the buttons.
 */
export function silencedReason(channel: number, soloed: number | null): string {
  return soloed === null
    ? $localize`:@@status.channel-is-muted:status.channel-is-muted ${channel}:channel:`
    : $localize`:@@status.only-channel-is-soloed:status.only-channel-is-soloed ${soloed}:soloed:`;
}

/** A note a voice is on: `entry.channel` is where it is written, which for a loop's is not the voice. */
export interface SoundingNote {
  voice: number;
  entry: NoteAddress;
}

/**
 * The note each audible voice is on right now, lowest voice first.
 *
 * Follows the driver's own read pointers rather than any clock, so loops, tempo
 * changes and dropped ticks cost it nothing.
 *
 * **A voice's pointer resolving into another voice's region is a mid-update
 * artefact** of reading ARAM between the driver's own writes, and those are
 * dropped rather than shown — which is the rule a browser cannot be made to
 * demonstrate on demand. The loop block is the exception and has to be: a
 * subroutine's notes belong to whichever voice called it.
 */
export function soundingNotes(
  map: readonly NoteAddress[],
  pointers: readonly number[],
  silenced: number,
): SoundingNote[] {
  const notes: SoundingNote[] = [];
  for (let voice = 0; voice < CHANNELS; voice++) {
    const pointer = pointers[voice];
    if (!pointer || (silenced & (1 << voice)) !== 0) {
      continue;
    }

    const entry = noteAddressAt(map, pointer);
    if (entry && (entry.channel === voice || entry.channel === LOOP_BLOCK)) {
      notes.push({ voice, entry });
    }
  }

  return notes;
}

/**
 * The source spans being sounded right now.
 *
 * Sorted and de-duplicated, so two voices inside one subroutine decorate the
 * text once rather than twice.
 */
export function soundingSpans(
  map: readonly NoteAddress[],
  pointers: readonly number[],
  silenced: number,
): Span[] {
  return soundingNotes(map, pointers, silenced)
    .map(({ entry }) => entry.span)
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .filter(
      (span, n, all) => n === 0 || span.start !== all[n - 1].start || span.end !== all[n - 1].end,
    );
}

/** A run of the song data, as offsets into it, `end` exclusive. */
export interface ByteRange {
  start: number;
  end: number;
}

/** The bytes of a sounding note, and every voice on it, lowest first. */
export interface SoundingBytes extends ByteRange {
  voices: readonly number[];
}

/** A duration or a `q`, which the driver tells from a note by its top bit. `$00` ends the data. */
const isLength = (byte: number): boolean => byte > 0 && byte < 0x80;

/**
 * The bytes one note was emitted as, read back the way `emitNote`
 * (`parser.ts:2976`) writes them: a duration and a `q` where it needed them, the
 * note, and the ties a long one is split into.
 *
 * A tie with an entry of its own is a note apart — a `^` written after a `$DD` —
 * and lights when the driver reaches it. `null` for a note of no ticks, which
 * emits nothing.
 */
export function noteBytes(
  data: Uint8Array,
  base: number,
  entry: NoteAddress,
  notes: ReadonlyMap<number, NoteAddress>,
): ByteRange | null {
  const start = entry.address - base;
  let end = start;
  while (end < start + 2 && isLength(data[end])) {
    end++;
  }

  if (data[end] !== entry.note) {
    return null;
  }

  end++;
  while (!notes.has(base + end)) {
    const tie = isLength(data[end]) ? end + 1 : end;
    if (data[tie] !== NOTE_TIE) {
      break;
    }

    end = tie + 1;
  }

  return { start, end };
}

/** The bytes being sounded right now, once for a note however many voices are on it. */
export function soundingBytes(
  data: Uint8Array,
  base: number,
  notes: ReadonlyMap<number, NoteAddress>,
  sounding: readonly SoundingNote[],
): SoundingBytes[] {
  const found = new Map<number, ByteRange & { voices: number[] }>();
  for (const { voice, entry } of sounding) {
    const already = found.get(entry.address);
    if (already) {
      already.voices.push(voice);
      continue;
    }

    const range = noteBytes(data, base, entry, notes);
    if (range) {
      found.set(entry.address, { ...range, voices: [voice] });
    }
  }

  return [...found.values()];
}

/** The ticks and AddmusicK's own seconds for each half of a pass. */
export interface PassEstimate {
  introTicks: number;
  loopTicks: number;
  introSeconds: number;
  mainSeconds: number;
}

/**
 * Seconds at a tick, interpolated from `stats` alone.
 *
 * The fallback for a song the walk could not read, and the shape the ledger in
 * `.claude/rules/transport-and-clock.md` records as having been replaced *for the
 * readout*: two straight lines, exact at the intro/loop boundary and drifting
 * between them. It stands only where there is no clock at all, which is why it
 * survives — and it is here rather than inline so the drift is something a
 * harness can state rather than something a reader has to take on trust.
 */
export function estimatedSecondsAt(pass: PassEstimate, tick: number): number {
  if (pass.introTicks > 0 && tick < pass.introTicks) {
    return (tick / pass.introTicks) * pass.introSeconds;
  }

  if (pass.loopTicks <= 0) {
    return pass.introSeconds;
  }

  return pass.introSeconds + ((tick - pass.introTicks) / pass.loopTicks) * pass.mainSeconds;
}
