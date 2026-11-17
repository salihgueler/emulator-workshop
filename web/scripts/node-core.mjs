// Load an emulator module in Node the way the page's worker does, for the check scripts.
// The full build's threads run in `worker_threads` workers (node-thread-worker.mjs).
import { readFile } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import { instantiateCore, readModuleBytes } from "../src/emulator/core.ts";

const threadWorker = new URL("./node-thread-worker.mjs", import.meta.url);

/** The module at `path` (default: the one the page imports), instantiated. */
export async function loadCore(path = new URL("../src/generated/emulator_wasm.wasm.gz", import.meta.url)) {
  const gz = await readFile(path);
  const started = performance.now();
  const { bytes } = await readModuleBytes(new Response(gz));
  const workers = [];
  const core = await instantiateCore(bytes, {
    createWorker: () => {
      const worker = new Worker(threadWorker);
      worker.unref();
      workers.push(worker);
      return worker;
    },
  });
  return {
    core,
    gzBytes: gz.length,
    rawBytes: bytes.byteLength,
    ms: performance.now() - started,
    threads: workers.length,
  };
}
