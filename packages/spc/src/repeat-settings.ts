/**
 * The driver settings a looping song can carry from the end of one pass into
 * the next.
 *
 * `PlaySong` (`main.asm:2082-2206`) sets each of these when a song starts, and
 * the phrase change that loops the song (`L_0C01`, `main.asm:2283-2326`) sets
 * none of them, so a pass hands its repeat whatever it ended on. Each is a small
 * model of what the driver keeps: its value at the start of a song, and what a
 * command, a frame's `q` byte or a note does to it.
 *
 * The tempo is the one such setting kept apart, as `SongTimeline.tempoAtEnd`.
 *
 * The transposition is read by a note as it keys on (`main.asm:439-440`), and
 * on any tick the voices run in channel order, so it is judged at each
 * channel's first note of the loop rather than at the loop tick: an `$E4` on
 * `#1` comes after a note `#0` keys on in the same tick. The velocity table is
 * read only with a `q` byte (`main.asm:2374-2380`), so it is judged at each `q`
 * byte read in the loop, in the same order, and at a loop that starts with none.
 *
 * A setting is judged at the loop's first note or rest, except remote code a
 * rest cannot read, which is judged at the loop's first note:
 *   - A key-on code runs only as a note keys on (`NormalNote`, `main.asm:388-429`).
 *   - Types 3 and 6 stop a rest keying off (`if_rest`, `main.asm:365-374`), which
 *     matters only to a note still sounding into it. The read-ahead keys a
 *     channel's last note off at its `$00` (`main.asm:3125-3149`), so on the
 *     repeat that takes legato, or a channel the phrase change cuts short: it
 *     sets every `$70+x` to 1 (`main.asm:2318`), past the `!WaitTime` key-off.
 *   - Types 1, 2 and 5 count down every tick (`L_10A1`, `main.asm:3199-3230`), so
 *     a rest is as much theirs as a note.
 *
 * Deliberately not here:
 *   - `$DD`, which runs once on the note that reads it, and `$E6`/`$E9`, which
 *     are the shape of the music rather than a setting.
 *   - `l`, `o` and `h`, which the compiler resolves into note bytes; it writes a
 *     length byte on the first note after `/` (`parser.ts:1761`).
 *   - `$F4 $05`, `$F4 $07` and `$F9`, which talk to the game, not the speakers.
 *   - `$F6`, a raw DSP write that the driver's own copies overwrite, so nothing
 *     says what it leaves behind.
 *   - `$FA $04`, which AddmusicK writes ahead of the song itself.
 *   - Hot-patch bit 4's `$F3` sub-multiplier.
 *   - Anything inside a `$FC` body, which the walk does not follow.
 */

import {
	FIRST_PERCUSSION_NOTE,
	FIRST_VCMD,
	NSPC_VELOCITY_OFFSET,
	VCMD,
	VELOCITY_VALUES,
} from "@amk/core/hardcoded-tables";

/** Settings the driver keeps per channel. */
export const CHANNEL_SETTINGS = [
	"instrument",
	"volume",
	"pan",
	"vibrato",
	"tremolo",
	"fineTune",
	"semitoneTune",
	"pitchEnvelope",
	"volumeMultiplier",
	"quantization",
	"noise",
	"arpeggio",
	"legato",
	"remote",
	"remoteKeyOn",
] as const;

/** Settings the driver keeps once for the whole song. */
export const SONG_SETTINGS = [
	"masterVolume",
	"transpose",
	"echo",
	"echoFilter",
	"pitchModulation",
	"velocityTable",
	"lightStaccato",
	"yoshiDrums",
	"hotPatches",
] as const;

export type ChannelSetting = (typeof CHANNEL_SETTINGS)[number];
export type SongSetting = (typeof SONG_SETTINGS)[number];
export type CarriedSetting = ChannelSetting | SongSetting;

