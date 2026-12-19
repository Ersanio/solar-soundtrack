/** RIFF, the chunks a DLS and an SF2 are both made of, read so that a size past the end of the file is cut to it. */

export interface Chunk {
	/** The chunk's id, or for a `RIFF` or `LIST` the type it lists. */
	id: string;
	/** Where its data starts and ends; a list's data is the chunks in it. */
	start: number;
	end: number;
	list: boolean;
}

/** A file's bytes, read little-endian. */
export class Riff {
	readonly view: DataView;

	constructor(readonly bytes: Uint8Array) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}

	tag(at: number): string {
		return String.fromCharCode(...this.bytes.subarray(at, at + 4));
	}

	/** The file's own chunk where it is a RIFF of `type`. */
	root(type: string): Chunk | null {
		if (this.bytes.length < 12 || this.tag(0) !== "RIFF" || this.tag(8) !== type) {
			return null;
		}

		return { id: type, start: 12, end: Math.min(this.bytes.length, 8 + this.view.getUint32(4, true)), list: true };
	}

	children(of: Chunk): Chunk[] {
		const out: Chunk[] = [];
		for (let at = of.start; at + 8 <= of.end;) {
			const id = this.tag(at);
			const size = this.view.getUint32(at + 4, true);
			const start = at + 8;
			const end = Math.min(of.end, start + size);
			const list = id === "LIST" && end - start >= 4;
			out.push(list ? { id: this.tag(start), start: start + 4, end, list } : { id, start, end, list });
			at = start + size + (size & 1);
		}

		return out;
	}

	child(of: Chunk | undefined, id: string): Chunk | undefined {
		return of ? this.children(of).find((chunk) => chunk.id === id) : undefined;
	}

	/** Whether `chunk` holds `bytes` from `offset` on. */
	holds(chunk: Chunk | undefined, offset: number, bytes: number): chunk is Chunk {
		return chunk !== undefined && chunk.start + offset + bytes <= chunk.end;
	}

	/** Printable ASCII up to the first zero, trimmed; `null` when nothing is left. */
	text(start: number, end: number): string | null {
		let out = "";
		for (let at = start; at < end && this.bytes[at] !== 0; at++) {
			const byte = this.bytes[at];
			out += byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : " ";
		}

		const trimmed = out.replace(/\s+/g, " ").trim();
		return trimmed === "" ? null : trimmed;
	}

	textOf(chunk: Chunk | undefined): string | null {
		return chunk ? this.text(chunk.start, chunk.end) : null;
	}

	/** 16-bit frames: a view of the file where its place in memory allows one, otherwise a copy. */
	frames(start: number, count: number): Int16Array {
		const offset = this.bytes.byteOffset + start;
		return offset % 2 === 0
			? new Int16Array(this.bytes.buffer, offset, count)
			: new Int16Array(this.bytes.slice(start, start + count * 2).buffer);
	}
}
