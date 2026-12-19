/**
 * The sound bank's samples a song's parts are played on, each as a custom instrument of the song.
 *
 * The notes of every kept part are pooled by the bank instrument they play, so the voices a chord was
 * split into share their samples. A bank gives an instrument a sample every few keys, far more than
 * ARAM holds, so each takes as many as the porter allows: the key ranges that leave its notes nearest
 * one, each note on the nearest. A kit's hit plays one key, so each key is an instrument at one
 * written pitch, and keys struck on the same sample share its file. A sample longer than any note
 * plays it is cut there, and loses a loop no note reaches.
 */

import { FIRST_CUSTOM_INSTRUMENT } from "@amk/core/hardcoded-tables";
import type { InstrumentEntry, InstrumentTables } from "@amk/spc/instruments";
import { adsrFor, tailOf } from "../bank/envelope";
import { heardFrames, heardSample } from "../bank/fit";
import { type BankEnvelope, type BankRegion, type SoundBank, findInstrument, kitRegion, regionHz } from "../bank/model";
import { type Tuning, plannedFrames, tuningFor } from "../tracker/samples";
import { clockOf } from "./clock";
import { type Part, type PartNote, hitEnd, soundId } from "./parts";
import { type ChannelPerformance, type Performance, quarterTicks, valueAt } from "./performance";

/** The bank a song is written on, and what the porter chose of it. */
export interface BankOptions {
	bank: SoundBank;
	/** An instrument of the bank chosen for a melodic part's sound, by `soundId`, in place of its program's, as an index. */
	programs: ReadonlyMap<string, number>;
	/** The GM drum keys left on the stock set, or the sound the drum map gives them. */
	stockDrums: ReadonlySet<number>;
	/** The most samples an instrument may take; `Infinity` for every one its notes fall on. */
	ranges: number;
	/** Each sample's resampling factor, above 0 and at most 1; one not named is at 1. */
	factors: ReadonlyMap<number, number>;
	/** The file name of sample `index`'s BRR. */
	sampleName: (index: number) => string;
	/** Open `#samples` with `#optimized` rather than `#default`. */
	optimized: boolean;
}

/** A custom instrument of the song: one sample of the bank under a tuning. */
export interface BankVoice {
	/** Its `@`, from `@30`. */
	instrument: number;
	/** Into the bank's samples. */
	sample: number;
	/** The factor its sample is planned at, which the loop's rounding may have moved off the one asked for. */
	factor: number;
	/** How much of its sample the song plays, as `heardSample` takes it. */
	frames: number | null;
	tuning: Tuning;
	adsr1: number;
	adsr2: number;
	/** What it is in the bank, for the song's comments. */
	label: string;
	/** Semitones its written keys lie above the file's. */
	offset: number;
	/** The MIDI key a kit's hit is written at; `null` for a melodic sound. */
	key: number | null;
	/** What its notes' `v` is scaled by; the driver squares it. */
	volume: number;
	/** The bank's own envelope, for how its notes die away. */
	envelope: BankEnvelope;
}

export interface BankPlan {
	/** The voice a note is played on, or `null` where it stays on the stock set. */
	voiceOf: (part: Part, note: PartNote) => BankVoice | null;
	voices: BankVoice[];
}

/** o4 c, the key a sound keeps its octaves around and a kit's hit is written at. */
const MIDDLE = 60;
const BASE_KEY = MIDDLE - 24;

const distance = (region: BankRegion, key: number): number => Math.max(0, region.low - key, key - region.high);

/** Whether a region still sounds at the end of the longest note it may be given. */
type Lasts = (region: BankRegion) => boolean;

/** Whether `a` is the better of two layers on the same keys: the one that lasts, then the louder. */
const betterLayer = (a: BankRegion, b: BankRegion, lasts: Lasts): boolean =>
	lasts(a) === lasts(b) ? a.gain > b.gain : lasts(a);

/** The region of `regions` nearest `key`, and of two as near the better layer. */
function nearest(regions: readonly BankRegion[], key: number, lasts: Lasts): BankRegion {
	return regions.reduce((best, region) => {
		const closer = distance(region, key) - distance(best, key);
		return closer < 0 || (closer === 0 && betterLayer(region, best, lasts)) ? region : best;
	});
}