/** What changed a setting: a command, or a `q` byte or note that a note's frame carries. */
export interface SettingCommand {
	/** ARAM address of the command byte, or of the note's frame — a key into `commandMap` or `noteMap`. */
	address: number;
	/** What the driver read: the command and its operands, a `q` byte, or a note byte. */
	bytes: readonly number[];
	/** A `q` byte or a note, which `noteMap` addresses rather than `commandMap`. */
	onNote: boolean;
	/** It flips the setting rather than setting it, so running it again undoes it. */
	toggle: boolean;
}

/** One setting as it stands: the values the driver keeps, and the command that last changed them. */
export interface SettingState {
	values: readonly number[];
	by: SettingCommand | null;
}

/** What one command does to one setting. */
export interface SettingChange {
	setting: CarriedSetting;
	toggle: boolean;
	/** The values after it. Returns its argument unchanged where the command leaves the setting alone. */
	apply: (values: readonly number[]) => readonly number[];
}

/** A setting the repeat starts its loop under differently from the first pass. */
export interface SettingCarry {
	setting: CarriedSetting;
	/** 0-7, or `null` for a song-wide setting. */
	channel: number | null;
	/** The command in force where the first pass starts the loop, or `null` for the song's start value. */
	first: SettingCommand | null;
	/** The command the pass ended on, which carries over. */
	repeat: SettingCommand;
	/** Found at a rest the loop starts with, before its first note. Always false for a song setting. */
	onRest: boolean;
	/**
	 * For the transposition and the velocity table, which are heard where a channel reads them,
	 * the channel that hears the difference; otherwise `null`.
	 */
	heard: HeardCarry | null;
}

/** The channel that reads a song setting differently on the repeat. */
export interface HeardCarry {
	channel: number;
	/** The change a higher channel ran on the tick the channel read it, after the read, if one did. */
	late: { by: SettingCommand; channel: number } | null;
	/**
	 * The velocity table only: the loop's first note reads no `q` byte and keeps the velocity of
	 * the last one, `q`. `settled` is that byte's table still standing at the note, so writing the
	 * table and the `q` there leaves the first pass as it is.
	 */
	kept: { q: SettingCommand; settled: boolean } | null;
}

/** The `q` byte a channel last read, and the velocity table in force as it did. */
export interface ChannelVelocity {
	q: SettingState;
	table: SettingState;
}

/** A channel's first note after the loop point on the first pass. */
export interface LoopNote {
	/** How many song changes the driver had run before it keyed on. */
	at: number;
	tick: number;
	/** The song settings it keyed on under. */
	settings: Readonly<Record<SongSetting, SettingState>>;
	/** The velocity it keyed on at, and whether a `q` byte was read for it after the loop point. */
	velocity: ChannelVelocity & { readInLoop: boolean };
}

/** A `q` byte read after its channel's loop point, on the first pass. */
export interface QRead {
	channel: number;
	/** How many song changes the driver had run before it read the byte. */
	at: number;
	tick: number;
	q: number;
	table: SettingState;
}

/** Song settings a note reads as it keys on (`NormalNote`, `main.asm:439-440`; `PercNote` falls into it). */
export const KEY_ON_SONG_SETTINGS: ReadonlySet<SongSetting> = new Set(["transpose"]);

/** Where a channel's loop starts, as the first pass plays it. */
export interface LoopStart {
	/** The settings at the loop's first note or rest. */
	atFirst: Readonly<Record<ChannelSetting, SettingState>>;
	/** The settings at the loop's first note, or `null` when the pass plays none. */
	atNote: Readonly<Record<ChannelSetting, SettingState>> | null;
	/** What ran from the loop point up to that note. */
	head: readonly SettingChange[];
	/** How much of {@link head} ran before the first note or rest. */
	headToFirst: number;
	/** The first note or rest is a rest or a tie. */
	startsOnRest: boolean;
	/** The channel's last event before the loop point was a note, so it may still be sounding. */
	soundingFirst: boolean;
	/** The phrase change cuts this channel short of its end, so its last note may still be sounding. */
	cutAtSeam: boolean;
}

