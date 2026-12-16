import {
  ChangeDetectorRef,
  Component,
  computed,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';

import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  SearchQuery,
  selectMatches,
  setSearchQuery,
} from '@codemirror/search';
import type { EditorState } from '@codemirror/state';
import { type EditorView, runScopeHandlers, type ViewUpdate } from '@codemirror/view';

import { Button } from '../../../shared/button/button';
import { IconArrowDown } from '../../../shared/icons/icon-arrow-down';
import { IconArrowUp } from '../../../shared/icons/icon-arrow-up';
import { IconChevronDown } from '../../../shared/icons/icon-chevron-down';
import { IconChevronRight } from '../../../shared/icons/icon-chevron-right';
import { IconClose } from '../../../shared/icons/icon-close';
import { IconMatchCase } from '../../../shared/icons/icon-match-case';
import { IconRegex } from '../../../shared/icons/icon-regex';
import { IconReplace } from '../../../shared/icons/icon-replace';
import { IconReplaceAll } from '../../../shared/icons/icon-replace-all';
import { IconWholeWord } from '../../../shared/icons/icon-whole-word';
import { Toggle } from '../../../shared/toggle/toggle';

/** What a toggle in the bar flips. */
export type SearchMode = 'caseSensitive' | 'regexp' | 'wholeWord';

/** Past this many matches the count stops counting, as VS Code's does. */
const COUNT_LIMIT = 999;

/**
 * The MML editor's find and replace bar, in the slot CodeMirror's search panel would take.
 *
 * It does what `@codemirror/search`'s own `SearchPanel` does, laid out as VS Code's find widget:
 * the query is the search state's, every button runs one of the package's commands, and the three
 * modes are toggles inside the find field. `mml-search.ts` builds it and hands it the view.
 */
@Component({
  selector: 'amk-search-bar',
  imports: [
    Button,
    IconArrowDown,
    IconArrowUp,
    IconChevronDown,
    IconChevronRight,
    IconClose,
    IconMatchCase,
    IconRegex,
    IconReplace,
    IconReplaceAll,
    IconWholeWord,
    Toggle,
  ],
  templateUrl: './search-bar.html',
  // Floats over the text at the top right, as VS Code's does: CodeMirror's panel strip it sits in
  // has no height of its own, so nothing below moves when it opens.
  host: {
    class:
      'bg-raised border-edge absolute top-0 right-5 z-10 flex max-w-[calc(100%-2.5rem)] rounded-b-md border border-t-0 p-1 shadow-lg',
    '(keydown)': 'onKeydown($event)',
  },
})
export class SearchBar {
  private readonly changes = inject(ChangeDetectorRef);

  readonly view = input.required<EditorView>();

  protected readonly text = {
    noResults: $localize`:@@source.search.no-results:source.search.no-results`,
  };

  /** The search state's query, which the fields and toggles show. */
  protected readonly query = linkedSignal(() => getSearchQuery(this.view().state));

  /** The document and selection the count is taken over, kept as they change. */
  private readonly state = linkedSignal<EditorState>(() => this.view().state);

  protected readonly replaceShown = signal(false);

  /** A regular expression that does not parse, which matches nothing. */
  protected readonly invalid = computed(() => this.query().search !== '' && !this.query().valid);

  /** How many matches there are and which is selected, or `null` with no query to count. */
  private readonly matches = computed(() => {
    const query = this.query();
    return query.search === '' || !query.valid ? null : countMatches(query, this.state());
  });

  protected readonly noResults = computed(() => this.matches()?.total === 0);

  /** "3 of 12", or "? of 12" when the selection is on none of them. */
  protected readonly count = computed(() => {
    const matches = this.matches();
    if (matches === null) {
      return '';
    }

    if (matches.total === 0) {
      return this.text.noResults;
    }

    const shown = matches.total > COUNT_LIMIT ? `${COUNT_LIMIT}+` : `${matches.total}`;
    const at = matches.current === null ? '?' : `${matches.current}`;
    return $localize`:@@source.search.count:source.search.count ${at}:current: ${shown}:total:`;
  });

