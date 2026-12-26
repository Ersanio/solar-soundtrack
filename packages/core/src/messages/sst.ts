/**
 * The message of every `SST` diagnostic: findings this tool makes that AddmusicK does not.
 *
 * Keyed by code, then by variant where one code says several things. Each entry is a function so
 * nothing builds a message at import. The words are under the same ID in
 * web/src/locale/messages.en.json.
 */
export const SST = {
	"0301": (address: string) => $localize`:@@sst.0301:sst.0301 ${address}:address:`,
	"0500.one": (channel: string, shortest: number, ticks: number) =>
		$localize`:@@sst.0500.one:sst.0500.one ${channel}:channel: ${shortest}:shortest: ${ticks}:ticks:`,
	"0500.other": (channels: string, shortest: number, ticks: number) =>
		$localize`:@@sst.0500.other:sst.0500.other ${channels}:channels: ${shortest}:shortest: ${ticks}:ticks:`,
	"0501": (percent: number) => $localize`:@@sst.0501:sst.0501 ${percent}:percent:`,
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
	"0590": () => $localize`:@@sst.0590:sst.0590`,
	"0591": (bank: string) => $localize`:@@sst.0591:sst.0591 ${bank}:bank:`,
	"0600": () => $localize`:@@sst.0600:sst.0600`,
	// Commands.asm:556-570 and :667-679: no bounds check, and a `$0000` slot in each table.
	"0601.empty": (command: string, sub: string) =>
		$localize`:@@sst.0601.empty:sst.0601.empty ${command}:command: ${sub}:sub:`,
	"0601.past": (command: string, sub: string, last: string) =>
		$localize`:@@sst.0601.past:sst.0601.past ${command}:command: ${sub}:sub: ${last}:last:`,
	// Commands.asm:684-700: `asl` drops the preset's high bit, the user branch is commented out, and
	// :1018-1066 holds eight presets with nothing past them.
	"0601.preset-past": (preset: string) => $localize`:@@sst.0601.preset-past:sst.0601.preset-past ${preset}:preset:`,
	"0601.preset-user": (preset: string, runs: string) =>
		$localize`:@@sst.0601.preset-user:sst.0601.preset-user ${preset}:preset: ${runs}:runs:`,
	"0602.nothing": () => $localize`:@@sst.0602.nothing:sst.0602.nothing`,
	"0602.blocked": (command: string) => $localize`:@@sst.0602.blocked:sst.0602.blocked ${command}:command:`,
	"0602.note-pieces": (ticks: number) => $localize`:@@sst.0602.note-pieces:sst.0602.note-pieces ${ticks}:ticks:`,
	"0602.tie-pieces": (ticks: number) => $localize`:@@sst.0602.tie-pieces:sst.0602.tie-pieces ${ticks}:ticks:`,
	"0602.note-one-tick": () => $localize`:@@sst.0602.note-one-tick:sst.0602.note-one-tick`,
	"0602.tie-one-tick": () => $localize`:@@sst.0602.tie-one-tick:sst.0602.tie-one-tick`,
	"0602.crowded": () => $localize`:@@sst.0602.crowded:sst.0602.crowded`,
	"0603.depth": () => $localize`:@@sst.0603.depth:sst.0603.depth`,
	"0603.lands": (depth: string) => $localize`:@@sst.0603.lands:sst.0603.lands ${depth}:depth:`,
	// main.asm:3034: the read-ahead steps `$E5` by the table's 3 bytes and reads its depth as the next event.
	"0604.breaks-tie": (depth: string) => $localize`:@@sst.0604.breaks-tie:sst.0604.breaks-tie ${depth}:depth:`,
	"0604.holds": (depth: string) => $localize`:@@sst.0604.holds:sst.0604.holds ${depth}:depth:`,
	// Commands.asm:320, :330: the dispatcher's `asl` leaves the carry set, so `adc` stores the tempo plus
	// one, and main.asm:220-236 never carries a tick at a tempo of 0.
	"0605.tempo": () => $localize`:@@sst.0605.tempo:sst.0605.tempo`,
	"0605.fade": () => $localize`:@@sst.0605.fade:sst.0605.fade`,
	// main.asm:453-458 resets the phase at each key-on, and a rate of 0 never moves it off 0.
	"0610.vibrato": () => $localize`:@@sst.0610.vibrato:sst.0610.vibrato`,
	"0610.tremolo": () => $localize`:@@sst.0610.tremolo:sst.0610.tremolo`,
	// main.asm:2461, :2472, :2490, :2785, :2817: each fade counter is tested for 0 before it is stepped.
	"0611": () => $localize`:@@sst.0611:sst.0611`,
	"0612.noise": () => $localize`:@@sst.0612.noise:sst.0612.noise`,
	"0612.multiplier": (command: string) => $localize`:@@sst.0612.multiplier:sst.0612.multiplier ${command}:command:`,
	"0612.entry-noise": (instrument: number) =>
		$localize`:@@sst.0612.entry-noise:sst.0612.entry-noise ${instrument}:instrument:`,
	"0612.entry-tuning": (instrument: number) =>
		$localize`:@@sst.0612.entry-tuning:sst.0612.entry-tuning ${instrument}:instrument:`,
	// main.asm:3486: `PanValues` has 21 entries, and the pan indexes it unchecked.
	"0613.pan": (pan: string) => $localize`:@@sst.0613.pan:sst.0613.pan ${pan}:pan:`,
	"0613.fade": (pan: string) => $localize`:@@sst.0613.fade:sst.0613.fade ${pan}:pan:`,
	// Commands.asm:102-122: `$DA` indexes the driver's table below 30 and the song's from 30, unchecked.
	"0614.past-table": (byte: string) => $localize`:@@sst.0614.past-table:sst.0614.past-table ${byte}:byte:`,
	"0614.undefined": (byte: string, instrument: number, highest: number) =>
		$localize`:@@sst.0614.undefined:sst.0614.undefined ${byte}:byte: ${instrument}:instrument: ${highest}:highest:`,
	"0614.undefined-none": (byte: string, instrument: number) =>
		$localize`:@@sst.0614.undefined-none:sst.0614.undefined-none ${byte}:byte: ${instrument}:instrument:`,
	// Commands.asm:31-37: a byte of `$80` up indexes `PercussionTable` at the byte less `$CF`, nine entries.
	"0614.past-drums": (byte: string) => $localize`:@@sst.0614.past-drums:sst.0614.past-drums ${byte}:byte:`,
	"0620.silent": (window: number) => $localize`:@@sst.0620.silent:sst.0620.silent ${window}:window:`,
	"0620.cut": (window: number, span: number) => $localize`:@@sst.0620.cut:sst.0620.cut ${window}:window: ${span}:span:`,
	// main.asm:361-380: a rest keys nothing on, so the slide moves the pitch of a voice already keyed off.
	"0620.rest": () => $localize`:@@sst.0620.rest:sst.0620.rest`,
	"0621": (count: number) => $localize`:@@sst.0621:sst.0621 ${count}:count:`,
	"0622": () => $localize`:@@sst.0622:sst.0622`,
	"0630": (feedback: string) => $localize`:@@sst.0630:sst.0630 ${feedback}:feedback:`,
	"0631": (feedback: string, filter: number) => $localize`:@@sst.0631:sst.0631 ${feedback}:feedback: ${filter}:filter:`,
	"0631.filter-zero": (feedback: string) =>
		$localize`:@@sst.0631.filter-zero:sst.0631.filter-zero ${feedback}:feedback:`,
	// Anomie's S-DSP document, "FFCx": taps 0-6 are summed into 16 bits that wrap, and tap 7's product wraps at $80.
	"0632.sum": (sum: number) => $localize`:@@sst.0632.sum:sst.0632.sum ${sum}:sum:`,
	"0632.negative": () => $localize`:@@sst.0632.negative:sst.0632.negative`,
	"0632.last": () => $localize`:@@sst.0632.last:sst.0632.last`,
	// Commands.asm:510-521: `$F1` loads all eight coefficients from `EchoFilter0`, over a `$F5`'s.
	"0633.never": (line: number, filter: number) =>
		$localize`:@@sst.0633.never:sst.0633.never ${line}:line: ${filter}:filter:`,
	"0633.until": (line: number, filter: number) =>
		$localize`:@@sst.0633.until:sst.0633.until ${line}:line: ${filter}:filter:`,
	// main.asm:2606 keeps four bits; Music.cpp reserves the buffer by the byte as written.
	"0634": (written: string, masked: string, kib: number) =>
		$localize`:@@sst.0634:sst.0634 ${written}:written: ${masked}:masked: ${kib}:kib:`,
	// Commands.asm:1260-1269 stores any other type in the normal slot, and nothing tests for it.
	"0640.type": (type: number) => $localize`:@@sst.0640.type:sst.0640.type ${type}:type:`,
	"0640.empty": (label: number) => $localize`:@@sst.0640.empty:sst.0640.empty ${label}:label:`,
	"0700": () => $localize`:@@sst.0700:sst.0700`,
	// Music.cpp:714 rejects only `> 2`, and `parsePan` shifts the argument into a byte.
	"0701.left": () => $localize`:@@sst.0701.left:sst.0701.left`,
	"0701.right": () => $localize`:@@sst.0701.right:sst.0701.right`,
	// Music.cpp:1272-1288 writes the count less one through a byte, with no bound and the test for 0
	// commented out; Commands.asm:376-381 reloads a counter of `$FF` on every pass.
	"0702.endless": () => $localize`:@@sst.0702.endless:sst.0702.endless`,
	"0702.restarts": (count: number) => $localize`:@@sst.0702.restarts:sst.0702.restarts ${count}:count:`,
	"0702.wraps": (count: number, plays: number) =>
		$localize`:@@sst.0702.wraps:sst.0702.wraps ${count}:count: ${plays}:plays:`,
	// Music.cpp:3664 returns before dividing anything below `#amk 4`; :3686 multiplies whatever the version.
	"0703": (directive: string) => $localize`:@@sst.0703:sst.0703 ${directive}:directive:`,
	// parser.ts:1994 emits a `$DA` only for @0-@18, `@@n` and @30 up; :1978 records the instrument anyway.
	"0704": (instrument: number) => $localize`:@@sst.0704:sst.0704 ${instrument}:instrument:`,
	// Music.cpp:1239 copies the channel's instrument into a loop, and :1301 does not copy it back out.
	"0710.lost": (instrument: number) => $localize`:@@sst.0710.lost:sst.0710.lost ${instrument}:instrument:`,
	"0710.revived": (instrument: number) => $localize`:@@sst.0710.revived:sst.0710.revived ${instrument}:instrument:`,
	// Music.cpp:1316-1341: `*` calls `prevLoop` without testing that a loop was ever written.
	"0711": () => $localize`:@@sst.0711:sst.0711`,
	"0712": (label: number) => $localize`:@@sst.0712:sst.0712 ${label}:label:`,
	"0712.zero": () => $localize`:@@sst.0712.zero:sst.0712.zero`,
	// Music.cpp:1140 numbers a remote body by its label and :1156 a label loop by its label plus one, in
	// the one `loopPointers` array that :1119-1120 reads a call from.
	"0713": (remote: number, loop: number) => $localize`:@@sst.0713:sst.0713 ${remote}:remote: ${loop}:loop:`,
	// Music.cpp:431 tests an unfinished hex command only before the next character, and nothing is
	// read after the last one before :3053-3059 appends each channel's `$00`.
	"0714": (command: string) => $localize`:@@sst.0714:sst.0714 ${command}:command:`,
	// Music.cpp:888-890 counts the sample an `@` selects and nothing counts a raw `$DA`'s (#am4's :1982
	// misses it), so :3083-3085 swaps it for the empty `EMPTY.brr` unless it was marked important.
	"0720.at": (byte: string, instrument: number) =>
		$localize`:@@sst.0720.at:sst.0720.at ${byte}:byte: ${instrument}:instrument:`,
	"0720.marked": (byte: string, instrument: number) =>
		$localize`:@@sst.0720.marked:sst.0720.marked ${byte}:byte: ${instrument}:instrument:`,
	"0730.short": (count: string, written: number) =>
		$localize`:@@sst.0730.short:sst.0730.short ${count}:count: ${written}:written:`,
	"0730.none": (count: string) => $localize`:@@sst.0730.none:sst.0730.none ${count}:count:`,
	"0730.long": (count: string, written: number) =>
		$localize`:@@sst.0730.long:sst.0730.long ${count}:count: ${written}:written:`,
	"0730.ambiguous": (count: string, written: number, command: string) =>
		$localize`:@@sst.0730.ambiguous:sst.0730.ambiguous ${count}:count: ${written}:written: ${command}:command:`,
	"0731": (name: string) => $localize`:@@sst.0731:sst.0731 ${name}:name:`,
	// Music.cpp:1981-1982 reads `instrumentData` for every #am4 `$DA` while optimisation is on, and
	// before :2632 or :1448 has pushed anything the vector has no storage to read.
	"0732": (byte: string) => $localize`:@@sst.0732:sst.0732 ${byte}:byte:`,
	// Music.cpp:731's `error` returns (:25-27) before :747's `pos++`, and globals.cpp:122 quits only on
	// a fatal error, so AddmusicK dispatches the same `/` forever.
	"0733": () => $localize`:@@sst.0733:sst.0733`,
	"0800.high": (highest: string, instrument: string, heard: string) =>
		$localize`:@@sst.0800.high:sst.0800.high ${highest}:highest: ${instrument}:instrument: ${heard}:heard:`,
	"0800.low": (limit: string, heard: string) => $localize`:@@sst.0800.low:sst.0800.low ${limit}:limit: ${heard}:heard:`,
	"0800.silent-high": (limit: string) => $localize`:@@sst.0800.silent-high:sst.0800.silent-high ${limit}:limit:`,
	"0800.silent-low": (limit: string) => $localize`:@@sst.0800.silent-low:sst.0800.silent-low ${limit}:limit:`,
	"0800.no-true-pitch": (instrument: string, heard: string) =>
		$localize`:@@sst.0800.no-true-pitch:sst.0800.no-true-pitch ${instrument}:instrument: ${heard}:heard:`,
	"0801.wraps": (highest: string, instrument: string) =>
		$localize`:@@sst.0801.wraps:sst.0801.wraps ${highest}:highest: ${instrument}:instrument:`,
	"0801.silent-high": (limit: string) => $localize`:@@sst.0801.silent-high:sst.0801.silent-high ${limit}:limit:`,
	"0801.silent-low": (limit: string) => $localize`:@@sst.0801.silent-low:sst.0801.silent-low ${limit}:limit:`,
	"0802.high": (reached: string, highest: string, instrument: string, heard: string) =>
		$localize`:@@sst.0802.high:sst.0802.high ${reached}:reached: ${highest}:highest: ${instrument}:instrument: ${heard}:heard:`,
	"0802.low": (limit: string, heard: string) => $localize`:@@sst.0802.low:sst.0802.low ${limit}:limit: ${heard}:heard:`,
	"0802.silent-high": (limit: string) => $localize`:@@sst.0802.silent-high:sst.0802.silent-high ${limit}:limit:`,
	"0802.silent-low": (limit: string) => $localize`:@@sst.0802.silent-low:sst.0802.silent-low ${limit}:limit:`,
	"0802.no-true-pitch": (instrument: string) =>
		$localize`:@@sst.0802.no-true-pitch:sst.0802.no-true-pitch ${instrument}:instrument:`,
	// main.asm:2719-2764: a slide's target is seven bits of `$02b1`, which `SetPitch` places as it does a note.
	"0803.wraps": (command: string, pitch: string, instrument: string, heard: string) =>
		$localize`:@@sst.0803.wraps:sst.0803.wraps ${command}:command: ${pitch}:pitch: ${instrument}:instrument: ${heard}:heard:`,
	"0803.silent": (command: string, pitch: string) =>
		$localize`:@@sst.0803.silent:sst.0803.silent ${command}:command: ${pitch}:pitch:`,
	"0810": (wait: number) => $localize`:@@sst.0810:sst.0810 ${wait}:wait:`,
	// main.asm:465-481: the key-on arms the envelope, which starts `semitones` from the note and slides into it.
	"0811.start": (gate: number, start: string) =>
		$localize`:@@sst.0811.start:sst.0811.start ${gate}:gate: ${start}:start:`,
	"0811.short": (gate: number, end: number) => $localize`:@@sst.0811.short:sst.0811.short ${gate}:gate: ${end}:end:`,
	// main.asm:2830-2910, 3463-3474: velocity × volume × master volume, squared, then scaled by the pan table.
	"0812": () => $localize`:@@sst.0812:sst.0812`,
};
