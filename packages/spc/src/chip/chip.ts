/**
 * The sound chip of the SNES (SPC700 processor, timers, ports, 64 KB of RAM and the S-DSP) as the rest of the
 * program sees it. Everything that plays, observes or compares a sound goes through this interface, so the
 * emulator behind it can be replaced.
 *
 * Time counts in cycles of the SPC700, 1,024,000 a second. One sample of sound takes 32 of them.
 *
 * It has to work in Node, in a page, in a web worker and in an AudioWorklet: a chip is made from parts that were
 * loaded beforehand (a compiled WebAssembly.Module, for example) and never fetches anything itself.
 */

/** Cycles of the processor in a second, and in one sample of sound. */
export const CYCLES_PER_SECOND = 1_024_000;
export const CYCLES_PER_SAMPLE = 32;
export const SAMPLE_RATE = 32_000;
/**
 * The rate at which the samples are heard. Real consoles run a little faster than the chip's data sheet says, and so does
 * bsnes. Times and files count with SAMPLE_RATE, as `.spc` players do.
 */
export const HEARD_RATE = 32_040;

export interface CpuState {
	pc: number;
	a: number;
	x: number;
	y: number;
	/** The stack pointer's low byte. */
	sp: number;
	psw: number;
}

/** What a `.spc` file holds of the chip, and all it takes to start one. */
export interface ChipImage {
	/**
	 * 65,536 bytes. $F0-$FF are the registers of the processor's side as the file has them. $FFC0-$FFFF are the RAM itself,
	 * also when the program sees the boot program there: the voices and the echo always have the RAM.
	 */
	ram: Uint8Array;
	/** 128 bytes. */
	dsp: Uint8Array;
	cpu: CpuState;
	/**
	 * 64 bytes: the boot program, which the program reads at $FFC0-$FFFF while bit 7 of $F1 is on. It is Nintendo's, so it
	 * never comes with us; a `.spc` file can have it (spc-image.ts). Left out, the program reads the RAM there.
	 */
	boot?: Uint8Array;
}

/** What one voice is doing at this moment. */
export interface VoiceState {
	/** 0 release, 1 attack, 2 decay, 3 sustain. */
	phase: number;
	/** The envelope, 0 to 2047. */
	envelope: number;
	/** Address of the BRR block it reads. */
	block: number;
	/** The last sample before the voice's volume, -32768 to 32767. */
	output: number;
}

/** Kinds of entries in the log. */
export const LOG_DSP_WRITE = 1;
export const LOG_KEY_ON = 2;
export const LOG_KEY_OFF = 3;
export const LOG_READ = 4;
export const LOG_WRITE = 5;
export const LOG_PORT_IN = 6;
export const LOG_END = 7;

/**
 * One entry of the log.
 *
 * | kind | address | value |
 * |---|---|---|
 * | LOG_DSP_WRITE | register | byte that the program wrote |
 * | LOG_KEY_ON, LOG_KEY_OFF, LOG_END | voice | number of the sample (its place in the directory) at the key-on |
 * | LOG_READ, LOG_WRITE | address in RAM or $F0-$FF | byte |
 * | LOG_PORT_IN | port 0-3 | byte that writePort() put there |
 *
 * A key-on is logged when the chip takes it, not when the program writes KON: two writes with the same byte are two
 * key-ons, and a write that the chip never looks at is none. Its time is the cycle in which the voice reads the address
 * of its sample. The chip looks at KON in every second sample, and that cycle comes 23 (voice 0) to 52 cycles (voice 7)
 * after the look. Voices that are keyed on together are heard together: the first sample with them leaves the chip 198
 * (voice 0) to 169 cycles (voice 7) after their entries.
 *
 * LOG_END: the voice has ended by itself, because its sample is over and has no loop. The time is the cycle in which the
 * chip finds the last block; it falls silent there and doesn't play that block. No instruction did it, so `pc` is 0.
 *
 * A note has one end in the log at most: LOG_KEY_OFF or LOG_END, whichever comes first. So a sample that runs out after
 * its key-off, while the voice fades, makes no entry. A note has none when the next key-on of its voice replaces it, or
 * when the program silences all voices at once with bit 7 of FLG.
 */
export interface LogEntry {
	time: number;
	kind: number;
	address: number;
	value: number;
	/** Where the instruction that did it begins; 0 where none did. */
	pc: number;
}