  private readonly findField = viewChild.required<ElementRef<HTMLInputElement>>('findField');
  private readonly replaceField = viewChild.required<ElementRef<HTMLInputElement>>('replaceField');

  /** Puts the caret in the find field with its text selected, as the panel opens. */
  focus(): void {
    const field = this.findField().nativeElement;
    field.focus();
    field.select();
  }

  /** Ctrl+H: the replace row opens, and takes the caret once there is something to replace. */
  showReplace(): void {
    this.replaceShown.set(true);
    // Rendered now, since a hidden field cannot take focus.
    this.changes.detectChanges();
    if (this.query().search !== '') {
      const field = this.replaceField().nativeElement;
      field.focus();
      field.select();
    }
  }

  /** Follows a query set from outside, as Ctrl+F with a selection sets one, and recounts. */
  sync(update: ViewUpdate): void {
    for (const transaction of update.transactions) {
      for (const effect of transaction.effects) {
        if (effect.is(setSearchQuery) && !effect.value.eq(this.query())) {
          this.query.set(effect.value);
        }
      }
    }

    if (update.docChanged || update.selectionSet) {
      this.state.set(update.state);
    }
  }

  flip(mode: SearchMode): void {
    const query = this.query();
    this.setQuery({ ...spec(query), [mode]: !query[mode] });
  }

  /** The two fields' text, read on every keystroke in either. */
  protected commit(): void {
    this.setQuery({
      ...spec(this.query()),
      search: this.findField().nativeElement.value,
      replace: this.replaceField().nativeElement.value,
    });
  }

  protected toggleReplace(): void {
    this.replaceShown.update((shown) => !shown);
  }

  protected next(): void {
    findNext(this.view());
  }

  protected previous(): void {
    findPrevious(this.view());
  }

  protected replace(): void {
    replaceNext(this.view());
  }

  protected replaceEvery(): void {
    replaceAll(this.view());
  }

  protected close(): void {
    closeSearchPanel(this.view());
  }

  /**
   * The search keys first, so F3, Ctrl+G, Ctrl+H, Alt+C and Esc work from inside the bar; then
   * VS Code's Enter: in the find field the next match, Shift the previous, Alt every match; in the
   * replace field the next replacement, Ctrl+Alt every one.
   */
  protected onKeydown(event: KeyboardEvent): void {
    const view = this.view();
    if (runScopeHandlers(view, event, 'search-panel')) {
      event.preventDefault();
      return;
    }

    if (event.key !== 'Enter' || event.isComposing) {
      return;
    }

    if (event.target === this.findField().nativeElement) {
      event.preventDefault();
      if (event.altKey) {
        selectMatches(view);
        view.focus();
      } else {
        (event.shiftKey ? findPrevious : findNext)(view);
      }
    } else if (event.target === this.replaceField().nativeElement) {
      event.preventDefault();
      (event.altKey && (event.ctrlKey || event.metaKey) ? replaceAll : replaceNext)(view);
    }
  }

  private setQuery(next: ConstructorParameters<typeof SearchQuery>[0]): void {
    const query = new SearchQuery(next);
    if (query.eq(this.query())) {
      return;
    }

    this.query.set(query);
    this.view().dispatch({ effects: setSearchQuery.of(query) });
  }
}

/** What the bar edits of a query. `literal` stays off, as the stock panel leaves it. */
function spec(query: SearchQuery): ConstructorParameters<typeof SearchQuery>[0] {
  return {
    search: query.search,
    replace: query.replace,
    caseSensitive: query.caseSensitive,
    regexp: query.regexp,
    wholeWord: query.wholeWord,
  };
}

/** How many matches there are, up to one past the limit, and which of them is selected. */
function countMatches(
  query: SearchQuery,
  state: EditorState,
): { total: number; current: number | null } {
  const { main } = state.selection;
  const cursor = query.getCursor(state);
  let total = 0;
  let current: number | null = null;
  for (let step = cursor.next(); !step.done && total <= COUNT_LIMIT; step = cursor.next()) {
    total++;
    if (step.value.from === main.from && step.value.to === main.to) {
      current = total;
    }
  }

  return { total, current };
}
