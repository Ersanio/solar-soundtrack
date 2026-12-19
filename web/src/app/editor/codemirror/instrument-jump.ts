/** Ctrl+click on a custom instrument, which goes to its `#instruments` entry. */

import { type Extension, StateEffect } from '@codemirror/state';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

import type { Span } from '@amk/core/types';
import type { TokenIndex } from '@amk/tokens';
import { customDefinition } from '@amk/tokens/commands/instruments';
import { spanMarkField } from './span-marks';

interface Point {
  x: number;
  y: number;
}

/** A custom instrument as written in the music, and the entry that defines it. */
interface Link {
  span: Span;
  entry: Span;
}

const setLink = StateEffect.define<readonly Span[]>();

/** Ctrl, or Cmd, and nothing else: Alt+click adds a cursor and Shift+click extends the selection. */
function aiming(event: MouseEvent | KeyboardEvent): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

/** The offset of the character drawn at `point`, or `null` over blank space. */
function characterAt(view: EditorView, point: Point): number | null {
  const at = view.posAndSideAtCoords(point);
  if (!at) {
    return null;
  }

  const offset = at.assoc > 0 ? at.pos : at.pos - 1;
  // Past the end of a line the nearest character is still its last one.
  const box = offset < 0 ? null : view.coordsForChar(offset);
  return box && point.x >= box.left && point.x <= box.right ? offset : null;
}

/**
 * The custom instrument at `point`, or `null` for anything else.
 *
 * The command is the one whose text holds the character, not `commandAt`'s: that one counts a
 * command's end as its own, so the left edge of the `@31` in `@30@31` would answer `@30`.
 */
function linkAt(view: EditorView, index: TokenIndex, point: Point): Link | null {
  const offset = characterAt(view, point);
  if (offset === null) {
    return null;
  }

  for (const command of index.commands) {
    if (offset >= command.span.start && offset < command.span.end) {
      const entry = customDefinition(command, index.instruments);
      if (entry) {
        return { span: command.span, entry: entry.span };
      }
    }
  }

  return null;
}

/**
 * Ctrl+click on a custom instrument, which calls `jump` with the span of its `#instruments` entry.
 * Any other Ctrl+click is left to CodeMirror.
 *
 * While Ctrl is held the instrument under the pointer is drawn as a link, so it is underlined
 * exactly where a click would jump. The keys are heard on `window`, since the pointer can be over
 * the text while the focus is elsewhere.
 */
export function instrumentJump(index: () => TokenIndex, jump: (span: Span) => void): Extension {
  class LinkUnderPointer {
    private pointer: Point | null = null;
    private aiming = false;
    /** The span drawn as a link; `undefined` once an edit may have moved it. */
    private shown: Span | null | undefined = null;

    private readonly onKey = (event: KeyboardEvent): void => {
      this.aiming = aiming(event);
      this.refresh();
    };

    private readonly onBlur = (): void => {
      this.aiming = false;
      this.refresh();
    };

    private readonly onScroll = (): void => this.refresh();

    constructor(private readonly view: EditorView) {
      window.addEventListener('keydown', this.onKey);
      window.addEventListener('keyup', this.onKey);
      window.addEventListener('blur', this.onBlur);
      view.scrollDOM.addEventListener('scroll', this.onScroll);
    }

    update(update: ViewUpdate): void {
      if (update.docChanged && this.shown) {
        this.shown = undefined;
      }
    }

    destroy(): void {
      window.removeEventListener('keydown', this.onKey);
      window.removeEventListener('keyup', this.onKey);
      window.removeEventListener('blur', this.onBlur);
      this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
    }

    point(event: MouseEvent | null): void {
      this.pointer = event && { x: event.clientX, y: event.clientY };
      this.aiming = event !== null && aiming(event);
      this.refresh();
    }

    private refresh(): void {
      const link = this.aiming && this.pointer ? linkAt(this.view, index(), this.pointer) : null;
      const span = link?.span ?? null;
      if (
        this.shown !== undefined &&
        span?.start === this.shown?.start &&
        span?.end === this.shown?.end
      ) {
        return;
      }

      this.shown = span;
      this.view.dispatch({ effects: setLink.of(span ? [span] : []) });
    }
  }

  return [
    spanMarkField(setLink, 'cm-amk-link'),
    ViewPlugin.fromClass(LinkUnderPointer, {
      eventHandlers: {
        mousemove(event) {
          this.point(event);
        },
        mouseleave() {
          this.point(null);
        },
        mousedown(event, view) {
          if (event.button !== 0 || !aiming(event)) {
            return false;
          }

          const link = linkAt(view, index(), { x: event.clientX, y: event.clientY });
          if (!link) {
            return false;
          }

          event.preventDefault();
          jump(link.entry);
          return true;
        },
      },
    }),
  ];
}
