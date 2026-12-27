/** Written songs looped by the optimizer, each remembered by its text, for the Import dialogs' writers. */

import { optimizeText } from '../optimize-text';
import type { SongKit } from '../song-kit';

/** A song's text with its repeats looped, and the song bytes that saves: 0 where it cannot be shortened. */
export interface LoopedText {
  text: string;
  saved: number;
}

/** How many are kept: a few choices back, and every write one of them takes. */
const MOST = 16;

export class LoopedTexts {
  private readonly made = new Map<string, LoopedText>();

  /** `text` looped, `names` being the samples it brings; one written before costs nothing. */
  of(kit: SongKit, text: string, names: readonly string[]): LoopedText {
    let looped = this.made.get(text);
    if (!looped) {
      const result = optimizeText(kit, text, 'import', names);
      looped = { text: result.text, saved: result.before - result.after };
      if (this.made.size >= MOST) {
        this.made.clear();
      }

      this.made.set(text, looped);
    }

    return looped;
  }
}
