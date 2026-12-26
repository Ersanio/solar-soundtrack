/**
 * Our own sound chip behind the interface `SoundChip`. The chip itself is the C program in native/,
 * compiled to `assets/player/chip.wasm` by `scripts/build-chip.mjs`; this file moves data in and out of its memory.
 *
 * Nothing is allocated for a run on the audio thread: hence `readDsp`, one view of the RAM, and voices' buffers that are
 * used again.
 *
 * chip.wasm needs nothing from outside. In an AudioWorklet, nothing can be loaded: compile the module once in the page
 * and hand it over in processorOptions. The first chip made from it takes some 5 ms, each further one a fraction of one.
 */
import {
	CYCLES_PER_SAMPLE,
	LOG_END,
	LOG_KEY_OFF,
	LOG_KEY_ON,
	type ChipImage,
	type CpuState,
	type LogEntry,
	type LogOptions,
	type SoundChip,
	type VoiceState,
} from "./chip";

interface Exports {
	memory: WebAssembly.Memory;
	ram(): number;
	registers(): number;
	boot(): number;
	state(): number;
	stateSize(): number;
	sound(): number;
	voiceSound(voice: number): number;
	logged(): number;
	watched(): number;
	start(pc: number, a: number, x: number, y: number, sp: number, psw: number, hasBoot: number): void;
	run(cycles: number, wanted: number): number;
	time(): number;
	now(): number;
	stopped(): number;
	readPort(port: number): number;
	writePort(port: number, value: number): void;
	writeDsp(register: number, value: number): void;
	cpuRegister(which: number): number;
	setCpu(pc: number, a: number, x: number, y: number, sp: number, psw: number): void;
	voicePhase(voice: number): number;
	voiceEnvelope(voice: number): number;
	voiceBlock(voice: number): number;
	voiceOutput(voice: number): number;
	restored(): void;
	setMuted(voices: number): void;
	setEchoOnly(on: number): void;
	setHoldEcho(on: number): void;
	setKeepVoices(on: number): void;
	setStepsOnly(on: number): void;
	setLog(dsp: number, keys: number, reads: number, writes: number, ports: number): void;
	takeLog(): number;
}

/** The chip works in pieces of at most this many cycles: its room for sound and for the log is made for that. */
const PIECE = 512 * CYCLES_PER_SAMPLE;
const RAM_SIZE = 0x10000;
const BOOT_SIZE = 64;
const LOG_ENTRY = 12;

/**
 * Bytes at the start of a saved state: what it is, and for which form of the chip's state. The last letter has to change
 * with every change of the C struct before `pageFlags`, also when its size stays the same.
 */
const STATE_MARK = 0x53435033; // "SCP3"
const STATE_HEAD = 8;

export interface OwnChipOptions {
	/** The boot program for images that don't bring one (see ChipImage). */
	boot?: Uint8Array;
}

export class OwnChip implements SoundChip {
	readonly name = "Own chip 1.2";
	readonly #x: Exports;
	readonly #u8: Uint8Array;
	/** Where the chip puts the sound, and each voice's: room for one piece. */
	readonly #made: Int16Array;
	readonly #madeByVoice: Int16Array[];
	readonly #view: DataView;
	readonly #stateSize: number;
	readonly #boot: Uint8Array | undefined;
	readonly #ram: Uint8Array;
	readonly #registers: Uint8Array;
	#keep = false;
	#watching = false;
	#voices: Int16Array[] = Array.from({ length: 8 }, () => new Int16Array(0));
	#log: LogEntry[] = [];

	constructor(module: WebAssembly.Module, options: OwnChipOptions = {}) {
		this.#x = new WebAssembly.Instance(module).exports as unknown as Exports;
		// the chip's memory never grows, so these stay valid
		const buffer = this.#x.memory.buffer;
		this.#u8 = new Uint8Array(buffer);
		this.#view = new DataView(buffer);
		const room = (address: number) => new Int16Array(buffer, address, (PIECE / CYCLES_PER_SAMPLE) * 2);
		this.#made = room(this.#x.sound());
		this.#madeByVoice = Array.from({ length: 8 }, (_, v) => room(this.#x.voiceSound(v)));
		this.#stateSize = this.#x.stateSize();
		this.#boot = options.boot?.slice();
		const ram = this.#x.ram();
		this.#ram = this.#u8.subarray(ram, ram + RAM_SIZE);
		const registers = this.#x.registers();
		this.#registers = this.#u8.subarray(registers, registers + 128);
		// The first run compiles the chip's large functions, which can take longer than a block of sound in an AudioWorklet
		// lasts. So it happens here, on empty memory.
		this.#x.start(0, 0, 0, 0, 0xef, 0, 0);
		this.#x.run(CYCLES_PER_SAMPLE * 64 + 5, 1);
		this.#x.start(0, 0, 0, 0, 0xef, 0, 0);
	}

