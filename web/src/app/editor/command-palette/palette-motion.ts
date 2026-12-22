/** How the palette opens a category and closes it: the moves, each a promise of its end. */

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const FADE_MS = 110;
const GLIDE_MS = 260;
const SWEEP_MS = 220;
/** What each family waits after the one to its left, so they arrive as a sweep. */
const STAGGER_MS = 28;
/** How far to the left of its place a family starts. */
const SWEEP_PX = 48;

const AWAY = { opacity: 0, transform: `translateX(-${SWEEP_PX}px)` };
const HOME = { opacity: 1, transform: 'none' };

function still(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

async function play(
  elements: readonly Element[],
  frames: Keyframe[],
  timing: (index: number) => KeyframeAnimationOptions,
): Promise<void> {
  if (still()) {
    return;
  }

  await Promise.all(elements.map((each, at) => each.animate(frames, timing(at)).finished));
}

/** Out, and held there: what is faded out is taken off the page next. */
export function fadeOut(elements: readonly Element[]): Promise<void> {
  return play(elements, [{ opacity: 1 }, { opacity: 0 }], () => ({
    duration: FADE_MS,
    fill: 'forwards',
  }));
}

export function fadeIn(elements: readonly Element[]): Promise<void> {
  return play(elements, [{ opacity: 0 }, { opacity: 1 }], () => ({
    duration: GLIDE_MS,
    easing: 'ease-in',
  }));
}

/** From where it was drawn to where the layout has now put it. */
export function glideFrom(element: Element, was: DOMRect): Promise<void> {
  const now = element.getBoundingClientRect();
  const away = `translate(${was.left - now.left}px, ${was.top - now.top}px)`;
  return play([element], [{ transform: away }, { transform: 'none' }], () => ({
    duration: GLIDE_MS,
    easing: EASE,
  }));
}

/** In from the left, the leftmost first. */
export function sweepIn(elements: readonly Element[]): Promise<void> {
  return play(elements, [AWAY, HOME], (at) => ({
    duration: SWEEP_MS,
    delay: FADE_MS + at * STAGGER_MS,
    easing: EASE,
    fill: 'backwards',
  }));
}

/** Back to the left, all together, and held there until they are taken off the page. */
export function sweepOut(elements: readonly Element[]): Promise<void> {
  return play(elements, [HOME, AWAY], () => ({
    duration: FADE_MS,
    easing: 'ease-in',
    fill: 'forwards',
  }));
}
