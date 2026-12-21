import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';

import {
  type BankSample,
  type SoundBank,
  findInstrument,
  heardSample,
  kitRegion,
  shareRoom,
} from '@amk/import/bank';
import { detectFormat } from '@amk/import/format';
import {
  CHANNEL_LIMIT,
  type Clashes,
  type MidiImport,
  type PartSound,
  SmfError,
  type SongBankSample,
  addWhileFits,
  clashesOf,
  fits,
  keepWhileFits,
  oneEach,
  readMidi,
  writeMidi,
  type WrittenSong,
} from '@amk/import/midi';
import { familyOf } from '@amk/import/midi/gm';
import { planSample } from '@amk/import/tracker';
import { type BrrSample, emptySample, parseBrr } from '@amk/spc/brr';
import { brrDataBytes, encodeBrrWithHeadroom } from '@amk/spc/brr-encode';
import { STOCK_NAMES } from '../../output/command-inspector/instrument-inspector/instrument-choices';
import { Button } from '../../shared/button/button';
import { Check } from '../../shared/check/check';
import { IconChevronRight } from '../../shared/icons/icon-chevron-right';
import { Modal } from '../../shared/modal/modal';
import { Section } from '../../shared/section/section';
import { Setting } from '../../shared/setting/setting';
import { Audition } from '../../state/audition';
import { DriverStore } from '../../state/driver-store';
import { EditorRequests } from '../../state/editor-requests';
import { EditorStore } from '../../state/editor-store';
import { Mixer } from '../../state/mixer';
import { Playback } from '../../state/playback';
import { SampleStore } from '../../state/sample-store';
import { SoundBankStore } from '../../state/sound-bank-store';
import { stopAll } from '../../state/stop-all';
import { errorMessage } from '../../util/format';
import { readStored, writeStored } from '../../util/storage';
import {
  HIGHEST_PITCH,
  LOWEST_PITCH,
  isStock,
  isStockDrum,
  readDrumMap,
  soundOf,
  withInstrument,
  withPitch,
  writeDrumMap,
} from './import-drums';
import { SampleBudget } from '../resample/sample-budget/sample-budget';
import {
  type Candidate,
  type CandidateSamples,
  buildCandidate,
  freeAram,
} from './import-candidate';
import { ChannelChip } from './channel-chip/channel-chip';
import { ChannelSlots } from './channel-slots/channel-slots';
import { ImportNotes } from './import-notes/import-notes';
import { ImportOutcome } from './import-outcome/import-outcome';
import { ImportPlayer } from './import-player/import-player';
import { ImportPreview } from './import-preview';
import { DRUM_NAMES, REFUSALS, kindOf, soundLabel, sourceOf } from './import-text';
import { type PartWarning, midiNote, partNote, partsNote } from './note-text';
import { bankSampleNames } from './sound-bank/bank-names';
import { SoundBankPanel } from './sound-bank/sound-bank-panel';

const SNAP_KEY = 'solar-soundtrack.import-snap';
const LETTERS = ['c', 'c+', 'd', 'd+', 'e', 'f', 'f+', 'g', 'g+', 'a', 'a+', 'b'];
/** The columns of the parts and of the drum map under them: the name takes what the rest leave. */
const COLUMNS =
  'grid gap-x-3 px-3 grid-cols-[minmax(0,1fr)_3rem] @xl:gap-x-5 @xl:grid-cols-[minmax(0,1fr)_3rem_7rem_13rem]';
/** The stock instruments a melodic part may be played on, `@0`-`@18` and the drums. */
const INSTRUMENTS = [...STOCK_NAMES].map(([value, name]) => ({
  value,
  label: `@${value} · ${name}`,
}));

/** What an instrument select holds for one of the sound bank's, ahead of its index, and for a drum left on the bank. */
const BANK_VALUE = 'bank:';
/** What a part's own select holds while its sounds play what the file asks for, and once they differ otherwise. */
const FILE_VALUE = 'file';
const SEVERAL_VALUE = 'several';

/** A MIDI key as MML names it, octave first: 60 is `o4 c`. */
function keyName(key: number): string {
  return `o${Math.floor((key - 24) / 12) + 1} ${LETTERS[key % 12]}`;
}

