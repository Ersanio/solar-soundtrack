/// <reference lib="webworker" />

/**
 * Writes, optimizes and compiles the song Import dialogs' songs off the page.
 *
 * A song is written several times over to find what fits ARAM, each time compiled and optimized,
 * which is up to a second or more. What a song is written from is sent once and kept with the
 * writer's caches; a request carries only the porter's choices.
 */

// First: the compiler words its diagnostics, and a worker has no `$localize` of the page's.
import '@angular/localize/init';

import { errorMessage } from '../util/format';
import {
  type MidiChoices,
  type MidiSource,
  MidiWriter,
  type WrittenMidi,
} from './import-writer/midi';
import { type SpcChoices, type SpcSource, SpcWriter, type WrittenSpc } from './import-writer/spc';
import {
  type TrackerChoices,
  type TrackerSource,
  TrackerWriter,
  type WrittenTracker,
} from './import-writer/tracker';
import type { SongKit } from './song-kit';

/** What each dialog's song is written from, what the porter chooses of it, and what comes back. */
export interface WriterKinds {
  spc: { source: SpcSource; choices: SpcChoices; written: WrittenSpc };
  tracker: { source: TrackerSource; choices: TrackerChoices; written: WrittenTracker };
  midi: { source: MidiSource; choices: MidiChoices; written: WrittenMidi };
}
export type WriterKind = keyof WriterKinds;

/** One song asked for. */
export interface WriteRequest<K extends WriterKind = WriterKind> {
  token: number;
  kind: K;
  /** Left out where the worker holds it already, as are the parts of `source` that have not changed. */
  kit?: SongKit;
  source: Partial<WriterKinds[K]['source']>;
  choices: WriterKinds[K]['choices'];
}

export type WriteReply =
  | { token: number; ok: true; written: WriterKinds[WriterKind]['written'] }
  | { token: number; ok: false; message: string };

/** What every dialog's writer is to the worker. */
interface Writer<K extends WriterKind> {
  choose(source: WriterKinds[K]['source']): void;
  write(kit: SongKit, choices: WriterKinds[K]['choices']): WriterKinds[K]['written'];
}

const WRITERS: { [K in WriterKind]: new (source: WriterKinds[K]['source']) => Writer<K> } = {
  spc: SpcWriter,
  tracker: TrackerWriter,
  midi: MidiWriter,
};

let kit: SongKit | null = null;
/** The writer and what it was given, for as long as the dialog that started the worker is open. */
let source: object = {};
let writer: unknown = null;

function write<K extends WriterKind>(
  kind: K,
  changed: Partial<WriterKinds[K]['source']>,
  choices: WriterKinds[K]['choices'],
): WriterKinds[K]['written'] {
  if (!kit) {
    throw new Error('No driver to write a song for.');
  }

  let held = writer as Writer<K> | null;
  if (!held || Object.keys(changed).length > 0) {
    const whole = { ...source, ...changed } as WriterKinds[K]['source'];
    source = whole;
    if (held) {
      held.choose(whole);
    } else {
      held = new WRITERS[kind](whole);
      writer = held;
    }
  }

  return held.write(kit, choices);
}

addEventListener('message', (event: MessageEvent<WriteRequest>) => {
  const { token, kind, choices } = event.data;
  kit = event.data.kit ?? kit;
  try {
    const written = write(kind, event.data.source, choices);
    postMessage({ token, ok: true, written } satisfies WriteReply);
  } catch (error) {
    postMessage({ token, ok: false, message: errorMessage(error) } satisfies WriteReply);
  }
});
