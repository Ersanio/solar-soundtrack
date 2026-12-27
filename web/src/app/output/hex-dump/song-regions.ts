/** Whose bytes the compiled song's are: each channel's own, and each loop body's by the channels that call it. */

import { FIRST_VCMD, VCMD } from '@amk/core/hardcoded-tables';
import { vcmdLength } from '@amk/spc/song-walk';

/** A stretch of the song data, as offsets into it, `end` exclusive. */
export interface SongRegion {
  start: number;
  end: number;
  /** The channels that play it, lowest first: none for a body nothing calls, several for a shared one. */
  channels: readonly number[];
}

/** `$FC` types that clear remote code and drop the pointer they carry (`Commands.asm:1247-1258`). */
const POINTERLESS: ReadonlySet<number> = new Set([0x00, 0x07, 0x08]);

/** What reading a stretch of track data finds: where it ended, and the bodies it calls. */
interface Read {
  end: number;
  /** Offsets of the bodies called, by `$E9` and by `$FC` alike. */
  calls: number[];
}

/**
 * The song after its header, cut into the eight channels' data and the bodies of
 * the loop block behind them.
 *
 * Read off the bytes rather than off a walk of the song, which stops where the
 * shortest channel does and so misses the calls written past it. `[ ]n`, `(n)m`
 * and `*n` all compile to `$E9`; a remote body is stored among the loops' and
 * reached by `$FC`, from a channel or from inside a loop, so its callers are
 * the callers of that loop too.
 */
export function songRegions(
  data: Uint8Array,
  base: number,
  headerSize: number,
  channelSizes: readonly number[],
): SongRegion[] {
  const regions: SongRegion[] = [];
  const calls: { channel: number; body: number }[] = [];
  let at = headerSize;
  channelSizes.forEach((size, channel) => {
    if (size > 0) {
      regions.push({ start: at, end: at + size, channels: [channel] });
      for (const body of readTrack(data, base, at, at + size, false).calls) {
        calls.push({ channel, body });
      }

      at += size;
    }
  });

  const bodies = new Map<number, Read & { channels: Set<number> }>();
  while (at < data.length) {
    const body = readTrack(data, base, at, data.length, true);
    bodies.set(at, { ...body, channels: new Set() });
    at = body.end;
  }

  for (let call = calls.pop(); call; call = calls.pop()) {
    const { channel, body } = call;
    const called = bodies.get(body);
    if (called && !called.channels.has(channel)) {
      called.channels.add(channel);
      calls.push(...called.calls.map((inner) => ({ channel, body: inner })));
    }
  }

  for (const [start, { end, channels }] of bodies) {
    regions.push({ start, end, channels: [...channels].sort((a, b) => a - b) });
  }

  return regions;
}

/** Reads track data from `start` to `limit`, or to just past the `$00` that ends a body. */
function readTrack(
  data: Uint8Array,
  base: number,
  start: number,
  limit: number,
  toTerminator: boolean,
): Read {
  const calls: number[] = [];
  let at = start;
  while (at < limit) {
    const byte = data[at];
    if (byte === 0 && toTerminator) {
      return { end: at + 1, calls };
    }

    if (byte < FIRST_VCMD) {
      // A `q` follows a duration, and one of `$00` is no terminator.
      at += byte > 0 && byte < 0x80 && data[at + 1] < 0x80 ? 2 : 1;
      continue;
    }

    if (byte === VCMD.CallLoop || (byte === VCMD.RemoteCode && !POINTERLESS.has(data[at + 3]))) {
      calls.push((data[at + 1] | (data[at + 2] << 8)) - base);
    }

    // `$FF` is no command and has no length.
    at += Math.max(vcmdLength(data, at), 1);
  }

  return { end: limit, calls };
}
