/**
 * An Unreal package (`.umx`) unwrapped to the tracker module its `Music` object holds.
 *
 * A package is a header and three tables: the names everything in it goes by, the objects it takes from
 * other packages (imports) and the objects it holds (exports). An export says which import is its class,
 * so its music is the exports of the class named `Music`. Most numbers are compact indices, and which
 * fields a record has goes by the package's version, so each is a list of fields (`Field`) read in
 * order. The module's format is read from its own signature rather than the name the package gives it,
 * which can be wrong.
 */

import { isIt } from "./it/file";
import { isMod } from "./mod/file";
import { isS3m } from "./s3m/file";
import { FileBytes } from "./tracker/bytes";
import { isXm } from "./xm/file";

/** Why a package gave no module. */
export type UmxErrorCode = "not-umx" | "no-music" | "audio";

export class UmxError extends Error {
	constructor(readonly code: UmxErrorCode) {
		super(code);
	}
}

/** The tracker formats a package's music can be in. */
export type TrackerFormat = "mod" | "s3m" | "xm" | "it";

export interface UmxModule {
	format: TrackerFormat;
	/** The module's own bytes, as a standalone file of its format. */
	bytes: Uint8Array;
}

const MAGIC = 0x9e2a83c1;
const HEADER_BYTES = 36;
const MUSIC = "music";

/** The tracker format `bytes` are in, by signature; `null` for anything else. */
export function trackerFormatOf(bytes: Uint8Array): TrackerFormat | null {
	const formats: [TrackerFormat, (bytes: Uint8Array) => boolean][] = [
		["it", isIt],
		["xm", isXm],
		["s3m", isS3m],
		["mod", isMod],
	];
	return formats.find(([, is]) => is(bytes))?.[0] ?? null;
}

interface Table {
	count: number;
	offset: number;
}

interface Header {
	version: number;
	names: Table;
	exports: Table;
	imports: Table;
}

/** The header, or `null` where these are not a package's bytes: each table has entries, and stands after it. */
function headerOf(bytes: Uint8Array): Header | null {
	const file = new FileBytes(bytes);
	if (bytes.length < HEADER_BYTES || file.u32(0) !== MAGIC) {
		return null;
	}

	const [names, exports, imports] = [12, 20, 28].map((at) => ({ count: file.u32(at), offset: file.u32(at + 4) }));
	const sound = [names, exports, imports].every((table) => table.count > 0 && table.offset >= HEADER_BYTES);
	return sound ? { version: file.u16(4), names, exports, imports } : null;
}

/** Whether `bytes` open with an Unreal package header. */
export function isUmx(bytes: Uint8Array): boolean {
	return headerOf(bytes) !== null;
}

/** A field of a record: a compact index, or this many bytes that say nothing about music. */
type Field = "index" | number;

/** A package read record by record from a place in it. Running past the end is a damaged package. */
class Records {
	constructor(
		private readonly bytes: Uint8Array,
		public at: number,
	) {}

	/** The values of the indices among `fields`, in order. */
	read(...fields: Field[]): number[] {
		return fields.flatMap((field) => {
			if (field === "index") {
				return [this.index()];
			}

			this.at += field;
			return [];
		});
	}

	/** A name up to its NUL, in lower case, since Unreal's names have no case. */
	name(): string {
		let name = "";
		for (let c = this.byte(); c > 0; c = this.byte()) {
			name += String.fromCharCode(c);
		}

		return name.replace(/[A-Z]/g, (c) => c.toLowerCase());
	}

	/** A compact index: six bits under a sign and a bit for more to come, then seven under such a bit, five bytes at most. */
	private index(): number {
		const first = this.byte();
		let value = first & 0x3f;
		let more = (first & 0x40) !== 0;
		for (let bits = 6; more && bits <= 27; bits += 7) {
			const next = this.byte();
			value += (next & 0x7f) * 2 ** bits;
			more = next >= 0x80;
		}

		return first >= 0x80 ? -value : value;
	}

	private byte(): number {
		if (this.at >= this.bytes.length) {
			throw new UmxError("not-umx");
		}

		return this.bytes[this.at++];
	}
}

/** What stands in front of a music object's length, by the package's version. */
function musicFields(version: number): Field[] {
	const state: Field[] = version < 40 ? [8, 16] : version < 60 ? [16] : [];
	// Its properties, of which music has none: the one index is the name that ends them.
	const properties: Field = "index";
	// Unreal's own source puts the change at 62 at 63, but there are packages at 62 that have it (Mech8.umx).
	const own: Field[] =
		version >= 120 ? ["index", 8] : version >= 100 ? [4, "index", 4] : version >= 62 ? ["index", 4] : ["index"];
	return [...state, properties, ...own];
}

/** The bytes of every `Music` object, in export order. */
function musicObjects(bytes: Uint8Array, { version, ...tables }: Header): Uint8Array[] {
	const records = new Records(bytes, 0);
	const each = <T>({ count, offset }: Table, read: () => T): T[] => {
		records.at = offset;
		const out: T[] = [];
		while (out.length < count) {
			out.push(read());
		}

		return out;
	};

	// The package an object is in: an index before version 60, which exports then do without.
	const outer: Field = version < 60 ? "index" : 4;
	const names = each(tables.names, () => {
		records.read(...(version < 64 ? [] : (["index"] as const)));
		const name = records.name();
		records.read(4);
		return name;
	});
	const imports = each(tables.imports, () => {
		const name = records.read("index", "index", outer, "index").at(-1) ?? 0;
		return names[name];
	});
	const exports = each(tables.exports, () => {
		const [classIndex] = records.read("index", "index", version < 60 ? 0 : 4, "index", 4);
		const [size] = records.read("index");
		const [offset] = size > 0 ? records.read("index") : [0];
		// An import is counted down from -1.
		return { className: imports[-1 - classIndex], offset };
	});

	return exports
		.filter(({ className, offset }) => className === MUSIC && offset > HEADER_BYTES && offset < bytes.length)
		.map(({ offset }) => {
			records.at = offset;
			const length = records.read(...musicFields(version), "index").at(-1) ?? 0;
			return bytes.subarray(records.at, records.at + Math.max(0, length));
		})
		.filter((object) => object.length > 0);
}

/**
 * The tracker module inside a package: the first `Music` object that holds one. Throws
 * {@link UmxError}: `not-umx` for a damaged package, `no-music` where it has no music, `audio`
 * where its music is sampled audio (MP2, Ogg, WAV) rather than a module.
 */
export function unwrapUmx(bytes: Uint8Array): UmxModule {
	const header = headerOf(bytes);
	if (!header) {
		throw new UmxError("not-umx");
	}

	const objects = musicObjects(bytes, header);
	for (const object of objects) {
		const format = trackerFormatOf(object);
		if (format) {
			return { format, bytes: object };
		}
	}

	throw new UmxError(objects.length > 0 ? "audio" : "no-music");
}
