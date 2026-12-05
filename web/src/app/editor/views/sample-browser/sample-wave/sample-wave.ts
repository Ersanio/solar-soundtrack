import { Component, computed, inject, input } from '@angular/core';

import { Audition } from '../../../../state/audition';

/**
 * A sample's min/max envelope, drawn, with its loop point and, while it is auditioned, a playhead.
 *
 * The path is built once per row by `sample-rows.ts` and only for a sample that
 * will actually be drawn; this is the box it goes in. Height is the caller's —
 * a bank slot's row is shorter than a file's — so only the aspect is fixed here.
 */
@Component({
  selector: 'amk-sample-wave',
  template: `
    <svg
      class="text-accent h-full w-full"
      viewBox="0 0 1 2"
      preserveAspectRatio="none"
      focusable="false"
    >
      @let at = head();
      <!-- Dimmed while sounding, so the playhead in the same accent stands out. -->
      <g transform="translate(0,1)" [attr.opacity]="at === null ? null : 0.45">
        <path fill="currentColor" [attr.d]="d()" />
      </g>
      @let x = loop();
      @if (x !== null) {
        <line
          class="text-ink"
          y1="0"
          y2="2"
          stroke="currentColor"
          stroke-width="1"
          vector-effect="non-scaling-stroke"
          [attr.x1]="x"
          [attr.x2]="x"
        />
      }
      @if (at !== null) {
        <line
          y1="0"
          y2="2"
          stroke="currentColor"
          stroke-width="2"
          vector-effect="non-scaling-stroke"
          [attr.x1]="at"
          [attr.x2]="at"
        />
      }
    </svg>
  `,
  host: { class: 'block' },
})
export class SampleWave {
  private readonly audition = inject(Audition);

  readonly d = input.required<string>();
  /** The loop point across the width, 0..1, or `null` for a sample that does not loop. */
  readonly loop = input<number | null>(null);
  /** The sample's library name, which is how the audition says which one is sounding. */
  readonly name = input.required<string>();

  protected readonly head = computed(() =>
    this.audition.playing() === this.name() ? this.audition.sampleHead() : null,
  );
}