/** At most `limit` of `regions`, each the one that most shortens the way from `keys` (a count each) to the nearest. */
export function chooseRegions(
	regions: readonly BankRegion[],
	keys: ReadonlyMap<number, number>,
	limit: number,
	lasts: Lasts = () => true,
): BankRegion[] {
	const chosen: BankRegion[] = [];
	const cost = (of: readonly BankRegion[]): number =>
		[...keys].reduce((sum, [key, count]) => sum + count * distance(nearest(of, key, lasts), key), 0);
	let least = Infinity;
	while (chosen.length < limit && least > 0) {
		let best: BankRegion | null = null;
		for (const region of regions) {
			const next = chosen.includes(region) ? Infinity : cost([...chosen, region]);
			if (next < least || (next === least && best !== null && betterLayer(region, best, lasts))) {
				least = next;
				best = region;
			}
		}

		if (!best) {
			break;
		}

		chosen.push(best);
	}

	return chosen.sort((a, b) => a.low - b.low);
}

/** The lowest and highest keys a note sounds under its channel's bends and the swing of a vibrato. */
function reachOf(channel: ChannelPerformance, note: PartNote): { low: number; high: number } {
	let low = valueAt(channel.bend, note.start);
	let high = low;
	for (const point of channel.bend) {
		if (point.tick > note.start && point.tick < note.end) {
			low = Math.min(low, point.value);
			high = Math.max(high, point.value);
		}
	}

	return { low: note.key + Math.floor(low) - 1, high: note.key + Math.ceil(high) + 1 };
}

/** How much longer than the file's a note may sound: the tempo's rounding, the snap grid and the key-off. */
const SLACK = 1.1;
const SLACK_SECONDS = 0.05;

/** What a kit's hit plays of the bank, or `null` where it is on the drum map or the stock set. */
export function drumRegion(
	{ bank, stockDrums }: Pick<BankOptions, "bank" | "stockDrums">,
	note: PartNote,
): ReturnType<typeof kitRegion> {
	return stockDrums.has(note.key) ? null : kitRegion(bank, note.program, note.key);
}

/** A sound the song plays of the bank, gathered over its notes before any voice is made of it. */
interface Use {
	region: BankRegion;
	label: string;
	drum: boolean;
	/** Frames a second of its sample at o4 c, or for a hit at the one pitch it plays. */
	baseHz: number;
	/** The lowest and highest it is played, in semitones from that. */
	low: number;
	high: number;
	/** The keys struck, summed, and how many. */
	sum: number;
	count: number;
	/** The longest note on it, in seconds, and the most of its sample one plays, in frames. */
	seconds: number;
	frames: number;
}

