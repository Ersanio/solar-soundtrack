import { Component, computed, inject, input } from '@angular/core';

import { VCMD } from '@amk/core/hardcoded-tables';
import type { Span } from '@amk/core/types';
import type { WalkNote } from '@amk/spc/song-walk';
import type { Command } from '@amk/tokens';
import type { CommandGlyph } from '../../../editor/command-palette/command-icon';
import { glyphOf } from '../../../editor/command-palette/glyph-of';
import { definedAt, notePreceding } from '../../../state/commands-in-force';
import { DriverStore } from '../../../state/driver-store';
import { EditorRequests } from '../../../state/editor-requests';
import { EditorStore } from '../../../state/editor-store';
import { CommandChip } from '../command-chip/command-chip';
import { NoteLength } from '../note-length/note-length';
import { NotePalette, type NotePaletteModel } from '../note-palette/note-palette';
import { arpeggioLine } from './arpeggio-pitches';
import { pitchCaveats, transpositionLine } from './heard-pitch';
import { pitchEnvelopeLines } from './pitch-envelope';
import { slideLines } from './slide-target';
import { tremoloLine } from './tremolo-dip';
import { vibratoLine } from './vibrato-swing';
import { panLines, sideVolumes, volumeLine } from './voice-volume';

/** One command acting on the note, drawn as the palette draws it. */
interface Acting {
  key: string;
  /** `ResolvedEntry.key`, the identity the palette's duplicate rule compares. */
  entryKey: string;
  icon: CommandGlyph;
  label: string;
  blurb: string;
  span: Span;
  /** This note puts it in force, where the rest of a run inherits it. */
  defining: boolean;
}

/** One headed group of those: what the note sets, and what it plays under. */
interface Group {
  readonly key: string;
  readonly title: string;
  /** Shown in place of the chips, since which of the two is empty says something. */
  readonly nothing: string;
  /** The pass readout, carried by the first group so it sits at the top. */
  readonly pass: string | null;
  readonly chips: readonly Acting[];
}

/**
 * A note, and the commands acting on it.
 *
 * The half of the roll a bar has no room for. A bar shows as many glyphs as fit
 * between its name and its right edge, which on a 32nd note is none; this is
 * where the whole list lives, with names rather than pictures and a way through
 * to each command.
 *
 * **It describes one pass, and says which.** A note written once inside a loop
 * is played many times and the commands in force can differ between them, so
 * "the commands acting on this note" has no single answer for a piece of text.
 * A bar in the roll *is* one pass, which is why clicking one sets
 * `EditorStore.inspecting`; reached from the caret instead, where there is no
 * pass to point at, it describes the first. The pass is read only while it is
 * still an occurrence of the note the caret is on, so moving the caret is enough
 * to retire it and nothing has to clear it.
 *
 * Empty when there is no walk to read. The list is a fact about compiled bytes,
 * and offering a guess in its place would be offering something that looks the
 * same and is not.
 */
@Component({
  selector: 'amk-note-command',
  imports: [CommandChip, NoteLength, NotePalette],
  templateUrl: './note-command.html',
  host: { class: 'contents' },
})
export class NoteCommand {
  private readonly store = inject(EditorStore);

  private readonly requests = inject(EditorRequests);

  private readonly drivers = inject(DriverStore);

  readonly command = input.required<Command>();

  /** Every pass of this written note, in the order the song plays them. */
  private readonly passes = computed<readonly WalkNote[]>(() => {
    const song = this.store.timeline();
    if (!song || this.store.compiledText() !== this.store.source()) {
      return [];
    }

    const start = this.command().span.start;
    const addresses = new Set<number>();
    for (const entry of this.store.notesByAddress().values()) {
      if (entry.span.start === start) {
        addresses.add(entry.address);
      }
    }

    return addresses.size === 0 ? [] : song.notes.filter((note) => addresses.has(note.address));
  });

  /** The pass being described: the one the roll asked about, else the first. */
  protected readonly pass = computed<WalkNote | null>(() => {
    const passes = this.passes();
    if (passes.length === 0) {
      return null;
    }

    const asked = this.requests.inspecting();
    const found =
      asked === null
        ? undefined
        : passes.find((note) => note.address === asked.address && note.tick === asked.tick);

    return found ?? passes[0];
  });

