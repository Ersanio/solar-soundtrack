import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { DspTrace, TraceComparison, TraceDifference, TracePace } from '@amk/core/dsp-trace';
import {
  type Reconstructed,
  type SpcImport,
  SpcError,
  TRACE_DETAILS,
  type TraceDetail,
  type TracePlan,
  keyOfDifference,
  readSpc,
  traceSeconds,
  writeDecodedSpc,
  writeReconstructedSpc,
} from '@amk/import/spc';
import type { BrrSample } from '@amk/spc/brr';
import { Button } from '../../shared/button/button';
import { Modal } from '../../shared/modal/modal';
import { Section } from '../../shared/section/section';
import { Setting } from '../../shared/setting/setting';
import { StatTile } from '../../shared/stat-tile/stat-tile';
import { Audition } from '../../state/audition';
import { DriverStore } from '../../state/driver-store';
import { EditorRequests } from '../../state/editor-requests';
import { EditorStore } from '../../state/editor-store';
import { Mixer } from '../../state/mixer';
import { Playback } from '../../state/playback';
import { SampleStore } from '../../state/sample-store';
import { stopAll } from '../../state/stop-all';
import { errorMessage } from '../../util/format';
import { optimizeText } from '../finalize-dialog/optimize-text';
import {
  type Candidate,
  type CandidateSamples,
  buildCandidate,
  freeAram,
} from '../import-dialog/import-candidate';
import { ChannelChip } from '../import-dialog/channel-chip/channel-chip';
import { ChannelSlots } from '../import-dialog/channel-slots/channel-slots';
import { type Fact, FactList } from '../import-dialog/fact-list/fact-list';
import { ImportNotes } from '../import-dialog/import-notes/import-notes';
import { ImportOutcome } from '../import-dialog/import-outcome/import-outcome';
import { ImportPlayer } from '../import-dialog/import-player/import-player';
import { ImportPreview } from '../import-dialog/import-preview';
import { SPC_REFUSALS, SPC_SONG_PROBLEMS, spcDifferenceText } from '../import-dialog/import-text';
import { KeepGrid, type KeepRow } from '../import-dialog/keep-grid/keep-grid';
import { type ImportNote, spcNote, traceNote } from '../import-dialog/note-text';
import { stemOf } from '../import-dialog/read-module';
import { SampleBudget } from '../resample/sample-budget/sample-budget';
import { keyName } from '../views/piano-roll/roll-layout';
import { SpcTracer } from './spc-tracer';

const DIFFERENCE_COLUMNS = 'grid gap-x-3 px-3 grid-cols-[3.5rem_3rem_3rem_minmax(0,1fr)]';
const SAMPLE_COLUMNS = 'grid gap-x-3 px-3 grid-cols-[2.5rem_minmax(0,1fr)_7rem_4rem]';

/** The stock set a rebuilt song lists first: a key, worded by the template. */
type Group = 'default' | 'optimized' | 'none';

/** The differences on a page of the list. */
const DIFFERENCES_PAGE = 50;

/** A sample the song brings, as a `.brr` file: the loop offset, then the blocks. */
function brrFile(data: Uint8Array, loopOffset: number): Uint8Array {
  const bytes = new Uint8Array(data.length + 2);
  bytes[0] = loopOffset & 0xff;
  bytes[1] = loopOffset >> 8;
  bytes.set(data, 2);
  return bytes;
}

interface SongFile {
  name: string;
  sample: BrrSample;
  bytes: Uint8Array;
}