/** A value the driver does not reset, or a slot nothing has written. */
const UNSET = -1;

/** `$ED`'s GAIN mode laid over the instrument's own ADSR1, which the walk does not know. */
const INSTRUMENT_ADSR1_GAIN = -2;

/** `$F1`'s filter preset, told from `$F5`'s eight coefficients. */
const FIR_PRESET = -2;

/** A drum's instrument id, kept clear of `$DA`'s 0-255. */
const DRUM = 0x1000;

/** Instrument record slots, as `ApplyInstrument` lays them out (`Commands.asm:224-232`). */
const SRCN = 1;
const ADSR1 = 2;
const ADSR2 = 3;
const GAIN = 4;
const MULTIPLIER = 5;

const NO_RECORD = [UNSET, UNSET, UNSET, UNSET, UNSET, UNSET] as const;

/** Each setting as a song starts it. */
const START: Readonly<Record<CarriedSetting, readonly number[]>> = {
	// `$C1+x` is zeroed (`main.asm:2193`) and the first phrase gives `@0` to a
	// channel still at zero (`main.asm:2319-2321`); `UNSET` is that. It also sets
	// `$C1+x` (`Commands.asm:107-109`), so the phrase change that loops the song
	// finds no channel at zero and resets nothing.
	instrument: [UNSET, ...NO_RECORD],
	volume: [0xff], // main.asm:2138
	pan: [0x0a, 0], // main.asm:2135, 2140
	vibrato: [0, 0, 0, 0], // delay, rate, extent (main.asm:2145), fade
	tremolo: [0, 0, 0], // delay, rate, depth (main.asm:2146)
	fineTune: [0], // main.asm:2142
	semitoneTune: [0], // main.asm:2147
	pitchEnvelope: [0, 0, 0, 0], // sign, delay, length ($0300+x, main.asm:2200), semitones
	volumeMultiplier: [0], // main.asm:2196
	// Not reset, and never needed: the compiler writes one at every channel's
	// first note, since `updateQ` starts true (`parser.ts:216`).
	quantization: [UNSET],
	noise: [0, 0], // on (main.asm:2172), clock
	arpeggio: [0], // count (main.asm:2149-2151, 2196-2199), type, length, notes
	legato: [0], // $0161 (main.asm:2201)
	remote: [UNSET, UNSET, UNSET, UNSET], // type, code address, time (main.asm:2136)
	remoteKeyOn: [UNSET, UNSET, UNSET], // type, code address
	masterVolume: [0xc0], // main.asm:2186
	transpose: [0], // main.asm:2178
	echo: [0, UNSET, UNSET, UNSET, UNSET, UNSET], // channels (main.asm:2171), volumes, writes, delay, feedback
	echoFilter: [UNSET],
	pitchModulation: [0], // main.asm:2170
	velocityTable: [0], // main.asm:2173
	lightStaccato: [0], // !WaitTime is 2 (main.asm:2108)
	yoshiDrums: [0], // main.asm:2184
	hotPatches: [UNSET], // main.asm:2104-2106
};

const CHANNEL_SET: ReadonlySet<CarriedSetting> = new Set(CHANNEL_SETTINGS);

export function isChannelSetting(setting: CarriedSetting): setting is ChannelSetting {
	return CHANNEL_SET.has(setting);
}

/** Every channel setting as a song starts it. */
export function channelStart(): Record<ChannelSetting, SettingState> {
	return Object.fromEntries(
		CHANNEL_SETTINGS.map((setting) => [setting, { values: START[setting], by: null }]),
	) as Record<ChannelSetting, SettingState>;
}

/** Every song setting as a song starts it. */
export function songStart(): Record<SongSetting, SettingState> {
	return Object.fromEntries(SONG_SETTINGS.map((setting) => [setting, { values: START[setting], by: null }])) as Record<
		SongSetting,
		SettingState
	>;
}