/** The pitches a drum sound on a pitched instrument may be set to. */
const PITCHES = Array.from({ length: HIGHEST_PITCH - LOWEST_PITCH + 1 }, (_, i) => ({
  value: LOWEST_PITCH + i,
  label: keyName(LOWEST_PITCH + i),
}));

/**
 * The Import dialog: a file read into parts, the parts to keep and what to play them on, and a
 * preview of the song they make before it replaces the document.
 *
 * A MIDI channel playing chords is split into parts that play one note at a time, and a kit into
 * its families, so a file may make more parts than AddmusicK has channels; every instrument's first
 * voice, then the parts that sound the most, are kept until the porter chooses. Share channels lets
 * parts that never sound at once take turns on one channel, so the limit is eight channels rather
 * than eight parts. The drum map plays each GM drum sound on the instrument the porter picks, and is
 * kept across imports. A part that switches program has an instrument to choose for each, and one for all
 * of them. With a sound bank on, parts and drums play its instruments unless the porter
 * puts them on SMW's, each sample resampled to what the song leaves of ARAM. Every change rewrites and recompiles the candidate, and a playing preview
 * carries on from where it was.
 */
@Component({
  selector: 'amk-import-dialog',
  imports: [
    Button,
    ChannelChip,
    ChannelSlots,
    Check,
    IconChevronRight,
    ImportNotes,
    ImportOutcome,
    ImportPlayer,
    Modal,
    NgTemplateOutlet,
    SampleBudget,
    Section,
    Setting,
    SoundBankPanel,
  ],
  templateUrl: './import-dialog.html',
  host: { class: 'contents' },
})
export class ImportDialog {
  private readonly store = inject(EditorStore);
  private readonly drivers = inject(DriverStore);
  private readonly requests = inject(EditorRequests);
  private readonly playback = inject(Playback);
  private readonly audition = inject(Audition);
  private readonly mixer = inject(Mixer);
  private readonly library = inject(SampleStore);
  private readonly banks = inject(SoundBankStore);
  private readonly injector = inject(Injector);

  private readonly modal = viewChild.required(Modal);
  private readonly drumMapSection = viewChild<string, ElementRef<HTMLElement>>('drums', {
    read: ElementRef,
  });

  protected readonly text = {
    heading: $localize`:@@import.heading:import.heading`,
    refused: $localize`:@@import.refused.heading:import.refused.heading`,
    cancel: $localize`:@@import.cancel:import.cancel`,
    close: $localize`:@@import.close:import.close`,
    nothing: $localize`:@@import.blocked.no-parts:import.blocked.no-parts`,
    keep: $localize`:@@import.keep.title:import.keep.title`,
    leaveOut: $localize`:@@import.keep.leave-out.title:import.keep.leave-out.title`,
    full: $localize`:@@import.keep.full.title:import.keep.full.title`,
    fullShared: $localize`:@@import.keep.full-shared.title:import.keep.full-shared.title`,
    asFile: $localize`:@@import.part.as-file:import.part.as-file`,
    several: $localize`:@@import.part.several:import.part.several`,
    kit: $localize`:@@import.part.kit:import.part.kit`,
    kitCustom: $localize`:@@import.part.kit.custom:import.part.kit.custom`,
    kitBank: $localize`:@@import.part.kit.bank:import.part.kit.bank`,
    bankGroup: $localize`:@@import.bank.group:import.bank.group`,
    stockGroup: $localize`:@@import.bank.group.stock:import.bank.group.stock`,
    resetStock: $localize`:@@import.drums.reset:import.drums.reset`,
    resetStockTitle: $localize`:@@import.drums.reset.title:import.drums.reset.title`,
    resetBank: $localize`:@@import.bank.drums-reset:import.bank.drums-reset`,
    resetBankTitle: $localize`:@@import.bank.drums-reset.title:import.bank.drums-reset.title`,
  };

  protected readonly snaps = [
    { ticks: 12, label: '1/16' },
    { ticks: 6, label: '1/32' },
    { ticks: 4, label: $localize`:@@import.snap.triplet:import.snap.triplet` },
    { ticks: 3, label: '1/64' },
    { ticks: 2, label: '1/96' },
    { ticks: 1, label: $localize`:@@import.snap.exact:import.snap.exact` },
  ];
  protected readonly instrumentOptions = INSTRUMENTS;
  protected readonly pitchOptions = PITCHES;
  protected readonly columns = COLUMNS;

