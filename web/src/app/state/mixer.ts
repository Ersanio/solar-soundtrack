import { Service, computed, effect, inject, linkedSignal, signal } from '@angular/core';

import type { SongTimeline } from '@amk/spc/song-walk';
import { readStored, writeStored } from '../util/storage';
import { EditorStore } from './editor-store';
import { type ChannelState, channelStates, silencedMask } from './transport-view';

/** The volume slider's ceiling, in percent. */
export const VOLUME_MAX = 500;

const VOLUME_DEFAULT = 150;

const VOLUME_KEY = 'solar-soundtrack.volume';

/** The stored level, or the default where storage holds nothing the slider could have set. */
function readVolume(): number {
  const stored = readStored(VOLUME_KEY);
  // `Number('')` is 0, which would read an empty entry as silence.
  const volume = stored ? Number(stored) : NaN;

  return volume >= 0 && volume <= VOLUME_MAX ? volume : VOLUME_DEFAULT;
}

/**
 * Which channels are heard, how loudly, and which the porter has taken out.
 *
 * Off the spine rather than on `Playback`, because two things have to ask the
 * same questions and neither owns the other: the transport pushes the mask and
 * the level at the emulator playing the song, and the note previewer refuses to
 * sound a channel the mask silences and plays what it does sound at that same
 * level. A previewer that reached the whole transport to find them would depend
 * on the song being played at all, which it deliberately does not.
 *
 * Nothing here rebuilds the song. The mask is applied to a running driver in APU
 * RAM, so preview and export build identical bytes.
 */
@Service()
export class Mixer {
  private readonly editor = inject(EditorStore);

  /**
   * The level both audio paths are heard at, in percent as the range input
   * reports it. `100` is unity; the slider runs to {@link VOLUME_MAX}. Kept
   * in the browser, so it outlasts the page.
   *
   * One number for both, or the same note sounds at one level under the
   * playhead and another under the pointer, and only one of them moves with the
   * slider.
   */
  readonly volume = signal(readVolume());

  /** Channels the user silenced, as a bitmask. */
  private readonly mutedMask = signal(0);
  /**
   * The one channel the user isolated, or `null`. Solo is exclusive rather than
   * a mask: isolating a part means hearing that part, and two channels soloed at
   * once is just a mute of everything else wearing the wrong name.
   */
  private readonly soloedChannel = signal<number | null>(null);

  /**
   * With a channel soloed only that channel is heard, and nothing else applies:
   * engaging solo clears the mutes outright rather than holding them, so what
   * the buttons show is always what is being heard.
   */
  readonly silenced = computed(() => silencedMask(this.mutedMask(), this.soloedChannel()));

  /**
   * The isolated channel, so a caller refusing to sound another one can say
   * which. Not derivable from {@link silenced}: seven bits set is a solo to a
   * listener and seven separate mutes to the buttons, and they read differently.
   */
  readonly soloed = this.soloedChannel.asReadonly();

  /**
   * Only the channels the song actually writes to. A channel with no data has
   * nothing to mute, so it gets no controls at all and they appear as the song
   * grows into them. The state behind them is untouched by this: a channel that
   * goes empty keeps its mute or solo and resumes it if the channel comes back,
   * and `clearChannels()` reaches it either way.
   */
  readonly channels = computed<ChannelState[]>(() =>
    channelStates(
      this.editor.result()?.stats?.channelSizes ?? [],
      this.mutedMask(),
      this.soloedChannel(),
    ),
  );

  /**
   * Only the echo is heard: the DSP's main volume is held at 0 and every voice still sends to the
   * echo. A silenced voice sends nothing, so with a solo this is one channel's echo alone.
   */
  private readonly echoOnlyOn = signal(false);

  /**
   * The song has an echo to hear alone (`SongTimeline.echoHeard`). Held through a compile that
   * fails, so a typo does not flip playback between dry and echo-only.
   */
  readonly echoAvailable = linkedSignal<SongTimeline | null, boolean>({
    source: this.editor.timeline,
    computation: (timeline, previous) => timeline?.echoHeard ?? previous?.value ?? false,
  });

  /** What is applied: off while the song has no echo, and back on if it gets one again. */
  readonly echoOnly = computed(() => this.echoOnlyOn() && this.echoAvailable());

  readonly isSoloing = computed(() => this.soloedChannel() !== null);
  readonly hasChannelOverrides = computed(
    () => this.mutedMask() !== 0 || this.isSoloing() || this.echoOnly(),
  );

  constructor() {
    // Sanctioned effect: mirroring the level into localStorage.
    effect(() => writeStored(VOLUME_KEY, String(this.volume())));
  }

  /** Ignored while a channel is soloed, where the mute buttons are disabled. */
  toggleMute(channel: number): void {
    if (this.isSoloing()) {
      return;
    }

    this.mutedMask.update((mask) => mask ^ (1 << channel));
  }

  /**
   * Moves the solo to `channel`, or lifts it if that channel already has it.
   * Taking a solo discards the mutes, so lifting it again leaves the whole song
   * audible rather than restoring a mute the buttons stopped showing.
   */
  toggleSolo(channel: number): void {
    const soloed = this.soloedChannel() === channel ? null : channel;
    this.soloedChannel.set(soloed);
    if (soloed !== null) {
      this.mutedMask.set(0);
    }
  }

  toggleEchoOnly(): void {
    this.echoOnlyOn.update((on) => !on);
  }

  /** Drops every mute, any solo and echo-only, so the whole song is heard again. */
  clearChannels(): void {
    this.mutedMask.set(0);
    this.soloedChannel.set(null);
    this.echoOnlyOn.set(false);
  }
}