/** Plans the voices `parts` play of the bank; `stock` holds the sounds, by `soundId`, the porter put on SMW's instruments. */
export function planBank(
	parts: readonly Part[],
	performance: Performance,
	stock: ReadonlyMap<string, number>,
	options: BankOptions,
): BankPlan {
	const { bank } = options;
	const { seconds } = clockOf(performance);
	const quarter = quarterTicks(performance);
	const channelOf = new Map(performance.channels.map((channel) => [channel.channel, channel]));
	/** The bank's instrument a melodic note plays, or `null` where it is on the stock set. */
	const instrumentOf = (part: Part, note: PartNote): number | null => {
		const sound = soundId(part.id, note);
		return stock.has(sound)
			? null
			: (options.programs.get(sound) ?? findInstrument(bank, note.program, note.bank, false));
	};
	const struck = (part: Part, note: PartNote): number =>
		note.key + Math.round(valueAt(channelOf.get(part.channel)?.bend ?? [{ tick: 0, value: 0 }], note.start));

	const hz = (region: BankRegion, semitones: number): number => regionHz(bank, region, semitones);
	const uses = new Map<string, Use>();
	const use = (id: string, start: Omit<Use, "low" | "high" | "sum" | "count" | "seconds" | "frames">): Use => {
		const found = uses.get(id) ?? { ...start, low: Infinity, high: -Infinity, sum: 0, count: 0, seconds: 0, frames: 0 };
		uses.set(id, found);
		return found;
	};
	const strike = (of: Use, key: number, low: number, high: number, time: number): void => {
		of.low = Math.min(of.low, low);
		of.high = Math.max(of.high, high);
		of.sum += key;
		of.count++;
		const length = time * SLACK + SLACK_SECONDS;
		of.seconds = Math.max(of.seconds, length);
		of.frames = Math.max(of.frames, length * of.baseHz * 2 ** (high / 12));
	};

	// The melodic notes, by the instrument they play, each instrument's ranges chosen over all of them.
	const pools = new Map<number, { part: Part; note: PartNote }[]>();
	for (const part of parts.filter((p) => !p.drums)) {
		for (const note of part.notes) {
			const index = instrumentOf(part, note);
			if (index !== null) {
				const pool = pools.get(index) ?? [];
				pool.push({ part, note });
				pools.set(index, pool);
			}
		}
	}

	const chosen = new Map<number, { regions: BankRegion[]; lasts: Lasts }>();
	const melodicId = (index: number, region: BankRegion): string =>
		`${index}:${bank.instruments[index].regions.indexOf(region)}`;
	for (const [index, pool] of pools) {
		const { name, regions } = bank.instruments[index];
		const keys = new Map<number, number>();
		for (const { part, note } of pool) {
			const key = struck(part, note);
			keys.set(key, (keys.get(key) ?? 0) + 1);
		}

		// A one-shot layered over a looped sound runs out under a long note, and the loop is what is heard.
		const longest = pool.reduce((most, { note }) => Math.max(most, seconds(note.start, note.end)), 0);
		const top = Math.max(...keys.keys());
		const lasts: Lasts = (region) => {
			const { loopLength, pcm } = bank.samples[region.sample];
			return loopLength > 0 || pcm.length >= longest * hz(region, top - region.root);
		};
		const picked = { regions: chooseRegions(regions, keys, options.ranges, lasts), lasts };
		chosen.set(index, picked);
		for (const { part, note } of pool) {
			const channel = channelOf.get(part.channel);
			const key = struck(part, note);
			const region = nearest(picked.regions, key, picked.lasts);
			const { low, high } = channel ? reachOf(channel, note) : { low: key, high: key };
			const of = use(melodicId(index, region), {
				region,
				label: name,
				drum: false,
				baseHz: hz(region, MIDDLE - region.root),
			});
			const held = seconds(note.start, note.end);
			const tail = tailOf(region.envelope, key, held)?.seconds ?? 0;
			strike(of, key, low - MIDDLE, high - MIDDLE, held + tail);
		}
	}

	const drumId = (note: PartNote): string => `drum ${note.program}:${note.key}`;
	for (const part of parts.filter((p) => p.drums)) {
		part.notes.forEach((note, i) => {
			const found = drumRegion(options, note);
			if (found) {
				const { region, kit } = found;
				const baseHz = hz(region, (note.key - region.root) * region.keyScale);
				const of = use(drumId(note), { region, label: `${kit}, drum ${note.key}`, drum: true, baseHz });
				strike(of, note.key, 0, 0, seconds(note.start, hitEnd(part.notes, i, quarter)));
			}
		});
	}

	const wanted = new Map<number, number>();
	for (const { region, frames } of uses.values()) {
		wanted.set(region.sample, Math.max(wanted.get(region.sample) ?? 0, frames));
	}

	const voices = new Map<string, BankVoice>();
	for (const [id, of] of uses) {
		const { sample, gain, envelope } = of.region;
		const frames = heardFrames(bank.samples[sample], wanted.get(sample) ?? 0);
		const { factor } = plannedFrames(heardSample(bank.samples[sample], frames), options.factors.get(sample) ?? 1);
		const tuning = tuningFor(factor, of.baseHz, of.low, of.high, { octave: BASE_KEY, fineTune: false });
		voices.set(id, {
			instrument: FIRST_CUSTOM_INSTRUMENT + voices.size,
			sample,
			factor,
			frames,
			tuning,
			...adsrFor(envelope, Math.round(of.sum / of.count), of.seconds),
			label: of.label,
			offset: tuning.baseKey - BASE_KEY,
			key: of.drum ? 24 + tuning.baseKey : null,
			volume: 10 ** (gain / 40),
			envelope,
		});
	}

	return {
		voices: [...voices.values()],
		voiceOf: (part, note) => {
			if (part.drums) {
				return drumRegion(options, note) ? (voices.get(drumId(note)) ?? null) : null;
			}

			const index = instrumentOf(part, note);
			const picked = index === null ? undefined : chosen.get(index);
			return index !== null && picked
				? (voices.get(melodicId(index, nearest(picked.regions, struck(part, note), picked.lasts))) ?? null)
				: null;
		},
	};
}

/** `tables` with the voices' tunings at their `@`s, so a custom instrument's range is found as a stock one's is. */
export function withVoices(tables: InstrumentTables | null, voices: readonly BankVoice[]): InstrumentTables {
	const melodic: InstrumentEntry[] = [...(tables?.melodic ?? [])];
	for (const { instrument, tuning, adsr1, adsr2 } of voices) {
		melodic[instrument] = {
			srcn: 0,
			adsr1,
			adsr2,
			gain: 0x7f,
			tuning: tuning.multiplier,
			subTuning: tuning.sub,
			bytes: [],
		};
	}

	return { melodic, percussion: tables?.percussion ?? [], address: tables?.address ?? 0 };
}
