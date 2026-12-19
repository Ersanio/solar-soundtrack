/** Reading a sound bank, a DLS or an SF2, for a MIDI import to play its parts on. */

import { isDls, readDls } from "./bank/dls";
import { BankError, type SoundBank } from "./bank/model";
import { isSf2, readSf2 } from "./bank/sf2";

export {
	BankError,
	type BankErrorCode,
	type BankInstrument,
	type BankRegion,
	type BankSample,
	type SoundBank,
	findInstrument,
	kitRegion,
} from "./bank/model";

export { heardSample, shareRoom } from "./bank/fit";

/** Reads `bytes` by their signature. Throws {@link BankError} for a bank this cannot play. */
export function readSoundBank(bytes: Uint8Array): SoundBank {
	if (isDls(bytes)) {
		return readDls(bytes);
	}

	if (isSf2(bytes)) {
		return readSf2(bytes);
	}

	throw new BankError("not-bank");
}
