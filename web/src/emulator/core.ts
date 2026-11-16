// The module itself: instantiate it under a WASI shim and serve wire requests
// synchronously. The page never calls this directly; it runs inside the worker
// (worker.ts), so a request the emulator waits on cannot freeze the page.
import { ConsoleStdout, File, OpenFile, WASI } from "@bjorn3/browser_wasi_shim";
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

export async function instantiateCore(bytes: ArrayBuffer): Promise<EmulatorCore> {
  const fds = [
    new OpenFile(new File([])),
    ConsoleStdout.lineBuffered((line) => console.log(`[emulator] ${line}`)),
    ConsoleStdout.lineBuffered((line) => console.warn(`[emulator] ${line}`)),
  ];
  const wasi = new WASI([], [], fds, { debug: false });
  const { instance } = await WebAssembly.instantiate(bytes, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });
  const exp = instance.exports as unknown as EmulatorExports;
  wasi.initialize({ exports: exp });

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return {
    dispatch(request) {
      const wire = encoder.encode(JSON.stringify(request));
      const t0 = performance.now();
      const ptr = exp.input_buffer(wire.length);
      new Uint8Array(exp.memory.buffer, ptr, wire.length).set(wire);
      const len = exp.handle();
      const response = JSON.parse(
        decoder.decode(new Uint8Array(exp.memory.buffer, exp.output_ptr(), len)),
      ) as WireResponse;
      return { response, ms: performance.now() - t0 };
    },
    reset() {
      exp.reset();
    },
  };
}
