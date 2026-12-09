import { Component, computed, input, output } from '@angular/core';

import { CHANNEL_FILL, CHANNEL_SCOPE } from '../../../../util/channel-palette';
import type { Lane } from '../roll-layout';
import type { LitRows } from '../roll-marks';
import { KEY_WIDTH } from '../roll-metrics';

/**
 * The key itself, which is a real keyboard: white and black keys in their own
 * tokens, and a lit one in the colour of the channel sounding it. Each label has a token of its own too,
 * so it stays readable in all three states whatever the theme.
 */
function keyClass(lane: Lane): string {
  if (lane.kind !== 'key') {
    return 'fill-edge';
  }

  return lane.black ? 'fill-key-sharp' : 'fill-key';
}

function keyTextClass(lane: Lane): string {
  if (lane.kind !== 'key') {
    return 'fill-ink';
  }

  return lane.black ? 'fill-key-sharp-label' : 'fill-key-label';
}

/**
 * The key column down the left, drawn last so notes never spill over it.
 *
 * An attribute on a real `<g>`, and its template's elements carry the `svg:`
 * prefix — see `roll-lanes.ts` for why both halves are needed.
 */
@Component({
  selector: 'g[amk-roll-keys]',
  templateUrl: './roll-keys.html',
})
export class RollKeys {
  readonly lanes = input.required<readonly Lane[]>();
  readonly rowHeight = input.required<number>();
  /** The stack's full height, for the column's plate and its right-hand rule. */
  readonly height = input.required<number>();
  /** The rows sounding right now, by channel. Changes every frame; nothing is derived from it. */
  readonly held = input.required<LitRows>();
  /**
   * The row a press is sounding, which {@link held} holds as well.
   *
   * The two say different things about one key: `held` that the row is sounding,
   * whoever set it going, and this that a press is what set it going. The ring
   * is that difference drawn.
   */
  readonly pressing = input.required<number | null>();
  readonly showLabels = input.required<boolean>();
  readonly labelSize = input.required<number>();
  /** Whether a press sounds anything, which needs a channel to sound it on. */
  readonly playable = input.required<boolean>();

  /** The row that was pressed, so the porter can find a pitch before drawing it. */
  readonly pressed = output<number>();

  protected readonly keyWidth = KEY_WIDTH;

  /** A lit key's fill and label by channel, its label in the channel's own ink. */
  protected readonly litFill = CHANNEL_FILL;
  protected readonly litText = CHANNEL_SCOPE.map((scope) => `${scope} fill-(--on-ch) font-mono`);

  /**
   * One view model rather than two class methods called per key per pass.
   *
   * The lit colours stay in the template for the same reason as `roll-lanes.ts`:
   * `held` moves at frame rate, and the rest of this does not.
   */
  protected readonly rows = computed(() => {
    const height = this.rowHeight();
    return this.lanes().map((lane) => ({
      row: lane.row,
      y: lane.row * height + 0.5,
      height: height - 1,
      textY: lane.row * height + height / 2,
      label: lane.label,
      fill: keyClass(lane),
      textFill: `${keyTextClass(lane)} font-mono`,
    }));
  });
}