  protected readonly fileName = signal('');
  protected readonly refusal = signal<string | null>(null);
  private readonly midi = signal<MidiImport | null>(null);
  protected readonly grid = signal(this.storedSnap());
  /** The parts the porter chose to keep; `null` for the ones suggested. */
  private readonly chosen = signal<readonly string[] | null>(null);
  /** The stock instrument the porter put a part's sound on, by the sound's id. */
  private readonly instruments = signal<ReadonlyMap<string, number>>(new Map());
  /** The bank's instrument the porter put a part's sound on, by index; another bank's indices mean nothing. */
  private readonly programs = linkedSignal<SoundBank | null, ReadonlyMap<string, number>>({
    source: this.banks.bank,
    computation: () => new Map(),
  });
  /** The drum keys left on the drum map while the bank is on, for this file. */
  private readonly stockDrums = signal<ReadonlySet<number>>(new Set());
  protected readonly optimized = signal(false);
  protected readonly bankOn = computed(() => this.banks.active() !== null);
  protected readonly bankValue = BANK_VALUE;
  protected readonly fileValue = FILE_VALUE;
  protected readonly severalValue = SEVERAL_VALUE;
  /** The porter's sound for each GM drum key, kept across imports. */
  protected readonly drumMap = signal(readDrumMap());
  protected readonly showDrums = signal(false);
  protected readonly echo = signal(true);
  protected readonly loopAtMarkers = signal(true);
  protected readonly share = signal(false);
  protected readonly preview = signal<ImportPreview | null>(null);

  /** Which parts cannot share a channel, on the sounds the kit is played on. */
  private readonly clash = computed<Clashes>(() => {
    const midi = this.midi();
    const bank = this.banks.active();
    return midi
      ? clashesOf(midi, {
          bank: bank && { bank, stockDrums: this.stockDrums() },
          drums: this.drumMap(),
        })
      : [];
  });

  /**
   * The parts written: the porter's choice, or the suggestion until they make one. A drum that rings
   * longer on another sound can leave less room to share, and what does not fit is left out, the least
   * of it first, for as long as that lasts.
   */
  protected readonly keep = computed<readonly string[]>(() => {
    const midi = this.midi();
    const chosen = this.chosen();
    if (!midi) {
      return [];
    }

    if (!this.share()) {
      return chosen ?? midi.suggested;
    }

    return chosen
      ? keepWhileFits(midi.parts, chosen, this.clash(), CHANNEL_LIMIT)
      : addWhileFits(midi.parts, [], this.clash(), CHANNEL_LIMIT);
  });
  protected readonly previewError = signal<string | null>(null);

  protected readonly hasMarkers = computed(() => this.midi()?.performance.loop != null);

  protected readonly summary = computed(() => {
    const midi = this.midi();
    if (!midi) {
      return '';
    }

    const { format, tracks, division } = midi.performance;
    const parts = midi.parts.length;
    return division.kind === 'ppq'
      ? $localize`:@@import.summary:import.summary ${format}:format: ${tracks}:tracks: ${division.ppq}:ppq: ${parts}:parts:`
      : $localize`:@@import.summary.smpte:import.summary.smpte ${format}:format: ${tracks}:tracks: ${parts}:parts:`;
  });

  private readonly sampleNames = computed(() => {
    const bank = this.banks.active();
    return bank ? bankSampleNames(bank, this.fileName()) : [];
  });

  /** The song, its bank samples at `factors` (1 where one is not named). */
  private write(midi: MidiImport, factors: ReadonlyMap<number, number>): WrittenSong {
    const bank = this.banks.active();
    const names = this.sampleNames();
    return writeMidi(
      midi,
      {
        grid: this.grid(),
        keep: this.keep(),
        instruments: this.instruments(),
        drums: this.drumMap(),
        echo: this.echo(),
        share: this.share(),
        loop: this.loopAtMarkers() ? 'markers' : 'song',
        fallbackTitle: this.fileName().replace(/\.[^.]*$/, ''),
        bank: bank && {
          bank,
          programs: this.programs(),
          stockDrums: this.stockDrums(),
          ranges: this.banks.each() || Infinity,
          factors,
          sampleName: (index) => names[index],
          optimized: this.optimized(),
        },
      },
      this.drivers.instruments(),
    );
  }

