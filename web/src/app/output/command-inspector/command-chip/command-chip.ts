import { Component, computed, inject, input } from '@angular/core';

import type { Span } from '@amk/core/types';
import { type CommandGlyph, CommandIcon } from '../../../editor/command-palette/command-icon';
import { Button } from '../../../shared/button/button';
import { EditorRequests } from '../../../state/editor-requests';
import { EditorStore } from '../../../state/editor-store';

/**
 * A command drawn as the palette draws it, with its text as the song has it, which goes to that
 * command in the source: the note inspector's commands in force, and what a remote call runs.
 *
 * A click asks the inspector about the command; a double click goes to it. The
 * quiet form on a click, because these panels sit **beside** the roll: bringing
 * the source forward would take away the note the question was asked about —
 * the difference `Reveal.show` exists for, and the same pair a bar's own glyphs
 * and the lane's answer to. The selection still goes through the document either
 * way, the caret being the one statement of what is being inspected.
 */
@Component({
  selector: 'amk-command-chip',
  imports: [Button, CommandIcon],
  template: `
    <button
      amk-button
      size="sm"
      [title]="blurb()"
      (click)="reveal(false)"
      (dblclick)="reveal(true)"
    >
      <svg amk-glyph width="14" height="14" [name]="icon()"></svg>
      {{ label() }}
      <span class="text-ink-muted max-w-28 truncate font-mono text-[11px]">{{ written() }}</span>
    </button>
  `,
  host: { class: 'contents' },
})
export class CommandChip {
  private readonly requests = inject(EditorRequests);
  private readonly store = inject(EditorStore);

  readonly icon = input.required<CommandGlyph>();

  readonly label = input.required<string>();

  readonly blurb = input.required<string>();

  readonly span = input.required<Span>();

  /** `v220`, `$DE $18 $0C $40`, or the name of the replacement it comes from. */
  protected readonly written = computed(() => {
    const { start, end } = this.span();
    return this.store.source().slice(start, end).replace(/\s+/g, ' ');
  });

  protected reveal(show: boolean): void {
    this.requests.reveal.set({ span: { ...this.span() }, show });
  }
}