/**
 * Where a zero means the effect is off, whatever else is held: a vibrato's
 * extent, a tremolo's depth and a pitch envelope's length (`main.asm:3291`,
 * `:3366`, `:465-467`), and the noise and arpeggio's own on and count.
 */
const OFF_WHEN_ZERO: Partial<Record<CarriedSetting, number>> = {
	vibrato: 2,
	tremolo: 2,
	pitchEnvelope: 2,
	noise: 0,
	arpeggio: 0,
};

/** The normal slot's types the driver runs (`Commands.asm:1260-1269`); any other is stored and never read. */
const RUN_TYPES: ReadonlySet<number> = new Set([1, 2, 3, 5]);

/** The normal slot's types that count down through a rest (`main.asm:3199-3230`). */
const COUNTING_TYPES: ReadonlySet<number> = new Set([1, 2, 5]);

/** Two states that sound alike compare alike: off is off whatever the rate. */
function keyOf(setting: CarriedSetting, values: readonly number[]): string {
	if (setting === "instrument") {
		// A channel that never set one plays `@0`.
		return [Math.max(values[0], 0), ...values.slice(1)].join(",");
	}

	if (setting === "remote" && !RUN_TYPES.has(values[0])) {
		return "off";
	}

	const off = OFF_WHEN_ZERO[setting];
	return off !== undefined && values[off] === 0 ? "off" : values.join(",");
}

/**
 * Whether a rest the loop starts with reads the setting, given whether a note
 * may still be sounding into it. Remote code alone depends on it.
 */
function readAtRest(setting: ChannelSetting, values: readonly number[], sounding: boolean): boolean {
	if (setting === "remote") {
		return COUNTING_TYPES.has(values[0]) || (values[0] === 3 && sounding);
	}

	if (setting === "remoteKeyOn") {
		return values[0] === 6 && sounding;
	}

	return true;
}

const change = (
	setting: CarriedSetting,
	apply: (values: readonly number[]) => readonly number[],
	toggle = false,
): SettingChange => ({ setting, toggle, apply });

const to = (setting: CarriedSetting, values: readonly number[]): SettingChange => change(setting, () => values);

const withAt = (values: readonly number[], at: number, value: number): readonly number[] =>
	values.map((each, index) => (index === at ? value : each));

/**
 * A pitched note counts down a glissando of type 2, the `$FB $81`, which ends itself on the last
 * (`main.asm:2425-2432`); every other type is never counted.
 */
const glissandoNote = change("arpeggio", (values) => {
	if (values[0] === 0 || values[1] !== 2) {
		return values;
	}

	return values[0] === 1 ? [0] : [values[0] - 1, ...values.slice(1)];
});

/**
 * What the bytes the driver just read do to the settings, on `channel`.
 *
 * `bytes` is a command and its operands, a frame's `q` byte (below `$80`), or a
 * note byte. `glissandoOneNote` is hot patch byte 0 bit 6, which an `$FB`
 * starts a glissando's count under (`Commands.asm:902-908`).
 */
