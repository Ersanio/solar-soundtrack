/** Where the tracker's cursor is left between visits: the tab is rebuilt on every switch, and these outlive it. */

import { signal } from '@angular/core';

/** The cursor: a channel, and the song tick of the row it is on. */
export interface TrackerCursor {
  channel: number;
  tick: number;
}

/**
 * A module record, as `roll-camera.ts` is: the cursor is neither the song, the
 * compile nor the transport, so it has no place in `state/`. A tick rather than
 * a row, so a change of row length keeps it on the music it was on.
 */
export const trackerCamera = {
  cursor: signal<TrackerCursor>({ channel: 0, tick: 0 }),
};
