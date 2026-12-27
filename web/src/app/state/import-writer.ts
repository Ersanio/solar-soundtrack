/** An Import dialog's side of `import-writer.worker.ts`: the song asked for as the porter's choices stand, and the last one written. */

import { computed, signal } from '@angular/core';

import { alike } from '../util/alike';
import type { WriteReply, WriteRequest, WriterKind, WriterKinds } from './import-writer.worker';
import type { SongKit } from './song-kit';

/** One song to write. Compared by identity, so a dialog makes it in a `computed`. */
export interface WriteJob<K extends WriterKind> {
  kit: SongKit;
  source: WriterKinds[K]['source'];
  choices: WriterKinds[K]['choices'];
}

/** Whether two jobs write the same song: the same kit and source, by identity, under choices that say the same. */
function sameJob<K extends WriterKind>(a: WriteJob<K>, b: WriteJob<K>): boolean {
  const held = new Map<string, unknown>(Object.entries(b.source));
  return (
    a.kit === b.kit &&
    Object.entries(a.source).every(([key, value]) => held.get(key) === value) &&
    alike(a.choices, b.choices)
  );
}

/** How many songs are remembered, each some hundreds of KB. */
const REMEMBERED = 24;

/**
 * One worker for as long as the dialog is open, made at the first song asked for.
 *
 * It writes one song at a time. While it does, only the newest one asked for waits, and a song that
 * another waits behind is only remembered as it comes. Every song written is, so choices gone back to are
 * answered at once. The last song written stands until the next is in, so
 * a dialog shows it and plays it meanwhile; {@link pending} is what keeps it from being imported.
 */
export class ImportWriter<K extends WriterKind> {
  /** The last song written. */
  readonly written = signal<WriterKinds[K]['written'] | null>(null);
  /** Why the last job came to nothing, for a fault in the writer rather than in the song. */
  readonly failure = signal<string | null>(null);
  /** The job {@link written} or {@link failure} answers. */
  private readonly answered = signal<WriteJob<K> | null>(null);
  /** Whether the song standing is not the one the dialog wants. */
  readonly pending = computed(() => {
    const wanted = this.wanted();
    return wanted !== null && wanted !== this.answered();
  });

  private worker: Worker | null = null;
  private token = 0;
  private running: WriteJob<K> | null = null;
  /** The songs written, the newest first. */
  private readonly remembered: { job: WriteJob<K>; written: WriterKinds[K]['written'] }[] = [];
  /** What the worker holds, so only what has changed is sent. */
  private held: { kit: SongKit; source: WriterKinds[K]['source'] } | null = null;

  /** `wanted` is the song as the choices stand, or `null` while there is nothing to write one from. */
  constructor(
    private readonly kind: K,
    private readonly wanted: () => WriteJob<K> | null,
  ) {}

  /** Starts on the song wanted, unless one is being written, which this then follows. */
  update(): void {
    const job = this.wanted();
    if (!job || job === this.answered()) {
      return;
    }

    const known = this.remembered.find((each) => sameJob(each.job, job));
    if (known) {
      this.answer(job, known.written, null);
      return;
    }

    if (this.running) {
      return;
    }

    this.running = job;
    const { kit, source, choices } = job;
    const held = new Map<string, unknown>(Object.entries(this.held?.source ?? {}));
    const changed = Object.fromEntries(
      Object.entries(source).filter(([key, value]) => !held.has(key) || held.get(key) !== value),
    );
    try {
      this.worker ??= this.start();
      this.worker.postMessage({
        token: ++this.token,
        kind: this.kind,
        kit: this.held?.kit === kit ? undefined : kit,
        source: changed as Partial<typeof source>,
        choices,
      } satisfies WriteRequest<K>);
      this.held = { kit, source };
    } catch (error) {
      this.stop();
      this.answer(job, null, error instanceof Error ? error.message : String(error));
    }
  }

  /** Lets the worker and the song go. */
  dispose(): void {
    this.stop();
    this.written.set(null);
    this.failure.set(null);
    this.answered.set(null);
    this.remembered.length = 0;
  }

  private stop(): void {
    this.worker?.terminate();
    this.worker = null;
    this.held = null;
    this.running = null;
    this.token++;
  }

  private answer(
    job: WriteJob<K>,
    written: WriterKinds[K]['written'] | null,
    failure: string | null,
  ): void {
    this.written.set(written);
    this.failure.set(failure);
    this.answered.set(job);
  }

  private start(): Worker {
    const worker = new Worker(new URL('./import-writer.worker', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<WriteReply>) => {
      const reply = event.data;
      const job = this.running;
      if (reply.token !== this.token || !job) {
        return;
      }

      this.running = null;
      if (reply.ok) {
        this.remembered.unshift({ job, written: reply.written });
        this.remembered.splice(REMEMBERED);
      } else if (this.wanted() === job) {
        this.answer(job, null, reply.message);
      }

      this.update();
    };

    worker.onerror = (event) => {
      const job = this.running;
      this.stop();
      if (job) {
        this.answer(job, null, event.message || 'The import worker stopped.');
      }
    };

    return worker;
  }
}