  /**
   * The factor each of the bank's samples is resampled by, the room the song leaves shared between
   * them. The tunings, and so the octaves the notes are written in, move with the factors, so the
   * room is measured again on the song they make and a factor lowered where it no longer fits.
   */
  private readonly factors = computed<ReadonlyMap<number, number>>(() => {
    const midi = this.midi();
    const bank = this.banks.active();
    let factors: ReadonlyMap<number, number> = new Map();
    if (!midi || !bank) {
      return factors;
    }

    for (let pass = 0; pass < 2; pass++) {
      const { text, samples } = this.write(midi, factors);
      const extra = this.beside(samples.map((s) => emptySample(s.name)));
      const result = this.store.compileText(text, extra.names)?.result;
      const room = freeAram(this.drivers, result, extra);
      if (room === null) {
        return factors;
      }

      const heard = samples.map((s) => heardSample(bank.samples[s.index], s.frames));
      const shares = shareRoom(heard, room, brrDataBytes);
      const last = factors;
      factors = new Map(
        samples.map((s, i) => [s.index, Math.min(last.get(s.index) ?? 1, shares[i])]),
      );
    }

    return factors;
  });

  private readonly written = computed(() => {
    const midi = this.midi();
    return midi && this.write(midi, this.factors());
  });

  /** Each encoding of the bank's samples, by what it was made at, while the dialog is open. */
  private encodings = new WeakMap<BankSample, Map<string, Uint8Array>>();

  private encoded(source: BankSample, { factor, frames }: SongBankSample): Uint8Array {
    const made = this.encodings.get(source) ?? new Map<string, Uint8Array>();
    this.encodings.set(source, made);
    const key = `${factor}:${frames}`;
    let bytes = made.get(key);
    if (!bytes) {
      const plan = planSample(heardSample(source, frames), factor);
      bytes = encodeBrrWithHeadroom(plan.pcm, plan.loopStart).bytes;
      made.set(key, bytes);
    }

    return bytes;
  }

  /** The bank's samples the song plays, encoded. */
  protected readonly brrs = computed(() => {
    const bank = this.banks.active();
    return (this.written()?.samples ?? []).flatMap((sample) => {
      const source = bank?.samples[sample.index];
      if (!source) {
        return [];
      }

      const bytes = this.encoded(source, sample);
      return [{ ...sample, source, bytes, sample: parseBrr(sample.name, bytes) }];
    });
  });

  /** The song's own samples beside the library. */
  private beside(samples: readonly BrrSample[]): CandidateSamples {
    return {
      names: samples.map((s) => s.sampleName),
      resolve: (list, groups) => this.library.resolveWith(list, samples, groups),
    };
  }

  /** The candidate compiled, assembled and walked: what the preview plays and what Import is held back by. */
  private readonly candidate = computed<Candidate>(() => {
    const written = this.written();
    if (!written || written.channels.length === 0) {
      return { song: null, error: null, result: null };
    }

    const extra = this.brrs().map((b) => b.sample);
    const samples = extra.length > 0 ? this.beside(extra) : null;
    return buildCandidate(this.store, written.text, samples);
  });

  protected readonly error = computed(() => this.candidate().error);
  protected readonly canImport = computed(
    () => this.written() !== null && this.candidate().song !== null,
  );

  /** The bank's samples against what ARAM has for them, or `null` where the song plays none. */
  protected readonly budget = computed(() => {
    const brrs = this.brrs();
    const used = brrs.reduce((sum, b) => sum + b.sample.data.length, 0);
    const extra = this.beside(brrs.map((b) => b.sample));
    const free = used > 0 ? freeAram(this.drivers, this.candidate().result, extra) : null;
    return free === null ? null : { used, available: used + free };
  });
  protected readonly overBudget = computed(() => {
    const budget = this.budget();
    return budget !== null && budget.used > budget.available;
  });

  /** How many of the song's samples would replace a library file of the same name. */
  protected readonly replacing = computed(
    () => this.brrs().filter((b) => this.library.has(b.name)).length,
  );

