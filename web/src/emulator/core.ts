// The module itself: instantiate it under a WASI shim and serve wire requests
// synchronously. The page never calls this directly; it runs inside the worker
// (worker.ts), so a request the emulator waits on cannot freeze the page.
import { ConsoleStdout, File, OpenFile, WASI } from "@bjorn3/browser_wasi_shim";
import { controlBuffer, importedMemory, spawnThread, startPool, wasiImports, type WorkerLike } from "./threads.ts";
import type { TimedResponse, WireRequest, WireResponse } from "./wire.ts";

/** The exports the Rust side defines (see emulator-wasm/src/lib.rs). */
interface EmulatorExports {
  memory: WebAssembly.Memory;
  _initialize?: () => unknown;
  input_buffer(len: number): number;
  handle(): number;
  output_ptr(): number;
  reset(): void;
}

export interface EmulatorCore {
  dispatch(request: WireRequest): TimedResponse;
  reset(): void;
}

const GZIP_MAGIC = [0x1f, 0x8b];
const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  return magic.every((b, i) => bytes[i] === b);
}

/**
 * The module bytes from a fetched response. The build ships it gzipped, which
 * cuts the download from about 12 MB to about 3.5 MB. A host that already set
 * `Content-Encoding: gzip` hands over decompressed bytes, so the magic number
 * decides, not the file name.
 */
export async function readModuleBytes(
  response: Response,
): Promise<{ bytes: ArrayBuffer; downloaded: number }> {
  if (!response.ok) {
    throw new Error(`could not download the emulator module (HTTP ${response.status})`);
  }
  const raw = new Uint8Array(await response.arrayBuffer());
  const downloaded = raw.byteLength;
  if (startsWith(raw, WASM_MAGIC)) return { bytes: raw.buffer, downloaded };
  if (!startsWith(raw, GZIP_MAGIC)) {
    throw new Error("the emulator module is neither WebAssembly nor gzip");
  }
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  if (!startsWith(bytes, WASM_MAGIC)) {
    throw new Error("the decompressed emulator module is not WebAssembly");
  }
  return { bytes: bytes.buffer, downloaded };
}

/** How the full build starts its thread pool. The default is the page's own Web Worker
 * (thread-worker.ts); the Node scripts pass a `worker_threads` one. */
export interface CoreOptions {
  createWorker?: () => WorkerLike;
  /** How many threads can run at once. */
  threads?: number;
}

function browserWorker(): WorkerLike {
  return new Worker(new URL("./thread-worker.ts", import.meta.url), { type: "module" });
}

export async function instantiateCore(
  bytes: ArrayBuffer,
  options: CoreOptions = {},
): Promise<EmulatorCore> {
  const shared = importedMemory(new Uint8Array(bytes));
  let exp: EmulatorExports;
  let memory: WebAssembly.Memory;
  if (shared) {
    // The full build: one shared memory, and a pool of workers for the threads it starts.
    // Node defines no `crossOriginIsolated`; a page that is not isolated has it `false`.
    if (typeof SharedArrayBuffer === "undefined" || globalThis.crossOriginIsolated === false) {
      throw new Error("this emulator build needs SharedArrayBuffer: serve the page cross-origin isolated (COOP and COEP headers)");
    }
    memory = new WebAssembly.Memory(shared);
    const module = await WebAssembly.compile(bytes);
    // The main instance first: the first instance to start initializes the shared memory,
    // including the main thread's thread-local storage. The pool after it.
    const buffer = controlBuffer(options.threads ?? 16);
    const control = new Int32Array(buffer);
    const instance = await WebAssembly.instantiate(module, {
      env: { memory },
      wasi: { "thread-spawn": (arg: number) => spawnThread(control, arg) },
      wasi_snapshot_preview1: wasiImports(memory),
    });
    exp = instance.exports as unknown as EmulatorExports;
    await startPool(module, memory, options.createWorker ?? browserWorker, buffer);
  } else {
    const fds = [
      new OpenFile(new File([])),
      ConsoleStdout.lineBuffered((line) => console.log(`[emulator] ${line}`)),
      ConsoleStdout.lineBuffered((line) => console.warn(`[emulator] ${line}`)),
    ];
    const wasi = new WASI([], [], fds, { debug: false });
    const { instance } = await WebAssembly.instantiate(bytes, {
      wasi_snapshot_preview1: wasi.wasiImport,
    });
    exp = instance.exports as unknown as EmulatorExports;
    wasi.inst = instance as unknown as typeof wasi.inst;
    memory = exp.memory;
  }
  exp._initialize?.();

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return {
    dispatch(request) {
      const wire = encoder.encode(JSON.stringify(request));
      const t0 = performance.now();
      const ptr = exp.input_buffer(wire.length);
      new Uint8Array(memory.buffer, ptr, wire.length).set(wire);
      const len = exp.handle();
      // `slice` copies: TextDecoder refuses a view of shared memory.
      const out = new Uint8Array(memory.buffer, exp.output_ptr(), len).slice();
      const response = JSON.parse(decoder.decode(out)) as WireResponse;
      return { response, ms: performance.now() - t0 };
    },
    reset() {
      exp.reset();
    },
  };
}
