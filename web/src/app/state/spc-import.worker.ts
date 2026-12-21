/// <reference lib="webworker" />

/**
 * Plays SPCs silently for the SPC Import dialog: a trace of the file, which the catch-all writes its
 * song from, and a trace of the import held to it note by note.
 *
 * A trace of a long song is a second or two of emulation, so it runs here rather than on the page.
 * The core finds its own state on the first SPC it loads, which has to be one Solar built
 * (`traceSpc`), so every request carries one to prime it with.
 */

import type { DspTrace, TraceComparison, TracePace } from '@amk/core/dsp-trace';
import { LONGEST_TRACE, cutShort } from '@amk/import/spc';
import { compareTraces } from '@amk/spc/dsp-compare';
import { traceFrames, traceSpc } from '@amk/spc/dsp-trace';
import { coreFor } from './spc-core';

interface Common {
  token: number;
  /** An SPC Solar built, loaded first on a fresh core so it can find itself in the heap. */
  prime: Uint8Array;
  /** Where `spc.wasm` is served from, since a worker cannot read the page's. */
  wasmUrl: string;
}

export type SpcImportRequest =
  | (Common & { kind: 'trace'; spc: Uint8Array; seconds: number })
  | (Common & {
      kind: 'compare';
      original: DspTrace;
      spc: Uint8Array;
      /** The import's channel for each of the original's voices, `-1` where it was left out. */
      voiceMap: readonly number[];
      /** How the import's time runs beside the original's. */
      pace: readonly TracePace[];
      /** The original's frame where the pass the import is written from ends. */
      passEnd: number | null;
    });

export type SpcImportReply =
  | { token: number; ok: true; kind: 'trace'; trace: DspTrace }
  | { token: number; ok: true; kind: 'compare'; comparison: TraceComparison }
  | { token: number; ok: false; message: string };

let primed = false;

addEventListener('message', (event: MessageEvent<SpcImportRequest>) => {
  const request = event.data;
  const { token } = request;
  void coreFor(request.wasmUrl)
    .then((core) => {
      if (!primed) {
        core.loadSpc(request.prime);
        primed = true;
      }

      if (request.kind === 'trace') {
        const listen = (seconds: number): DspTrace =>
          traceSpc(core, request.spc, { maxFrames: traceFrames(seconds) });
        let { seconds } = request;
        let trace = listen(seconds);
        // Still going with no repeat heard: its loop is longer than its tags say, or they say nothing.
        while (seconds < LONGEST_TRACE && cutShort(trace)) {
          seconds = Math.min(LONGEST_TRACE, 3 * seconds);
          trace = listen(seconds);
        }

        postMessage({ token, ok: true, kind: 'trace', trace } satisfies SpcImportReply);
        return;
      }

      // As long as the original was heard, and the import's own ticks counted to place the differences.
      const imported = traceSpc(core, request.spc, {
        maxFrames: request.original.frames,
        ticks: true,
      });
      const comparison = compareTraces(request.original, imported, {
        voiceMap: request.voiceMap,
        pace: request.pace,
        passEnd: request.passEnd,
        limit: Infinity,
      });
      postMessage({ token, ok: true, kind: 'compare', comparison } satisfies SpcImportReply);
    })
    .catch((error: unknown) => {
      postMessage({
        token,
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      } satisfies SpcImportReply);
    });
});
