import { ApplicationRef, createComponent, type EnvironmentInjector } from '@angular/core';

import {
  closeSearchPanel,
  findNext,
  findPrevious,
  gotoLine,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  selectNextOccurrence,
  selectSelectionMatches,
} from '@codemirror/search';
import {
  EditorSelection,
  EditorState,
  type Extension,
  type SelectionRange,
  type StateEffect,
} from '@codemirror/state';
import {
  type Command,
  drawSelection,
  EditorView,
  type KeyBinding,
  type Panel,
  rectangularSelection,
} from '@codemirror/view';

import { SearchBar, type SearchMode } from './search-bar/search-bar';

/** The open bar of each view, which Ctrl+H and Alt+C/W/R reach for, and its element. */
const BARS = new WeakMap<EditorView, { bar: SearchBar; dom: HTMLElement }>();

/**
 * The text CodeMirror writes itself: the Go to line dialog and what the search commands announce.
 * A `$` is CodeMirror's own slot for a number, so it is passed through as a placeholder's value.
 */
const PHRASES = EditorState.phrases.of({
  'Go to line': $localize`:@@source.goto-line.label:source.goto-line.label`,
  go: $localize`:@@source.goto-line.go:source.goto-line.go`,
  close: $localize`:@@source.dialog.close:source.dialog.close`,
  'current match': $localize`:@@source.search.current-match:source.search.current-match`,
  'on line': $localize`:@@source.search.on-line:source.search.on-line`,
  'replaced match on line $': $localize`:@@source.search.replaced-one:source.search.replaced-one ${'$'}:line:`,
  'replaced $ matches': $localize`:@@source.search.replaced-all:source.search.replaced-all ${'$'}:count:`,
});

/** Ctrl+H: the find bar, with its replace row open. */
const openReplace: Command = (view) => {
  openSearchPanel(view);
  BARS.get(view)?.bar.showReplace();
  return true;
};

/**
 * A found match scrolled clear of the bar, which floats over the top of the text: the margin
 * CodeMirror keeps round it is made the bar's height.
 */
function scrollToMatch(range: SelectionRange, view: EditorView): StateEffect<unknown> {
  const over = BARS.get(view)?.dom.offsetHeight ?? 0;
  return EditorView.scrollIntoView(range, { yMargin: over + 5 });
}

/**
 * Ctrl+Shift+L and Ctrl+F2: every copy of the selection, or of the word at the caret, as VS Code
 * selects them. Several selections are narrowed to the main one first, which
 * `selectSelectionMatches` would otherwise refuse.
 */
const selectAllOccurrences: Command = (view) => {
  if (view.state.selection.main.empty) {
    selectNextOccurrence(view);
  }

  const { main, ranges } = view.state.selection;
  if (main.empty) {
    return false;
  }

  if (ranges.length > 1) {
    view.dispatch({ selection: EditorSelection.single(main.anchor, main.head) });
  }

  return selectSelectionMatches(view);
};

/** Alt+C, Alt+W, Alt+R: a mode flipped while the bar is open. */
function flip(mode: SearchMode): Command {
  return (view) => {
    const open = BARS.get(view);
    open?.bar.flip(mode);
    return open !== undefined;
  };
}

/**
 * VS Code's stock keys for finding, going to a line and selecting occurrences, in place of
 * `searchKeymap`'s, which give Ctrl+G to Find next and Go to line to Ctrl+Alt+G. The view puts
 * these ahead of `defaultKeymap`, so Esc closes the bar before it collapses the selection.
 */
export const SEARCH_KEYS: readonly KeyBinding[] = [
  { key: 'Mod-f', run: openSearchPanel, scope: 'editor search-panel' },
  { key: 'Mod-h', run: openReplace, scope: 'editor search-panel', preventDefault: true },
  {
    key: 'F3',
    run: findNext,
    shift: findPrevious,
    scope: 'editor search-panel',
    preventDefault: true,
  },
  { key: 'Escape', run: closeSearchPanel, scope: 'editor search-panel' },
  { key: 'Mod-g', run: gotoLine, scope: 'editor search-panel', preventDefault: true },
  { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
  { key: 'Mod-Shift-l', run: selectAllOccurrences, preventDefault: true },
  { key: 'Mod-F2', run: selectAllOccurrences, preventDefault: true },
  { key: 'Alt-c', run: flip('caseSensitive'), scope: 'editor search-panel' },
  { key: 'Alt-w', run: flip('wholeWord'), scope: 'editor search-panel' },
  { key: 'Alt-r', run: flip('regexp'), scope: 'editor search-panel' },
];

/**
 * Find and replace, go to line, and multiple cursors for the source view, the way a stock VS Code
 * has them. The keys are {@link SEARCH_KEYS}, which the view puts in its own keymap.
 *
 * The search panel is {@link SearchBar}, an Angular component created into the slot CodeMirror
 * opens for it, so the package's state, highlighting and commands are kept whole. `drawSelection`
 * is what shows more than one selection, since the browser's own can draw only one. Alt+click adds
 * a cursor and Shift+Alt+drag selects a column, as in VS Code.
 */
export function mmlSearch(environment: EnvironmentInjector): Extension {
  const app = environment.get(ApplicationRef);

  const createPanel = (view: EditorView): Panel => {
    const bar = createComponent(SearchBar, { environmentInjector: environment });
    bar.setInput('view', view);
    app.attachView(bar.hostView);
    // Rendered now, so `mount` has a field to focus.
    bar.changeDetectorRef.detectChanges();
    const dom = bar.location.nativeElement as HTMLElement;
    BARS.set(view, { bar: bar.instance, dom });
    return {
      dom,
      top: true,
      mount: () => bar.instance.focus(),
      update: (update) => bar.instance.sync(update),
      destroy: () => {
        BARS.delete(view);
        bar.destroy();
      },
    };
  };

  return [
    search({ top: true, createPanel, scrollToMatch }),
    highlightSelectionMatches(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(true),
    EditorView.clickAddsSelectionRange.of((event) => event.altKey),
    rectangularSelection({
      eventFilter: (event) => event.altKey && event.shiftKey && event.button === 0,
    }),
    PHRASES,
  ];
}
