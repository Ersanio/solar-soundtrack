/** Where an operating system keeps a General MIDI sound bank of its own. The files are licensed to its users and not ours to hand out, so the porter is pointed at the one they have. */

/** The bank `platform` (`navigator.platform`) comes with, or `null` where it has none at a known place. */
export function bankLocation(
  platform: string,
): { system: 'windows' | 'macos'; path: string } | null {
  if (platform.startsWith('Win')) {
    return { system: 'windows', path: 'C:\\Windows\\System32\\drivers\\gm.dls' };
  }

  if (platform.startsWith('Mac')) {
    return {
      system: 'macos',
      path: '/System/Library/Components/CoreAudio.component/Contents/Resources/gs_instruments.dls',
    };
  }

  return null;
}
