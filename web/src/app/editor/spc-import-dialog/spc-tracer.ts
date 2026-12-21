/** The SPC Import dialog's side of `spc-import.worker.ts`: a trace or a comparison asked for, and its answer as a promise. */

import type { DspTrace, TraceComparison, TracePace } from '@amk/core/dsp-trace';
import type { SpcImportReply, SpcImportRequest } from '../../state/spc-import.worker';

interface Pending {
  resolve: (reply: SpcImportReply) => void;
  reject: (error: Error) => void;
}

/** Distributes the request's `Omit` over the union, so each kind keeps its own fields. */
type Ask = SpcImportRequest extends infer R
  ? R extends SpcImportRequest
    ? Omit<R, 'token' | 'prime' | 'wasmUrl'>
    : never
  : never;

/**
 * One worker for as long as the dialog is open, made at the first request. `prime` is an SPC Solar
 * built, which a fresh core has to load before any other (`traceSpc`).
 */
export class SpcTracer {
  private worker: Worker | null = null;
  private token = 0;
  private readonly pending = new Map<number, Pending>();

  constructor(private readonly prime: () => Uint8Array | null) {}

  trace(spc: Uint8Array, seconds: number): Promise<DspTrace> {
    return this.ask({ kind: 'trace', spc, seconds }).then((reply) => {
      if (!reply.ok || reply.kind !== 'trace') {
        throw new Error(reply.ok ? 'Unexpected reply.' : reply.message);
      }

      return reply.trace;
    });
  }

  compare(
    original: DspTrace,
    spc: Uint8Array,
    voiceMap: readonly number[],
    pace: readonly TracePace[],
    passEnd: number | null,
  ): Promise<TraceComparison> {
    return this.ask({ kind: 'compare', original, spc, voiceMap, pace, passEnd }).then((reply) => {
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
    const prime = this.prime();
    if (!prime) {
      return Promise.reject(new Error('The driver has not loaded.'));
    }

    const token = ++this.token;
    const worker = (this.worker ??= this.start());
    return new Promise<SpcImportReply>((resolve, reject) => {
      this.pending.set(token, { resolve, reject });
      worker.postMessage({
        ...request,
        token,
        prime,
        // Resolved here: a relative fetch in the worker resolves against its own bundled URL.
        wasmUrl: new URL('player/spc.wasm', document.baseURI).href,
      });
    });
  }

  private start(): Worker {
    const worker = new Worker(new URL('../../state/spc-import.worker', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<SpcImportReply>) => {
      const waiting = this.pending.get(event.data.token);
      this.pending.delete(event.data.token);
      waiting?.resolve(event.data);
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
