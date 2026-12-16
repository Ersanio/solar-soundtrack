/**
 * Tab, Shift+Tab, Ctrl+] and Ctrl+[ for the source view: spaces to 4-column tab stops, as a stock
 * VS Code types them, never a tab character, and never a move of focus out of the text.
 */
import { indentUnit } from '@codemirror/language';
import {
  type ChangeSpec,
  countColumn,
  EditorSelection,
  type EditorState,
  type Extension,
  type Line,
  type StateCommand,
} from '@codemirror/state';
import { ViewPlugin } from '@codemirror/view';

/** How far apart the tab stops are, in columns. */
const STOP = 4;

/**
 * Tab as VS Code types it: spaces up to the next tab stop at every caret, never a tab character.
 * With text selected it indents the selected lines instead, as Ctrl+] does.
 */
export const insertSoftTab: StateCommand = ({ state, dispatch }) => {
  if (state.selection.ranges.some((range) => !range.empty)) {
    return indentLines({ state, dispatch });
  }

  const changes = state.changeByRange((range) => {
    const line = state.doc.lineAt(range.head);
    const column = countColumn(line.text, state.tabSize, range.head - line.from);
    const width = STOP - (column % STOP);
    return {
      changes: { from: range.head, insert: ' '.repeat(width) },
      range: EditorSelection.cursor(range.head + width),
    };
  });
  dispatch(state.update(changes, { scrollIntoView: true, userEvent: 'input' }));
  return true;
};

/** Ctrl+], and Tab on a selection: each line touched out to the next tab stop, wherever the caret is. */
export const indentLines: StateCommand = ({ state, dispatch }) => {
  dispatch(
    state.update(
      byLine(state, (column) => (Math.floor(column / STOP) + 1) * STOP),
      { userEvent: 'input.indent' },
    ),
  );
  return true;
};

/** Shift+Tab and Ctrl+[: each line touched back to the previous tab stop, as VS Code outdents. */
export const outdentLines: StateCommand = ({ state, dispatch }) => {
  dispatch(
    state.update(
      byLine(state, (column) => Math.max(0, (Math.ceil(column / STOP) - 1) * STOP)),
      { userEvent: 'delete.dedent' },
    ),
  );
  return true;
};

/**
 * Anything else that indents by a unit, such as CodeMirror's own commands, uses the same four
 * spaces; and Tab always reaches the keymap.
 */
export const softTabs: Extension = [
  indentUnit.of(' '.repeat(STOP)),
  ViewPlugin.define((view) => {
    // Esc arms CodeMirror's tab-focus mode, which lets the next Tab move focus out of the text
    // before any keymap sees it. Capturing on the editor's own element runs first and disarms it.
    const stayIn = (event: KeyboardEvent): void => {
      if (event.key === 'Tab') {
        view.setTabFocusMode(false);
      }
    };

    view.dom.addEventListener('keydown', stayIn, true);
    return { destroy: () => view.dom.removeEventListener('keydown', stayIn, true) };
  }),
];

/**
 * Every line a selection touches, once, with its leading whitespace moved to the column `to`
 * gives. A range ending at the very start of a line leaves that line out, and a selection leaves
 * empty lines empty, as CodeMirror's own `changeBySelectedLine` and VS Code both do.
 */
function byLine(state: EditorState, to: (column: number) => number) {
  let done = -1;
  return state.changeByRange((range) => {
    const changes: ChangeSpec[] = [];
    for (let pos = range.from; pos <= range.to;) {
      const line = state.doc.lineAt(pos);
      if (line.number > done && (range.empty || range.to > line.from)) {
        if (range.empty || line.length > 0) {
          reindent(state, line, to, changes);
        }

        done = line.number;
      }

      pos = line.to + 1;
    }

    const set = state.changes(changes);
    return {
      changes: set,
      range: EditorSelection.range(set.mapPos(range.anchor, 1), set.mapPos(range.head, 1)),
    };
  });
}

/**
 * One line's indentation moved to `to(column)`. Spaces are added after what is there or taken
 * off its end; indentation holding a tab is rewritten as spaces, since a tab cannot be cut in two.
 */
function reindent(
  state: EditorState,
  line: Line,
  to: (column: number) => number,
  changes: ChangeSpec[],
): void {
  const space = /^[ \t]*/.exec(line.text)?.[0] ?? '';
  const column = countColumn(space, state.tabSize);
  const target = to(column);
  if (target === column) {
    return;
  }

  if (target > column) {
    changes.push({ from: line.from + space.length, insert: ' '.repeat(target - column) });
  } else if (!space.includes('\t')) {
    changes.push({ from: line.from + target, to: line.from + space.length });
  } else {
    changes.push({ from: line.from, to: line.from + space.length, insert: ' '.repeat(target) });
  }
}
