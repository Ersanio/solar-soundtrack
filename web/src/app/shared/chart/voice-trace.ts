import { CAPTURE_FRAMES, type VoiceCapture } from '@amk/spc/protocol';

import { SCOPE_FULL_SCALE, triggerFrame } from '../../state/analysis/scope';

const VOICES = 8;

/** A sample as a share of a scope's height. */
const GAIN = 1 / 32768 / SCOPE_FULL_SCALE;

/** Frames a scope shows: 16 ms, two cycles of anything from 125 Hz up. */
export const SCOPE_SPAN = CAPTURE_FRAMES / 2;

/**
 * One voice of a capture as an oscilloscope trace across a box, as heard and on the scopes' one
 * scale (`SCOPE_FULL_SCALE`), started on a rising zero crossing so a steady tone holds still.
 * The caller sets the stroke.
 */
export function strokeVoiceTrace(
  context: CanvasRenderingContext2D,
  capture: VoiceCapture,
  voice: number,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  strokeSamples(context, capture.heard, VOICES, voice, GAIN, x, y, width, height);
}

/**
 * The voices in `mask` added together as heard, drawn as one trace on the same scale as
 * {@link strokeVoiceTrace}: the dry mix of those channels, without the echo. `scratch` holds
 * {@link CAPTURE_FRAMES} samples and is overwritten. Draws nothing for an empty mask.
 */
export function strokeHeardSum(
  context: CanvasRenderingContext2D,
  capture: VoiceCapture,
  mask: number,
  scratch: Float32Array,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  if (mask === 0) {
    return;
  }

  scratch.fill(0);
  for (let voice = 0; voice < VOICES; voice++) {
    if ((mask & (1 << voice)) === 0) {
      continue;
    }

    for (let frame = 0; frame < CAPTURE_FRAMES; frame++) {
      scratch[frame] += capture.heard[frame * VOICES + voice];
    }
  }

  strokeSamples(context, scratch, 1, 0, GAIN, x, y, width, height);
}

function strokeSamples(
  context: CanvasRenderingContext2D,
  samples: ArrayLike<number>,
  stride: number,
  offset: number,
  gain: number,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const start = triggerFrame(samples, CAPTURE_FRAMES, SCOPE_SPAN, stride, offset);
  const mid = y + height / 2;
  const half = height / 2 - 1;
  context.beginPath();
  for (let n = 0; n < SCOPE_SPAN; n++) {
    const value = samples[(start + n) * stride + offset] * gain;
    const px = x + (n / (SCOPE_SPAN - 1)) * width;
    const py = mid - Math.max(-1, Math.min(1, value)) * half;
    if (n === 0) {
      context.moveTo(px, py);
    } else {
      context.lineTo(px, py);
    }
  }

  context.stroke();
}
