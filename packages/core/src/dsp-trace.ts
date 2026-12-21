/**
 * What the DSP did while an SPC played: every key-on with the registers it sounded under, the
 * pitch and volume steps inside each note, and the song-wide registers as they changed.
 *
 * Types only. `@amk/spc` records a trace by playing an SPC (`dsp-trace.ts`) and compares two
 * (`dsp-compare.ts`); `@amk/import` writes a song from one. Neither of those may import the
 * other, so the model they hand between them lives here.
 */

/** One value of a register as it changed inside a note, at the frame it was read. */
export interface TracePoint {
	/** 32 kHz frames from the start of the trace. */
	frame: number;
	value: number;
}

/** A pair of values that change together, `VxVOL`'s two sides. */
export interface TracePair {
	frame: number;
	left: number;
	right: number;
}

/** A voice's envelope registers as they changed inside a note. */
export interface TraceEnvelope {
	frame: number;
	adsr1: number;
	adsr2: number;
	gain: number;
}

/** A sample a key-on played, as it was in ARAM then: an engine may point the directory elsewhere as it plays. */
export interface TraceSample {
	/** What {@link TraceNote.sample} names it by. */
	hash: number;
	start: number;
	loop: number;
	/** The BRR blocks from `start` to the end block. */
	data: Uint8Array;
	/** What they decode to, and the frame of it the loop goes back to, `null` for a sample that plays once. */
	pcm: Int16Array;
	loopFrame: number | null;
}

/**
 * One key-on as the DSP took it, and what the voice did until it stopped. A voice struck again with no
 * key-on, its envelope written back up from where it had fallen, is a note of its own as well.
 */
export interface TraceNote {
	voice: number;
	/** The frame the key-on was seen. */
	frame: number;
	/**
	 * Where the note stopped sounding as written: the frame its release began, the next key-on of
	 * the voice, or the end of the trace.
	 */
	end: number;
	/** The release began with a key-off, rather than the next key-on or the trace's end cutting it. */
	keyedOff: boolean;
	/** `VxSRCN` at the key-on: the sample directory entry. */
	srcn: number;
	/**
	 * The sample's BRR blocks and loop, as a hash: two notes on the same bytes carry the same
	 * value, whichever directory entry or address each played them from.
	 */
	sample: number;
	/** `VxPITCH` at the key-on, fourteen bits. */
	pitch: number;
	adsr1: number;
	adsr2: number;
	gain: number;
	/** `VxVOL` at the key-on, signed. */
	left: number;
	right: number;
	/** The highest `VxENVX` the note reached, seven bits. */
	peak: number;
	/** `NON` and `PMON` had the voice's bit at the key-on. */
	noise: boolean;
	pitchMod: boolean;
	/** `EON` had it once the engine had set the note up, a few milliseconds in: some write it after `KON`. */
	echo: boolean;
	/** Every change of `VxPITCH` after the key-on, until {@link end}. */
	pitches: TracePoint[];
	/** Every change of `VxVOL` after the key-on, until {@link end}. */
	volumes: TracePair[];
	/** Every change of the envelope registers after it, until {@link end}. */
	envelopes: TraceEnvelope[];
	/** `VxENVX` as it moved, a point for each step an ear could tell, until {@link end}. */
	levels: TracePoint[];
}

/** A song-wide DSP register as it changed: `MVOL`, `EVOL`, `EON`, `NON`, `PMON`, `FLG`, `EDL`, `EFB`, `FIR`. */
export interface TraceRegister {
	frame: number;
	register: number;
	value: number;
}

/** What one play of an SPC did, voice by voice. */
export interface DspTrace {
	/** How many frames were played. */
	frames: number;
	/** The frames between two readings: every key-on is seen at most this late. */
	step: number;
	/** Every key-on, in the order they were seen. */
	notes: TraceNote[];
	/** Every sample the notes play, in the order they were first heard. */
	samples: TraceSample[];
	/** The DSP's 128 registers as the trace began. */
	registers: Uint8Array;
	/** Every song-wide register's changes after that. */
	changes: TraceRegister[];
	/** `DIR` as the trace began: the sample directory's page. */
	directory: number;
	/**
	 * For an SPC on the AddmusicK driver, the frame each music tick arrived on, counted as the
	 * transport counts them; `null` for any other engine, whose ticks nothing here can read.
	 */
	tickFrames: number[] | null;
}

/** A moment of a song in the original's frames and in the import's, which may run a little faster or slower. */
export interface TracePace {
	original: number;
	imported: number;
}

/** One note the comparison found different, or missing from one side. */
export interface TraceDifference {
	/** The voice in the original, or `-1` for a note only the import plays. */
	voice: number;
	/** The channel of the import, or `-1` for a note only the original plays. */
	channel: number;
	/** The import's driver tick, or the tick its frame falls on where the note is the original's alone. */
	tick: number;
	/** What differs, most important first. */
	kinds: TraceDifferenceKind[];
	/** The original's frame its note is struck on, or `null` for a note only the import plays. */
	frame: number | null;
	/** How far the import is over the original as the note is struck: later, higher and louder are above 0. */
	ticks: number;
	milliseconds: number;
	cents: number;
	/** Decibels on either side, the whole import's own loudness taken off. */
	left: number;
	right: number;
	/** What the volume comes of, where that is among {@link TraceDifference.kinds}. */
	volumeOf: TraceVolumeCause | null;
	/** What is unlike in the echo, where that is, and the decibels a level is off by. */
	echoOf: TraceEchoCause | null;
	echoLevel: number;
	/** Whether the pitch parts inside the note. */
	pitchMoves: boolean;
}

/** `VxVOL` as the note is struck, how far its envelope gets before it ends, or its level later on alone. */
export type TraceVolumeCause = "set" | "envelope" | "moves";
/** An echo the import leaves out, or alone has; one louder or quieter; or its delay, feedback and filter. */
export type TraceEchoCause = "dry" | "wet" | "level" | "setup";

export type TraceDifferenceKind = "missing" | "extra" | "time" | "pitch" | "volume" | "sample" | "echo";

/** Two traces held to each other note by note. */
export interface TraceComparison {
	/**
	 * The share of the original's notes the import plays alike, 0 to 1, with its extras counted against it: of those in
	 * the pass it is written from, where the original goes round. All but `everyPass` here are about those.
	 */
	score: number;
	/** The same over every pass heard. Well under `score`, the original plays its passes unlike, or its loop is wrong. */
	everyPass: number;
	/** Notes compared on either side. */
	original: number;
	imported: number;
	matched: number;
	/**
	 * Decibels the import is louder by as a whole, which its notes' volumes are judged after: a game may
	 * play its voices at half the master volume AddmusicK's driver does, and only the balance is a fault.
	 */
	louder: number;
	/**
	 * Cents the import's voices are off the original's all through, in the mean: each is in tolerance on every note,
	 * and a chorus of two voices a few cents apart is lost where they are written alike.
	 */
	tuning: number;
	/** Every difference, in the order they are heard; {@link TraceComparison.differences} is cut to a limit. */
	differences: TraceDifference[];
	/** How many differences there were in all. */
	differenceCount: number;
}