/**
 * The Import dialog for an `.spc`. A song on an AddmusicK driver is decoded back to the text that
 * made it, and any other SPC rebuilt from what the sound chip played, on its own samples and
 * looped by the optimizer. Either way the import is played beside the original
 * on a worker and held to it note by note, and the porter sees how alike they are before it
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
  private readonly differenceSection = viewChild<string, ElementRef<HTMLElement>>('differences', {
    read: ElementRef,
  });

  protected readonly text = {
    heading: $localize`:@@import.spc.heading:import.spc.heading`,
    refused: $localize`:@@import.refused.heading:import.refused.heading`,
    cancel: $localize`:@@import.cancel:import.cancel`,
    close: $localize`:@@import.close:import.close`,
    nothing: $localize`:@@import.blocked.no-channels:import.blocked.no-channels`,
    unheard: $localize`:@@import.spc.blocked.tracing:import.spc.blocked.tracing`,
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

  protected readonly groups: readonly Group[] = ['default', 'optimized', 'none'];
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
  protected readonly tracing = signal(false);
  protected readonly comparison = signal<TraceComparison | null>(null);
  protected readonly comparing = signal(false);
  protected readonly compareError = signal<string | null>(null);
  /** Whether the samples are listed; their count is told either way. */
  protected readonly showSamples = signal(true);
  protected readonly preview = signal<ImportPreview | null>(null);
  protected readonly previewError = signal<string | null>(null);
  private tracer: SpcTracer | null = null;
  /** Bumped by every comparison asked for, so a late answer to an older one is dropped. */
  private compareToken = 0;
  /** Optimized texts by the flat text written, so a choice that writes the same song costs nothing. */
  private readonly optimizedTexts = new Map<string, string>();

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

  /** The text written, with what it says it could not write, and the SPC's samples it plays. */
  private readonly written = computed(() => {
    const read = this.read();
    if (!read) {
      return null;
    }

    const keep = this.keep();
    if (read.song) {
      const out = writeDecodedSpc(read, { keep });
      const files = new Map<string, SongFile>();
      out.sampleNames.forEach((name, srcn) => {
        const sample = read.samples.samples[srcn];
        if (srcn >= read.samples.groupLength && sample.kind === 'custom' && !files.has(name)) {
          files.set(name, {
            name,
            sample: { sampleName: name, data: sample.data, loopOffset: sample.loopOffset },
            bytes: brrFile(sample.data, sample.loopOffset),
          });
        }
      });
      return {
        text: out.text,
        notes: out.warnings.map(spcNote),
        files: [...files.values()],
        samples: read.samples.samples,
        voiceMap: keep.map((on, channel) => (on && read.song?.channels[channel] ? channel : -1)),
        pace: [],
        passEnd: null,
        plan: null,
        group: null,
        candidate: null,
      };
    }

    const trace = this.original();
    if (!trace) {
      return null;
    }

    // The porter's set, or the first that leaves the song room: `#default` keeps the song safe beside
    // SMW's sound effects, so it is tried first, and a song whose samples need its room goes without.
    const first: Group = read.samples.group === 'optimized' ? 'optimized' : 'default';
    const picked = this.groupChoice();
    const groups = picked ? [picked] : [first, ...this.groups.filter((g) => g !== first)];
    // Last, the shortened copies `#optimized` holds of the stock samples the song was heard on.
    const tries: { group: Group; standIns?: boolean }[] = groups.map((group) => ({ group }));
    if (groups.includes('optimized')) {
      tries.push({ group: 'optimized', standIns: true });
    }

    let chosen: ReturnType<typeof this.rebuild> | null = null;
    // One that fits with nothing is written with less of what moves inside its notes.
    for (const detail of TRACE_DETAILS) {
      for (const each of tries) {
        const attempt = this.rebuild(read, trace, { ...each, keep, detail });
        chosen ??= attempt;
        if (attempt.candidate.song) {
          return attempt;
        }
      }
    }

    return chosen;
  });

  /** A rebuilt song with `group` listed first, looped and compiled. */
  private rebuild(
    read: SpcImport,
    trace: DspTrace,
    how: {
      keep: readonly boolean[];
      group: Group;
      standIns?: boolean;
      detail: TraceDetail;
    },
  ) {
    const { keep, group, standIns, detail } = how;
    const out: Reconstructed = writeReconstructedSpc(read, trace, {
      keep,
      group: group === 'none' ? null : group,
      standIns,
      notice: [this.text.notice],
      detail,
      even: 'auto',
    });
    const files = out.customSamples.map((srcn) => {
      const sample = out.samples.samples[srcn];
      return {
        name: sample.name,
        sample: { sampleName: sample.name, data: sample.data, loopOffset: sample.loopOffset },
        bytes: brrFile(sample.data, sample.loopOffset),
      };
    });
    const counts = new Map<Reconstructed['warnings'][number]['code'], number>();
    for (const warning of out.warnings) {
      counts.set(warning.code, (counts.get(warning.code) ?? 0) + 1);
    }

    const text = this.optimized(out.text, files);
    return {
      text,
      notes: [
        ...(out.plan.fitted
          ? [
              {
                text: detail === 'plain' ? this.text.plain : this.text.fitted,
                detail: this.text.fittedWhy,
              },
            ]
          : []),
        ...[...counts].map(([code, count]) => traceNote(code, count)),
      ],
      files,
      samples: out.samples.samples,
      voiceMap: out.channels,
      pace: out.pace,
      passEnd: out.passEnd,
      plan: out.plan,
      group,
      candidate: untracked(() => buildCandidate(this.store, text, this.beside(files))),
    };
  }

  /** A rebuilt song looped by the optimizer: it is written flat, and a flat song soon outgrows ARAM. */
  private optimized(text: string, files: readonly SongFile[]): string {
    const known = this.optimizedTexts.get(text);
    if (known !== undefined) {
      return known;
    }

    const names = files.map((file) => file.name);
    const result = untracked(() =>
      optimizeText(this.store, this.drivers.driver()?.manifest.localPos, text, 'import', names),
    );
    const out = result && result.after < result.before ? result.text : text;
    this.optimizedTexts.set(text, out);
    return out;
  }

  /** The song's own samples beside the library. */
  private beside(files: readonly SongFile[]): CandidateSamples {
    const samples = files.map((file) => file.sample);
    return {
      names: samples.map((s) => s.sampleName),
      resolve: (list, groups) => this.library.resolveWith(list, samples, groups),
    };
  }

  private readonly candidate = computed<Candidate>(() => {
    const written = this.written();
    if (!written) {
      return { song: null, error: null, result: null };
    }

    return (
      written.candidate ?? buildCandidate(this.store, written.text, this.beside(written.files))
    );
  });

  protected readonly error = computed(() => this.candidate().error);
  protected readonly canImport = computed(() => this.candidate().song !== null);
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
      ...(this.written()?.notes ?? []),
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

  /** Why there is no song to import yet: nothing kept, or the SPC not heard out. */
  protected readonly blocked = computed(() => {
    const rows = this.channelRows();
    if (rows.length === 0) {
      return this.tracing() ? this.text.unheard : null;
    }

    return rows.some((row) => row.on) ? null : this.text.nothing;
  });

  /** The bytes the song compiles to. */
  protected readonly songSize = computed(() => {
    const bytes = this.candidate().result?.data?.length;
    return bytes === undefined ? '–' : `${bytes.toLocaleString()} B`;
  });

  /** The song's own samples against what ARAM has for them. */
  protected readonly budget = computed(() => {
    const files = this.written()?.files ?? [];
    const used = files.reduce((sum, file) => sum + file.sample.data.length, 0);
    const free = freeAram(this.drivers, this.candidate().result, this.beside(files));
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
    { read: SpcImport | null; candidate: Candidate; voices: readonly number[] },
    ReadonlyMap<number, number>
  >({
    source: () => ({
      read: this.read(),
      candidate: this.candidate(),
      voices: this.written()?.voiceMap ?? [],
    }),
    computation: ({ read, candidate, voices }, previous) => {
      const counts = new Map(previous?.source.read === read ? previous.value : []);
      if (candidate.channelNotes) {
        for (const [voice, channel] of voices.entries()) {
          if (channel >= 0) {
            counts.set(voice, candidate.channelNotes.get(channel) ?? 0);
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
    // Sanctioned effect: mirrors the candidate into the preview's player.
    effect(() => {
      const song = this.candidate().song;
      untracked(() => this.preview()?.load(song));
    });

    // Sanctioned effect: asks the worker to hold each new candidate to the original.
    effect(() => {
      const spc = this.candidate().song?.spc ?? null;
      const original = this.original();
      const written = this.written();
      untracked(() => this.compare(spc, original, written));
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
    this.optimizedTexts.clear();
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

  /** An SPC Solar built, which the worker's fresh core is located on before it plays another engine's. */
  private primeSpc(): Uint8Array | null {
    const compiled = this.store.compileText('#amk 4\n#0 r4\n');
    return compiled ? this.store.spcFor(compiled.result) : null;
  }

  private traceOriginal(read: SpcImport): void {
    this.tracer ??= new SpcTracer(() => this.primeSpc());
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

  private compare(
    spc: Uint8Array | null,
    original: DspTrace | null,
    written: {
      voiceMap: readonly number[];
      pace: readonly TracePace[];
      passEnd: number | null;
    } | null,
  ): void {
    const token = ++this.compareToken;
    this.comparison.set(null);
    if (!spc || !original || !written || !this.tracer) {
      this.comparing.set(false);
      return;
    }

    this.comparing.set(true);
    this.tracer
      .compare(original, spc, written.voiceMap, written.pace, written.passEnd)
      .then((comparison) => {
        if (token === this.compareToken) {
          this.comparison.set(comparison);
          this.compareError.set(null);
        }
      })
      .catch((error: unknown) => {
        if (token === this.compareToken) {
          this.compareError.set(errorMessage(error));
        }
      })
      .finally(() => {
        if (token === this.compareToken) {
          this.comparing.set(false);
        }
      });
  }

  /** The note a difference is about as the source names it; nothing for a decoded song's, which is not planned. */
  private noteOf(
    difference: TraceDifference,
    written: { plan: TracePlan | null; voiceMap: readonly number[] } | null,
  ): string {
    const key = written?.plan ? keyOfDifference(written.plan, difference, written.voiceMap) : null;
    return key === null ? '' : keyName(key);
  }

  protected turnPage(by: number): void {
    this.page.update((page) => page + by);
    this.differenceSection()?.nativeElement.scrollIntoView({ block: 'start' });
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
    this.tracer?.dispose();
    this.tracer = null;
    this.compareToken++;
    this.read.set(null);
    this.original.set(null);
    this.comparison.set(null);
    this.optimizedTexts.clear();
  }
}
