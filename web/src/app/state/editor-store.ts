/** The document and everything compiled from it: the debounced compile, diagnostics, stats, the budget, the walk, the SPC. */

import { VCMD } from '@amk/core/hardcoded-tables';
import { Service, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';

import { compiler } from '@amk/compiler';
import { type Command, commandAt, tokenize } from '@amk/tokens';
import type { CommandAddress, CompileResult, Diagnostic, NoteAddress, Span } from '@amk/core/types';
import type { BrrSample } from '@amk/spc/brr';
import { buildSpc, SpcExportError, spcFilename } from '@amk/spc/export';
import { ARAM_SIZE, type AramBudget, computeBudget } from '@amk/spc/layout';
import {
  type SongTimeline,
  type WalkNote,
  unreachableChannels,
  walkSong,
} from '@amk/spc/song-walk';
import { readLoops } from '@amk/tokens/commands/loops';
import { readRemote, remoteAt } from '@amk/tokens/commands/remote';
import { echoHazards } from '@amk/tokens/echo-hazards';
import { commandHazards } from '@amk/tokens/command-hazards';
import { remoteHazards } from '@amk/tokens/remote-hazards';
import { arpeggioCounts } from '@amk/tokens/arpeggio-count';
import { hasDialectMarker, songTarget } from '@amk/tokens/dialect';
import { commandsInForceOf } from './commands-in-force';
import { type TimelineCommand, commandTimeline } from './command-timeline';
import { type SongClock, songClock } from './song-clock';
import { bankLists } from './bank-lists';
import { ClockMeasurer, tempoDiagnostic } from './clock-measurer';
import { pitchEnvelopeCuts } from './pitch-envelope-cut';
import { pitchRange } from './pitch-range';
import { silentArpeggioNotes } from './silent-arpeggio';
import { readAheadHangs, readAheadMisreads } from './read-ahead-hang';
import { silentNotes } from './silent-notes';
import { repeatSettings, repeatTempo } from './repeat-carry';
import { caretPosition, downloadBlob, errorMessage, hex4 } from '../util/format';
import { storedZip } from '../util/zip';
import { dropHeld, keepDraft, openDraft, parsing, settleDraft } from './draft-guard';
import { DriverStore } from './driver-store';
import { SAMPLE_SONG } from './sample-song';
import { SampleStore } from './sample-store';
import { Suppressions } from './suppressions';

/** How long typing pauses before a compile fires. */
const DEBOUNCE_MS = 150;

export type StatusKind = 'ok' | 'info' | 'error' | 'busy';

export interface Status {
  kind: StatusKind;
  text: string;
}

/**
 * What {@link EditorStore.commandsInForce} answers while there is no walk to read.
 *
 * The same function every time, and it has to be: a computed notifies on a new
 * value, so returning a fresh closure per keystroke would rebuild the piano
 * roll's whole mark list on every one of them — the thing its two clocks exist
 * to avoid.
 */
const NOTHING_IN_FORCE = (): readonly Command[] => [];

@Service()
export class EditorStore {
  private readonly drivers = inject(DriverStore);
  private readonly library = inject(SampleStore);
  private readonly measurer = inject(ClockMeasurer);
  private readonly suppressions = inject(Suppressions);

  /** The stored draft as startup found it, read once, before anything parses it. */
  private readonly opened = openDraft();

  /**
   * The source as typed. The editor's CodeMirror document is the text
   * authority: this signal is written only from the editor's update listener
   * (via {@link edit}), and programmatic changes reach the document through
   * {@link replace} rather than by writing here — one-way sync, so there is no
   * mirror to feed back through.
   */
  readonly source = signal(this.opened.text ?? SAMPLE_SONG);

  /** A draft the last page froze on, kept aside until the porter opens or discards it. */
  readonly held = signal(this.opened.held);
  readonly caret = signal(0);

  /**
   * The document's own selection, ordered, written from the same update listener
   * as {@link caret} — which is its head.
   *
   * A range as well as a point because the palette's two bracket forms go round
   * a run of music rather than landing at a point, and an empty range is how the
   * editor says there is nothing to put brackets round.
   */
  readonly selection = signal<{ start: number; end: number }>(
    { start: 0, end: 0 },
    // By value: the listener writes a fresh object on every caret move, and the
    // two palettes' bracket verdicts hang off this.
    { equal: (a, b) => a.start === b.start && a.end === b.end },
  );

  /**
   * The text the compiler last ran on. It lags `source` by the typing debounce,
   * which is why the two are separate signals: the editor stays responsive at
   * keystroke speed while compilation runs at most every {@link DEBOUNCE_MS}.
   */
  private readonly committed = signal(this.source());
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** `null` until a driver supplies a load address — never a guessed one. */
  private readonly compilation = computed(() => {
    const driver = this.drivers.driver();
    if (!driver) {
      return null;
    }

    const started = performance.now();
    const result = parsing(() =>
      compiler.compile({
        source: this.committed(),
        aramAddress: driver.manifest.localPos,
        options: this.compileOptions(),
      }),
    );
    return {
      result,
      elapsedMs: performance.now() - started,
      aramAddress: driver.manifest.localPos,
      text: this.committed(),
    };
  });

  /**
   * What the sample library holds, and what the user asked to be done with it.
   * A compiler that does not understand these keys ignores them, per the
   * `CompileRequest.options` contract. Read inside {@link compilation}, so the
   * compile tracks the library.
   */
  private compileOptions(): Record<string, unknown> {
    return {
      sampleNames: this.library.compilerNames(),
      sampleGroups: this.library.groups(),
      importantSamples: this.library.importantSamples(),
      optimizeSampleUsage: this.library.optimize(),
    };
  }

  readonly result = computed<CompileResult | null>(() => this.compilation()?.result ?? null);
  readonly aramAddress = computed(() => this.compilation()?.aramAddress ?? null);

  /**
   * The text {@link result} was compiled from. The playhead compares it against
   * {@link source} to know whether what the editor shows is what is audible —
   * usually by reference, since {@link edit} commits the same string instance.
   */
  readonly compiledText = computed(() => this.compilation()?.text ?? null);

  /**
   * What the compiler divided every note length by (`#halvetempo`, `#option dividetempo`).
   * `divideByTempoRatio` (`parser.ts:721`) does nothing below `#amk 4`, whatever the directives say.
   */
  readonly tempoRatio = computed(() =>
    songTarget(this.tokens()).amkVersion >= 4 ? (this.result()?.stats?.tempoRatio ?? 1) : 1,
  );

  /** The song as a timeline of notes on ticks, for the piano roll. */
  readonly timeline = computed<SongTimeline | null>(() => {
    const compiled = this.compilation();
    const data = compiled?.result.data;
    return data ? parsing(() => walkSong(data, compiled.aramAddress)) : null;
  });

  /**
   * Ticks to seconds, predicted — `null` when the walk cannot say.
   *
   * Built off {@link timeline} rather than off `stats`, because the compiler
   * abandons the whole of a song's length over a tempo fade or a `t` that runs
   * more than once, and the walk does not. See `song-clock.ts`.
   */
  private readonly predictedClock = computed<SongClock | null>(() => songClock(this.timeline()));

  /**
   * Ticks to seconds, measured where possible and predicted where not.
   *
   * The prediction prices every tick at the tempo the song asked for, and the
   * driver does not always manage it — at `t254` on eight channels it runs at
   * under half the requested rate. `measure-clock.ts` says why no formula can
   * fix that and the emulator has to be watched instead.
   *
   * The prediction stands only until the first measurement lands, and after that
   * the previous measurement stands rather than the prediction: an edit moves
   * the tick count a little, where the prediction is wrong by up to a factor of
   * two on exactly the songs this exists for. Both ends clamp, so a measurement
   * that covers slightly fewer ticks than the song now has costs the readout the
   * difference and nothing more. The two have the same shape on purpose, so
   * nothing downstream knows which it holds.
   */
  readonly clock = computed<SongClock | null>(
    () => this.measurer.measured()?.clock ?? this.predictedClock(),
  );

  /**
   * Errors first, then by position — the order you want to fix them in.
   *
   * Two sources, running at different speeds on purpose. The compiler's come off `committed` and so
   * lag by the typing debounce; the echo hazards and the command hazards are scanned from
   * {@link tokens}, which does not, so a runaway echo or a stranded `$DD` is reported by the very
   * keystroke or paste that writes it. A warning about what the song will do the moment you press
   * play is not worth holding back 150 ms, and the compiler has no opinion to offer anyway: it
   * copies `$F5` through on its length alone, because `Music.cpp` has no `$F5` code to port.
   */
  readonly allDiagnostics = computed<Diagnostic[]>(() => {
    const order = { error: 0, severe: 1, warning: 2, info: 3 } as const;
    const timeline = this.timeline();
    const compiled = this.compilation();
    const instruments = this.drivers.instruments();
    const all = [
      ...(this.result()?.diagnostics ?? []), // Compiler diagnostics
      ...echoHazards(this.tokens().commands), // Echo hazard diagnostics
      ...commandHazards(this.tokens()), // Bytes that compile clean and then break the song
      ...arpeggioCounts(this.tokens(), this.source()), // An $FB count that disagrees with its notes
      ...remoteHazards(this.source(), this.tokens()), // Remote code of no type, or with nothing in it
      ...(timeline ? unreachableChannels(timeline, this.result()?.noteMap ?? []) : []), // Unreachable notes in channels
      ...(timeline ? repeatTempo(timeline, this.result()?.commandMap ?? []) : []), // A tempo that carries into the repeat
      ...(timeline && compiled ? repeatSettings(timeline, compiled) : []), // Settings that carry into the repeat
      ...(timeline && compiled && instruments
        ? pitchRange(timeline, compiled.result, instruments)
        : []), // Notes, vibratos and arpeggios past what the instrument can play
      ...(timeline ? silentArpeggioNotes(timeline, this.result()?.noteMap ?? []) : []), // Notes an arpeggio never keys on
      ...(timeline ? pitchEnvelopeCuts(timeline, this.result()?.noteMap ?? []) : []), // Notes that key off before an $EC brings them in
      ...(timeline ? silentNotes(timeline, this.result()?.noteMap ?? []) : []), // Notes whose volume works out to 0
      ...(timeline && compiled ? readAheadHangs(timeline, compiled) : []), // A tremolo depth that freezes the song
      ...(timeline && compiled ? readAheadMisreads(timeline, compiled) : []), // One that keys a note off at the wrong time
      ...bankLists(this.source(), this.tokens(), this.library.splitBanks()), // A bank the library holds as separate samples
      // The driver cannot keep up with the tempo. It stands on the last
      // measurement rather than only on one taken from the current bytes, which
      // is what stops it blinking out on every keystroke; the span comes from
      // the undebounced scan, so it still points at the tempo command as written.
      ...tempoDiagnostic(this.measurer.measured(), this.tempoSpan()),
    ];
    return all.sort((a, b) => order[a.severity] - order[b.severity] || a.span.start - b.span.start);
  });

  /**
   * {@link allDiagnostics} less every one whose code the porter has suppressed, which is what the
   * Problems list, its counts and the editor's underlines show. An error is never suppressed.
   */
  readonly diagnostics = computed<Diagnostic[]>(() => {
    const suppressed = this.suppressions.codes();
    const all = this.allDiagnostics();
    return suppressed.size === 0
      ? all
      : all.filter((d) => d.severity === 'error' || !suppressed.has(d.code));
  });

  /** How many diagnostics {@link diagnostics} leaves out. */
  readonly suppressedCount = computed(
    () => this.allDiagnostics().length - this.diagnostics().length,
  );

  /** The `t` or `$E2`/`$E3` that set the rate, or the top of the document. */
  private tempoSpan(): Span {
    const command = this.tokens().commands.find(
      (c) =>
        c.vcmd === VCMD.Tempo ||
        c.vcmd === VCMD.TempoFade ||
        (c.vcmd === undefined && c.kind === 't'),
    );
    return command?.span ?? { start: 0, end: 0, line: 1 };
  }

  /**
   * The command map by ARAM address, which is how the walk names a command.
   * The sibling of {@link notesByAddress}, and what turns `WalkNote.origins`
   * back into the text a command was written as.
   */
  private readonly commandsByAddress = computed<ReadonlyMap<number, CommandAddress>>(
    () => new Map((this.result()?.commandMap ?? []).map((entry) => [entry.address, entry])),
  );

  /**
   * The note map by ARAM address, which is how the walk names a note. Built
   * once here because three readers key into it — the roll for a note's written
   * pitch and its source, and {@link unreachableSpans}.
   */
  readonly notesByAddress = computed<ReadonlyMap<number, NoteAddress>>(
    () => new Map((this.result()?.noteMap ?? []).map((entry) => [entry.address, entry])),
  );

  /**
   * The commands acting on a note, exactly — a lookup rather than a map. The
   * join itself is `commands-in-force.ts`, so `walktest` can pin it end to end;
   * this holds it to the current scan and compile.
   *
   * Empty for every note while the editor has moved past the text that compiled:
   * a span into a document that has changed points at the wrong thing, which is
   * the same test the roll's tooltip and its clicks take.
   */
  readonly commandsInForce = computed<(note: WalkNote) => readonly Command[]>(() => {
    if (this.compiledText() !== this.source()) {
      return NOTHING_IN_FORCE;
    }

    return commandsInForceOf({
      index: this.tokens(),
      text: this.source(),
      commands: this.commandsByAddress(),
      notes: this.notesByAddress(),
    });
  });

  /**
   * Every command that takes effect, and the tick it runs at — the roll's
   * command lane. The rule itself is `command-timeline.ts`, so `walktest` can pin
   * it; this holds it to the current scan and compile.
   *
   * Empty while the editor has moved past the text that compiled, for the reason
   * {@link commandsInForce} is: a span into a document that has changed points at
   * the wrong thing. Past that guard {@link tokens} *is* the compiled text's scan,
   * so nothing here needs a second one held back to the compile.
   */
  readonly commandTimeline = computed<readonly TimelineCommand[]>(() => {
    const timeline = this.timeline();
    if (!timeline || this.compiledText() !== this.source()) {
      return [];
    }

    return commandTimeline({
      timeline,
      index: this.tokens(),
      commands: this.commandsByAddress(),
    });
  });

  /** The notes the song is too short to reach, for the editor to underline. */
  readonly unreachableSpans = computed<readonly Span[]>(() => {
    const timeline = this.timeline();
    if (!timeline || timeline.unreachable.length === 0) {
      return [];
    }

    const byAddress = this.notesByAddress();
    return timeline.unreachable
      .map((address) => byAddress.get(address)?.span)
      .filter((span) => span !== undefined);
  });

  private readonly errorCount = computed(
    () => this.diagnostics().filter((d) => d.severity === 'error').length,
  );

  /** The sample set every export and budget is measured against. */
  private readonly samples = computed(() => {
    const result = this.result();
    if (result?.sampleList) {
      return this.library.resolve(result.sampleList, result.stats?.sampleGroups);
    }

    return this.library.stock();
  });

  /**
   * Which of the stock sets the song's `#samples` takes: `default` when it names `#default` or
   * no `#samples` at all, `optimized` when it names `#optimized`, `mixed` for both, and `none`
   * when its `#samples` names no group.
   */
  readonly stockGroup = computed<'default' | 'optimized' | 'mixed' | 'none'>(() => {
    const groups = this.result()?.stats?.sampleGroups ?? [];
    const plain = groups.includes('default');
    const optimized = groups.includes('optimized');
    if (plain && optimized) {
      return 'mixed';
    }

    return optimized ? 'optimized' : plain ? 'default' : 'none';
  });

  /**
   * The samples the song is built with, by SRCN — the directory's order — with
   * the bytes each takes in ARAM, for the Song Inspector to name what it hears.
   */
  readonly sampleSet = computed(() =>
    this.samples().map((sample) => ({ name: sample.sampleName, bytes: sample.data.length })),
  );

  /**
   * An echo delay being dragged, before the document has it.
   *
   * The echo buffer is the largest single thing a song can spend ARAM on — 2 KiB
   * per step of `$F1`'s first argument — so the delay control is really an
   * allocator, and the number it moves lives in the output pane rather than
   * beside it. Set from the inspector; nobody else may write it.
   *
   * A `linkedSignal` over {@link result}, so it clears itself the moment a
   * compile has seen the real value — the same self-clearing the command
   * inspector's own `dragPreview` uses, and for the same reason: there is no
   * drag-ended event to forget, and it cannot be left showing a delay the song
   * does not have.
   */
  readonly echoDelayPreview = linkedSignal<CompileResult | null, number | null>({
    source: () => this.result(),
    computation: () => null,
  });

  readonly budget = computed<AramBudget | null>(() => {
    const driver = this.drivers.driver();
    if (!driver) {
      return null;
    }

    const result = this.result();
    return computeBudget(
      driver,
      this.samples(),
      result?.data?.length ?? 0,
      this.echoDelayPreview() ?? result?.stats?.echoBufferSize ?? 0,
    );
  });

  readonly freeLabel = computed(() => {
    const budget = this.budget();
    if (!budget) {
      return '';
    }

    if (budget.overflowBytes > 0) {
      return $localize`:@@status.over-by-b:status.over-by-b ${budget.overflowBytes.toLocaleString()}:count: ${hex4(budget.overflowBytes)}:hex:`;
    }

    const percent = ((budget.freeBytes / ARAM_SIZE) * 100).toFixed(0);
    return $localize`:@@status.b-free:status.b-free ${budget.freeBytes.toLocaleString()}:count: ${hex4(budget.freeBytes)}:hex: ${percent}:percent:`;
  });

  readonly caretLabel = computed(() => {
    const { line, column } = caretPosition(this.source(), this.caret());
    return $localize`:@@status.ln-col:status.ln-col ${line}:line: ${column}:column:`;
  });

  /** `#amk 4`, `#am4`, `#amm` — the dialect the song compiles as, as it is written. */
  readonly dialect = computed(() => {
    const target = songTarget(this.tokens());
    if (target.program === 1) {
      return '#am4';
    }

    return target.program === 2 ? '#amm' : `#amk ${target.amkVersion}`;
  });

  /**
   * Whether that dialect is a guess. A song with no marker at all is an error in
   * AddmusicK (AMK0002) but scans as `#amk 4`, so saying which of the two this
   * is keeps it from looking like a fact.
   */
  readonly dialectAssumed = computed(() => !hasDialectMarker(this.tokens(), this.source()));

  /**
   * The source scanned into tokens and commands.
   *
   * Off `source` rather than `committed`, deliberately: the inspector follows
   * the caret, and a caret that has moved to a command the compiler has not
   * seen yet would otherwise inspect the wrong thing for {@link DEBOUNCE_MS}.
   * Scanning is a single linear pass over a few kilobytes, which is cheap
   * enough to redo per keystroke — unlike compiling, which is why that one is
   * debounced and this one is not.
   */
  readonly tokens = computed(() => parsing(() => tokenize(this.source())));

  /**
   * The scan of {@link compiledText}, which the compiler's spans index: {@link tokens} itself
   * while the compile has caught up, and a scan of its own only while typing is ahead of it.
   */
  readonly compiledTokens = computed(() => {
    const text = this.compiledText();
    if (text === null) {
      return null;
    }

    return text === this.source() ? this.tokens() : parsing(() => tokenize(text));
  });

  /** The command the caret is in, which the command inspector renders. */
  readonly commandAtCaret = computed(() => commandAt(this.tokens().commands, this.caret()));

  /**
   * The song's loop structure, off the same undebounced scan {@link tokens} is.
   *
   * Here rather than in each panel because three of them ask on every keystroke —
   * the two palettes, for what a bracket may go round, and the inspector, for
   * what construct the caret is in — and one pass answers all three.
   */
  readonly loops = computed(() => readLoops(this.source(), this.tokens()));

  /** Every remote code call and reset, off the same scan — a call raises no `Command`. */
  readonly remotes = computed(() => readRemote(this.source(), this.tokens()));

  /** The remote call or reset whose text the caret is in, which the inspector renders. */
  readonly remoteAtCaret = computed(() => remoteAt(this.remotes(), this.caret()));

  /**
   * The `#instruments` entry the caret is in, if any.
   *
   * Needed alongside {@link commandAtCaret} rather than derived from it: most of
   * an entry is not a command at all. `"kick.brr" $FF $E0 $B8 $02 $F0` is a
   * string token and five `hexArg`s, and `gather` builds commands from neither —
   * so a caret anywhere in that line finds nothing, and the entry editor would
   * be reachable only for the `@n` and `nXX` sample forms, which do happen to
   * scan as commands. End-*inclusive*, like `commandAt`: a `Span` is half-open,
   * so a caret resting immediately after the entry is one past `span.end` and
   * would otherwise find nothing to edit.
   */
  readonly instrumentAtCaret = computed(() => {
    const at = this.caret();
    return (
      this.tokens().instruments.find((entry) => at >= entry.span.start && at <= entry.span.end) ??
      null
    );
  });

  /** Set by actions that report outside compilation, such as export — see {@link fail} and {@link say}. */
  private readonly override = signal<Status | null>(null);

  readonly status = computed<Status>(() => {
    const override = this.override();
    if (override) {
      return override;
    }

    const driverError = this.drivers.loadError();
    if (driverError) {
      return { kind: 'error', text: driverError };
    }

    if (!this.drivers.ready()) {
      return { kind: 'busy', text: $localize`:@@status.loading-driver:status.loading-driver` };
    }

    const compilation = this.compilation();
    if (!compilation) {
      return {
        kind: 'busy',
        text: $localize`:@@status.waiting-for-a-driver:status.waiting-for-a-driver`,
      };
    }

    const { result, elapsedMs } = compilation;
    if (result.ok && result.data) {
      return {
        kind: 'ok',
        text: $localize`:@@status.bytes-ms:status.bytes-ms ${result.data.length}:length: ${hex4(result.data.length)}:hex: ${elapsedMs.toFixed(1)}:elapsedMs:`,
      };
    }

    const errors = this.errorCount();
    return {
      kind: 'error',
      text:
        errors === 1
          ? $localize`:@@status.errors.one:status.errors.one`
          : $localize`:@@status.errors.other:status.errors.other ${errors}:errors:`,
    };
  });

  /** Compilation is gated on a driver, so every producing action is too. */
  readonly canCompile = computed(() => this.drivers.ready());
  readonly canDownload = computed(() => this.result()?.ok === true && this.result()?.data !== null);

  /** The library files the song's `#samples` asks for, before optimisation emptied any. */
  readonly requestedFiles = computed<ReadonlySet<string>>(
    () =>
      new Set((this.result()?.stats?.sampleNames ?? []).map((name) => this.library.fileOf(name))),
  );

  /** Those of {@link requestedFiles} the song plays, as opposed to merely including. */
  readonly playedFiles = computed<ReadonlySet<string>>(
    () =>
      new Set(
        (this.result()?.stats?.usedSampleNames ?? []).map((name) => this.library.fileOf(name)),
      ),
  );

  /**
   * The files a reset of the library leaves: those of {@link playedFiles}, or, where an error can have
   * hidden some of them, every one the text names, by itself or through its bank.
   */
  readonly filesInUse = computed<ReadonlySet<string>>(() => {
    const played = this.playedFiles();
    const text = this.source();
    if (this.result()?.ok || text.trim() === '') {
      return played;
    }

    const named = this.library.files().flatMap(({ name }) => (text.includes(name) ? [name] : []));
    const banked = [...this.library.splitBanks()].flatMap(([bank, slots]) =>
      text.includes(bank) ? slots.filter((name) => name !== null) : [],
    );
    return new Set([...played, ...named, ...banked]);
  });

  /**
   * The song's own files: every upload or replaced file the song asks for, which a porter takes to
   * AddmusicK beside the MML.
   */
  readonly songFiles = computed(() => {
    const requested = this.requestedFiles();
    return this.library
      .files()
      .filter((file) => file.source !== 'stock' && file.error === null && requested.has(file.name));
  });

  /** The name every export of this song shares, before its extension. */
  readonly fileStem = computed(() =>
    spcFilename(this.result()?.stats?.tags ?? {}).replace(/\.spc$/, ''),
  );

  constructor() {
    // Sanctioned effect: the draft guard's mark is cleared once the compile has
    // caught up with the document, or once there is no driver to compile with.
    effect(() => {
      if (this.compiledText() === this.source() || this.drivers.loadError()) {
        untracked(settleDraft);
      }
    });

    // Sanctioned effect: the compiled bytes drive an imperative sink, the
    // measuring worker. Idle-triggered rather than per-compile, because a
    // typing burst produces a compile every 150 ms and each measurement is a
    // whole pass of emulation — there is no point measuring a song the next
    // keystroke will replace.
    effect(() => {
      const compiled = this.compilation()?.result.data != null;
      const stats = this.result()?.stats;
      const passTicks = stats ? stats.introTicks + stats.loopTicks : 0;
      // The measurer needs the assembled SPC, which needs the resolved sample
      // set — so it is handed a way to build one rather than reaching for it.
      untracked(() => this.measurer.schedule(compiled, passTicks, () => this.assembleSpc()));
    });
  }

  // --- editing --------------------------------------------------------------

  /** Records a keystroke, and schedules the compile it will trigger. */
  edit(text: string): void {
    // Saved here rather than by an effect: the guard's mark has to be on disk
    // before the next tick parses the text.
    keepDraft(text);
    this.source.set(text);
    this.override.set(null);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.committed.set(text), DEBOUNCE_MS);
  }

  /** Compiles immediately, cancelling any pending debounce. */
  compileNow(): void {
    clearTimeout(this.timer);
    this.override.set(null);
    this.committed.set(this.source());
  }

  /**
   * Compiles a text that is not the document, exactly as the document is
   * compiled. For a writer that has to read back text it has not committed yet. `at` loads it
   * somewhere other than the driver's slot, which the optimizer reads a song too long for it at.
   */
  compileText(
    text: string,
    extraSamples: readonly string[] = [],
    at?: number,
  ): { result: CompileResult; aramAddress: number } | null {
    const driver = this.drivers.driver();
    if (!driver) {
      return null;
    }

    const aramAddress = at ?? driver.manifest.localPos;
    const options = this.compileOptions();
    // Samples the text brings that the library does not hold yet, such as an import's.
    if (extraSamples.length > 0) {
      options['sampleNames'] = [...this.library.compilerNames(), ...extraSamples];
    }

    return {
      result: parsing(() => compiler.compile({ source: text, aramAddress, options })),
      aramAddress,
    };
  }

  /** Forgets the held-back draft, once it is opened or discarded. */
  dropHeld(): void {
    this.held.set(null);
    dropHeld();
  }

  // --- outputs --------------------------------------------------------------

  /**
   * Assembles a playable SPC from the current compilation.
   *
   * Deliberately a method rather than a `computed`: building one copies the full
   * 64 KiB ARAM image plus every sample, which is wasted work on each keystroke
   * when nothing is playing and nothing is being exported.
   *
   * Always the whole song. Channel mutes are applied to the running emulator
   * rather than baked in here, so preview and export build the same bytes.
   */
  assembleSpc(): Uint8Array | null {
    const result = this.result();
    if (!result) {
      return null;
    }

    try {
      return this.spcFor(result, this.samples());
    } catch (error) {
      this.override.set({ kind: 'error', text: errorMessage(error) });
      return null;
    }
  }

  /**
   * The note previewer's SPC: {@link assembleSpc}'s, with every sample the song names, those
   * optimization blanked included, so a note on an instrument the song does not play yet has its
   * sample. The song's own where they do not all fit.
   */
  auditionSpc(): Uint8Array | null {
    const result = this.result();
    const names = result?.stats?.sampleNames ?? [];
    if (result?.sampleList && names.length > 0) {
      try {
        return this.spcFor(result, this.library.resolve(names, result.stats?.sampleGroups));
      } catch (error) {
        if (!(error instanceof SpcExportError)) {
          throw error;
        }
      }
    }

    return this.assembleSpc();
  }

  /**
   * A playable SPC from a compile of any text — {@link compileText}'s, say — built as the
   * document's is. `null` before the driver loads or for a failed compile; throws
   * `SpcExportError` where the song does not fit.
   */
  spcFor(result: CompileResult, samples?: readonly BrrSample[]): Uint8Array | null {
    const driver = this.drivers.driver();
    if (!driver || !result.ok || !result.data) {
      return null;
    }

    return buildSpc({
      songData: result.data,
      driver,
      samples: [
        ...(samples ??
          (result.sampleList
            ? this.library.resolve(result.sampleList, result.stats?.sampleGroups)
            : this.library.stock())),
      ],
      tags: result.stats?.tags,
      seconds: result.stats?.tagSeconds,
      echoBufferSize: result.stats?.echoBufferSize,
    }).spc;
  }

  /** Compiles first, as {@link downloadSpc} does, so a pending edit is in the file. */
  downloadBin(): void {
    this.compileNow();
    const result = this.result();
    if (!result?.ok || !result.data) {
      this.override.set({
        kind: 'error',
        text: $localize`:@@status.cannot-export-song-has-errors:status.cannot-export-song-has-errors`,
      });
      return;
    }

    const name = (result.stats?.tags.title ?? 'song').replace(/[^\w.-]+/g, '_');
    downloadBlob(`${name}.bin`, result.data);
  }

  /**
   * Both exports compile at the driver's load address, so the `.bin` and the
   * song inside the `.spc` are always the same bytes.
   */
  downloadSpc(): void {
    this.compileNow();
    const spc = this.assembleSpc();
    if (!spc) {
      this.override.set({
        kind: 'error',
        text: $localize`:@@status.cannot-export-song-has-errors:status.cannot-export-song-has-errors`,
      });
      return;
    }

    downloadBlob(spcFilename(this.result()?.stats?.tags ?? {}), spc);
    this.override.set({
      kind: 'ok',
      text: $localize`:@@status.spc-written-bytes:status.spc-written-bytes ${spc.length.toLocaleString()}:count:`,
    });
  }

  /** The MML, the `.spc` and the song's own samples under `samples/`, as AddmusicK lays them out. */
  downloadZip(): void {
    this.compileNow();
    const spc = this.assembleSpc();
    if (!spc) {
      this.override.set({
        kind: 'error',
        text: $localize`:@@status.cannot-export-song-has-errors:status.cannot-export-song-has-errors`,
      });
      return;
    }

    const stem = this.fileStem();
    const files = [
      { name: `${stem}.txt`, bytes: new TextEncoder().encode(this.source()) },
      { name: `${stem}.spc`, bytes: spc },
      ...this.songFiles().map((file) => ({ name: `samples/${file.name}`, bytes: file.bytes })),
    ];
    downloadBlob(`${stem}.zip`, storedZip(files));
    this.override.set({
      kind: 'ok',
      text: $localize`:@@status.zip-written-files:status.zip-written-files ${files.length}:count:`,
    });
  }

  fail(text: string): void {
    this.override.set({ kind: 'error', text });
  }

  /** Reports an action that finished, as an export does. */
  succeed(text: string): void {
    this.override.set({ kind: 'ok', text });
  }

  /** Reports an action still under way, as a `.wav` render is. */
  working(text: string): void {
    this.override.set({ kind: 'busy', text });
  }

  /**
   * Says why an action did nothing, where nothing went wrong — a note not
   * sounded because the mixer has its channel silenced, say. Not `fail`, which
   * paints the line as an error, and not `ok`, which reads as a success.
   */
  say(text: string): void {
    this.override.set({ kind: 'info', text });
  }

  /**
   * Drops a {@link say} hint that has stopped being true — the action it
   * explained having since succeeded. Only `info`, which is advice about the
   * last action and is superseded by the next one; an error outlives the action
   * that raised it and is cleared by editing, as it always was.
   */
  clearHint(): void {
    if (this.override()?.kind === 'info') {
      this.override.set(null);
    }
  }
}