export function settingChanges(bytes: readonly number[], channel: number, glissandoOneNote = false): SettingChange[] {
	const [lead, ...operands] = bytes;
	const arg = (n: number): number => operands[n] ?? 0;
	if (lead === undefined) {
		return [];
	}

	if (lead < 0x80) {
		return [to("quantization", [lead])];
	}

	if (lead < 0xc6) {
		return [glissandoNote];
	}

	if (lead < FIRST_PERCUSSION_NOTE) {
		return []; // a tie or a rest
	}

	if (lead < FIRST_VCMD) {
		// `PercNote` loads the drum's whole record (`main.asm:382-387`), and a drum
		// byte passes the glissando by uncounted (`main.asm:2415-2416`).
		return [to("instrument", [DRUM + lead, ...NO_RECORD])];
	}

	switch (lead) {
		case VCMD.Instrument:
			// `cmdDA` clears the channel's noise bit before `SetInstrument` (`Commands.asm:94-98`).
			return [to("instrument", [arg(0), ...NO_RECORD]), change("noise", (v) => [0, v[1]])];
		case VCMD.Pan:
			return [to("pan", [arg(0) & 0x1f, arg(0) & 0xc0])];
		case VCMD.PanFade:
			return [change("pan", (v) => [arg(1), v[1]])];
		case VCMD.Vibrato:
			// `$0341+x`, the fade, is zeroed with it (`Commands.asm:274-288`).
			return [to("vibrato", [arg(0), arg(1), arg(2), 0])];
		case VCMD.VibratoOff:
			return [change("vibrato", (v) => withAt(v, 2, 0))];
		case VCMD.VibratoFade:
			return [change("vibrato", (v) => withAt(v, 3, arg(0)))];
		case VCMD.GlobalVolume:
			return [to("masterVolume", [arg(0)])];
		case VCMD.GlobalVolumeFade:
			return [to("masterVolume", [arg(1)])];
		case VCMD.GlobalTranspose:
			return [to("transpose", [arg(0)])];
		case VCMD.Tremolo:
			return [to("tremolo", [arg(0), arg(1), arg(2)])];
		case VCMD.TremoloOff:
			// `$E5`'s tail, entered with a zero depth (`Commands.asm:353`).
			return [change("tremolo", (v) => withAt(v, 2, 0))];
		case VCMD.Volume:
			return [to("volume", [arg(0)])];
		case VCMD.VolumeFade:
			return [to("volume", [arg(1)])];
		case VCMD.PitchEnvelopeRelease:
		case VCMD.PitchEnvelopeAttack:
			// `$0320+x` is 1 for `$EB` (`Commands.asm:434-452`).
			return [to("pitchEnvelope", [lead === VCMD.PitchEnvelopeRelease ? 1 : 0, arg(0), arg(1), arg(2)])];
		case VCMD.PitchEnvelopeOff:
			return [change("pitchEnvelope", (v) => withAt(v, 2, 0))];
		case VCMD.Adsr:
			// `backup[1] = XX ^ $80`, and YY is ADSR2 or GAIN by the result's bit 7
			// (`Commands.asm:40-55`).
			return [
				change("instrument", (v) => withAt(withAt(v, ADSR1, arg(0) ^ 0x80), arg(0) < 0x80 ? ADSR2 : GAIN, arg(1))),
			];
		case VCMD.FineTune:
			return [to("fineTune", [arg(0)])];
		case VCMD.EchoVolume:
			return [change("echo", (v) => [arg(0), arg(1), arg(2), v[3], v[4], v[5]])];
		case VCMD.EchoOff:
			// Channels and volumes zeroed, buffer writes off (`main.asm:2541-2560`).
			return [change("echo", (v) => [0, 0, 0, 0, v[4], v[5]])];
		case VCMD.EchoDelay:
			// Writes back on, delay and feedback, and a filter preset (`Commands.asm:491-531`).
			return [change("echo", (v) => [v[0], v[1], v[2], 1, arg(0), arg(1)]), to("echoFilter", [FIR_PRESET, arg(2)])];
		case VCMD.EchoFade:
			return [change("echo", (v) => [v[0], arg(1), arg(2), v[3], v[4], v[5]])];
		case VCMD.SampleLoad:
			return [change("instrument", (v) => withAt(withAt(v, SRCN, arg(0)), MULTIPLIER, arg(1)))];
		case VCMD.Toggles:
			return toggles(arg(0), channel);
		case VCMD.Fir:
			return [to("echoFilter", operands)];
		case VCMD.Noise:
			return [to("noise", [1, arg(0) & 0x1f])];
		case VCMD.Settings:
			return settings(arg(0), arg(1), operands);
		case VCMD.Arpeggio:
			return [to("arpeggio", arpeggio(operands, glissandoOneNote))];
		case VCMD.RemoteCode:
			return remote(operands);
		default:
			return [];
	}
}

