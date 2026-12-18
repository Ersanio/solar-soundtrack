import {
  Component,
  type ElementRef,
  effect,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';

import type { WalkNote } from '@amk/spc/song-walk';
import { CommandIcon } from '../../../command-palette/command-icon';
import { Popover } from '../../../../shared/popover/popover';
import { noteHeardOn } from '../../../../state/commands-in-force';
import { EditorRequests } from '../../../../state/editor-requests';
import { EditorStore } from '../../../../state/editor-store';
import { Playback } from '../../../../state/playback';
import type { LoopPass } from '../tracker-loops';
import {
  type CellView,
  type ColumnView,
  type EffectView,
  ROW_HEIGHT,
  type RowView,
  HEADER_HEIGHT,
  TAG_WIDTH,
} from '../tracker-view';

/**
 * One pattern's rows under the eight channels' headers.
 *
 * A press answers the same questions a press in the roll does, through the same
 * mailbox: a cell inspects the note heard on its row, a command its own text and
 * the note it is heard on, a loop bracket the construct that pass plays. Every
 * one of them is held to `compiledText() === source()`, since the spans are the
 * compile's. The row numbers are the tracker's seek, previewed while the pointer
 * is down and made once on release, as the roll's scrub bar does.
 */
@Component({
  selector: 'amk-tracker-grid',
  imports: [CommandIcon, Popover],
  templateUrl: './tracker-grid.html',
  host: { class: 'flex min-h-0 min-w-0 flex-1 flex-col' },
})
export class TrackerGrid {
  private readonly editor = inject(EditorStore);
  private readonly requests = inject(EditorRequests);
  private readonly playback = inject(Playback);
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');

  readonly columns = input.required<readonly ColumnView[]>();
  readonly rows = input.required<readonly RowView[]>();
  /** The cursor's channel and row, or null while it is in another pattern. */
  readonly cursor = input.required<{ channel: number; row: number } | null>();
  /** The row playing, or the one play starts from, or null while it is in another pattern. */
  readonly playRow = input.required<number | null>();
  /** Whether the playing row is held in the middle of the pane. */
  readonly follow = input.required<boolean>();
  readonly asText = input.required<boolean>();

  /** The selected rows, as song ticks `[from, end)` on one channel. */
  readonly picked = input<{ channel: number; from: number; end: number } | null>(null);
  /** A press on a cell; `extend` with `Shift`, which runs the selection out to it. */
  readonly moved = output<{ channel: number; tick: number; extend: boolean }>();
  readonly channelPicked = output<number>();
  readonly channelIsolated = output<number>();
  /** The porter scrolled by hand. */
  readonly wheeled = output();

  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly headerHeight = HEADER_HEIGHT;
  protected readonly tagWidth = TAG_WIDTH;
  protected readonly playTint = 'bg-accent/20';

  private seekTick: number | null = null;

  constructor() {
    // Sanctioned effect: the scroller is an imperative sink. While following,
    // the playing row is held in the middle.
    effect(() => {
      const row = this.playRow();
      if (!this.follow() || row === null) {
        return;
      }

      const pane = this.scroller().nativeElement;
      pane.scrollTop =
        HEADER_HEIGHT + (row + 0.5) * ROW_HEIGHT - (pane.clientHeight + HEADER_HEIGHT) / 2;
    });

    // Sanctioned effect: the cursor's row brought on screen when a key moves it off.
    effect(() => {
      const cursor = this.cursor();
      if (cursor === null || this.follow()) {
        return;
      }

      const pane = this.scroller().nativeElement;
      const top = cursor.row * ROW_HEIGHT;
      if (top < pane.scrollTop) {
        pane.scrollTop = top;
      } else if (HEADER_HEIGHT + top + ROW_HEIGHT > pane.scrollTop + pane.clientHeight) {
        pane.scrollTop = HEADER_HEIGHT + top + ROW_HEIGHT - pane.clientHeight;
      }
    });
  }

  private inSync(): boolean {
    return this.editor.compiledText() === this.editor.source();
  }

  protected pressChannel(channel: number, event: MouseEvent): void {
    if (event.ctrlKey || event.metaKey) {
      this.channelIsolated.emit(channel);
    } else {
      this.channelPicked.emit(channel);
    }
  }

  /** A press on a cell: the cursor goes there, and the note heard on the row is inspected. */
  protected pressCell(row: RowView, cell: CellView, event: MouseEvent, show = false): void {
    this.moved.emit({ channel: cell.channel, tick: row.tick, extend: event.shiftKey && !show });
    this.inspectNote(cell.heard, show);
  }

  private inspectNote(note: WalkNote | null, show: boolean): void {
    if (!note || !this.inSync()) {
      return;
    }

    const span = this.editor.notesByAddress().get(note.address)?.span;
    if (span) {
      this.requests.inspecting.set({ address: note.address, tick: note.tick });
      this.requests.reveal.set({ span: { ...span }, show });
    }
  }

  /** A command's own text, and the note it is heard on, which `roll-command-lane.ts` answers the same way. */
  protected inspectCommand(row: RowView, chip: EffectView, event: Event, show = false): void {
    event.stopPropagation();
    this.moved.emit({ channel: chip.channel, tick: row.tick, extend: false });
    if (!this.inSync()) {
      return;
    }

    const heard = noteHeardOn(this.editor.timeline()?.notes ?? [], this.editor.commandsInForce(), {
      tick: chip.tick,
      channel: chip.channel,
      command: chip.command,
    });
    this.requests.inspecting.set(
      heard === null ? null : { address: heard.address, tick: heard.tick },
    );
    this.requests.reveal.set({ span: { ...chip.command.span }, show });
  }

  /**
   * The construct a pass plays, for the loop inspector: the caret goes into the
   * body, and the hint names which of its constructs this pass was.
   */
  protected inspectLoop(pass: LoopPass | null, event: Event): void {
    event.stopPropagation();
    if (!pass?.caret || !this.inSync()) {
      return;
    }

    if (pass.text && pass.body) {
      this.requests.inspectingLoop.set({ text: { ...pass.text }, body: { ...pass.body } });
    }

    this.requests.reveal.set({ span: { ...pass.caret }, show: false });
  }

  protected seekDown(row: RowView, event: PointerEvent): void {
    if (!this.playback.canSeek()) {
      return;
    }

    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    this.seekTick = row.tick;
    this.playback.scrubTo(row.tick);
  }

  protected seekMove(event: PointerEvent): void {
    if (this.seekTick === null) {
      return;
    }

    const rows = this.rows();
    const top = this.body().nativeElement.getBoundingClientRect().top;
    const at = Math.max(
      0,
      Math.min(rows.length - 1, Math.floor((event.clientY - top) / ROW_HEIGHT)),
    );
    this.seekTick = rows[at]?.tick ?? this.seekTick;
    this.playback.scrubTo(this.seekTick);
  }

  protected seekUp(event: PointerEvent): void {
    if (this.seekTick === null) {
      return;
    }

    const target = event.currentTarget as Element;
    if (target.hasPointerCapture(event.pointerId)) {
      target.releasePointerCapture(event.pointerId);
    }

    this.seekTick = null;
    this.playback.commitScrub();
  }
}
