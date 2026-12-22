import { Component, input } from '@angular/core';

export interface Fact {
  label: string;
  value: string | number;
  /** What the value alone does not say. */
  detail?: string | null;
}

/**
 * Facts as names and values, for what is read and not changed: a file's tags, a note's sound, an
 * instrument's bytes. What the value alone does not say follows it, muted.
 */
@Component({
  selector: 'dl[amk-fact-list]',
  templateUrl: './fact-list.html',
  host: { class: 'grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs leading-snug' },
})
export class FactList {
  readonly facts = input.required<readonly Fact[]>();
}
