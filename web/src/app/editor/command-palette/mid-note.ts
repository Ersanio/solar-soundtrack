/** What a palette button's command does written between a held note and its `^`: heard at once, only by the next note, or breaking it, and a `$DD`, which has a place of its own. */

import { VCMD } from '@amk/core/hardcoded-tables';
import type { ResolvedEntry } from './catalog';

/**
 * - `now`: the sounding voice takes it at the tie.
 * - `next-note`: legal, but nothing changes until a note keys on.
 * - `breaks`: the note is keyed off or the SPC crashes.
 * - `bend`: a `$DD`, which cannot stand there but follows a tie piece of its
 *   own, the read-ahead arming it in that frame (`main.asm:3256-3287`).
 */
export type MidNoteEffect = 'now' | 'next-note' | 'breaks' | 'bend';

/**
 * The read-ahead steps over a command to the `$C6` behind it, so the note is
 * not keyed off (`main.asm:2949-3186`), and a tie keys nothing on, so vibrato,
 * tremolo and the volume and pan refresh carry on from where they are
 * (`main.asm:361-363, 453-458`). These act on the voice at once.
 */
const NOW: ReadonlySet<number> = new Set([
  VCMD.Pan,
  VCMD.PanFade,
  VCMD.Vibrato,
  VCMD.VibratoOff,
  VCMD.GlobalVolume,
  VCMD.GlobalVolumeFade,
  VCMD.Tempo,
  VCMD.TempoFade,
  VCMD.Volume,
  VCMD.VolumeFade,
  VCMD.VibratoFade,
  // ADSR and GAIN go through `UpdateInstr`, written to the DSP at once (`Commands.asm:40-54`).
  VCMD.Adsr,
  VCMD.EchoVolume,
  VCMD.EchoOff,
  VCMD.EchoDelay,
  VCMD.EchoFade,
  VCMD.Fir,
  VCMD.DspWrite,
  // Noise switches on at once (`main.asm:621-676`).
  VCMD.Noise,
  VCMD.DataSend,
  VCMD.Arpeggio,
  VCMD.TremoloOff,
]);

/**
 * `$F4`'s switches the voice hears at once: `$01` legato, whose bit the held
 * note's own key-off checks (`Commands.asm:587-592`, `main.asm:3129, 3188-3197`),
 * `$03` echo (`main.asm:616-618`), `$07` tempo (`Commands.asm:311-317`).
 */
const TOGGLES_NOW: ReadonlySet<number> = new Set([0x01, 0x03, 0x07]);

/** `$FA`'s settings the voice hears at once: pitch modulation, GAIN, amplify, echo buffer, and the hot patches (`Commands.asm:659-664, 1068-1075`). */
const SETTINGS_NOW: ReadonlySet<number> = new Set([0x00, 0x01, 0x03, 0x04, 0x7f, 0xfe]);

/** The byte after the command byte in a hex button's text, `$F4 $01` → 1. */
function subByte(text: string): number | null {
  const second = /^\$[0-9a-f]{2}\s+\$([0-9a-f]{2})/i.exec(text);
  return second ? Number.parseInt(second[1], 16) : null;
}

/** How a button's command plays written between a held note and its `^`. */
export function midNoteEffect(entry: ResolvedEntry): MidNoteEffect {
  // `q` writes its byte on the `^`, which takes the new velocity at the tie
  // (`Music.cpp:2280-2289`, `main.asm:2363-2381`).
  if (entry.key === 'text:q') {
    return 'now';
  }

  const byte = entry.vcmd ?? entry.writes;
  if (byte === undefined) {
    // `o`, `l`, `<`, `>` and `h` write no byte; a loop or a call is a body,
    // and one ending on a note keys the voice off on its `$00`.
    return entry.wraps !== undefined || entry.key === 'text:(n)' ? 'breaks' : 'next-note';
  }

  switch (byte) {
    case VCMD.PitchBend:
      return 'bend';

    // `$F7` is disabled (`Commands.asm:633-644`).
    case VCMD.WriteByte:
    case VCMD.CallLoop:
    case VCMD.Subloop:
      return 'breaks';

    // The read-ahead lands on the depth byte, and `$80`-`$D9` reads as a note.
    case VCMD.Tremolo: {
      const depth = Number.parseInt(entry.text.split(/\s+/)[3]?.slice(1) ?? '', 16);
      return depth >= 0x80 && depth < 0xda && depth !== 0xc6 ? 'breaks' : 'now';
    }

    // `$04` is a `$0000` slot and past `$09` is past the table (`Commands.asm:560-570`).
    case VCMD.Toggles: {
      const sub = subByte(entry.text);
      if (sub === null) {
        return 'next-note';
      }

      return sub === 0x04 || sub >= 0x0a ? 'breaks' : TOGGLES_NOW.has(sub) ? 'now' : 'next-note';
    }

    // `$05` is a `$0000` slot and past `$06` is past the table.
    case VCMD.Settings: {
      const sub = subByte(entry.text);
      if (sub === null) {
        return 'next-note';
      }

      return SETTINGS_NOW.has(sub) ? 'now' : sub === 0x05 || sub > 0x06 ? 'breaks' : 'next-note';
    }
  }

  // The rest are read only as a note keys on: the pitch envelope
  // (`main.asm:465-480`), the transposes (`main.asm:439-444`), the tuning, which
  // reaches a held note only while vibrato runs (`main.asm:3389-3400`), and an
  // instrument, whose sample changes at the old one's loop point, a glitch.
  return NOW.has(byte) ? 'now' : 'next-note';
}
