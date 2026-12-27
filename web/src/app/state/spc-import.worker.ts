/// <reference lib="webworker" />

/**
 * Plays SPCs silently for the SPC Import dialog: a trace of the file, which `import-writer.worker.ts`
 * writes its song from, and a trace of the import held to it note by note. The file's trace is kept
 * here for that.
 *
 * A trace of a long song is a second or two of emulation, so it runs here rather than on the page, and
 * apart from the writer, so a choice made while an import is being compared does not wait for it.
 */

import type { DspTrace, TraceComparison, TracePace } from '@amk/core/dsp-trace';
import { LONGEST_TRACE, cutShort } from '@amk/import/spc';
import { comparedFrames, compareTraces } from '@amk/spc/dsp-compare';
import { traceFrames, traceSpc } from '@amk/spc/dsp-trace';
import { coreFor } from './spc-core';

interface Common {
  token: number;
  /** Where `chip.wasm` is served from, since a worker cannot read the page's. */
  wasmUrl: string;
}

export type SpcImportRequest =
  | (Common & { kind: 'trace'; spc: Uint8Array; seconds: number })
  | (Common & {
      kind: 'compare';
      spc: Uint8Array;
      /** The import's channel for each of the original's voices, `-1` where it was left out. */
      voiceMap: readonly number[];
      /** How the import's time runs beside the original's. */
      pace: readonly TracePace[];
      /** The original's frame where the pass the import is written from ends. */
      passEnd: number | null;
    });

/** How far a request has got, 0 to 1. `further` is a song played again for longer, no repeat having been heard. */
export interface SpcImportProgress {
  token: number;
  kind: 'progress';
  fraction: number;
  further: boolean;
}

export type SpcImportReply =
  | { token: number; ok: true; kind: 'trace'; trace: DspTrace }
  | { token: number; ok: true; kind: 'compare'; comparison: TraceComparison }
  | { token: number; ok: false; message: string };

/** The file as the chip played it, which its imports are compared with. */
let original: DspTrace | null = null;

addEventListener('message', (event: MessageEvent<SpcImportRequest>) => {
  const request = event.data;
  const { token } = request;
  const progress = (fraction: number, further = false): void =>
    postMessage({ token, kind: 'progress', fraction, further } satisfies SpcImportProgress);
  void coreFor(request.wasmUrl)
    .then((core) => {
      if (request.kind === 'trace') {
        const listen = (seconds: number, further: boolean): DspTrace =>
          traceSpc(core, request.spc, {
            maxFrames: traceFrames(seconds),
            progress: (fraction) => progress(fraction, further),
          });
        let { seconds } = request;
        let trace = listen(seconds, false);
        // Still going with no repeat heard: its loop is longer than its tags say, or they say nothing.
        while (seconds < LONGEST_TRACE && cutShort(trace)) {
          seconds = Math.min(LONGEST_TRACE, 3 * seconds);
          trace = listen(seconds, true);
        }

        original = trace;
        postMessage({ token, ok: true, kind: 'trace', trace } satisfies SpcImportReply);
        return;
      }

      if (!original) {
        throw new Error('The SPC has not been heard.');
      }

      // No longer than its first pass takes, and the import's own ticks counted to place the differences.
      const imported = traceSpc(core, request.spc, {
        maxFrames: comparedFrames(original, request),
        ticks: true,
        progress,
      });
      const comparison = compareTraces(original, imported, {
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
