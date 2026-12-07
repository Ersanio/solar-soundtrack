/** The remote code hazards: a call or a raw `$FC` of a type the driver has no event for, a call whose body holds nothing, and one that runs a label loop's body. */

import { VCMD } from "@amk/core/hardcoded-tables";
import { SST } from "@amk/core/messages/sst";
import type { Diagnostic, Span } from "@amk/core/types";
import { readLoops } from "./commands/loops";
import { type RemoteCall, bodyCommands, readRemote, remoteBody, remoteEvent, runsCode } from "./commands/remote";
import type { TokenIndex } from "./tokens";

/** The call's own text, on the line of its `(`. */
function callSpan(index: TokenIndex, call: RemoteCall): Span {
	const line = index.tokens.find((token) => token.start === call.from)?.line ?? 1;
	return { start: call.from, end: call.to, line };
}

/**
 * `SST0640` for every remote call and raw `$FC` in the song: a type no event answers to, and a call
 * of a type that runs code whose body holds nothing; `SST0713` for one whose slot holds a label
 * loop's body. A call with no body at all is `SST0712`'s.
 */
export function remoteHazards(source: string, index: TokenIndex): Diagnostic[] {
	const diagnostics: Diagnostic[] = [];
	const loops = readLoops(source, index);

	for (const construct of readRemote(source, index)) {
		if (construct.kind !== "call") {
			continue;
		}

		if (remoteEvent(construct.type) === undefined) {
			diagnostics.push({
				severity: "warning",
				code: "SST0640",
				message: SST["0640.type"](construct.type),
				span: callSpan(index, construct),
			});
			continue;
		}

		const body = remoteBody(loops, construct);
		// A label loop files its body one slot up (Music.cpp:1156), where a remote call reads it.
		if (runsCode(construct.type) && body !== null && !body.remote && body.label !== null) {
			diagnostics.push({
				severity: "severe",
				code: "SST0713",
				message: SST["0713"](construct.label, body.label),
				span: callSpan(index, construct),
			});
			continue;
		}

		if (runsCode(construct.type) && body !== null && bodyCommands(index, body).length === 0) {
			diagnostics.push({
				severity: "warning",
				code: "SST0640",
				message: SST["0640.empty"](construct.label),
				span: callSpan(index, construct),
			});
		}
	}

	// `#amk 1`'s `$FC` is remote gain, with no type.
	for (const command of index.commands) {
		const type = command.args[2]?.value;
		if (
			command.vcmd === VCMD.RemoteCode &&
			command.complete &&
			command.target.amkVersion !== 1 &&
			type !== undefined &&
			remoteEvent(type) === undefined
		) {
			diagnostics.push({
				severity: "warning",
				code: "SST0640",
				message: SST["0640.type"](type),
				span: { ...command.span },
			});
		}
	}

	return diagnostics;
}
