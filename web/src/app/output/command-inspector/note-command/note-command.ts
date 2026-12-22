import { Component, computed, inject, input, viewChild } from '@angular/core';

import { VCMD } from '@amk/core/hardcoded-tables';
import type { Span } from '@amk/core/types';
import type { WalkNote } from '@amk/spc/song-walk';
import type { Command } from '@amk/tokens';
import type { CommandGlyph } from '../../../editor/command-palette/command-icon';
import { glyphOf } from '../../../editor/command-palette/glyph-of';
import { definingAt, passesOf, passOf } from '../../../editor/command-palette/note-aim';
import { EditorRequests } from '../../../state/editor-requests';
import { type Fact, FactList } from '../../../shared/fact-list/fact-list';
import { EditorStore } from '../../../state/editor-store';
import { sideVolumes } from '@amk/spc/volume';
import { CommandChip } from '../command-chip/command-chip';
import { NoteLength } from '../note-length/note-length';
import { arpeggioLine } from './arpeggio-pitches';
import { pitchCaveats, transpositionLine } from './heard-pitch';
import { pitchEnvelopeLines } from './pitch-envelope';
import { slideLines } from './slide-target';
import { tremoloLine } from './tremolo-dip';
import { vibratoLine } from './vibrato-swing';
import { panLines, volumeLine } from './voice-volume';

/** One command acting on the note, drawn as the palette draws it. */
interface Acting {
  key: string;
  icon: CommandGlyph;
  label: string;
  blurb: string;
  span: Span;
  /** This note puts it in force, where the rest of a run inherits it. */
  defining: boolean;
}

/** One named group of those: what the note sets, and what it plays under. */
interface Group {
  readonly key: string;
  readonly title: string;
  readonly chips: readonly Acting[];
}

/**
 * A note, and the commands acting on it.
 *
 * Its length first, being what there is to change; then the commands, and what they come to on this
 * pass, as facts by name. The half of the roll a bar has no room for. A bar shows as many glyphs as fit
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
  imports: [CommandChip, FactList, NoteLength],
  templateUrl: './note-command.html',
  host: { class: 'contents' },
})
export class NoteCommand {
  private readonly store = inject(EditorStore);

  private readonly requests = inject(EditorRequests);

  readonly command = input.required<Command>();

  private readonly length = viewChild(NoteLength);

  /** Every pass of this written note, in the order the song plays them. */
  private readonly passes = computed<readonly WalkNote[]>(() =>
    passesOf(
      this.store.timeline(),
      this.store.compiledText(),
      this.store.source(),
      this.store.notesByAddress(),
      this.command(),
    ),
  );

  /** The pass being described: the one the roll asked about, else the first. */
  protected readonly pass = computed<WalkNote | null>(() =>
    passOf(this.passes(), this.requests.inspecting()),
  );

  private readonly acting = computed<readonly Acting[]>(() => {
    const note = this.pass();
    if (note === null) {
      return [];
    }

    // Which of them this note puts in force, against the note before it on its
    // channel. The roll's bars get that neighbour from the loop that draws them;
    // reached from the caret there is no such loop, so the pass is looked up in
    // the timeline it came out of.
    const inForce = this.store.commandsInForce();
    const defining = definingAt(note, this.store.timeline()?.notes ?? [], inForce);

    return inForce(note).flatMap((command) => {
      const entry = glyphOf(command);
      return entry === null
        ? []
        : [
            {
              key: `${command.span.start}:${command.span.end}`,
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
  protected readonly whichPass = computed(() => {
    const passes = this.passes();
    const note = this.pass();
    if (note === null || passes.length < 2) {
      return null;
    }

    return $localize`:@@inspector.note.plays-times-showing-pass-at:inspector.note.plays-times-showing-pass-at ${passes.length}:length: ${passes.indexOf(note) + 1}:pass: ${note.tick}:tick:`;
  });

  /**
   * The chips in two groups: the commands this note puts in force, and the ones already in force when
   * it plays. Each is named, so one with nothing in it is left out.
   */
  protected readonly groups = computed<readonly Group[]>(() => {
    const acting = this.acting();
    return [
      {
        key: 'defined',
        title: $localize`:@@inspector.note.set-here:inspector.note.set-here`,
        chips: acting.filter((each) => each.defining),
      },
      {
        key: 'acting',
        title: $localize`:@@inspector.note.carried-in:inspector.note.carried-in`,
        chips: acting.filter((each) => !each.defining),
      },
    ].filter((group) => group.chips.length > 0);
  });

  /** A rest or a tie the walk has no pass of, keying nothing on: its length is all there is to say. */
  protected readonly silent = computed(
    () => this.pass() === null && ['r', '^'].includes(this.command().kind.toLowerCase()),
  );

  /** Why the list is empty, when it is empty for a reason worth stating. */
  protected readonly unavailable = computed(() => {
    if (this.pass() !== null) {
      return null;
    }

    // Compiled and never played: past the end of the shortest channel, or in a body nothing runs.
    return this.store.timeline() !== null && this.store.compiledText() === this.store.source()
      ? $localize`:@@inspector.note.never-played:inspector.note.never-played`
      : $localize`:@@inspector.note.the-commands-acting-on-a:inspector.note.the-commands-acting-on-a`;
  });

  /**
   * What this pass sounds like, by name: how much of it is heard, its pitch — transposed, stepped,
   * slid, swung, and what the walk cannot follow of it — then its volume and where it is panned.
   */
  protected readonly facts = computed<readonly Fact[]>(() => {
    const pass = this.pass();
    if (pass === null) {
      return [];
    }

    const written = this.store.notesByAddress().get(pass.address)?.written;
    const volumes = sideVolumes(pass);
    const volume = volumeLine(volumes);
    const fading = this.store
      .commandsInForce()(pass)
      .some((command) => command.vcmd === VCMD.VolumeFade || command.vcmd === VCMD.PanFade);
    const fact = (label: string, value: string | null, detail: string | null = null): Fact[] =>
      value === null ? [] : [{ label, value, detail }];
    const pitch = [
      transpositionLine(pass, written),
      ...pitchEnvelopeLines(pass, written),
      ...slideLines(pass, written),
      ...pitchCaveats(pass),
    ].filter((line) => line !== null);

    return [
      ...fact(this.text.sounds, this.length()?.sounding() ?? null),
      // One name for however many things happen to the pitch.
      ...pitch.flatMap((line, at) => fact(at === 0 ? this.text.pitch : '', line)),
      ...fact(this.text.arpeggio, arpeggioLine(pass, written)),
      ...fact(this.text.vibrato, vibratoLine(pass, written)),
      ...fact(
        this.text.volume,
        volume,
        fading
          ? $localize`:@@inspector.note-volume.after-fade:inspector.note-volume.after-fade`
          : null,
      ),
      ...fact(this.text.tremolo, tremoloLine(pass)),
      ...panLines(pass, volumes).flatMap((line, at) => fact(at === 0 ? this.text.pan : '', line)),
    ];
  });

  private readonly text = {
    sounds: $localize`:@@inspector.note.sounds:inspector.note.sounds`,
    pitch: $localize`:@@inspector.note.pitch:inspector.note.pitch`,
    arpeggio: $localize`:@@inspector.note.arpeggio:inspector.note.arpeggio`,
    vibrato: $localize`:@@inspector.note.vibrato:inspector.note.vibrato`,
    volume: $localize`:@@inspector.note.volume:inspector.note.volume`,
    tremolo: $localize`:@@inspector.note.tremolo:inspector.note.tremolo`,
    pan: $localize`:@@inspector.note.pan:inspector.note.pan`,
  };
}
