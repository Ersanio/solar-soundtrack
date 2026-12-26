// Builds the sound chip, packages/spc/assets/player/chip.wasm, from the C files in packages/spc/src/chip/native.
//
//   node scripts/build-chip.mjs [path of clang]      or: set CHIP_CLANG
//
// The result is checked in, so nothing else runs this.
//
// It takes clang with the target wasm32 and wasm-ld, version 15 or later: both are in every LLVM package and in
// Emscripten (upstream/bin). Emscripten itself and its libraries aren't used: the program needs no other code.
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { readFileSync, statSync } from 'node:fs';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

const clang = process.argv[2] ?? process.env.CHIP_CLANG ?? 'clang';
const native = fileURLToPath(new URL('../packages/spc/src/chip/native/', import.meta.url));
const out = fileURLToPath(new URL('../packages/spc/assets/player/chip.wasm', import.meta.url));
const args = [
  '--target=wasm32',
  '-std=c11',
  '-O3',
  '-ffreestanding',
  '-nostdlib',
  '-mbulk-memory', // memory.copy and memory.fill, so that no library is needed for them
  '-Wall',
  '-Wextra',
  '-Wno-parentheses',
  '-Wno-unused-value',
  '-Wl,--no-entry',
  '-Wl,--strip-all',
  '-Wl,-z,stack-size=16384',
  '-o',
  out,
  'api.c',
];
const r = spawnSync(clang, args, { cwd: native, stdio: 'inherit' });
if (r.error) {
  console.error(`${clang}: ${r.error.message}`);
}

if (r.status !== 0) {
  process.exit(1);
}

/* global WebAssembly */
const module = new WebAssembly.Module(readFileSync(out));
const imports = WebAssembly.Module.imports(module);
if (imports.length) {
  console.error('the program must not need anything from outside:', imports);
  process.exit(1);
}

console.log(
  `chip.wasm: ${statSync(out).size} bytes, ${WebAssembly.Module.exports(module).length} exports`,
);
