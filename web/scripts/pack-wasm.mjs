// Gzips the release module into src/generated/, where the page imports it.
// CloudFront compresses only files up to 10 MB and the module is larger, so the
// build ships it compressed and the worker decompresses it (see core.ts).
// Also refuses a module that still carries this machine's home directory in its
// panic paths: the wasm script remaps it, and this proves the remap held.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { gzipSync, constants } from "node:zlib";

const full = process.argv.includes("--full");
const source = new URL(
  full
    ? "../../target/full/wasm32-wasip1-threads/release/emulator_wasm.wasm"
    : "../../target/wasm32-wasip1/release/emulator_wasm.wasm",
  import.meta.url,
);
const outDir = new URL("../src/generated/", import.meta.url);
const name = full ? "emulator_wasm_full.wasm.gz" : "emulator_wasm.wasm.gz";
const out = new URL(name, outDir);

const wasm = await readFile(source);
const home = Buffer.from(homedir());
if (wasm.includes(home)) {
  console.error(`refusing: the module contains the build machine's home path (${homedir()})`);
  process.exit(1);
}

const gz = gzipSync(wasm, { level: constants.Z_BEST_COMPRESSION });
await mkdir(outDir, { recursive: true });
await writeFile(out, gz);
const mb = (n) => (n / 1024 / 1024).toFixed(1);
console.log(`packed ${mb(wasm.length)} MB -> ${mb(gz.length)} MB gzip at src/generated/${name}`);