/** `$F4`'s sub-commands (`Commands.asm:554-614`). */
function toggles(sub: number, channel: number): SettingChange[] {
	switch (sub) {
		case 0x00:
			return [change("yoshiDrums", (v) => [v[0] ^ 0x20], true)];
		case 0x01:
			return [change("legato", (v) => [v[0] ^ 1], true)];
		case 0x02:
			return [change("lightStaccato", (v) => [v[0] ^ 1], true)];
		case 0x03:
			return [change("echo", (v) => withAt(v, 0, v[0] ^ (1 << channel)), true)];
		case 0x06:
			return [change("yoshiDrums", (v) => [v[0] ^ (1 << channel)], true)];
		case 0x08:
			return [to("velocityTable", [1])];
		case 0x09:
			// Back to the `@`'s own record (`main.asm:839-842`).
			return [change("instrument", (v) => [v[0], ...NO_RECORD])];
		default:
			return [];
	}
}

/** `$FA`'s sub-commands (`Commands.asm:659-682`). */
function settings(sub: number, value: number, operands: readonly number[]): SettingChange[] {
	switch (sub) {
		case 0x00:
			return [to("pitchModulation", [value])];
		case 0x01:
			// GAIN, with ADSR1's enable bit cleared (`Commands.asm:76-84`).
			return [
				change("instrument", (v) =>
					withAt(withAt(v, GAIN, value), ADSR1, v[ADSR1] >= 0 ? v[ADSR1] & 0x7f : INSTRUMENT_ADSR1_GAIN),
				),
			];
		case 0x02:
			return [to("semitoneTune", [value])];
		case 0x03:
			return [to("volumeMultiplier", [value])];
		case 0x06:
			// Any non-zero value is the N-SPC table (`main.asm:2374`).
			return [to("velocityTable", [value === 0 ? 0 : 1])];
		case 0x7f:
		case 0xfe:
			// Every bit is written each time, so the last command wins (`Commands.asm:713-764`).
			return [to("hotPatches", operands)];
		default:
			return [];
	}
}

/** `$FB`: count, type, step length, then the notes or the trill/glissando delta (`Commands.asm:1094-1240`). */
function arpeggio(operands: readonly number[], glissandoOneNote: boolean): readonly number[] {
	const [count = 0, length = 0, ...rest] = operands;
	if (count === 0) {
		return [0];
	}

	// A count below `$80` is a list of notes; at `$80` and up, a trill (type 1)
	// or a glissando (2 and up), its count forced to `glissNoteCounter`'s.
	return count < 0x80
		? [count, 0, length, ...rest.slice(0, count)]
		: [glissandoOneNote ? 1 : 2, (count & 0x7f) + 1, length, rest[0] ?? 0];
}

/** `$FC`'s two slots, normal and key-on (`Commands.asm:1242-1352`). */
function remote(operands: readonly number[]): SettingChange[] {
	const [low = 0, high = 0, type = 0, time = 0] = operands;
	switch (type) {
		case 0x00:
			return [to("remote", START.remote), to("remoteKeyOn", START.remoteKeyOn)];
		case 0x04:
			return []; // runs once and keeps nothing
		case 0x07:
			return [to("remote", START.remote)];
		case 0x08:
			return [to("remoteKeyOn", START.remoteKeyOn)];
		case 0x06:
		case 0xff:
			return [to("remoteKeyOn", [type, low, high])];
		default:
			return [to("remote", [type, low, high, time])];
	}
}

/**
 * The channel settings that differ where the loop starts.
 *
 * The repeat replays what ran from the loop point onto what the pass ended on,
 * which is what makes a toggle right: one written at the loop start flips both
 * passes and fixes nothing. Each setting is compared at the loop's first note or
 * rest, or at its first note where {@link readAtRest} says a rest cannot read it.
 */
