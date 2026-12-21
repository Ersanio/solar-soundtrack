import {
  afterNextRender,
  Component,
  DestroyRef,
  type ElementRef,
  effect,
  EnvironmentInjector,
  inject,
  Injector,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';

import {
  defaultKeymap,
  history,
  historyKeymap,
  invertedEffects,
  redo as redoCommand,
  redoDepth,
  toggleTabFocusMode,
  undo as undoCommand,
  undoDepth,
} from '@codemirror/commands';
import { setDiagnostics } from '@codemirror/lint';
import { Compartment, EditorSelection, EditorState, StateEffect } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';

import type { Severity } from '@amk/core/types';
import { commandAt } from '@amk/tokens';
import { padAround } from '@amk/tokens/edits';
import { IconWrap } from '../../../shared/icons/icon-wrap';
import { Toggle } from '../../../shared/toggle/toggle';
import { Toolbar } from '../../../shared/toolbar/toolbar';
import { type EditBatch, EditorRequests, type Insertion } from '../../../state/editor-requests';
import { EditorStore } from '../../../state/editor-store';
import { Playback } from '../../../state/playback';
import { type LibraryChange, SampleStore } from '../../../state/sample-store';
import { clamp } from '../../../util/math';
import { CommandPalette } from '../../command-palette/command-palette';
import { isWrap, wrapEdits, wrapSelection, wrapVerdict } from '../../command-palette/loop-wrap';
import { HistoryButtons } from '../../history-buttons/history-buttons';
import { PaletteToggle, paletteOpen } from '../../palette-toggle/palette-toggle';
import { commandHover } from '../../codemirror/command-hover';
import { type Link, linkJump } from '../../codemirror/link-jump';
import { mmlLanguage } from '../../codemirror/mml-language';
import { mmlSearch, SEARCH_KEYS } from '../../codemirror/mml-search';
import { indentLines, insertSoftTab, outdentLines, softTabs } from '../../codemirror/soft-tab';
import { mmlTheme } from '../../codemirror/mml-theme';
import { playheadField, setPlayhead } from '../../codemirror/playhead';
import { setUnreachable, unreachableField } from '../../codemirror/unreachable';
import { sourceLinkAt } from './source-links';

/**
 * CodeMirror's lint severities are a smaller set than ours: `severe` renders
 * as a warning whose squiggle the theme re-tints via `cm-amk-severe`. The
 * diagnostics list still spells every severity out in words, so the colour is
 * never the only channel.
 */
const LINT_SEVERITY: Record<Severity, 'error' | 'warning' | 'info'> = {
  error: 'error',
  severe: 'warning',
  warning: 'warning',
  info: 'info',
};

/**
 * Sample files changed along with the text. On the transaction rather than beside it, so an undo or
 * a redo of the text carries the files too.
 */
const changeLibrary = StateEffect.define<LibraryChange>();

const libraryHistory = invertedEffects.of((transaction) =>
  transaction.effects
    .filter((each) => each.is(changeLibrary))
    .map(({ value }) => changeLibrary.of({ before: value.after, after: value.before }))
    // Two steps taken close together are undone as one, last first.
    .reverse(),
);

/**
 * The MML source, as a CodeMirror view.
 *
 * Its document is the text authority: `EditorStore.source` remains the signal
 * everything else reads, but it is written only from the view's update
 * listener. Programmatic changes — `reveal`, `replace`, `insertion` — go *into*
 * the view as transactions and come back out through that listener, so the sync
 * is strictly one-way and there is no store→view mirror to feed back through.
 *
 * Alone among the pane's views this one is hidden rather than destroyed when
 * another tab is selected, because it holds undo history, scroll position and
 * selection that nothing else could restore. That is why it is told whether it
 * is showing rather than working it out: {@link active} is false while it is
 * still very much alive, and the constructor's effects still have to run — a
 * diagnostic clicked from the Samples tab must bring the source back. They ask
 * for that with {@link activate}, since the tab is the pane's business.
 */
@Component({
  selector: 'amk-source-view',
  imports: [Toolbar, Toggle, IconWrap, CommandPalette, HistoryButtons, PaletteToggle],
  templateUrl: './source-view.html',
  host: { class: 'flex min-h-0 min-w-0 flex-col' },
})
export class SourceView {
  protected readonly store = inject(EditorStore);
  private readonly requests = inject(EditorRequests);
  private readonly playback = inject(Playback);
  private readonly library = inject(SampleStore);
  private readonly injector = inject(Injector);
  private readonly environment = inject(EnvironmentInjector);

  protected readonly paletteOpen = paletteOpen;

  protected readonly text = {
    wrapOn: $localize`:@@source.wrap.on.title:source.wrap.on.title`,
    wrapOff: $localize`:@@source.wrap.off.title:source.wrap.off.title`,
  };

  /** Why the last `Ctrl`+`L` wrapped nothing, until the text or the caret moves. */
  protected readonly loopRefusal = signal<string | null>(null);

  /** Whether the pane is showing this view. A hidden view cannot be measured. */
  readonly active = input(false);

  /** Asks the pane to select this view, for an edit that arrived from elsewhere. */
  readonly activate = output<void>();

  /**
   * Off by default. A `Compartment` rather than a plain extension: word wrap
   * has to flip without tearing down the view, which would lose undo history,
   * scroll position and selection.
   */
  protected readonly wordWrap = signal(false);
  private readonly wrapCompartment = new Compartment();

  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('editorHost');
  private readonly view: EditorView;

  constructor() {
    // Built detached, so the sanctioned effects below never race its
    // existence; afterNextRender only attaches it.
    this.view = new EditorView({
      state: EditorState.create({
        doc: this.store.source(),
        extensions: [
          keymap.of([
            // Before defaultKeymap, which binds Mod-l to selectLine: the roll
            // and the tracker wrap a selection in a loop with it.
            {
              key: 'Mod-l',
              run: (view) => {
                this.wrapLoop(view);
                return true;
              },
            },
            // Tab inserts spaces and Shift-Tab outdents, as in VS Code;
            // neither takes focus out of the text (softTabs). Mod-] and
            // Mod-[ are here so they snap to the same tab stops, ahead of
            // defaultKeymap's indentMore and indentLess.
            { key: 'Tab', run: insertSoftTab, shift: outdentLines },
            { key: 'Mod-]', run: indentLines },
            { key: 'Mod-[', run: outdentLines },
            // Before defaultKeymap, so Esc closes the find bar before it
            // collapses the selection.
            ...SEARCH_KEYS,
            // Less Ctrl-m, which would make Tab move focus.
            ...defaultKeymap.filter((binding) => binding.run !== toggleTabFocusMode),
            ...historyKeymap,
          ]),
          history(),
          libraryHistory,
          lineNumbers(),
          this.wrapCompartment.of(this.wordWrap() ? EditorView.lineWrapping : []),
          mmlLanguage,
          mmlTheme,
          mmlSearch(this.environment),
          commandHover(() => this.store.tokens().commands),
          linkJump((offset) => this.linkAt(offset)),
          playheadField,
          unreachableField,
          EditorState.tabSize.of(8),
          softTabs,
          EditorView.contentAttributes.of({
            spellcheck: 'false',
            autocorrect: 'off',
            autocapitalize: 'off',
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              this.store.edit(update.state.doc.toString());
            }

            const changes = update.transactions
              .flatMap((transaction) => transaction.effects)
              .filter((each) => each.is(changeLibrary));
            if (changes.length > 0) {
              changes.forEach(({ value }) => this.library.swap(value));
              // Not after the debounce: until it, the new samples would sound at the old tuning.
              this.store.compileNow();
            }

            if (update.docChanged || update.selectionSet) {
              this.loopRefusal.set(null);
              const main = update.state.selection.main;
              this.store.caret.set(main.head);
              this.store.selection.set({ start: main.from, end: main.to });
            }

            // Published rather than kept, so both toolbars' history buttons
            // follow the keyboard's own undo and redo without reaching for the
            // view. Read off every update, which is when either can change.
            this.requests.undoDepth.set(undoDepth(update.state));
            this.requests.redoDepth.set(redoDepth(update.state));
          }),
        ],
      }),
    });

    afterNextRender(() => {
      this.host().nativeElement.appendChild(this.view.dom);
      this.view.requestMeasure();
    });

    inject(DestroyRef).onDestroy(() => this.view.destroy());

    // Sanctioned effect: driving an imperative view API (selection) from state.
    //
    // A shown reveal does its work after the next render rather than here:
    // making the editor visible comes first, and focusing or measuring a
    // `display: none` view is a no-op. A quiet one needs neither, since it only
    // moves the selection — which is how a panel beside another tab retargets
    // the inspector without taking the tab away.
    effect(() => {
      const reveal = this.requests.reveal();
      if (!reveal) {
        return;
      }

      untracked(() => {
        // Consumed on the spot: a reveal describes one moment, and leaving it
        // set would let a later re-run select it again long after the author
        // has moved on.
        this.requests.reveal.set(null);
        // A reveal is somebody asking again, so whatever the inspector was
        // dismissed at stops applying. Here rather than at each caller because
        // a reveal onto the caret's own span moves nothing, and then nothing
        // else would lift it.
        this.requests.dismissed.set(null);
        if (!reveal.show) {
          this.selectSpan(reveal.span);
          return;
        }

        this.activate.emit();
        afterNextRender(() => this.revealSpan(reveal.span), { injector: this.injector });
      });
    });

    // Sanctioned effect: the same imperative-view job as `reveal` above, for a
    // panel that changes text rather than selecting it. The dispatch maps the
    // selection through the change, which is what preserves the caret; the
    // update listener then propagates the new document and caret back into the
    // store.
    effect(() => {
      const edit = this.requests.replace();
      if (!edit) {
        return;
      }

      untracked(() => {
        // Consumed on the spot: a splice describes one document, and a re-run
        // must never apply it a second time to text it no longer fits.
        this.requests.replace.set(null);
        this.dispatchBatch(edit);
      });
    });

    // Sanctioned effect: the third imperative-view job, and the only one that
    // runs a command rather than changing text. The history lives in the view,
    // and both toolbars reach it through the mailbox.
    effect(() => {
      const command = this.requests.history();
      if (!command) {
        return;
      }

      untracked(() => {
        this.requests.history.set(null);
        // Focus follows the command only when the text already had it. Pressing
        // Undo on the roll's toolbar undoes a roll gesture, and throwing the
        // porter into the source would take away the thing they are editing.
        const focused = this.view.hasFocus;
        (command === 'undo' ? undoCommand : redoCommand)(this.view);
        if (focused) {
          this.view.focus();
        }
      });
    });

    // Sanctioned effect: the palette's insert, which is the same imperative-view
    // job again — but at the caret rather than at a span, so unlike `replace`
    // there is nothing to compare against and the view's own selection is the
    // only authority. `store.caret` lags a debounce behind and is the head only.
    effect(() => {
      const insertion = this.requests.insertion();
      if (!insertion) {
        return;
      }

      untracked(() => {
        // Consumed on the spot, as `reveal` and `replace` are: an insertion
        // describes one gesture, and a re-run would land it a second time.
        this.requests.insertion.set(null);

        // Revealing into a hidden view cannot measure or focus, so becoming the
        // selected tab takes the same render barrier `reveal` takes.
        if (!this.active()) {
          this.activate.emit();
          afterNextRender(() => this.insertAtCaret(insertion), { injector: this.injector });
          return;
        }

        this.insertAtCaret(insertion);
      });
    });

    // Sanctioned effect: mirroring diagnostics into the CodeMirror view.
    //
    // Compiler spans can lag the document by the typing debounce, so every
    // position is clamped; a span the document has since shrunk away from
    // still underlines something sensible rather than throwing.
    effect(() => {
      const diagnostics = this.store.diagnostics();
      untracked(() => {
        const length = this.view.state.doc.length;
        this.view.dispatch(
          setDiagnostics(
            this.view.state,
            diagnostics
              .filter((diagnostic) => diagnostic.span.start <= length)
              .map((diagnostic) => ({
                from: Math.min(diagnostic.span.start, length),
                to: clamp(diagnostic.span.end, diagnostic.span.start + 1, length),
                severity: LINT_SEVERITY[diagnostic.severity],
                message: `${diagnostic.code}: ${diagnostic.message}`,
                markClass: diagnostic.severity === 'severe' ? 'cm-amk-severe' : undefined,
              })),
          ),
        );
      });
    });

    // Sanctioned effect: mirroring the playhead into the CodeMirror view.
    effect(() => {
      const spans = this.playback.playheadSpans();
      untracked(() => this.view.dispatch({ effects: setPlayhead.of(spans) }));
    });

    // Sanctioned effect: the same, for the notes SST0500 says never play.
    effect(() => {
      const spans = this.store.unreachableSpans();
      untracked(() => this.view.dispatch({ effects: setUnreachable.of(spans) }));
    });
  }

  /** What `Ctrl`+click on the character at `offset` follows. */
  private linkAt(offset: number): Link | null {
    const link = sourceLinkAt(this.store.source(), this.store.tokens(), offset, (name) =>
      this.library.rowOf(name),
    );
    if (!link) {
      return null;
    }

    return {
      span: link.span,
      follow: () =>
        link.kind === 'instrument'
          ? this.requests.reveal.set({ span: link.entry, show: true })
          : this.requests.revealSample.set(link.sample),
    };
  }

  /** `Ctrl`+`L`: the selected text wrapped in a loop, as the command palette's loop button does. */
  private wrapLoop(view: EditorView): void {
    const main = view.state.selection.main;
    const verdict = wrapVerdict({
      source: this.store.source(),
      index: this.store.tokens(),
      reading: this.store.loops(),
      run: main.to > main.from ? { start: main.from, end: main.to } : null,
      want: 'loop',
    });
    if (!isWrap(verdict)) {
      this.loopRefusal.set(verdict.refused);
      return;
    }

    this.requests.applyAll(wrapEdits(verdict), wrapSelection(verdict));
  }

  /**
   * A whole gesture's splices as one transaction, or none of them.
   *
   * Every `expect` is checked against the document **before** anything is
   * dispatched, so a batch that has gone stale is a no-op rather than a partly
   * applied gesture. The spans are checked for range too: `ChangeSet.of` throws
   * a `RangeError` on one that runs past the end of the document rather than
   * clamping it, and an exception here would be swallowed by the update
   * listener that called us.
   *
   * `immediate` skips the typing debounce, so a roll gesture's spans are valid
   * on the next frame instead of 150 ms later. It is the view that makes that
   * call, not the mailbox: `EditorRequests` depends on nothing, and reaching
   * `EditorStore` from it would turn the spine round.
   */
  private dispatchBatch(batch: EditBatch): void {
    const doc = this.view.state.doc;
    for (const edit of batch.edits) {
      const { start, end } = edit.span;
      if (
        start < 0 ||
        end > doc.length ||
        start > end ||
        doc.sliceString(start, end) !== edit.expect
      ) {
        return;
      }
    }

    const changes = batch.edits.map((edit) => ({
      from: edit.span.start,
      to: edit.span.end,
      insert: edit.text,
    }));

    const effects = batch.library ? changeLibrary.of(batch.library) : [];

    // A carried selection is named in the post-batch document and retargets the
    // inspector through the update listener — no focus and no tab switch, the
    // quiet reveal's contract.
    if (batch.select) {
      const length = batch.edits.reduce(
        (total, edit) => total + edit.text.length - (edit.span.end - edit.span.start),
        doc.length,
      );
      this.view.dispatch({
        changes,
        effects,
        selection: EditorSelection.range(
          clamp(batch.select.anchor, 0, length),
          clamp(batch.select.head, 0, length),
        ),
      });
    } else {
      this.view.dispatch({ changes, effects });
    }

    // Here rather than where the batch was asked for, and only now that it has
    // gone in: a stale one is dropped above in silence, and a count that ran
    // ahead of the document would have the roll read the next change from
    // anywhere as one that kept its notes.
    if (batch.keepsNotes) {
      this.requests.notesKept.update((n) => n + 1);
    }

    if (batch.immediate) {
      this.store.compileNow();
    }

    // A shown batch is a summons, as a shown reveal is: the source comes forward with the
    // change on screen and focus in the text, so the keyboard's undo reaches it at once.
    if (batch.show) {
      this.activate.emit();
      afterNextRender(
        () => {
          const { from } = this.view.state.selection.main;
          this.view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'center' }) });
          this.view.focus();
        },
        { injector: this.injector },
      );
    }
  }

  /** Flips word wrap without rebuilding the view. */
  protected toggleWordWrap(): void {
    const wrap = !this.wordWrap();
    this.wordWrap.set(wrap);
    this.view.dispatch({
      effects: this.wrapCompartment.reconfigure(wrap ? EditorView.lineWrapping : []),
    });
  }

  /**
   * Drops `insertion` in after the caret, padded so it cannot fuse with the text
   * beside it.
   *
   * **It never deletes.** A palette click means "add this", so unlike typing it
   * does not replace the selection — and it must not, because the previous click
   * left the argument it wrote selected for typing over. Two clicks in a row
   * would otherwise have the second eat the first's argument.
   *
   * **It never lands mid-command.** A caret inside `$EF $FF $28 $28` — which is
   * exactly where the previous click left it — advances to the end of that
   * command first. Splitting a hex run is never what was meant and never valid:
   * the bytes after the split become arguments of the command inserted into it.
   * The same rule keeps a click from cutting a note in half.
   *
   * MML is whitespace-separated, so the padding is decided from the characters
   * actually either side; inserting into open space adds nothing.
   */
  private insertAtCaret(insertion: Insertion): void {
    const doc = this.view.state.doc;
    const command = commandAt(this.store.tokens().commands, this.view.state.selection.main.to);
    const at = Math.min(
      Math.max(this.view.state.selection.main.to, command?.span.end ?? 0),
      doc.length,
    );

    const { before, after } = padAround(doc.toString(), at);
    const text = `${before}${insertion.text}${after}`;

    // The selection is named in the insertion's own coordinates, so it moves
    // with whatever padding was added in front of it.
    const anchor = at + before.length + (insertion.select?.start ?? insertion.text.length);
    const head = at + before.length + (insertion.select?.end ?? insertion.text.length);

    this.view.dispatch({
      changes: { from: at, insert: text },
      selection: EditorSelection.range(anchor, head),
      scrollIntoView: true,
    });
    this.view.focus();
  }

  /** Selects and centers `span`, clamped to the document as it stands now. */
  private revealSpan(span: { start: number; end: number }): void {
    this.view.dispatch({
      selection: this.selectionFor(span),
      effects: EditorView.scrollIntoView(span.start, { y: 'center' }),
    });
    this.view.focus();
  }

  /**
   * Selects `span` and nothing more — no scroll, no focus, no tab switch.
   *
   * Safe on a hidden view precisely because it measures nothing, which is what
   * lets it run inline rather than behind a render barrier. The update listener
   * carries the new selection out to `caret`, so the inspector follows.
   */
  private selectSpan(span: { start: number; end: number }): void {
    this.view.dispatch({ selection: this.selectionFor(span) });
  }

  /** The two of them clamp alike, so a quiet selection lands where a loud one would. */
  private selectionFor(span: { start: number; end: number }): { anchor: number; head: number } {
    const length = this.view.state.doc.length;
    const anchor = Math.min(span.start, length);
    return { anchor, head: clamp(span.end, span.start + 1, length) };
  }
}
