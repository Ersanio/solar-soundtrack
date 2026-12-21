import {
  Component,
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
import { ButtonGroup } from '../../shared/button-group/button-group';
import { IconPause } from '../../shared/icons/icon-pause';
import { IconPlay } from '../../shared/icons/icon-play';
import { IconStop } from '../../shared/icons/icon-stop';
import { Modal } from '../../shared/modal/modal';
import { Toggle } from '../../shared/toggle/toggle';
import { Audition } from '../../state/audition';
import { DriverStore } from '../../state/driver-store';
import { EditorRequests } from '../../state/editor-requests';
import { EditorStore } from '../../state/editor-store';
import { Mixer } from '../../state/mixer';
import { Playback } from '../../state/playback';
import { SampleStore } from '../../state/sample-store';
import { stopAll } from '../../state/stop-all';
import { CHANNEL_BG, CHANNEL_SCOPE } from '../../util/channel-palette';
import { errorMessage } from '../../util/format';
import { optimizeText } from '../finalize-dialog/optimize-text';
import {
  type Candidate,
  type CandidateSamples,
  buildCandidate,
  freeAram,
} from '../import-dialog/import-candidate';
import { ImportPreview } from '../import-dialog/import-preview';
import {
  SPC_REFUSALS,
  SPC_SONG_PROBLEMS,
  spcDifferenceText,
  spcWarningText,
  traceWarningText,
} from '../import-dialog/import-text';
import { stemOf } from '../import-dialog/read-module';
import { SampleBudget } from '../resample/sample-budget/sample-budget';
import { keyName } from '../views/piano-roll/roll-layout';
import { SpcTracer } from './spc-tracer';

const CHIP_CLASS =
  'inline-flex h-5 min-w-5 items-center justify-center rounded-[3px] px-1 font-mono text-[10px] leading-none font-semibold text-(--on-ch)';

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
  imports: [Button, ButtonGroup, IconPause, IconPlay, IconStop, Modal, SampleBudget, Toggle],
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

  protected readonly text = {
    play: $localize`:@@import.preview.play.title:import.preview.play.title`,
    pause: $localize`:@@import.preview.pause.title:import.preview.pause.title`,
    stock: $localize`:@@import.spc.sample.stock:import.spc.sample.stock`,
    custom: $localize`:@@import.spc.sample.custom:import.spc.sample.custom`,
    notice: $localize`:@@import.spc.notice:import.spc.notice`,
    unplayable: $localize`:@@import.refuse.spc-unplayable:import.refuse.spc-unplayable`,
    fitted: $localize`:@@import.spc.fitted:import.spc.fitted`,
    plain: $localize`:@@import.spc.plain:import.spc.plain`,
    exact: $localize`:@@import.spc.confidence.exact:import.spc.confidence.exact`,
    patched: $localize`:@@import.spc.confidence.patched:import.spc.confidence.patched`,
    likely: $localize`:@@import.spc.confidence.likely:import.spc.confidence.likely`,
  };

  protected readonly groups: readonly Group[] = ['default', 'optimized', 'none'];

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
  protected readonly preview = signal<ImportPreview | null>(null);
  protected readonly previewError = signal<string | null>(null);
  private tracer: SpcTracer | null = null;
  /** Bumped by every comparison asked for, so a late answer to an older one is dropped. */
  private compareToken = 0;
  /** Optimized texts by the flat text written, so a choice that writes the same song costs nothing. */
  private readonly optimizedTexts = new Map<string, string>();

  protected readonly heading = computed(() => {
    const name = this.fileName();
    return $localize`:@@import.spc.heading:import.spc.heading ${name}:name:`;
  });

  /** Whether the song is decoded, its driver being one this reads, rather than rebuilt from the chip. */
  protected readonly decoded = computed(() => this.read()?.song != null);

  /** The AddmusicK whose song this is, or `null` for another engine's, which the porter need not be told. */
  protected readonly engine = computed(() => {
    const recognition = this.read()?.recognition;
    return recognition?.engine === 'addmusick'
      ? $localize`:@@import.spc.engine.addmusick:import.spc.engine.addmusick ${recognition.version}:version:`
      : null;
  });

  protected readonly confidence = computed(() => {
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

  /** Why an AddmusicK SPC is rebuilt rather than decoded. */
  protected readonly songProblem = computed(() => {
    const problem = this.read()?.songProblem;
    return problem ? SPC_SONG_PROBLEMS[problem] : null;
  });

  protected readonly tags = computed(() => {
    const tags = this.read()?.file.tags;
    if (!tags) {
      return [];
    }

    return [
      { label: $localize`:@@import.spc.tag.title:import.spc.tag.title`, value: tags.title },
      { label: $localize`:@@import.spc.tag.game:import.spc.tag.game`, value: tags.game },
      { label: $localize`:@@import.spc.tag.artist:import.spc.tag.artist`, value: tags.artist },
      { label: $localize`:@@import.spc.tag.comment:import.spc.tag.comment`, value: tags.comment },
    ].filter((tag) => tag.value !== '');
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
        warnings: out.warnings.map(spcWarningText),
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
      warnings: [
        ...(out.plan.fitted ? [detail === 'plain' ? this.text.plain : this.text.fitted] : []),
        ...[...counts].map(([code, count]) => traceWarningText(code, count)),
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
  protected readonly warnings = computed(() => this.written()?.warnings ?? []);

  /** The bytes the song compiles to, or `null` where it does not. */
  protected readonly songBytes = computed(
    () => this.candidate().result?.data?.length.toLocaleString() ?? null,
  );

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

  protected readonly channelRows = computed(() => {
    const read = this.read();
    if (!read) {
      return [];
    }

    const keep = this.keep();
    const map = this.written()?.voiceMap ?? [];
    const notesOf = (voice: number): number | null => {
      if (read.song) {
        const channel = read.song.channels[voice];
        return channel ? channel.events.filter((event) => event.kind === 'note').length : null;
      }

      const trace = this.original();
      return trace ? trace.notes.filter((note) => note.voice === voice).length : null;
    };

    return keep.flatMap((on, voice) => {
      const notes = notesOf(voice);
      if (notes === null || (!read.song && notes === 0)) {
        return [];
      }

      const at = map[voice] ?? -1;
      return [
        {
          voice,
          on,
          notes,
          channel: at >= 0 ? `#${at}` : null,
          chipClass: at >= 0 ? `${CHIP_CLASS} ${CHANNEL_BG[at]} ${CHANNEL_SCOPE[at]}` : '',
        },
      ];
    });
  });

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
          kind: stock ? this.text.stock : this.text.custom,
          bytes: sample.data.length,
        },
      ];
    });
  });

  protected readonly score = computed(() => {
    const comparison = this.comparison();
    return comparison === null ? null : Math.round(comparison.score * 1000) / 10;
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
          channel: `#${channel}`,
          chipClass: `${CHIP_CLASS} ${CHANNEL_BG[channel]} ${CHANNEL_SCOPE[channel]}`,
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
  }

  protected toggleKeep(voice: number): void {
    this.keep.update((keep) => keep.map((on, i) => (i === voice ? !on : on)));
  }

  protected setGroup(event: Event): void {
    this.groupChoice.set((event.target as HTMLSelectElement).value as Group);
  }

  protected onScrub(event: Event): void {
    this.preview()?.scrubTo(Number((event.target as HTMLInputElement).value));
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
