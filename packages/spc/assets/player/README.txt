The emulated sound chip of the SNES: SPC700, timers, ports, RAM and S-DSP.

  chip.wasm   built from packages/spc/src/chip/native
  LICENSE     not decided yet; see there

Version 1.2. It was written from descriptions of the hardware (Anomie's S-DSP
document, fullsnes), and plays what bsnes' SPC core plays, sample for sample.
It imports nothing.

packages/spc/src/chip/ holds the C source and the TypeScript that moves data in
and out of it, and packages/spc/src/wasm-host.ts is what the rest of Solar
calls. A change to the chip is made in the C source, and chip.wasm built from it
in the same change. Nobody who makes one reads the source of another emulator.

To build it: node scripts/build-chip.mjs <path of clang>, version 15 or later
with the wasm32 target and wasm-ld, as every LLVM package has them.

spc-worklet.js is generated here by `npm run build:worklet` (which `npm start`
and `npm run build` run for you) and is not checked in.
