---
paths:
  - 'web/src/app/state/{editor-store,editor-requests,driver-store,draft-guard,song-kit}.ts'
  - 'web/src/app/held-song-banner/**'
  - 'web/src/app/editor/codemirror/**'
  - 'web/src/app/editor/views/source-view/**'
---

# State spine and the source view

Read before changing `EditorStore`, `EditorRequests`, `DriverStore` or the CodeMirror
adapter. The sample library is `samples.md`. `web/CLAUDE.md` has the reasoning behind the write-back path
("Reaching into the editor"); this is what must stay true.

## `EditorStore` has two readings of the text, at two speeds

- **`source`** is the text as typed, written only by `edit()` from the source view's update
  listener. The CodeMirror document is the authority: nothing else writes `source`, and a
  programmatic change reaches the document through `EditorRequests`.
- **The scan is undebounced.** `tokens`, `commandAtCaret`, `loops`, `remotes`, `remoteAtCaret` and
  `instrumentAtCaret` are `computed` over `source`, so the inspector, the palettes and the hover
  agree with the document on every keystroke. Their spans index `source`.
- **The compile is debounced.** `edit()` copies the text into the private `committed` after
  `DEBOUNCE_MS`; `compilation` compiles that, and `result`, `timeline`, `clock`, `budget`,
  `commandsInForce`, `commandTimeline` and `unreachableSpans` hang off it. Their spans index
  `compiledText`, which may be one edit behind `source` — compare the two before trusting a compiled
  span against the document. `compileNow()` skips the wait.
- **One scan.** Commands are compared by identity (`planEdits`, `definedAt`), so everything takes
  them from `EditorStore.tokens()`; a second `tokenize` of the same text makes every such test
  false.
- `diagnostics` joins both speeds on purpose: the compiler's findings and the walk's `SST0500` lag,
  `echoHazards` and `commandHazards` come off the scan and do not.
- `compilation` is `null` until `DriverStore` has a driver; there is no fallback load address.
  `assembleSpc()` is a method, not a `computed`, because it copies 64 KiB and every sample.
  `auditionSpc()` is its image for the note previewer, with every sample the song names
  (`audition.md`).
- **A text is compiled one way** (`song-kit.ts`). `EditorStore.kit` is the driver, the compiler's options and the library's
  samples as plain data; `compileText`, `spcFor` and `SampleStore.resolve` go through its functions, and a worker is
  sent it to write an import (`import.md`). It has no Angular in it and nothing a clone would lose. A kit is new
  whenever the library changes. On the page a compile still goes through `parsing(...)`.

## A draft the page froze on is held back

Every parse runs on the main thread, so a song that hangs one would hang every reload once it was
saved. `draft-guard.ts` owns the draft's storage and a mark beside it.

- `edit()` saves the draft and sets the mark itself, not by an effect, so both are on disk before
  the next tick parses the text. Startup sets the mark too.
- The mark is cleared `SETTLE_MS` after the compile catches up with `source` (or the driver fails
  to load), unless an edit comes first. `pagehide` clears it as well, but only while no
  `parsing(...)` call is open: a parse the browser stopped leaves a live page that did not finish.
- A load that finds the mark opens `SAMPLE_SONG` and keeps the draft under the held key, which
  nothing parses. `EditorStore.held` carries it, and `held-song-banner` opens it through
  `EditorRequests.applyAll`, downloads it, or discards it.
- `compiler.compile`, `tokenize` and `walkSong` in `EditorStore` go through `parsing(...)`, so a
  new main-thread parse of the document belongs there too.

## Writing back goes through `EditorRequests`

`EditorRequests` injects nothing; it is a mailbox of signals the source view consumes. Only
`editor/views/source-view/` touches the CodeMirror view.

- `apply(edit)` is one splice and waits out the debounce, since a slider fires it per frame.
  `applyAll(edits, select, keepsNotes)` is a whole gesture in one transaction and one undo step;
  its ranges must not overlap, and it sets `immediate`, on which the view calls `compileNow()`.
  Both ignore a `null` edit.
  `applyAll`'s `library` is sample files that change with the text and are undone with it
  (`samples.md`); a batch that carries one lands even with no edits.
- Every edit carries `expect`, the text it believes is in the span. The view compares before
  dispatching, so a stale span is an edit that does not take rather than a corrupted document.
  Build edits with `@amk/tokens/edits`, never by slicing strings in a panel.
- `insert()` types a snippet at the view's own selection; `reveal` selects a span, and its `show`
  flag says whether the source tab is brought forward.
- The inspector's panels commit through `CommitAudition`, which forwards here and replays the
  selected note.
- The source view is hidden with `[class.hidden]`, never destroyed, so these effects run while
  another tab is in front.

## The CodeMirror adapter

Only `editor/codemirror/` and `source-view.ts` import CodeMirror. `mml-language.ts` wraps
`@amk/tokens`' `step`/`startState`/`copyState` and adds no `blankLine` or `indent`, either of which
would colour a document differently from `tokenize`. `span-marks.ts` is the decoration field
`playhead.ts`, `unreachable.ts` and `link-jump.ts` share. `link-jump.ts` is every Ctrl+click in the
text: what is under the pointer while Ctrl is held is underlined with a pointer cursor, and a click
follows it. What is a link is `source-view/source-links.ts`' to say: a custom instrument, which asks
for a shown `reveal` of its `#instruments` entry, and a sample's name in `#samples` or `#instruments`,
which sets `revealSample`. A name the library does not have is no link. `mml-search.ts` is `@codemirror/search` with its panel
replaced by `search-bar/`, an Angular component made through `createPanel`, and its keymap by
`SEARCH_KEYS`, which are stock VS Code's. It also turns on multiple selections, and everything
outside the view reads `selection.main`. `soft-tab.ts` owns Tab, Shift+Tab, Ctrl+] and Ctrl+[:
spaces to 4-column stops, never a tab character. Tab never moves focus out of the text:
`defaultKeymap` goes in without Ctrl+M, and Esc-then-Tab is disarmed. `mml-theme.ts` uses only
`styles.css` variables, the source's colours on `--color-syn-*` tokens of their own.