	load(image: ChipImage): void {
		if (image.ram.length !== RAM_SIZE || image.dsp.length !== 128) {
			throw new Error("an image has 65,536 bytes of RAM and 128 registers");
		}

		this.#u8.set(image.ram, this.#x.ram());
		this.#u8.set(image.dsp, this.#x.registers());
		const boot = image.boot ?? this.#boot;
		if (boot && boot.length !== BOOT_SIZE) {
			throw new Error("the boot program has 64 bytes");
		}

		if (boot) {
			this.#u8.set(boot, this.#x.boot());
		}

		const c = image.cpu;
		this.#x.start(c.pc, c.a, c.x, c.y, c.sp, c.psw, boot ? 1 : 0);
		this.#log = [];
		for (const voice of this.#voices) {
			voice.fill(0);
		}
	}

	get time(): number {
		return this.#x.time();
	}

	get stopped(): boolean {
		return this.#x.stopped() !== 0;
	}

	/**
	 * An AudioWorklet calls this some 1000 times a second and must not make garbage. So nothing is allocated here but the
	 * entries of the log, and room for the voices' sound when a run is of another length than the one before.
	 */
	run(cycles: number, sound: Int16Array | null = null): number {
		const x = this.#x;
		if (this.#keep) {
			const length = this.#samplesIn(cycles) * 2;
			if (this.#voices[0].length !== length) {
				for (let v = 0; v < 8; v++) {
					this.#voices[v] = new Int16Array(length);
				}
			}
		}

		let made = 0;
		for (let left = cycles; left > 0;) {
			const piece = Math.min(left, PIECE);
			const samples = x.run(piece, sound ? 1 : 0);
			left -= piece;
			if (sound) {
				copy(this.#made, samples, sound, made);
			}

			if (this.#keep) {
				for (let v = 0; v < 8; v++) {
					copy(this.#madeByVoice[v], samples, this.#voices[v], made);
				}
			}

			made += samples;
			if (this.#watching) {
				this.#readLog();
			}
		}

		return made;
	}

	/** How many samples a run of so many cycles finishes: each leaves the chip in step 27 of 32, counted from load(). */
	#samplesIn(cycles: number): number {
		const from = (this.#x.time() % CYCLES_PER_SAMPLE) + CYCLES_PER_SAMPLE - 28;
		return Math.floor((from + cycles) / CYCLES_PER_SAMPLE) - Math.floor(from / CYCLES_PER_SAMPLE);
	}

	readPort(port: number): number {
		return this.#x.readPort(port);
	}

	writePort(port: number, value: number): void {
		this.#x.writePort(port, value);
		if (this.#watching) {
			this.#readLog();
		}
	}

	get ram(): Uint8Array {
		return this.#ram;
	}

	dsp(): Uint8Array {
		const at = this.#x.registers();
		return this.#u8.slice(at, at + 128);
	}

	/** What dsp() gives, into an array of the caller's. */
	readDsp(out: Uint8Array): void {
		out.set(this.#registers);
	}

	writeDsp(register: number, value: number): void {
		this.#x.writeDsp(register, value);
		if (this.#watching) {
			this.#readLog();
		}
	}

	cpu(): CpuState {
		const r = (k: number) => this.#x.cpuRegister(k);
		return { pc: r(0), a: r(1), x: r(2), y: r(3), sp: r(4), psw: r(5) };
	}

	setCpu(state: CpuState): void {
		this.#x.setCpu(state.pc, state.a, state.x, state.y, state.sp, state.psw);
	}

	voice(voice: number): VoiceState {
		const x = this.#x;
		return {
			phase: x.voicePhase(voice),
			envelope: x.voiceEnvelope(voice),
			block: x.voiceBlock(voice),
			output: x.voiceOutput(voice),
		};
	}

	save(): Uint8Array {
		const out = new Uint8Array(STATE_HEAD + this.#stateSize + RAM_SIZE);
		const head = new DataView(out.buffer);
		head.setUint32(0, STATE_MARK);
		head.setUint32(4, this.#stateSize);
		const state = this.#x.state();
		out.set(this.#u8.subarray(state, state + this.#stateSize), STATE_HEAD);
		out.set(this.ram, STATE_HEAD + this.#stateSize);
		return out;
	}

	restore(state: Uint8Array): void {
		const head = new DataView(state.buffer, state.byteOffset, state.byteLength);
		if (
			state.length !== STATE_HEAD + this.#stateSize + RAM_SIZE ||
			head.getUint32(0) !== STATE_MARK ||
			head.getUint32(4) !== this.#stateSize
		) {
			throw new Error("this isn't a saved state of this version of the sound chip");
		}

		this.#u8.set(state.subarray(STATE_HEAD, STATE_HEAD + this.#stateSize), this.#x.state());
		this.#u8.set(state.subarray(STATE_HEAD + this.#stateSize), this.#x.ram());
		this.#x.restored();
	}

	mute(voices: number): void {
		this.#x.setMuted(voices & 0xff);
	}

	echoOnly(on: boolean): void {
		this.#x.setEchoOnly(on ? 1 : 0);
	}

	holdEcho(on: boolean): void {
		this.#x.setHoldEcho(on ? 1 : 0);
	}

	keepVoices(on: boolean): void {
		this.#keep = on;
		this.#x.setKeepVoices(on ? 1 : 0);
	}

	voiceSound(voice: number): Int16Array {
		return this.#voices[voice & 7];
	}

	watch(options: LogOptions): void {
		const at = this.#x.watched();
		const watched = this.#u8.subarray(at, at + RAM_SIZE);
		watched.fill(0);
		const mark = (ranges: LogOptions["reads"], bit: number) => {
			for (const [first, last] of ranges ?? []) {
				for (let a = Math.max(0, first); a <= Math.min(0xffff, last); a++) {
					watched[a] |= bit;
				}
			}

			return ranges?.length ? 1 : 0;
		};

		const reads = mark(options.reads, 1);
		const writes = mark(options.writes, 2);
		this.#watching = [options.dspWrites, options.keys, options.ports, reads, writes].some(Boolean);
		this.#x.setLog(options.dspWrites ? 1 : 0, options.keys ? 1 : 0, reads, writes, options.ports ? 1 : 0);
	}

	takeLog(): LogEntry[] {
		const log = this.#log;
		this.#log = [];
		return log;
	}

	/** For a test: the slow way of working the DSP out, one step after the other. It has to give the same. */
	stepsOnly(on: boolean): void {
		this.#x.setStepsOnly(on ? 1 : 0);
	}

	/**
	 * Empties the chip's room for the log into a list. Its times have 32 bits; the full time comes from the chip's.
	 * The sound chip is worked out behind the processor, so its keys can come after younger entries: they are put where
	 * they belong, before what the processor does in the same cycle.
	 */
	#readLog(): void {
		const count = this.#x.takeLog();
		const time = this.#x.time();
		const now = this.#x.now();
		const log = this.#log;
		const first = log.length;
		let at = this.#x.logged();
		for (let i = 0; i < count; i++, at += LOG_ENTRY) {
			const kind = this.#view.getUint8(at + 9);
			const entry: LogEntry = {
				time: time - ((now - this.#view.getUint32(at, true)) >>> 0),
				kind,
				address: this.#view.getUint16(at + 6, true),
				value: this.#view.getUint8(at + 8),
				pc: this.#view.getUint16(at + 4, true),
			};
			let place = log.length;
			if (isKey(kind)) {
				while (place > first && isLater(log[place - 1], entry.time)) {
					place--;
				}
			}

			if (place === log.length) {
				log.push(entry);
			} else {
				log.splice(place, 0, entry);
			}
		}
	}
}

const isKey = (kind: number) => kind === LOG_KEY_ON || kind === LOG_KEY_OFF || kind === LOG_END;
const isLater = (e: LogEntry, time: number) => e.time > time || (e.time === time && !isKey(e.kind));

/** The first samples of a piece to a place in `to`, as many as fit. A part of an array would be an array of its own. */
function copy(piece: Int16Array, samples: number, to: Int16Array, place: number): void {
	const at = place * 2;
	const count = Math.min(samples * 2, to.length - at);
	if (count === piece.length) {
		to.set(piece, at);
	} else {
		for (let i = 0; i < count; i++) {
			to[at + i] = piece[i]!;
		}
	}
}