export interface LogOptions {
	/** LOG_DSP_WRITE. */
	dspWrites?: boolean;
	/** LOG_KEY_ON, LOG_KEY_OFF and LOG_END. */
	keys?: boolean;
	/** LOG_PORT_IN. */
	ports?: boolean;
	/** LOG_READ and LOG_WRITE: ranges of addresses, both ends included. */
	reads?: readonly (readonly [number, number])[];
	writes?: readonly (readonly [number, number])[];
}

export interface SoundChip {
	/** Name and version, for "About" and for error messages. */
	readonly name: string;

	/**
	 * Starts from an image. The time is 0 afterwards. What the caller has set stays as it was: the log's options, mute(),
	 * echoOnly(), holdEcho() and keepVoices().
	 */
	load(image: ChipImage): void;

	/** Cycles since load(). Restoring a state brings its time back. */
	readonly time: number;

	/**
	 * The program has run into SLEEP or STOP and won't go on by itself: nothing on the SNES wakes the processor up again.
	 * The sound chip plays on, and run() still lets time pass. load(), restore() and setCpu() can change it.
	 */
	readonly stopped: boolean;

	/**
	 * Runs for exactly this many cycles, also when that ends in the middle of an instruction. `sound` gets the samples
	 * that were finished meanwhile, left and right in turn; null or left out: they are dropped. Returns the number of
	 * samples (pairs) that were finished. That can be one more than cycles / 32, because a sample may have been begun
	 * before, so make room for it; what doesn't fit into `sound` is dropped.
	 */
	run(cycles: number, sound?: Int16Array | null): number;

	/** What the program has written to $F4-$F7, as the SNES reads it now. */
	readPort(port: number): number;
	/** The SNES writes to $2140-$2143 now. The program sees it from the next cycle on. */
	writePort(port: number, value: number): void;

	/** The RAM itself, not a copy: writing to it changes it. The view stays the same for as long as the chip lives. */
	readonly ram: Uint8Array;
	/**
	 * The 128 registers of the DSP as a program would read them now. It is a new copy each time, not the registers
	 * themselves: writing to it does nothing to the chip. writeDsp() is the way to change one.
	 */
	dsp(): Uint8Array;
	/** Writes a register as the program would, now. */
	writeDsp(register: number, value: number): void;
	/** The processor's registers. In the middle of an instruction: as they were at its beginning. */
	cpu(): CpuState;
	/** Goes on from there with a new instruction. One that was begun is given up; what it has written stays. */
	setCpu(state: CpuState): void;
	voice(voice: number): VoiceState;

	/** Everything that decides what is played next, in one block. What the caller has set (see load()) isn't in it. */
	save(): Uint8Array;
	/** Throws an error if the state isn't from this version of the chip. */
	restore(state: Uint8Array): void;

	/**
	 * Silences the voices whose bits are set, only in what is heard: the program, the envelopes, ENVX, OUTX, pitch
	 * modulation and the time of everything stay as they are. A muted voice isn't in the echo's sum either.
	 */
	mute(voices: number): void;

	/**
	 * On: only the echo is heard, with the volume that it has. The voices go into the echo as before, but their direct
	 * sound, the part with the main volume, is left out. The program, the registers, the RAM and the echo's own sum stay as
	 * they are, and so does voiceSound(). Muted voices are missing in the echo, too, so together with mute() this gives
	 * the echo of single voices.
	 */
	echoOnly(on: boolean): void;

	/**
	 * On: the chip doesn't write its echo into the RAM, whatever FLG says. Some old files have their echo over their
	 * samples, and their players never wrote it.
	 *
	 * It is as if bit 5 of FLG were always set, but the program finds the FLG that it has written. The chip still reads the
	 * echo's part of the RAM and plays what lies there with the echo's volume. So nothing repeats any more, and where
	 * samples lie, their bytes are heard as a noise unless the echo's volume is 0.
	 */
	holdEcho(on: boolean): void;

	/** On: run() also keeps each voice's own sound, after its volume and before the main volume. */
	keepVoices(on: boolean): void;
	/** Of the last run(): this voice's samples, left and right in turn. The next run() writes over them. */
	voiceSound(voice: number): Int16Array;

	/** What is written down from now on. Nothing without a call. */
	watch(options: LogOptions): void;
	/** The entries since the last call, in order of time. */
	takeLog(): LogEntry[];
}
