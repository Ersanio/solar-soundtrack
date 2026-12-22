import { VCMD } from '@amk/core/hardcoded-tables';
import { Component, computed, inject, input } from '@angular/core';

import {
  argEditable,
  argumentText,
  commandRewritable,
  spliceArg,
  spliceArgs,
  spliceCommand,
} from '@amk/tokens/edits';
import type { Command } from '@amk/tokens';
import { panLabel } from '@amk/tokens/commands/units';
import { argLockedBecause, commandLockedBecause } from '../commands/context';
import { BitToggles } from '../../../shared/bit-toggles/bit-toggles';
import { Slider } from '../../../shared/slider/slider';
import { CommitAudition } from '../../../state/commit-audition';
import { EditorStore } from '../../../state/editor-store';
import { dragPreview } from '../commands/preview';

/**
 * `y` and `$DB` — one command written two ways, so one view.
 *
 * `parsePan` (`Music.cpp:698-728`) compiles `y<pan>,<left>,<right>` to a single
 * `$DB` byte: `pan | left << 7 | right << 6`. The driver takes it apart again
 * with two masks, `and a, #$1f` for the pan and `and a, #$c0` for the flags
 * (`Commands.asm:239-243`), and bit 7 negates the left output where bit 6
 * negates the right (`main.asm:2866`). The readme agrees from the other end:
 * `y`'s two extra arguments are "(left,right)" (`syntax_reference.html:101`).
 *
 * A view rather than descriptor rows because a descriptor row is bound to one
 * *argument*, and `$DB`'s three fields share one byte — the same reason `q` has
 * a view. Shared with `y` so the two spellings cannot drift, as `$DA` shares
 * `@`'s and `$DE` shares `p`'s.
 */
@Component({
  selector: 'amk-pan-command',
  imports: [BitToggles, Slider],
  templateUrl: './pan-command.html',
  host: { class: 'flex flex-col gap-3' },
})
export class PanCommand {
  private readonly store = inject(EditorStore);

  private readonly commitAudition = inject(CommitAudition);

  readonly command = input.required<Command>();

  protected readonly SIDES = ['L', 'R'];

  protected readonly text = {
    surround: $localize`:@@inspector.pan.surround.note:inspector.pan.surround.note`,
  };

  /** `$DB` carries all three fields in one byte; `y` spells them as arguments. */
  private readonly packed = computed(() => this.command().vcmd === VCMD.Pan);

  protected readonly written = computed(() => this.command().args.length > 0);

  private readonly byte = computed(() => this.command().args[0]?.value ?? 0);

  protected readonly pan = computed(() => (this.packed() ? this.byte() & 0x1f : this.byte()));

  protected readonly left = computed(() =>
    this.packed() ? (this.byte() >> 7) & 1 : (this.command().args[1]?.value ?? 0),
  );

  protected readonly right = computed(() =>
    this.packed() ? (this.byte() >> 6) & 1 : (this.command().args[2]?.value ?? 0),
  );

  /** The two sides played upside down, as bits. */
  protected readonly surround = computed(
    () => (this.left() === 1 ? 1 : 0) | (this.right() === 1 ? 2 : 0),
  );

  /** The two arguments as written, where one is neither on nor off. */
  protected readonly oddFlags = computed(() =>
    this.left() > 1 || this.right() > 1 ? `${this.left()},${this.right()}` : '',
  );

  /** The pan slider alone is dragged; the two flags commit on the spot. */
  private readonly drag = dragPreview(this.command);

  protected readonly shownPan = computed(() => this.drag.at('pan', this.pan()));

  protected preview(value: number): void {
    this.drag.set('pan', value);
  }

  /** Past the end of `PanValues` at 20 (`main.asm:3486`) is SST0613's to say. */
  protected readonly panNote = computed(() => panLabel(this.shownPan()));

  /** Bit 5 is in neither of the driver's masks, so nothing reads it. */
  protected readonly unusedBit = computed(() =>
    this.packed() && (this.byte() & 0x20) !== 0
      ? $localize`:@@inspector.pan.bit-5-is-set-which:inspector.pan.bit-5-is-set-which`
      : null,
  );

  protected readonly note = computed(() =>
    this.packed()
      ? $localize`:@@inspector.pan.one-byte-the-low-five:inspector.pan.one-byte-the-low-five`
      : $localize`:@@inspector.pan.both-extra-arguments-are-written:inspector.pan.both-extra-arguments-are-written`,
  );

  // --- editing ---------------------------------------------------------------

  protected readonly panEditable = computed(() => argEditable(this.command(), 0));

  protected readonly panLocked = computed(() => argLockedBecause(this.command(), 0));

  /**
   * A packed byte holds the flags in the argument the pan is in, so they are
   * editable exactly when it is. A `y` that has not been given its extra
   * arguments has to be rewritten whole to gain them, which a command built out
   * of a replacement cannot be.
   */
  protected readonly flagsEditable = computed(() => {
    const command = this.command();
    if (this.packed()) {
      return argEditable(command, 0);
    }

    return command.args.length >= 3
      ? argEditable(command, 1) && argEditable(command, 2)
      : commandRewritable(command) && argEditable(command, 0);
  });

  protected readonly flagsLocked = computed(() => {
    const command = this.command();
    if (this.flagsEditable()) {
      return null;
    }

    return this.packed() || command.args.length >= 3
      ? (argLockedBecause(command, 1) ?? argLockedBecause(command, 0))
      : commandLockedBecause(command);
  });

  protected setPan(value: number): void {
    this.write(value, this.left(), this.right());
  }

  /** Moves the side whose bit changed, and leaves the other as it is written. */
  protected setSurround(mask: number): void {
    const changed = mask ^ this.surround();
    this.write(
      this.pan(),
      changed & 1 ? mask & 1 : this.left(),
      changed & 2 ? (mask >> 1) & 1 : this.right(),
    );
  }

  private write(pan: number, left: number, right: number): void {
    const command = this.command();
    const source = this.store.source();

    if (this.packed()) {
      // Bit 5 survives an edit that has nothing to do with it: the driver
      // ignores it, but silently dropping a byte the author wrote is not this
      // panel's call to make.
      const kept = this.byte() & 0x20;
      const byte = (pan & 0x1f) | (left << 7) | (right << 6) | kept;
      this.commitAudition.apply(spliceArg(source, command, 0, argumentText(command, byte)));
      return;
    }

    if (command.args.length >= 3) {
      this.commitAudition.apply(
        spliceArgs(source, command, [String(pan), String(left), String(right)]),
      );
      return;
    }

    if (left === 0 && right === 0) {
      this.commitAudition.apply(spliceArg(source, command, 0, String(pan)));
      return;
    }

    // Music.cpp:718 errors on a second argument without a third, so turning one
    // flag on has to write all three.
    this.commitAudition.apply(
      spliceCommand(source, command, `${command.kind}${pan},${left},${right}`),
    );
  }
}
