// Load an emulator module in Node the way the page's worker does, for the check scripts.
// The full build's threads run in `worker_threads` workers (node-thread-worker.mjs).
import { readFile } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import { crc32, deflateRawSync } from "node:zlib";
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

/** A one-file .zip archive (deflate), enough for a deployment package. */
export function zipOne(name, text) {
  const data = Buffer.from(text);
  const packed = deflateRawSync(data);
  const nameBytes = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  const localSize = local.length + nameBytes.length + packed.length;
  const centralSize = central.length + nameBytes.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(localSize, 16);
  return Buffer.concat([local, nameBytes, packed, central, nameBytes, end]);
}