export function channelCarries(
	channel: number,
	start: LoopStart,
	atEnd: Readonly<Record<ChannelSetting, SettingState>>,
): SettingCarry[] {
	const again = (setting: ChannelSetting, upTo: number): readonly number[] => {
		let values = atEnd[setting].values;
		for (const each of start.head.slice(0, upTo)) {
			if (each.setting === setting) {
				values = each.apply(values);
			}
		}

		return values;
	};

	const legatoAgain = again("legato", start.headToFirst)[0] !== 0;
	return CHANNEL_SETTINGS.flatMap((setting): SettingCarry[] => {
		const carried = atEnd[setting].by;
		if (carried === null) {
			return [];
		}

		const first = start.atFirst[setting];
		const repeat = again(setting, start.headToFirst);
		if (
			readAtRest(setting, first.values, start.soundingFirst) ||
			readAtRest(setting, repeat, start.cutAtSeam || legatoAgain)
		) {
			return keyOf(setting, first.values) === keyOf(setting, repeat)
				? []
				: [{ setting, channel, first: first.by, repeat: carried, onRest: start.startsOnRest, heard: null }];
		}

		if (start.atNote === null) {
			return [];
		}

		const atNote = start.atNote[setting];
		return keyOf(setting, atNote.values) === keyOf(setting, again(setting, start.head.length))
			? []
			: [{ setting, channel, first: atNote.by, repeat: carried, onRest: false, heard: null }];
	});
}

/** A song setting's change, on the tick the driver ran it. */
export interface SongChange {
	tick: number;
	channel: number;
	/** Read after its channel reached the point the song loops back to. */
	repeats: boolean;
	change: SettingChange;
	by: SettingCommand;
}

/**
 * The song settings that differ where the loop starts: everything up to the loop
 * tick on the first pass, and on the repeat what the pass ended on with the
 * loop tick's repeating changes run again — the rule `tempoAtEnd` is read by.
 * Two are judged where a channel reads them instead: a {@link KEY_ON_SONG_SETTINGS}
 * member at each channel's first note of the loop, by {@link keyOnCarry}, and the
 * velocity table at each `q` byte, by {@link velocityCarry}.
 */
export function songCarries(
	changes: readonly SongChange[],
	loopTick: number,
	atEnd: Readonly<Record<SongSetting, SettingState>>,
	loopNotes: readonly (LoopNote | null)[],
	reads: readonly QRead[],
	velocityAtEnd: readonly ChannelVelocity[],
): SettingCarry[] {
	return SONG_SETTINGS.flatMap((setting): SettingCarry[] => {
		if (KEY_ON_SONG_SETTINGS.has(setting)) {
			return keyOnCarry(setting, changes, atEnd, loopNotes);
		}

		if (setting === "velocityTable") {
			return velocityCarry(changes, atEnd, loopNotes, reads, velocityAtEnd);
		}

		let first: SettingState = { values: START[setting], by: null };
		let again = atEnd[setting].values;
		for (const entry of changes) {
			if (entry.tick > loopTick) {
				break;
			}

			if (entry.change.setting !== setting) {
				continue;
			}

			const values = entry.change.apply(first.values);
			if (values !== first.values) {
				first = { values, by: entry.by };
			}

			if (entry.repeats) {
				again = entry.change.apply(again);
			}
		}

		const carried = atEnd[setting].by;
		return carried === null || keyOf(setting, first.values) === keyOf(setting, again)
			? []
			: [{ setting, channel: null, first: first.by, repeat: carried, onRest: false, heard: null }];
	});
}

/** The setting on the repeat where the first pass had run `at` changes: the pass's end with the repeating ones run again. */
function onRepeat(
	setting: SongSetting,
	changes: readonly SongChange[],
	atEnd: Readonly<Record<SongSetting, SettingState>>,
	at: number,
): readonly number[] {
	let values = atEnd[setting].values;
	for (const entry of changes.slice(0, at)) {
		if (entry.repeats && entry.change.setting === setting) {
			values = entry.change.apply(values);
		}
	}

	return values;
}

