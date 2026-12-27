/** A written import compiled, assembled and walked as the document would be: what an Import dialog's preview plays and what its Import is held back by. */

import type { BrrSample } from '@amk/spc/brr';
import { walkSong } from '@amk/spc/song-walk';
import type { PreviewSong } from '../../editor/import-dialog/import-preview';
import { errorMessage } from '../../util/format';
import { songClock } from '../song-clock';
import { type SongKit, compileWith, freeAram, spcWith } from '../song-kit';

export interface Candidate {
  song: PreviewSong | null;
  error: string | null;
  /** The bytes the song compiles to, `null` where it does not compile. */
  bytes: number | null;
  /** The bytes ARAM has left once the song and its samples are in ({@link freeAram}). */
  free: number | null;
  /** The notes each channel plays in one pass of the song. */
  channelNotes: ReadonlyMap<number, number>;
}

/** What there is before a song is written, or where none is. */
export const NO_CANDIDATE: Candidate = {
  song: null,
  error: null,
  bytes: null,
  free: null,
  channelNotes: new Map(),
};

/** `text` compiled with `samples` beside the library, assembled into an SPC, and walked for its clock. */
export function buildCandidate(
  kit: SongKit,
  text: string,
  samples: readonly BrrSample[] = [],
): Candidate {
  const { result, aramAddress } = compileWith(
    kit,
    text,
    samples.map((sample) => sample.sampleName),
  );
  const { data, stats } = result;
  const compiled = {
    ...NO_CANDIDATE,
    bytes: data?.length ?? null,
    free: freeAram(kit, result, samples),
  };
  const failure = result.diagnostics.find((d) => d.severity === 'error');
  if (!result.ok || !data || failure) {
    return { ...compiled, error: failure ? `${failure.code}: ${failure.message}` : null };
  }

  let spc: Uint8Array | null;
  try {
    spc = spcWith(kit, result, samples);
  } catch (error) {
    return { ...compiled, error: errorMessage(error) };
  }

  const timeline = walkSong(data, aramAddress);
  const channelNotes = new Map<number, number>();
  for (const { channel } of timeline.notes) {
    channelNotes.set(channel, (channelNotes.get(channel) ?? 0) + 1);
  }

  return {
    ...compiled,
    channelNotes,
    song: spc && {
      spc,
      introTicks: stats?.introTicks ?? 0,
      loopTicks: stats?.loopTicks ?? 0,
      loops: stats?.loops ?? true,
      clock: songClock(timeline),
    },
  };
}