  /** The bank's instrument each sound of the melodic parts plays, by index: the porter's, or its program's. */
  private readonly bankPrograms = computed<ReadonlyMap<string, number>>(() => {
    const bank = this.banks.active();
    const stock = this.instruments();
    const chosen = this.programs();
    const parts = bank ? (this.midi()?.parts ?? []) : [];
    return new Map(
      parts
        .flatMap((part) => part.sounds)
        .flatMap(({ id, program, bank: variation }): [string, number][] => {
          if (!bank || stock.has(id)) {
            return [];
          }

          const index = chosen.get(id) ?? findInstrument(bank, program, variation, false);
          return index === null ? [] : [[id, index]];
        }),
    );
  });

  /** The bank's General MIDI instruments, and the variations the parts are on. */
  protected readonly bankOptions = computed(() => {
    const playing = new Set(this.bankPrograms().values());
    return (this.banks.active()?.instruments ?? []).flatMap((instrument, index) =>
      !instrument.drums && (instrument.bank === 0 || playing.has(index))
        ? [
            {
              value: `${BANK_VALUE}${index}`,
              label: `${instrument.program + 1} · ${instrument.name}`,
            },
          ]
        : [],
    );
  });

  /** The drum keys of the file that the bank's kits hold. */
  private readonly bankKeys = computed<ReadonlySet<number>>(() => {
    const bank = this.banks.active();
    const kits = bank ? (this.midi()?.parts ?? []).filter((part) => part.drums) : [];
    return new Set(
      kits.flatMap((part) =>
        part.notes
          .filter((note) => bank && kitRegion(bank, note.program, note.key) !== null)
          .map((note) => note.key),
      ),
    );
  });

  /** What each sound's select shows: the value of the option it plays on. */
  private readonly playedOn = computed(() => {
    const stock = this.instruments();
    const onBank = this.bankPrograms();
    return ({ id, instrument }: PartSound): number | string => {
      const index = onBank.get(id);
      return index === undefined ? (stock.get(id) ?? instrument) : `${BANK_VALUE}${index}`;
    };
  });

  /** What a part's own select shows: the one its sounds share, or that they are the file's or the porter's. */
  private shared(sounds: readonly PartSound[]): number | string {
    const playedOn = this.playedOn();
    if (sounds.length === 1) {
      return playedOn(sounds[0]);
    }

    const stock = this.instruments();
    const programs = this.bankOn() ? this.programs() : new Map<string, number>();
    if (!sounds.some(({ id }) => stock.has(id) || programs.has(id))) {
      return FILE_VALUE;
    }

    const values = new Set(sounds.map(playedOn));
    return values.size === 1 ? [...values][0] : SEVERAL_VALUE;
  }

  /** What an instrument select shows for each of its values, for a part that is left out and shows none. */
  private readonly instrumentLabels = computed(
    () =>
      new Map([
        [FILE_VALUE, this.text.asFile],
        [SEVERAL_VALUE, this.text.several],
        ...[...INSTRUMENTS, ...this.bankOptions()].map(({ value, label }): [string, string] => [
          String(value),
          label,
        ]),
      ]),
  );

  /** The writer's warnings about each part. */
  private readonly partChanges = computed(() => {
    const changes = new Map<string, PartWarning[]>();
    for (const warning of this.written()?.warnings ?? []) {
      if ('part' in warning) {
        changes.set(warning.part, [...(changes.get(warning.part) ?? []), warning]);
      }
    }

    return changes;
  });

  protected readonly rows = computed(() => {
    const midi = this.midi();
    if (!midi) {
      return [];
    }

    const keep = this.keep();
    const kept = new Set(keep);
    const channelOf = new Map(
      (this.written()?.channels ?? []).flatMap((ids, channel) => ids.map((id) => [id, channel])),
    );
    const playedOn = this.playedOn();
    const labels = this.instrumentLabels();
    const changes = this.partChanges();
    const full = this.share() ? this.text.fullShared : this.text.full;
    return midi.parts.map((part) => {
      const on = kept.has(part.id);
      const disabled = !on && !this.room(midi, keep, part.id);
      const kind = kindOf(part, familyOf(part.program));
      const name = part.name ?? kind;
      const selected = part.drums ? null : this.shared(part.sounds);
      return {
        id: part.id,
        on,
        disabled,
        title: on ? this.text.leaveOut : disabled ? full : this.text.keep,
        channel: channelOf.get(part.id) ?? null,
        name,
        source: name === kind ? sourceOf(part) : `${kind} · ${sourceOf(part)}`,
        notices: (changes.get(part.id) ?? []).map(partNote),
        notes: part.noteCount,
        range: part.drums ? '' : `${keyName(part.low)} – ${keyName(part.high)}`,
        drums: part.drums,
        soundIds: part.sounds.map((sound) => sound.id),
        selected,
        playedOn: selected === null ? this.kitLabel() : (labels.get(String(selected)) ?? ''),
        several: part.sounds.length > 1,
        // A part on one program has its own select and no more.
        sounds:
          on && part.sounds.length > 1
            ? part.sounds.map((sound) => ({
                ids: [sound.id],
                label: soundLabel(sound, part.sounds),
                notes: sound.noteCount,
                selected: playedOn(sound),
              }))
            : [],
      };
    });
  });

