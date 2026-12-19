/** Ctrl+click on a piece of the text that goes somewhere, drawn as a link while Ctrl is held over it. */

import { type Extension, StateEffect } from '@codemirror/state';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

import type { Span } from '@amk/core/types';
import { spanMarkField } from './span-marks';

interface Point {
  x: number;
  y: number;
}

/** A piece of the text that goes somewhere. */
export interface Link {
  span: Span;
  follow: () => void;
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
 * Ctrl+click on a link, which follows it. `linkAt` answers for the character at an offset, and any
 * Ctrl+click it has nothing for is left to CodeMirror.
 *
 * While Ctrl is held the link under the pointer is underlined, so it is drawn
 * exactly where a click would jump. The keys are heard on `window`, since the pointer can be over
 * the text while the focus is elsewhere.
 */
export function linkJump(linkAt: (offset: number) => Link | null): Extension {
  const linkUnder = (view: EditorView, point: Point): Link | null => {
    const offset = characterAt(view, point);
    return offset === null ? null : linkAt(offset);
  };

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
      const link = this.aiming && this.pointer ? linkUnder(this.view, this.pointer) : null;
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

          const link = linkUnder(view, { x: event.clientX, y: event.clientY });
          if (!link) {
            return false;
          }

          event.preventDefault();
          // Following it can hide the view or scroll it, and neither moves the pointer.
          this.point(null);
          link.follow();
          return true;
        },
      },
    }),
  ];
}
