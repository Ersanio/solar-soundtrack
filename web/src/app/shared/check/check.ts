import { Component, input } from '@angular/core';

/**
 * A tick in a small recess, for a choice in a form or a row of a list that a button at the end acts
 * on: what an import keeps, and how it is written.
 *
 * It is a toggle's recess and a kept sample's lime, so it reads as a state, and it is quiet, so
 * thirty of them in a list leave the rows to be read. A mode the app is in while the porter works is
 * an `amk-toggle`, which lights.
 *
 * Set in a `<label>`, the whole label presses it. As with a toggle, what a press means is the
 * caller's business.
 *
 * ```html
 * <label><button amk-check [pressed]="echo()" (click)="echo.set(!echo())"></button> Echo</label>
 * ```
 */
@Component({
  selector: 'button[amk-check]',
  templateUrl: './check.html',
  host: {
    '[attr.type]': '"button"',
    class:
      'recess text-led [--recess-rim:color-mix(in_oklab,var(--color-edge)_50%,var(--color-ink-muted))] inline-flex h-4.5 w-4.5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border transition-colors disabled:cursor-not-allowed disabled:opacity-40',
  },
})
export class Check {
  readonly pressed = input.required<boolean>();
}