  /** Whether a drum is off its own sound: the bank's while it is on, the stock one otherwise. */
  protected readonly customDrums = computed(() =>
    this.bankOn() ? this.stockDrums().size > 0 : this.drumMap().size > 0,
  );

  protected readonly kitLabel = computed(() => {
    if (this.customDrums()) {
      return this.text.kitCustom;
    }

    return this.bankOn() && this.bankKeys().size > 0 ? this.text.kitBank : this.text.kit;
  });

  /** The drum sounds the file plays, lowest key first, each on its stock sound or the porter's. */
  protected readonly drumRows = computed(() => {
    const keys = this.midi()?.drumKeys ?? new Map<number, number>();
    const map = this.drumMap();
    const held = this.bankKeys();
    const stock = this.stockDrums();
    return [...keys]
      .sort((a, b) => a[0] - b[0])
      .map(([key, hits]) => {
        const sound = soundOf(map, key);
        const inBank = held.has(key);
        const onBank = inBank && !stock.has(key);
        return {
          key,
          name: DRUM_NAMES[key] ?? String(key),
          hits,
          instrument: sound.instrument,
          inBank,
          onBank,
          pitched: !onBank && !isStockDrum(sound.instrument),
          pitch: sound.key ?? null,
          custom: inBank ? !onBank : !isStock(key, sound),
        };
      });
  });

  protected readonly keptCount = computed(() => this.keep().length);

  /** The parts on each channel the song uses. */
  protected readonly slots = computed(() => {
    const names = new Map(this.rows().map((row) => [row.id, row.name]));
    return new Map(
      (this.written()?.channels ?? []).map((ids, channel): [number, string[]] => [
        channel,
        ids.map((id) => names.get(id) ?? id),
      ]),
    );
  });

  /** What became of the file as a whole, and how many parts say something of their own. */
  protected readonly notes = computed(() => [
    ...(this.written()?.warnings ?? []).flatMap((warning) =>
      'part' in warning ? [] : [midiNote(warning)],
    ),
    ...partsNote(this.partChanges().size),
  ]);

  constructor() {
    // Sanctioned effect: mirrors the candidate into the preview's player.
    effect(() => {
      const song = this.candidate().song;
      untracked(() => this.preview()?.load(song));
    });

    // Sanctioned effect: mirrors the Snap choice into storage.
    effect(() => writeStored(SNAP_KEY, String(this.grid())));

    // Sanctioned effect: mirrors the drum map into storage.
    effect(() => writeDrumMap(this.drumMap()));
  }

  private storedSnap(): number {
    const stored = Number(readStored(SNAP_KEY));
    return [1, 2, 3, 4, 6, 12].includes(stored) ? stored : 3;
  }