  private readonly acting = computed<readonly Acting[]>(() => {
    const note = this.pass();
    if (note === null) {
      return [];
    }

    // Which of them this note puts in force, against the note before it on its
    // channel. The roll's bars get that neighbour from the loop that draws them;
    // reached from the caret there is no such loop, so the pass is looked up in
    // the timeline it came out of.
    const before = notePreceding(this.store.timeline()?.notes ?? [], note);
    const inForce = this.store.commandsInForce();
    const defining = definedAt(inForce(note), before === null ? [] : inForce(before));

    return inForce(note).flatMap((command) => {
      const entry = glyphOf(command);
      return entry === null
        ? []
        : [
            {
              key: `${command.span.start}:${command.span.end}`,
              entryKey: entry.key,
              icon: entry.icon,
              label: entry.label,
              blurb: entry.blurb,
              span: command.span,
              defining: defining.has(command),
            },
          ];
    });
  });

  /** Said only when it matters: a note played once needs no explaining. */
  private readonly whichPass = computed(() => {
    const passes = this.passes();
    const note = this.pass();
    if (note === null || passes.length < 2) {
      return null;
    }

    return $localize`:@@inspector.note.plays-times-showing-pass-at:inspector.note.plays-times-showing-pass-at ${passes.length}:length: ${passes.indexOf(note) + 1}:pass: ${note.tick}:tick:`;
  });

  /**
   * The chips under two headings: the commands this note puts in force, and the
   * ones already in force when it plays.
   *
   * Both headings stand even when one of them has nothing under it, because
   * which of the two a command is under is the answer being given — a group
   * that vanished would leave the remaining heading to be read twice over.
   */
  protected readonly groups = computed<readonly Group[]>(() => {
    const acting = this.acting();
    const pass = this.whichPass();
    if (acting.length === 0) {
      // Nothing to tell apart, and two empty headings say less than one sentence.
      return [
        {
          key: 'acting',
          title: $localize`:@@inspector.note.commands-acting-on-this-note:inspector.note.commands-acting-on-this-note`,
          nothing: $localize`:@@inspector.note.nothing-but-the-note-itself:inspector.note.nothing-but-the-note-itself`,
          pass,
          chips: [],
        },
      ];
    }

    return [
      {
        key: 'defined',
        title: $localize`:@@inspector.note.commands-defined-by-this-note:inspector.note.commands-defined-by-this-note`,
        nothing: $localize`:@@inspector.note.nothing-starts-here:inspector.note.nothing-starts-here`,
        pass,
        chips: acting.filter((each) => each.defining),
      },
      {
        key: 'acting',
        title: $localize`:@@inspector.note.commands-acting-on-this-note:inspector.note.commands-acting-on-this-note`,
        nothing: $localize`:@@inspector.note.nothing-carries-in-from-an:inspector.note.nothing-carries-in-from-an`,
        pass: null,
        chips: acting.filter((each) => !each.defining),
      },
    ];
  });

  /** Why the list is empty, when it is empty for a reason worth stating. */
  protected readonly unavailable = computed(() =>
    this.pass() === null
      ? $localize`:@@inspector.note.the-commands-acting-on-a:inspector.note.the-commands-acting-on-a`
      : null,
  );

  /**
   * What this pass sounds like, read under the `q`: its pitch first — transposed, stepped, slid,
   * swung, and what the walk cannot follow of it — then its volume and where it is panned.
   */
  protected readonly readouts = computed<readonly string[]>(() => {
    const pass = this.pass();
    if (pass === null) {
      return [];
    }

    const written = this.store.notesByAddress().get(pass.address)?.written;
    const volumes = sideVolumes(pass);
    const fading = this.store
      .commandsInForce()(pass)
      .some((command) => command.vcmd === VCMD.VolumeFade || command.vcmd === VCMD.PanFade);
    const lines = [
      transpositionLine(pass, written),
      arpeggioLine(pass, written),
      ...pitchEnvelopeLines(pass, written),
      ...slideLines(
        pass,
        written,
        this.drivers.instruments(),
        this.store.timeline()?.customInstruments ?? [],
      ),
      vibratoLine(pass, written),
      ...pitchCaveats(pass),
      volumeLine(volumes),
      fading && volumes !== null
        ? $localize`:@@inspector.note-volume.after-fade:inspector.note-volume.after-fade`
        : null,
      tremoloLine(pass),
      ...panLines(pass, volumes),
    ];

    return lines.filter((line) => line !== null);
  });

  /** What the palette needs to hide duplicates — nothing without a pass. */
  protected readonly palette = computed<NotePaletteModel | null>(() => {
    const pass = this.pass();
    if (pass === null) {
      return null;
    }

    const defined = this.acting().filter((each) => each.defining);
    return {
      definedKeys: new Set(defined.map((each) => each.entryKey)),
      hasBend: pass.bendFrom !== null,
    };
  });
}
