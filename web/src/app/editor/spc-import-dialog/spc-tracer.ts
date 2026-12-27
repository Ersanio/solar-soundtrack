/** The SPC Import dialog's side of `spc-import.worker.ts`: a trace or a comparison asked for, and its answer as a promise. */

import { signal } from '@angular/core';

import type { DspTrace, TraceComparison, TracePace } from '@amk/core/dsp-trace';
import type {
  SpcImportProgress,
  SpcImportReply,
  SpcImportRequest,
} from '../../state/spc-import.worker';

interface Pending {
  resolve: (reply: SpcImportReply) => void;
  reject: (error: Error) => void;
}

/** Distributes the request's `Omit` over the union, so each kind keeps its own fields. */
type Ask = SpcImportRequest extends infer R
  ? R extends SpcImportRequest
    ? Omit<R, 'token' | 'wasmUrl'>
    : never
  : never;

/** One worker for as long as the dialog is open, made at the first request. */
export class SpcTracer {
  /** How far the last request has got, `null` until it says. `further` is a song listened to for longer. */
  readonly progress = signal<{ fraction: number; further: boolean } | null>(null);
  private worker: Worker | null = null;
  private token = 0;
  private readonly pending = new Map<number, Pending>();

  trace(spc: Uint8Array, seconds: number): Promise<DspTrace> {
    return this.ask({ kind: 'trace', spc, seconds }).then((reply) => {
      if (!reply.ok || reply.kind !== 'trace') {
        throw new Error(reply.ok ? 'Unexpected reply.' : reply.message);
      }

      return reply.trace;
    });
  }

  /** Holds `spc` to the last file traced. */
  compare(
    spc: Uint8Array,
    voiceMap: readonly number[],
    pace: readonly TracePace[],
    passEnd: number | null,
  ): Promise<TraceComparison> {
    return this.ask({ kind: 'compare', spc, voiceMap, pace, passEnd }).then((reply) => {
      if (!reply.ok || reply.kind !== 'compare') {
        throw new Error(reply.ok ? 'Unexpected reply.' : reply.message);
      }

      return reply.comparison;
    });
  }

  /** Lets the worker go; a request still running is answered with an error. */
  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const { reject } of this.pending.values()) {
      reject(new Error('The import was closed.'));
    }

    this.pending.clear();
  }

  private ask(request: Ask): Promise<SpcImportReply> {
    const token = ++this.token;
    this.progress.set(null);
    const worker = (this.worker ??= this.start());
    return new Promise<SpcImportReply>((resolve, reject) => {
      this.pending.set(token, { resolve, reject });
      worker.postMessage({
        ...request,
        token,
        // Resolved here: a relative fetch in the worker resolves against its own bundled URL.
        wasmUrl: new URL('player/chip.wasm', document.baseURI).href,
      });
    });
  }

  /** A song whose echo has to be held off is played again from its start, which is not told. */
  private advance({ token, fraction, further }: SpcImportProgress): void {
    const last = this.progress();
    if (token === this.token && (further !== last?.further || fraction > last.fraction)) {
      this.progress.set({ fraction, further });
    }
  }

  private start(): Worker {
    const worker = new Worker(new URL('../../state/spc-import.worker', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<SpcImportReply | SpcImportProgress>) => {
      const reply = event.data;
      if ('kind' in reply && reply.kind === 'progress') {
        this.advance(reply);
        return;
      }

      const waiting = this.pending.get(reply.token);
      this.pending.delete(reply.token);
      waiting?.resolve(reply);
    };

    worker.onerror = (event) => {
      const error = new Error(event.message || 'The SPC worker stopped.');
      for (const { reject } of this.pending.values()) {
        reject(error);
      }

      this.pending.clear();
      this.worker?.terminate();
      this.worker = null;
    };

    return worker;
  }
}