/** The last change to `setting` a higher channel ran on `tick` after the read at `at`. */
function lateChange(
	setting: SongSetting,
	changes: readonly SongChange[],
	at: number,
	tick: number,
): HeardCarry["late"] {
	const late = changes
		.slice(at)
		.filter((entry) => entry.tick === tick && entry.change.setting === setting)
		.at(-1);
	return late === undefined ? null : { by: late.by, channel: late.channel };
}

/**
 * The lowest channel whose first note of the loop keys on under a different
 * value on the repeat. A later change replays the same in both passes, so the
 * first note is the only one to judge.
 */
function keyOnCarry(
	setting: SongSetting,
	changes: readonly SongChange[],
	atEnd: Readonly<Record<SongSetting, SettingState>>,
	loopNotes: readonly (LoopNote | null)[],
): SettingCarry[] {
	const carried = atEnd[setting].by;
	if (carried === null) {
		return [];
	}

	for (const [channel, note] of loopNotes.entries()) {
		if (note === null) {
			continue;
		}

		const first = note.settings[setting];
		if (keyOf(setting, first.values) === keyOf(setting, onRepeat(setting, changes, atEnd, note.at))) {
			continue;
		}

		return [
			{
				setting,
				channel: null,
				first: first.by,
				repeat: carried,
				onRest: false,
				heard: { channel, late: lateChange(setting, changes, note.at, note.tick), kept: null },
			},
		];
	}

	return [];
}

/** A `q` byte's velocity under a table (`main.asm:2374-2380`). */
function velocityOf(q: number, table: readonly number[]): number {
	return VELOCITY_VALUES[(q & 0x0f) + (table[0] > 0 ? NSPC_VELOCITY_OFFSET : 0)];
}

/**
 * The velocity table is read only with a `q` byte, and the velocity it gives
 * stands until the channel's next one (`main.asm:2374-2380`). So the repeat
 * differs where a `q` byte in the loop is read under another table, or where a
 * channel's loop starts without one and keeps a velocity read under another.
 * A `q` byte of another value is the quantization's carry, not this one.
 */
function velocityCarry(
	changes: readonly SongChange[],
	atEnd: Readonly<Record<SongSetting, SettingState>>,
	loopNotes: readonly (LoopNote | null)[],
	reads: readonly QRead[],
	velocityAtEnd: readonly ChannelVelocity[],
): SettingCarry[] {
	const setting = "velocityTable";
	const carried = atEnd[setting].by;
	for (const read of reads) {
		if (
			carried === null ||
			velocityOf(read.q, read.table.values) === velocityOf(read.q, onRepeat(setting, changes, atEnd, read.at))
		) {
			continue;
		}

		return [
			{
				setting,
				channel: null,
				first: read.table.by,
				repeat: carried,
				onRest: false,
				heard: { channel: read.channel, late: lateChange(setting, changes, read.at, read.tick), kept: null },
			},
		];
	}

	for (const [channel, note] of loopNotes.entries()) {
		const end = velocityAtEnd[channel];
		if (note === null || note.velocity.readInLoop || end.table.by === null) {
			continue;
		}

		const { q, table } = note.velocity;
		const [byte] = q.values;
		if (
			q.by === null ||
			byte < 0 ||
			byte !== end.q.values[0] ||
			velocityOf(byte, table.values) === velocityOf(byte, end.table.values)
		) {
			continue;
		}

		const settled = keyOf(setting, note.settings[setting].values) === keyOf(setting, table.values);
		return [
			{
				setting,
				channel: null,
				first: table.by,
				repeat: end.table.by,
				onRest: false,
				heard: { channel, late: null, kept: { q: q.by, settled } },
			},
		];
	}

	return [];
}
