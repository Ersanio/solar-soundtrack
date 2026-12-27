import {
  Component,
  type ElementRef,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { DspTrace, TraceComparison, TraceDifference } from '@amk/core/dsp-trace';
import {
  type SpcImport,
  SpcError,
  type TraceImportWarning,
  keyOfDifference,
  readSpc,
  traceSeconds,
} from '@amk/import/spc';
import { Button } from '../../shared/button/button';
import { Modal } from '../../shared/modal/modal';
import { Section } from '../../shared/section/section';
import { Setting } from '../../shared/setting/setting';
import { StatTile } from '../../shared/stat-tile/stat-tile';
import { Audition } from '../../state/audition';
import { DriverStore } from '../../state/driver-store';
import { EditorRequests } from '../../state/editor-requests';
import { EditorStore } from '../../state/editor-store';
import { ImportWriter, type WriteJob } from '../../state/import-writer';
import { GROUPS, type Group, type WrittenSpc } from '../../state/import-writer/spc';
import { Mixer } from '../../state/mixer';
import { Playback } from '../../state/playback';
import { NO_CANDIDATE } from '../../state/import-writer/candidate';
import { SampleStore } from '../../state/sample-store';
import { stopAll } from '../../state/stop-all';
import { errorMessage } from '../../util/format';
import { ChannelChip } from '../import-dialog/channel-chip/channel-chip';
import { ChannelSlots } from '../import-dialog/channel-slots/channel-slots';
import { type Fact, FactList } from '../../shared/fact-list/fact-list';
import { stemOf } from '../import-dialog/file-stem';
import { ImportNotes } from '../import-dialog/import-notes/import-notes';
import { ImportOutcome, type Working } from '../import-dialog/import-outcome/import-outcome';
import { ImportPlayer } from '../import-dialog/import-player/import-player';
import { ImportPreview } from '../import-dialog/import-preview';
import { SPC_REFUSALS, SPC_SONG_PROBLEMS, spcDifferenceText } from '../import-dialog/import-text';
import { KeepGrid, type KeepRow } from '../import-dialog/keep-grid/keep-grid';
import { type ImportNote, spcNote, traceNote } from '../import-dialog/note-text';
import { SampleBudget } from '../resample/sample-budget/sample-budget';
import { keyName } from '../views/piano-roll/roll-layout';
import { SpcTracer } from './spc-tracer';

const DIFFERENCE_COLUMNS = 'grid gap-x-3 px-3 grid-cols-[3.5rem_3rem_3rem_minmax(0,1fr)]';
const SAMPLE_COLUMNS = 'grid gap-x-3 px-3 grid-cols-[2.5rem_minmax(0,1fr)_7rem_4rem]';

/** The differences on a page of the list. */
const DIFFERENCES_PAGE = 50;

/**
 * The Import dialog for an `.spc`. A song on an AddmusicK driver is decoded back to the text that
 * made it, and any other SPC rebuilt from what the sound chip played, on its own samples and
 * looped by the optimizer, on a worker. Either way the import is played beside the original
 * on another and held to it note by note, and the porter sees how alike they are before it
 * replaces the document.
 */
@Component({
  selector: 'amk-spc-import-dialog',
  imports: [
    Button,
    ChannelChip,
    ChannelSlots,
    FactList,
    ImportNotes,
    ImportOutcome,
    ImportPlayer,
    KeepGrid,
    Modal,
    SampleBudget,
    Section,
    Setting,
    StatTile,
  ],
  templateUrl: './spc-import-dialog.html',
  host: { class: 'contents' },
})
export class SpcImportDialog {
  private readonly store = inject(EditorStore);
  private readonly drivers = inject(DriverStore);
  private readonly library = inject(SampleStore);
  private readonly requests = inject(EditorRequests);
  private readonly playback = inject(Playback);
  private readonly audition = inject(Audition);
  private readonly mixer = inject(Mixer);

  private readonly modal = viewChild.required(Modal);
  private readonly differenceList = viewChild<ElementRef<HTMLElement>>('differences');

  protected readonly text = {
    heading: $localize`:@@import.spc.heading:import.spc.heading`,
    refused: $localize`:@@import.refused.heading:import.refused.heading`,
    cancel: $localize`:@@import.cancel:import.cancel`,
    close: $localize`:@@import.close:import.close`,
    nothing: $localize`:@@import.blocked.no-channels:import.blocked.no-channels`,
    listening: $localize`:@@import.spc.tracing:import.spc.tracing`,
    listeningOn: $localize`:@@import.spc.tracing.further:import.spc.tracing.further`,
    writing: $localize`:@@import.working.writing:import.working.writing`,
    comparing: $localize`:@@import.spc.working.comparing:import.spc.working.comparing`,
    stock: $localize`:@@import.spc.sample.stock:import.spc.sample.stock`,
    custom: $localize`:@@import.spc.sample.custom:import.spc.sample.custom`,
    notice: $localize`:@@import.spc.notice:import.spc.notice`,
    unplayable: $localize`:@@import.refuse.spc-unplayable:import.refuse.spc-unplayable`,
    fitted: $localize`:@@import.spc.fitted:import.spc.fitted`,
    plain: $localize`:@@import.spc.plain:import.spc.plain`,
    fittedWhy: $localize`:@@import.spc.fitted.detail:import.spc.fitted.detail`,
    exact: $localize`:@@import.spc.confidence.exact:import.spc.confidence.exact`,
    patched: $localize`:@@import.spc.confidence.patched:import.spc.confidence.patched`,
    likely: $localize`:@@import.spc.confidence.likely:import.spc.confidence.likely`,
  };

  protected readonly groups = GROUPS;
  protected readonly differenceColumns = DIFFERENCE_COLUMNS;
  protected readonly sampleColumns = SAMPLE_COLUMNS;

  protected readonly fileName = signal('');
  protected readonly refusal = signal<string | null>(null);
  private readonly read = signal<SpcImport | null>(null);
  /** The channels (decoded) or voices (rebuilt) kept. */
  protected readonly keep = signal<readonly boolean[]>(new Array<boolean>(8).fill(true));
  /** The stock set the porter picked, or `null` while the first one the song fits beside is taken. */
  private readonly groupChoice = signal<Group | null>(null);
  /** The stock set a rebuilt song is written with. */
  protected readonly group = computed(() => this.written()?.group ?? 'default');
  /** The original as the chip played it, once the worker has it. */
  private readonly original = signal<DspTrace | null>(null);
  private readonly tracing = signal(false);
  protected readonly comparison = signal<TraceComparison | null>(null);
  private readonly comparing = signal(false);
  protected readonly compareError = signal<string | null>(null);
  /** Whether the samples are listed; their count is told either way. */
  protected readonly showSamples = signal(true);
  protected readonly preview = signal<ImportPreview | null>(null);
  protected readonly previewError = signal<string | null>(null);
  private readonly tracer = new SpcTracer();
  /** The song the last comparison was asked for, so a late answer to an older one is dropped. */
  private compared: WrittenSpc | null = null;
  /** The last song a comparison came back for, or failed on. */
  private readonly judged = signal<WrittenSpc | null>(null);
  /** What each song written came to, for choices gone back to: the writer hands the same song out again. */
  private readonly comparisons = new WeakMap<WrittenSpc, TraceComparison>();

  /** The song the choices ask for, once there is something to write it from. */
  private readonly job = computed((): WriteJob<'spc'> | null => {
    const read = this.read();
    const kit = this.store.kit();
    // Not read for a decoded song, which is not written from it and so not again as it comes.
    const trace = read?.song ? null : this.original();
    if (!read || !kit || (!read.song && !trace)) {
      return null;
    }

    return {
      kit,
      source: { read, trace },
      choices: { keep: this.keep(), group: this.groupChoice(), notice: this.text.notice },
    };
  });
  private readonly writer = new ImportWriter('spc', this.job);
  /** The last song written: the text, what it says it could not write, and the SPC's samples it plays. */
  private readonly written = this.writer.written;

  /** Whether the song is decoded, its driver being one this reads, rather than rebuilt from the chip. */
  protected readonly decoded = computed(() => this.read()?.song != null);

  /** The AddmusicK whose song this is, or `null` for another engine's, which the porter need not be told. */
  private readonly engine = computed(() => {
    const recognition = this.read()?.recognition;
    return recognition?.engine === 'addmusick'
      ? $localize`:@@import.spc.engine.addmusick:import.spc.engine.addmusick ${recognition.version}:version:`
      : null;
  });

  private readonly confidence = computed(() => {
    const recognition = this.read()?.recognition;
    switch (recognition?.confidence) {
      case 'exact':
      case 'patched':
      case 'likely':
        return this.text[recognition.confidence];
      case 'none':
      case undefined:
        return null;
    }
  });

  /** The SPC's tags, and the driver where the import tells of it. */
  protected readonly facts = computed((): Fact[] => {
    const tags = this.read()?.file.tags;
    if (!tags) {
      return [];
    }

    const engine = this.engine();
    const driver: Fact[] = engine
      ? [
          {
            label: $localize`:@@import.spc.driver:import.spc.driver`,
            value: engine,
            detail: this.confidence(),
          },
        ]
      : [];
    const decoded: Fact[] = this.decoded()
      ? [
          {
            label: $localize`:@@import.spc.read-as:import.spc.read-as`,
            value: $localize`:@@import.spc.decoded:import.spc.decoded`,
            detail: $localize`:@@import.spc.decoded.detail:import.spc.decoded.detail`,
          },
        ]
      : [];
    const named: Fact[] = [
      { label: $localize`:@@import.spc.tag.title:import.spc.tag.title`, value: tags.title },
      { label: $localize`:@@import.spc.tag.game:import.spc.tag.game`, value: tags.game },
      { label: $localize`:@@import.spc.tag.artist:import.spc.tag.artist`, value: tags.artist },
      { label: $localize`:@@import.spc.tag.comment:import.spc.tag.comment`, value: tags.comment },
    ].filter((tag) => tag.value !== '');
    return [...named, ...driver, ...decoded];
  });

  private readonly candidate = computed(() => this.written()?.candidate ?? NO_CANDIDATE);

  protected readonly error = computed(() => this.writer.failure() ?? this.candidate().error);
  /** Whether there is a song to play. The last one stands while the next is written. */
  protected readonly playable = computed(() => this.candidate().song !== null);
  /**
   * Whether the song has still to be held to the original, which Import waits for. One that cannot be, the SPC
   * or the comparison having failed, is not waited for: the notes say so.
   */
  private readonly unjudged = computed(
    () =>
      this.playable() &&
      this.written() !== this.judged() &&
      (this.tracing() || this.original() !== null),
  );
  protected readonly canImport = computed(
    () => this.playable() && !this.writer.pending() && !this.unjudged(),
  );
  /** What the text could not take over, why the song is not decoded, and why it is not compared. */
  protected readonly notes = computed((): ImportNote[] => {
    const problem = this.read()?.songProblem;
    const uncompared = this.compareError();
    return [
      ...(problem
        ? [
            {
              text: $localize`:@@import.spc.not-decoded:import.spc.not-decoded`,
              detail: SPC_SONG_PROBLEMS[problem],
            },
          ]
        : []),
      ...this.writtenNotes(),
      ...(uncompared === null
        ? []
        : [
            {
              text: $localize`:@@import.spc.compare-failed:import.spc.compare-failed`,
              detail: uncompared,
            },
          ]),
    ];
  });

  /** What the writer could not take over. */
  private readonly writtenNotes = computed((): ImportNote[] => {
    const written = this.written();
    if (!written) {
      return [];
    }

    const counts = new Map<TraceImportWarning['code'], number>();
    for (const { code } of written.traceWarnings) {
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }

    return [
      ...written.decodeWarnings.map(spcNote),
      ...(written.reduced
        ? [
            {
              text: written.reduced === 'plain' ? this.text.plain : this.text.fitted,
              detail: this.text.fittedWhy,
            },
          ]
        : []),
      ...[...counts].map(([code, count]) => traceNote(code, count)),
    ];
  });

  /** Why there is no song to import: nothing kept. */
  protected readonly blocked = computed(() => {
    const rows = this.channelRows();
    return rows.length === 0 || rows.some((row) => row.on) ? null : this.text.nothing;
  });

  /** What the dialog is at, for the bar beside Import: an SPC being heard, its song written, or the two compared. */
  protected readonly working = computed((): Working | null => {
    const progress = this.tracer.progress();
    const fraction = progress?.fraction ?? 0;
    if (this.tracing()) {
      return { label: progress?.further ? this.text.listeningOn : this.text.listening, fraction };
    }

    if (this.writer.pending()) {
      return { label: this.text.writing, fraction: null };
    }

    return this.unjudged() ? { label: this.text.comparing, fraction } : null;
  });

  /** The bytes the song compiles to. */
  protected readonly songSize = computed(() => {
    const { bytes } = this.candidate();
    return bytes === null ? '–' : `${bytes.toLocaleString()} B`;
  });

  /** The song's own samples against what ARAM has for them. */
  protected readonly budget = computed(() => {
    const used = (this.written()?.files ?? []).reduce((sum, file) => sum + file.size, 0);
    const { free } = this.candidate();
    return free === null ? null : { used, available: Math.max(1, used + free) };
  });

  /** How many of the song's samples would replace a library file of the same name. */
  protected readonly replacing = computed(
    () => (this.written()?.files ?? []).filter((file) => this.library.has(file.name)).length,
  );

  /**
   * The notes each voice plays in one pass of the import, its loops counted out. A voice left out is
   * not in the song to be counted, so it keeps the count it had.
   */
  private readonly voiceNotes = linkedSignal<
    { read: SpcImport | null; notes: ReadonlyMap<number, number>; voices: readonly number[] },
    ReadonlyMap<number, number>
  >({
    source: () => ({
      read: this.read(),
      notes: this.candidate().channelNotes,
      voices: this.written()?.voiceMap ?? [],
    }),
    computation: ({ read, notes, voices }, previous) => {
      const counts = new Map(previous?.source.read === read ? previous.value : []);
      if (notes.size > 0) {
        for (const [voice, channel] of voices.entries()) {
          if (channel >= 0) {
            counts.set(voice, notes.get(channel) ?? 0);
          }
        }
      }

      return counts;
    },
  });

  protected readonly channelRows = computed((): KeepRow[] => {
    const read = this.read();
    if (!read) {
      return [];
    }

    const keep = this.keep();
    const map = this.written()?.voiceMap ?? [];
    const counts = this.voiceNotes();
    const heard = new Set(this.original()?.notes.map((note) => note.voice));
    return keep.flatMap((on, voice) => {
      if (read.song ? !read.song.channels[voice] : !heard.has(voice)) {
        return [];
      }

      const at = map[voice] ?? -1;
      return [
        {
          id: voice,
          name: $localize`:@@import.spc.voice:import.spc.voice ${voice}:number:`,
          on,
          disabled: false,
          notes: counts.get(voice) ?? null,
          channel: at >= 0 ? at : null,
        },
      ];
    });
  });

  /** The SPC's voice on each channel the song uses. */
  protected readonly slots = computed(
    () =>
      new Map(
        this.channelRows().flatMap(({ channel, name }): [number, string[]][] =>
          channel === null ? [] : [[channel, [name]]],
        ),
      ),
  );

  protected readonly sampleRows = computed(() => {
    const read = this.read();
    if (!read) {
      return [];
    }

    // A rebuilt song's hold the ones its directory pointed at only as it played.
    const written = this.written();
    const custom = new Set((written?.files ?? []).map((file) => file.name));
    const seen = new Set<string>();
    return (written?.samples ?? read.samples.samples).flatMap((sample) => {
      if (sample.kind === 'empty' || seen.has(sample.name)) {
        return [];
      }

      seen.add(sample.name);
      const stock = sample.kind === 'stock';
      if (!stock && !custom.has(sample.name)) {
        return [];
      }

      return [
        {
          srcn: sample.srcn.toString(16).toUpperCase().padStart(2, '0'),
          name: sample.name,
          stock,
          bytes: sample.data.length,
        },
      ];
    });
  });

  /** The samples the song brings of its own, which the import adds to the library. */
  protected readonly ownSamples = computed(() => this.written()?.files.length ?? 0);

  protected readonly score = computed(() => {
    const comparison = this.comparison();
    return comparison === null ? null : Math.round(comparison.score * 1000) / 10;
  });
  protected readonly accuracy = computed(() => {
    const score = this.score();
    if (score !== null) {
      return `${score}%`;
    }

    return this.comparing() ? $localize`:@@import.spc.comparing:import.spc.comparing` : '–';
  });

  /** The page of differences shown, back at the first for every comparison. */
  private readonly page = linkedSignal({ source: this.comparison, computation: () => 0 });
  protected readonly firstShown = computed(() => this.page() * DIFFERENCES_PAGE);

  protected readonly differenceRows = computed(() => {
    const comparison = this.comparison();
    if (!comparison) {
      return [];
    }

    const first = this.firstShown();
    const written = untracked(this.written);
    return comparison.differences
      .slice(first, first + DIFFERENCES_PAGE)
      .map((difference, index) => {
        // A note the import lacks is told by the channel it would be on.
        const channel =
          difference.channel >= 0 ? difference.channel : (written?.voiceMap[difference.voice] ?? 0);
        return {
          index,
          channel,
          tick: difference.tick,
          note: this.noteOf(difference, written),
          what: spcDifferenceText(difference),
        };
      });
  });

  protected readonly differenceCount = computed(() => this.comparison()?.differenceCount ?? 0);
  protected readonly lastShown = computed(() => this.firstShown() + this.differenceRows().length);
  protected readonly paged = computed(() => this.differenceCount() > DIFFERENCES_PAGE);

  constructor() {
    // Sanctioned effect: drives the worker that writes the song.
    effect(() => {
      this.job();
      untracked(() => this.writer.update());
    });

    // Sanctioned effect: mirrors the candidate into the preview's player.
    effect(() => {
      const song = this.candidate().song;
      untracked(() => this.preview()?.load(song));
    });

    // Sanctioned effect: asks the worker to hold each new candidate to the original.
    effect(() => {
      const written = this.original() && this.written();
      untracked(() => this.compare(written));
    });
  }

  /** Reads `bytes` and opens the dialog on them, or on why they cannot be read. */
  openWith(name: string, bytes: Uint8Array): void {
    this.fileName.set(name);
    this.refusal.set(null);
    this.previewError.set(null);
    this.compareError.set(null);
    this.comparison.set(null);
    this.original.set(null);
    this.keep.set(new Array<boolean>(8).fill(true));
    this.read.set(null);

    const driver = this.drivers.driver();
    try {
      const stock = driver
        ? [
            { group: 'default', samples: driver.samples },
            { group: 'optimized', samples: driver.optimizedSamples },
          ].map(({ group, samples }) => ({
            group,
            samples: (driver.manifest.sampleGroups[group] ?? []).flatMap((sampleName) => {
              const sample = samples.find((each) => each.sampleName === sampleName);
              return sample
                ? [{ name: sampleName, data: sample.data, loopOffset: sample.loopOffset }]
                : [];
            }),
          }))
        : [];
      const read = readSpc(bytes, {
        stock,
        stem: stemOf(name),
        reference: driver
          ? {
              program: driver.programData,
              programPos: driver.manifest.programPos,
              songPointers: driver.manifest.songPointers,
            }
          : undefined,
      });
      this.read.set(read);
      this.groupChoice.set(null);
      this.traceOriginal(read);
    } catch (error) {
      this.refusal.set(error instanceof SpcError ? SPC_REFUSALS[error.code] : errorMessage(error));
    }

    if (this.refusal() === null) {
      this.preview.set(
        new ImportPreview(
          () => this.mixer.volume() / 100,
          () => stopAll(this.playback, this.audition),
          (error) => this.previewError.set(errorMessage(error)),
        ),
      );
      this.preview()?.load(this.candidate().song);
    }

    this.modal().open();
  }

  private traceOriginal(read: SpcImport): void {
    this.tracing.set(true);
    this.tracer
      .trace(read.file.bytes, traceSeconds(read.file))
      .then((trace) => {
        if (this.read() === read) {
          this.original.set(trace);
        }
      })
      .catch((error: unknown) => {
        if (this.read() !== read) {
          return;
        }

        // A decoded song needs no trace. Another engine's is only what is heard.
        if (read.song) {
          this.compareError.set(errorMessage(error));
        } else {
          this.refusal.set(this.text.unplayable);
        }
      })
      .finally(() => {
        if (this.read() === read) {
          this.tracing.set(false);
        }
      });
  }

  /** Holds `written` to the original, once the comparison under way is done. */
  private compare(written: WrittenSpc | null): void {
    const spc = written?.candidate.song?.spc;
    const busy = this.comparing();
    const known = written && this.comparisons.get(written);
    this.compared = spc ? written : null;
    this.comparison.set(known ?? null);
    if (known) {
      this.compareError.set(null);
      this.judged.set(written);
      return;
    }

    if (!written || !spc || busy) {
      return;
    }

    this.comparing.set(true);
    this.tracer
      .compare(spc, written.voiceMap, written.pace, written.passEnd)
      .then((comparison) => {
        this.comparisons.set(written, comparison);
        if (written === this.compared) {
          this.comparison.set(comparison);
          this.compareError.set(null);
        }
      })
      .catch((error: unknown) => {
        if (written === this.compared) {
          this.compareError.set(errorMessage(error));
        }
      })
      .finally(() => {
        this.comparing.set(false);
        if (written === this.compared) {
          this.judged.set(written);
        } else {
          this.compare(this.compared);
        }
      });
  }

  /** The note a difference is about as the source names it; nothing for a decoded song's, which is not planned. */
  private noteOf(difference: TraceDifference, written: WrittenSpc | null): string {
    const key = written?.keys ? keyOfDifference(written.keys, difference, written.voiceMap) : null;
    return key === null ? '' : keyName(key);
  }

  protected turnPage(by: number): void {
    this.page.update((page) => page + by);
    this.differenceList()?.nativeElement.scrollTo({ top: 0 });
  }

  protected toggleKeep(voice: number): void {
    this.keep.update((keep) => keep.map((on, i) => (i === voice ? !on : on)));
  }

  protected setGroup(event: Event): void {
    this.groupChoice.set((event.target as HTMLSelectElement).value as Group);
  }

  /** Adds the SPC's own samples to the library and replaces the whole document with the song, one undo step back to what was open. */
  protected confirm(): void {
    const written = this.written();
    if (!written || !this.canImport()) {
      return;
    }

    stopAll(this.playback, this.audition);
    if (written.files.length > 0) {
      this.library.add(written.files.map(({ name, bytes }) => ({ name, bytes })));
    }

    const current = this.store.source();
    this.requests.applyAll(
      [{ span: { start: 0, end: current.length, line: 1 }, text: written.text, expect: current }],
      null,
      false,
      true,
    );
    this.modal().close();
  }

  protected close(): void {
    this.modal().close();
  }

  /** However the dialog closed, the preview and the worker stop and let go. */
  protected onClosed(): void {
    this.preview()?.dispose();
    this.preview.set(null);
    this.compared = null;
    this.judged.set(null);
    this.read.set(null);
    this.original.set(null);
    this.comparison.set(null);
    this.writer.dispose();
    this.tracer.dispose();
  }
}
