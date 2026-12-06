/** The transport: play, pause and stop, Loop, Hot Reload, the seek bar with its clock, and the volume. */

import { Component, computed, effect, inject, signal } from '@angular/core';

import { Audition } from '../../state/audition';
import { Button } from '../../shared/button/button';
import { ButtonGroup } from '../../shared/button-group/button-group';
import { IconLoop } from '../../shared/icons/icon-loop';
import { IconPause } from '../../shared/icons/icon-pause';
import { IconPlay } from '../../shared/icons/icon-play';
import { IconStop } from '../../shared/icons/icon-stop';
import { IconVolume } from '../../shared/icons/icon-volume';
import { Toggle } from '../../shared/toggle/toggle';
import { EditorRequests } from '../../state/editor-requests';
import { EditorStore } from '../../state/editor-store';
import { Mixer } from '../../state/mixer';
import { Playback } from '../../state/playback';
import { stopAll } from '../../state/stop-all';
import { readStored, writeStored } from '../../util/storage';
import { rollClock } from '../views/piano-roll/roll-clock';

/** The volume slider's ceiling, in percent. */
const VOLUME_MAX = 500;

/** What the clock shows: the m:ss the song's clock gives a tick, or the tick itself. */
type ClockFace = 'time' | 'ticks';

const CLOCK_KEY = 'solar-soundtrack.clock';

/** The stored face, or the m:ss one when there is none. */
function readClockFace(): ClockFace {
  return readStored(CLOCK_KEY) === 'ticks' ? 'ticks' : 'time';
}

/** The browser's default range thumb, in px — Chromium's is 16, Firefox's 1em is within a couple. */
const THUMB_WIDTH = 16;

@Component({
  selector: 'amk-transport-controls',
  imports: [Button, ButtonGroup, Toggle, IconLoop, IconPause, IconPlay, IconStop, IconVolume],
  templateUrl: './transport-controls.html',
  host: { class: 'flex h-10 min-w-0 items-center gap-1.5' },
})
export class TransportControls {
  protected readonly playback = inject(Playback);
  protected readonly mixer = inject(Mixer);
  protected readonly store = inject(EditorStore);
  private readonly audition = inject(Audition);
  private readonly requests = inject(EditorRequests);

  protected readonly text = {
    pause: $localize`:@@transport.pause.title:transport.pause.title`,
    play: $localize`:@@transport.play.title:transport.play.title`,
  };
  protected readonly VOLUME_MAX = VOLUME_MAX;

  /** Whether nothing is going: the song stopped, no preview, no recording. */
  private readonly quiet = computed(
    () => this.playback.isIdle() && !this.audition.previewing() && !this.requests.recording(),
  );

  /**
   * Anything there is to stop: the song, a note or selection being previewed, or
   * a recording in the piano roll — or, with all of them quiet, a playhead to
   * take back to the beginning.
   *
   * The first two are asked separately because they are separate — the previewer
   * has its own AudioContext and neither interrupts the other of its own accord —
   * so this button is where they meet, as the volume slider is for the level. A
   * recording waiting for its first key is neither playing nor sounding, which
   * is why it is asked about by name.
   */
  protected readonly canStop = computed(() => !this.quiet() || this.playback.songTicks().ticks > 0);

  /** Which face the clock shows; a click flips it, and the choice is kept. */
  protected readonly clockFace = signal<ClockFace>(readClockFace());

  /** The tempo as `t` writes it — `DriverState.tempo` is `$51`, one higher. */
  private readonly tempo = computed(() => {
    const driver = this.playback.driver();
    return driver && driver.tempo > 0 ? driver.tempo - 1 : 0;
  });

  /**
   * The tick face counts at frame rate, and only then: the m:ss face reads the
   * ten-a-second anchor as it always has, and a scrub shows where the song is
   * being asked to go rather than where it is.
   */
  private readonly counting = computed(
    () => this.clockFace() === 'ticks' && this.playback.isPlaying() && !this.playback.isScrubbing(),
  );

  /** The roll's own display clock, so the number here and the line there agree. */
  private readonly displayClock = rollClock({
    running: this.counting,
    anchor: this.playback.songTicks,
    clock: this.store.clock,
    tempo: this.tempo,
    pass: this.playback.durationTicks,
  });

  protected readonly clockLabel = computed(() => {
    if (this.clockFace() === 'time') {
      return `${this.playback.timeLabel()} / ${this.playback.durationLabel()}`;
    }

    const tick = this.counting() ? this.displayClock.tick() : this.playback.position();
    // Zero-padded to the total's width, so the readout holds still as it counts.
    const total = String(this.playback.durationTicks());
    const count = String(Math.round(tick)).padStart(total.length, '0');
    return $localize`:@@transport.tick:transport.tick ${count}:count: ${total}:total:`;
  });

  protected readonly clockTitle = computed(() =>
    this.clockFace() === 'time'
      ? $localize`:@@transport.time-in-the-song-click:transport.time-in-the-song-click`
      : $localize`:@@transport.driver-ticks-click-for-time:transport.driver-ticks-click-for-time`,
  );

  /** True while a pointer is down on the volume slider, or after a keyboard change until it blurs. */
  protected readonly volumeReadout = signal(false);

  /** The percentage under the volume thumb, or `null` when nothing is adjusting it. */
  protected readonly volumeBubble = computed(() => {
    if (!this.volumeReadout()) {
      return null;
    }

    const volume = this.mixer.volume();
    const fraction = volume / VOLUME_MAX;

    // The thumb's centre: half a thumb in from the left, then its travel is the track less one thumb.
    return {
      left: `calc(${THUMB_WIDTH / 2}px + ${fraction} * (100% - ${THUMB_WIDTH}px))`,
      text: `${volume}%`,
    };
  });

  constructor() {
    // Sanctioned effect: mirroring state into localStorage, as `app.ts` does for
    // the split.
    effect(() => writeStored(CLOCK_KEY, this.clockFace()));
  }

  protected toggleClockFace(): void {
    this.clockFace.update((face) => (face === 'time' ? 'ticks' : 'time'));
  }

  /**
   * Stops whichever of them is going, and all where all are — the roll's `Space`
   * too. A recording is asked to stop rather than stopped from here: the roll
   * owns it, and stopping one is writing it. With nothing going, the playhead
   * goes back to the beginning.
   */
  protected stop(): void {
    if (this.quiet()) {
      this.playback.stop();
      return;
    }

    if (this.requests.recording()) {
      this.requests.stopRecording();
    }

    stopAll(this.playback, this.audition);
  }

  protected onVolume(event: Event): void {
    this.mixer.volume.set(Number((event.target as HTMLInputElement).value));
    this.volumeReadout.set(true);
  }

  /**
   * Dragging: move the readout with the pointer, but leave the song alone.
   *
   * The bar is denominated in driver ticks, like everything else that follows
   * the music — the m:ss beside it is the label {@link Playback.timeLabel}
   * derives, not the value being dragged.
   */
  protected onScrub(event: Event): void {
    this.playback.scrubTo(Number((event.target as HTMLInputElement).value));
  }
}
