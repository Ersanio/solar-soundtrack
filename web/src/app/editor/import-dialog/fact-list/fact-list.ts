import { Component, input } from '@angular/core';

export interface Fact {
  label: string;
  value: string | number;
  /** What the value alone does not say. */
  detail?: string | null;
}

/** What a file is, as names and values: its format, its tags, how much is in it. */
@Component({
  selector: 'dl[amk-fact-list]',
  templateUrl: './fact-list.html',
  host: { class: 'grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 px-3 py-2.5 text-xs' },
})
export class FactList {
  readonly facts = input.required<readonly Fact[]>();
}
