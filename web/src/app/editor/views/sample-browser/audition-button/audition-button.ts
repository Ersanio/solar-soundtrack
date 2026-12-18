import {
  Component,
  booleanAttribute,
  computed,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';

import { Button } from '../../../../shared/button/button';
import { Audition, originalKey } from '../../../../state/audition';
import { EditorStore } from '../../../../state/editor-store';
import { SampleStore } from '../../../../state/sample-store';

/**
 * Play one sample, or what it was resampled from, at the same pitch; or stop it if it is sounding.
 *
 * It reaches for the PCM itself rather than being handed it: decoding every row
 * of a library to fill in a button nobody has pressed is the work this avoids.
 */
@Component({
  selector: 'amk-audition-button',
  imports: [Button],
  template: `
    <button
      amk-button
      size="sm"
      class="w-full shrink-0 justify-start"
      [title]="label().title"
      [disabled]="disabled()"
      (click)="toggle()"
    >
      <span class="font-mono">{{ sounding() ? '■' : '▶' }}</span>
      {{ label().text }}
    </button>
  `,
  host: { class: 'contents' },
})
export class AuditionButton {
  private readonly audition = inject(Audition);
  private readonly library = inject(SampleStore);
  private readonly editor = inject(EditorStore);

  readonly name = input.required<string>();
  /** The sample's file as it stands: another one while this is sounding starts it again. */
  readonly bytes = input.required<Uint8Array>();
  /** Play what the sample was resampled from. */
  readonly original = input(false, { transform: booleanAttribute });
  readonly disabled = input(false);

  private readonly labels = {
    sample: {
      text: $localize`:@@samples.play.sample:samples.play.sample`,
      title: $localize`:@@samples.play.sample.title:samples.play.sample.title`,
    },
    original: {
      text: $localize`:@@samples.play.original:samples.play.original`,
      title: $localize`:@@samples.play.original.title:samples.play.original.title`,
    },
  };

  private readonly of = computed(() => (this.original() ? 'original' : 'sample'));
  protected readonly label = computed(() => this.labels[this.of()]);

  /** What {@link Audition.playing} calls it. */
  private readonly key = computed(() => (this.original() ? originalKey(this.name()) : this.name()));

  protected readonly sounding = computed(() => this.audition.playing() === this.key());

  constructor() {
    let last: Uint8Array | null = null;
    // Sanctioned effect: drives the sound from the file. A looped sample never ends by itself, so
    // one resampled while it plays would go on sounding as it was.
    effect(() => {
      const bytes = this.bytes();
      const changed = last !== null && !sameBytes(last, bytes);
      last = bytes;
      untracked(() => {
        if (changed && this.sounding() && !this.original()) {
          this.play();
        }
      });
    });
  }

  protected toggle(): void {
    if (this.sounding()) {
      this.audition.stop();
    } else {
      this.play();
    }
  }

  private play(): void {
    const decoded = this.library.pcm(
      this.name(),
      this.editor.stockGroup() === 'optimized',
      this.of(),
    );
    if (decoded) {
      this.audition.play(this.key(), decoded.pcm, decoded.loopFrame, decoded.rate);
    }
  }
}

/** By content: a stock file is copied out afresh whenever the library changes. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a === b || (a.length === b.length && a.every((byte, i) => byte === b[i]));
}