  /** Reads `bytes` and opens the dialog on them, or on why they cannot be read. */
  openWith(name: string, bytes: Uint8Array): void {
    this.fileName.set(name);
    this.previewError.set(null);
    this.instruments.set(new Map());
    this.programs.set(new Map());
    this.stockDrums.set(new Set());
    this.chosen.set(null);
    void this.banks.hydrate();
    this.showDrums.set(false);
    this.echo.set(true);
    this.midi.set(null);
    this.refusal.set(null);
    if (detectFormat(bytes) === null) {
      this.refusal.set(REFUSALS['not-midi']);
    } else {
      try {
        const midi = readMidi(bytes);
        this.loopAtMarkers.set(midi.performance.loop !== null);
        this.midi.set(midi);
      } catch (error) {
        this.refusal.set(error instanceof SmfError ? REFUSALS[error.code] : errorMessage(error));
      }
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

  /** Whether keeping `id` as well as `keep` still fits on AddmusicK's channels. */
  private room(midi: MidiImport, keep: readonly string[], id: string): boolean {
    if (!this.share()) {
      return keep.length < CHANNEL_LIMIT;
    }

    const next = midi.parts
      .filter((part) => part.id === id || keep.includes(part.id))
      .map((part) => part.id);
    return fits(midi.parts, next, this.clash(), CHANNEL_LIMIT);
  }

  /**
   * Sharing on keeps the porter's choice and adds the parts that now fit; sharing off keeps the
   * first eight of it by priority, one a channel. Either way the suggestion follows by itself.
   */
  protected toggleShare(): void {
    const midi = this.midi();
    const share = !this.share();
    const keep = this.keep();
    if (midi && this.chosen()) {
      this.chosen.set(
        share
          ? addWhileFits(midi.parts, keep, this.clash(), CHANNEL_LIMIT)
          : oneEach(midi.parts, keep, CHANNEL_LIMIT),
      );
    }

    this.share.set(share);
  }

  protected toggleKeep(id: string): void {
    const midi = this.midi();
    if (!midi) {
      return;
    }

    const kept = new Set(this.keep());
    if (kept.has(id)) {
      kept.delete(id);
    } else if (this.room(midi, this.keep(), id)) {
      kept.add(id);
    }

    this.chosen.set(midi.parts.filter((part) => kept.has(part.id)).map((part) => part.id));
  }

  /** Puts the sounds `ids` on the instrument picked, or back on the file's. */
  protected setInstrument(ids: readonly string[], event: Event): void {
    const { value } = event.target as HTMLSelectElement;
    const stock = new Map(this.instruments());
    const programs = new Map(this.programs());
    for (const id of ids) {
      stock.delete(id);
      programs.delete(id);
      if (value.startsWith(BANK_VALUE)) {
        programs.set(id, Number(value.slice(BANK_VALUE.length)));
      } else if (value !== FILE_VALUE) {
        stock.set(id, Number(value));
      }
    }

    this.instruments.set(stock);
    this.programs.set(programs);
  }

  protected setDrumInstrument(key: number, event: Event): void {
    const { value } = event.target as HTMLSelectElement;
    const stock = new Set(this.stockDrums());
    if (value === BANK_VALUE) {
      stock.delete(key);
    } else {
      this.drumMap.set(withInstrument(this.drumMap(), key, Number(value)));
      if (this.bankKeys().has(key)) {
        stock.add(key);
      }
    }

    this.stockDrums.set(stock);
  }

  protected setDrumPitch(key: number, event: Event): void {
    const pitch = Number((event.target as HTMLSelectElement).value);
    this.drumMap.set(withPitch(this.drumMap(), key, pitch));
  }

  protected resetDrums(): void {
    if (this.bankOn()) {
      this.stockDrums.set(new Set());
    } else {
      this.drumMap.set(new Map());
    }
  }

  protected setSnap(event: Event): void {
    this.grid.set(Number((event.target as HTMLSelectElement).value));
  }

  /** Opens the drum map and brings it up to the top of the list. */
  protected openDrums(): void {
    this.showDrums.set(true);
    afterNextRender(() => this.drumMapSection()?.nativeElement.scrollIntoView({ block: 'start' }), {
      injector: this.injector,
    });
  }

  /**
   * Adds the bank's samples to the library, each with the bank's own beside it, and replaces the whole
   * document with the song, one undo step back to what was open.
   */
  protected confirm(): void {
    const written = this.written();
    if (!written || !this.canImport()) {
      return;
    }

    stopAll(this.playback, this.audition);
    if (this.brrs().length > 0) {
      this.library.add(
        this.brrs().map(({ name, bytes, source, factor, frames }) => {
          const { pcm, hz, loopStart, loopLength } = heardSample(source, frames);
          return {
            name,
            bytes,
            // Copied, since it may be a view of the whole bank and that is what would be stored.
            record: {
              original: { kind: 'pcm', pcm: pcm.slice(), baseHz: hz, loopStart, loopLength },
              factor,
              tunings: [],
            },
          };
        }),
      );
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

  /** However the dialog closed, the preview stops and lets its audio go. */
  protected onClosed(): void {
    this.preview()?.dispose();
    this.preview.set(null);
    this.midi.set(null);
    this.encodings = new WeakMap();
  }
}
