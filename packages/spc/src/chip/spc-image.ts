/**
 * The chip's part of a `.spc` file, read. Everything that plays or reads the memory of such a file gets it here,
 * because one piece of it isn't where it seems to be.
 *
 * While bit 7 of $F1 is on, the program doesn't see the last 64 bytes of the RAM but the boot program, and the file has at
 * $FFC0 what the program sees. The voices and the echo have the RAM. It stands behind the registers, at $101C0 of the
 * file: "Extra RAM (Memory Region used when the IPL ROM region is set to read-only)" in the description of the format,
 * version 0.30. Of 1,331 files that were looked at, 106 have the bit on, those of Doom and of Fire Emblem: Monshou no Nazo.
 * Both are needed for Doom: its program reads bytes of the boot program, and its unused voices play from $FFFF.
 */
import type { ChipImage } from "./chip";

const REGISTERS_AT = 0x25;
const RAM_AT = 0x100;
const DSP_AT = 0x10100;
const HIDDEN_AT = 0x101c0;
const BOOT = 0xffc0;
const BOOT_SIZE = 64;

/**
 * Whether the program that starts from this image sees the boot program, and the image has it where the RAM should be. Its
 * last two bytes tell: they are the address where the processor starts, $FFC0.
 */
const showsBoot = (ram: Uint8Array): boolean => isOn(ram) && ram[0xfffe] === 0xc0 && ram[0xffff] === 0xff;
const isOn = (ram: Uint8Array): boolean => ram[0xf1] >> 7 === 1;

/**
 * RAM, registers and processor of a `.spc` file of at least 65,920 bytes; its first bytes aren't looked at. All of it is a
 * copy.
 *
 * A file with the bit on that has something else at $FFC0 was written by a program that puts the RAM there. A file that
 * ends before $10200 has no RAM behind the boot program; it is taken as zeros.
 */
export function imageOfSpc(file: Uint8Array): ChipImage {
	const [low, high, a, x, y, psw, sp] = file.subarray(REGISTERS_AT);
	const image: ChipImage = {
		ram: file.slice(RAM_AT, RAM_AT + 0x10000),
		dsp: file.slice(DSP_AT, DSP_AT + 128),
		cpu: { pc: low | (high << 8), a: a, x: x, y: y, sp: sp, psw: psw },
	};
	if (!showsBoot(image.ram)) {
		return image;
	}

	image.boot = image.ram.slice(BOOT);
	const hidden = new Uint8Array(BOOT_SIZE);
	hidden.set(file.subarray(HIDDEN_AT, HIDDEN_AT + BOOT_SIZE));
	image.ram.set(hidden, BOOT);
	return image;
}
