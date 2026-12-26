/**
 * What the changelog popup in the top bar shows.
 */
export interface ChangelogEntry {
  readonly date: string;
  readonly items: readonly string[];
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  // ─── newest first; add new blocks here ──────────────────────────────────
  {
    date: '26 December 2026',
    items: [
      'New in-browser SPC player with more accurate sound output. Songs sound clearer and more crisp as a result',
      'Redesigned import windows for MIDI, tracker, SPC and sample files',
      'Redesigned inspector for notes, loops and commands',
      'Redesigned command palette, added a favorite function',
      'Editing comments or non-song data no longer triggers a song hot reload',
    ],
  },
  {
    date: 'Previous versions',
    items: ['See the docs for the previous changes!'],
  },
];
