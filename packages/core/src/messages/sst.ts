/**
 * The message of every `SST` diagnostic: findings this tool makes that AddmusicK does not.
 *
 * Keyed by code, then by variant where one code says several things. Each entry is a function so
 * nothing builds a message at import. The words are under the same ID in
 * web/src/locale/messages.en.json.
 */
export const SST = {
	"0301": (address: string) => $localize`:@@sst.0301:sst.0301 ${address}:address:`,
	"0500": (feedback: string) => $localize`:@@sst.0500:sst.0500 ${feedback}:feedback:`,
	"0501": (feedback: string, filter: number) => $localize`:@@sst.0501:sst.0501 ${feedback}:feedback: ${filter}:filter:`,
	"0501.filter-zero": (feedback: string) =>
		$localize`:@@sst.0501.filter-zero:sst.0501.filter-zero ${feedback}:feedback:`,
	"0502.one": (channel: string, shortest: number, ticks: number) =>
		$localize`:@@sst.0502.one:sst.0502.one ${channel}:channel: ${shortest}:shortest: ${ticks}:ticks:`,
	"0502.other": (channels: string, shortest: number, ticks: number) =>
		$localize`:@@sst.0502.other:sst.0502.other ${channels}:channels: ${shortest}:shortest: ${ticks}:ticks:`,
	"0503": (percent: number) => $localize`:@@sst.0503:sst.0503 ${percent}:percent:`,
	"0504": () => $localize`:@@sst.0504:sst.0504`,
	"0505": (name: string) => $localize`:@@sst.0505:sst.0505 ${name}:name:`,
	"0506": () => $localize`:@@sst.0506:sst.0506`,
	"0507.nothing": () => $localize`:@@sst.0507.nothing:sst.0507.nothing`,
	"0507.blocked": (command: string) => $localize`:@@sst.0507.blocked:sst.0507.blocked ${command}:command:`,
	"0507.note-pieces": (ticks: number) => $localize`:@@sst.0507.note-pieces:sst.0507.note-pieces ${ticks}:ticks:`,
	"0507.tie-pieces": (ticks: number) => $localize`:@@sst.0507.tie-pieces:sst.0507.tie-pieces ${ticks}:ticks:`,
	"0507.note-one-tick": () => $localize`:@@sst.0507.note-one-tick:sst.0507.note-one-tick`,
	"0507.tie-one-tick": () => $localize`:@@sst.0507.tie-one-tick:sst.0507.tie-one-tick`,
	"0507.crowded": () => $localize`:@@sst.0507.crowded:sst.0507.crowded`,
	"0508": () => $localize`:@@sst.0508:sst.0508`,
	"0509": (label: number) => $localize`:@@sst.0509:sst.0509 ${label}:label:`,
	"0509.zero": () => $localize`:@@sst.0509.zero:sst.0509.zero`,
	"0510": (first: string, repeat: string) => $localize`:@@sst.0510:sst.0510 ${first}:first: ${repeat}:repeat:`,
	"0511": (command: string, channel: number, first: string) =>
		$localize`:@@sst.0511:sst.0511 ${command}:command: ${channel}:channel: ${first}:first:`,
	"0511.default": (command: string, channel: number) =>
		$localize`:@@sst.0511.default:sst.0511.default ${command}:command: ${channel}:channel:`,
	"0511.toggle": (command: string, channel: number) =>
		$localize`:@@sst.0511.toggle:sst.0511.toggle ${command}:command: ${channel}:channel:`,
	"0511.remote.key-on": (command: string, channel: number, reset: string) =>
		$localize`:@@sst.0511.remote.key-on:sst.0511.remote.key-on ${command}:command: ${channel}:channel: ${reset}:reset:`,
	"0511.remote.timed": (command: string, channel: number, reset: string) =>
		$localize`:@@sst.0511.remote.timed:sst.0511.remote.timed ${command}:command: ${channel}:channel: ${reset}:reset:`,
	"0511.remote.key-off": (command: string, channel: number, reset: string) =>
		$localize`:@@sst.0511.remote.key-off:sst.0511.remote.key-off ${command}:command: ${channel}:channel: ${reset}:reset:`,
	"0511.remote.key-off-rest": (command: string, channel: number, reset: string) =>
		$localize`:@@sst.0511.remote.key-off-rest:sst.0511.remote.key-off-rest ${command}:command: ${channel}:channel: ${reset}:reset:`,
	"0512": (command: string, first: string) => $localize`:@@sst.0512:sst.0512 ${command}:command: ${first}:first:`,
	"0512.default": (command: string) => $localize`:@@sst.0512.default:sst.0512.default ${command}:command:`,
	"0512.toggle": (command: string) => $localize`:@@sst.0512.toggle:sst.0512.toggle ${command}:command:`,
	"0512.key-on": (command: string, channel: number, first: string) =>
		$localize`:@@sst.0512.key-on:sst.0512.key-on ${command}:command: ${channel}:channel: ${first}:first:`,
	"0512.order": (command: string, channel: number, first: string, repeat: string) =>
		$localize`:@@sst.0512.order:sst.0512.order ${command}:command: ${channel}:channel: ${first}:first: ${repeat}:repeat:`,
	"0512.velocity": (command: string, channel: number, first: string) =>
		$localize`:@@sst.0512.velocity:sst.0512.velocity ${command}:command: ${channel}:channel: ${first}:first:`,
	"0512.velocity.order": (command: string, channel: number, first: string, repeat: string) =>
		$localize`:@@sst.0512.velocity.order:sst.0512.velocity.order ${command}:command: ${channel}:channel: ${first}:first: ${repeat}:repeat:`,
	"0512.velocity.kept": (command: string, channel: number, first: string, q: string) =>
		$localize`:@@sst.0512.velocity.kept:sst.0512.velocity.kept ${command}:command: ${channel}:channel: ${first}:first: ${q}:q:`,
	"0513.high": (highest: string, instrument: string, heard: string) =>
		$localize`:@@sst.0513.high:sst.0513.high ${highest}:highest: ${instrument}:instrument: ${heard}:heard:`,
	"0513.low": (limit: string, heard: string) => $localize`:@@sst.0513.low:sst.0513.low ${limit}:limit: ${heard}:heard:`,
	"0513.silent-high": (limit: string) => $localize`:@@sst.0513.silent-high:sst.0513.silent-high ${limit}:limit:`,
	"0513.silent-low": (limit: string) => $localize`:@@sst.0513.silent-low:sst.0513.silent-low ${limit}:limit:`,
	"0513.no-true-pitch": (instrument: string, heard: string) =>
		$localize`:@@sst.0513.no-true-pitch:sst.0513.no-true-pitch ${instrument}:instrument: ${heard}:heard:`,
	"0514.wraps": (highest: string, instrument: string) =>
		$localize`:@@sst.0514.wraps:sst.0514.wraps ${highest}:highest: ${instrument}:instrument:`,
	"0514.silent-high": (limit: string) => $localize`:@@sst.0514.silent-high:sst.0514.silent-high ${limit}:limit:`,
	"0514.silent-low": (limit: string) => $localize`:@@sst.0514.silent-low:sst.0514.silent-low ${limit}:limit:`,
	"0515.high": (reached: string, highest: string, instrument: string, heard: string) =>
		$localize`:@@sst.0515.high:sst.0515.high ${reached}:reached: ${highest}:highest: ${instrument}:instrument: ${heard}:heard:`,
	"0515.low": (limit: string, heard: string) => $localize`:@@sst.0515.low:sst.0515.low ${limit}:limit: ${heard}:heard:`,
	"0515.silent-high": (limit: string) => $localize`:@@sst.0515.silent-high:sst.0515.silent-high ${limit}:limit:`,
	"0515.silent-low": (limit: string) => $localize`:@@sst.0515.silent-low:sst.0515.silent-low ${limit}:limit:`,
	"0515.no-true-pitch": (instrument: string) =>
		$localize`:@@sst.0515.no-true-pitch:sst.0515.no-true-pitch ${instrument}:instrument:`,
	"0516": (wait: number) => $localize`:@@sst.0516:sst.0516 ${wait}:wait:`,
	"0517": (count: number) => $localize`:@@sst.0517:sst.0517 ${count}:count:`,
	"0518.short": (count: string, written: number) =>
		$localize`:@@sst.0518.short:sst.0518.short ${count}:count: ${written}:written:`,
	"0518.none": (count: string) => $localize`:@@sst.0518.none:sst.0518.none ${count}:count:`,
	"0518.long": (count: string, written: number) =>
		$localize`:@@sst.0518.long:sst.0518.long ${count}:count: ${written}:written:`,
	"0518.ambiguous": (count: string, written: number, command: string) =>
		$localize`:@@sst.0518.ambiguous:sst.0518.ambiguous ${count}:count: ${written}:written: ${command}:command:`,
	"0519": () => $localize`:@@sst.0519:sst.0519`,
	"0520.silent": (window: number) => $localize`:@@sst.0520.silent:sst.0520.silent ${window}:window:`,
	"0520.cut": (window: number, span: number) => $localize`:@@sst.0520.cut:sst.0520.cut ${window}:window: ${span}:span:`,
	// main.asm:361-380: a rest keys nothing on, so the slide moves the pitch of a voice already keyed off.
	"0520.rest": () => $localize`:@@sst.0520.rest:sst.0520.rest`,
	// main.asm:453-458 resets the phase at each key-on, and a rate of 0 never moves it off 0.
	"0521.vibrato": () => $localize`:@@sst.0521.vibrato:sst.0521.vibrato`,
	"0521.tremolo": () => $localize`:@@sst.0521.tremolo:sst.0521.tremolo`,
	// main.asm:2461, :2472, :2490, :2785, :2817: each fade counter is tested for 0 before it is stepped.
	"0522": () => $localize`:@@sst.0522:sst.0522`,
	// Commands.asm:556-570 and :667-679: no bounds check, and a `$0000` slot in each table.
	"0523.empty": (command: string, sub: string) =>
		$localize`:@@sst.0523.empty:sst.0523.empty ${command}:command: ${sub}:sub:`,
	"0523.past": (command: string, sub: string, last: string) =>
		$localize`:@@sst.0523.past:sst.0523.past ${command}:command: ${sub}:sub: ${last}:last:`,
	// main.asm:3486: `PanValues` has 21 entries, and the pan indexes it unchecked.
	"0524.pan": (pan: string) => $localize`:@@sst.0524.pan:sst.0524.pan ${pan}:pan:`,
	"0524.fade": (pan: string) => $localize`:@@sst.0524.fade:sst.0524.fade ${pan}:pan:`,
	// Music.cpp:714 rejects only `> 2`, and `parsePan` shifts the argument into a byte.
	"0525.left": () => $localize`:@@sst.0525.left:sst.0525.left`,
	"0525.right": () => $localize`:@@sst.0525.right:sst.0525.right`,
	// main.asm:2606 keeps four bits; Music.cpp reserves the buffer by the byte as written.
	"0526": (written: string, masked: string, kib: number) =>
		$localize`:@@sst.0526:sst.0526 ${written}:written: ${masked}:masked: ${kib}:kib:`,
	"0527.noise": () => $localize`:@@sst.0527.noise:sst.0527.noise`,
	"0527.multiplier": (command: string) => $localize`:@@sst.0527.multiplier:sst.0527.multiplier ${command}:command:`,
	"0527.entry-noise": (instrument: number) =>
		$localize`:@@sst.0527.entry-noise:sst.0527.entry-noise ${instrument}:instrument:`,
	"0527.entry-tuning": (instrument: number) =>
		$localize`:@@sst.0527.entry-tuning:sst.0527.entry-tuning ${instrument}:instrument:`,
	// Commands.asm:510-521: `$F1` loads all eight coefficients from `EchoFilter0`, over a `$F5`'s.
	"0528.never": (line: number, filter: number) =>
		$localize`:@@sst.0528.never:sst.0528.never ${line}:line: ${filter}:filter:`,
	"0528.until": (line: number, filter: number) =>
		$localize`:@@sst.0528.until:sst.0528.until ${line}:line: ${filter}:filter:`,
	// SPC_DSP.cpp:668-678: taps 0-6 are summed into 16 bits that wrap, and tap 7's product wraps at $80.
	"0529.sum": (sum: number) => $localize`:@@sst.0529.sum:sst.0529.sum ${sum}:sum:`,
	"0529.negative": () => $localize`:@@sst.0529.negative:sst.0529.negative`,
	"0529.last": () => $localize`:@@sst.0529.last:sst.0529.last`,
	// Commands.asm:1260-1269 stores any other type in the normal slot, and nothing tests for it.
	"0530.type": (type: number) => $localize`:@@sst.0530.type:sst.0530.type ${type}:type:`,
	"0530.empty": (label: number) => $localize`:@@sst.0530.empty:sst.0530.empty ${label}:label:`,
	// Commands.asm:102-122: `$DA` indexes the driver's table below 30 and the song's from 30, unchecked.
	"0531.past-table": (byte: string) => $localize`:@@sst.0531.past-table:sst.0531.past-table ${byte}:byte:`,
	"0531.undefined": (byte: string, instrument: number, highest: number) =>
		$localize`:@@sst.0531.undefined:sst.0531.undefined ${byte}:byte: ${instrument}:instrument: ${highest}:highest:`,
	"0531.undefined-none": (byte: string, instrument: number) =>
		$localize`:@@sst.0531.undefined-none:sst.0531.undefined-none ${byte}:byte: ${instrument}:instrument:`,
	// parser.ts:1937 emits a `$DA` only for @0-@18, `@@n` and @30 up; :1978 records the instrument anyway.
	"0532": (instrument: number) => $localize`:@@sst.0532:sst.0532 ${instrument}:instrument:`,
	// main.asm:2719-2764: a slide's target is seven bits of `$02b1`, which `SetPitch` places as it does a note.
	"0533.wraps": (command: string, pitch: string, instrument: string, heard: string) =>
		$localize`:@@sst.0533.wraps:sst.0533.wraps ${command}:command: ${pitch}:pitch: ${instrument}:instrument: ${heard}:heard:`,
	"0533.silent": (command: string, pitch: string) =>
		$localize`:@@sst.0533.silent:sst.0533.silent ${command}:command: ${pitch}:pitch:`,
	// main.asm:465-481: the key-on arms the envelope, which starts `semitones` from the note and slides into it.
	"0534.start": (gate: number, start: string) =>
		$localize`:@@sst.0534.start:sst.0534.start ${gate}:gate: ${start}:start:`,
	"0534.short": (gate: number, end: number) => $localize`:@@sst.0534.short:sst.0534.short ${gate}:gate: ${end}:end:`,
	// main.asm:2830-2910, 3463-3474: velocity × volume × master volume, squared, then scaled by the pan table.
	"0535": () => $localize`:@@sst.0535:sst.0535`,

	"0536.depth": () => $localize`:@@sst.0536.depth:sst.0536.depth`,
	"0536.lands": (depth: string) => $localize`:@@sst.0536.lands:sst.0536.lands ${depth}:depth:`,
};
