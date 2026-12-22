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
    date: '22 December 2026',
    items: [
      'Redesigned import windows for MIDI, tracker, SPC and sample files',
      'Redesigned inspector for notes, loops and commands',
      'Redesigned command palette, which shows where a command will go',
      'Favorite commands: star a command in the inspector to keep it in the command palette',
    ],
  },
  {
    date: '21 December 2026',
    items: [
      'Add docs link for Solar Soundtrack (finally)',
      'Add SPC file importing',
      'MML Editor is improved with a search function and multiple cursors',
      'Ctrl+click a custom instrument in the MML editor to jump to its #instruments entry',
      'Ctrl+click a sample name in the MML editor to show it in the Samples tab',
      'Add echo button to the channels mixer, enabling it plays just the echo of a song',
      'Add new tracker view (next to the Piano Roll)',
      'Add .zip export: Exports the MML, samples and the .spc as a ready-to-insert bundle',
      'Certain commands can be added mid-note through the command lane of the piano roll',
      'Add Shift+click shortcut to select a range of notes in the piano roll',
      'Add copy, cut and paste shortcuts in the piano roll',
      'Add loop shortcut to all three editors: Ctrl+L',
      'Piano roll playhead remembers its initial position. Press stop twice to reset it to the song start',
      'Piano keys light up in the color of the channel playing them',
      'Add resampling: Stock and imported samples can be resampled to reduce them in size and quality',
      "Finalize can resample the song's samples to fill newly freed up ARAM",
      'Download samples as .brr, .wav, or its original as .wav',
      'Import MIDI files on the instruments of a .dls or .sf2 sound bank, such as the one Windows comes with',
      'Choose an instrument for each program a MIDI channel switches between when importing',
      'Import samples through .spc, .mod, .s3m, .xm, .it, .umx, .bnk and .wav files',
      'Pin custom samples so they cannot be cleared when resetting the list',
      'Custom samples are calculated in the ARAM budget when loaded through #samples, even if they are not played by any instrument',
      'The command palette is shown in all three editor types, with a Commands button to hide it',
      'The command palette is removed from the note inspector',
      'Note inspector shows the pitch a pitch bend slides to',
      'Note inspector shows the pitches an arpeggio plays',
      "Note inspector shows a note's transposed pitch, pitch envelope, tremolo, volume and panning",
      'Add warning for a tremolo depth that freezes the song, with a fix (SST0603)',
      'Add warnings for songs AddmusicK compiles but plays wrong (SST0604, SST0605, SST0702, SST0703, SST0710, SST0711, SST0713, SST0714, SST0720)',
      'Add error for a raw $DA that crashes AddmusicK in #am4 songs (SST0732)',
      'Add warning for pitch bends cut off by the next note or played on a rest, with a fix (SST0620)',
      'Add warnings for commands whose values do nothing or break the song, most with a fix (SST0601, SST0610–SST0613, SST0634, SST0701)',
      'Add warnings for echo filters, remote code and instruments that do not play as written (SST0614, SST0632, SST0633, SST0640, SST0704)',
      "Add warnings for slides past an instrument's range, cut-off pitch envelopes and silent notes (SST0803, SST0811, SST0812)",
      'The volume is remembered when opening and closing Solar Soundtrack',
      'Fix issue with tracker/MIDI importer cutting notes short at times',
    ],
  },
  {
    date: 'Previous versions',
    items: ['See the docs for the previous changes!'],
  },
];
