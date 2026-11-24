// Threads for the full build (wasm32-wasip1-threads): every thread the emulator starts runs
// in a worker of its own, on the same shared memory.
//
// The workers are started ahead of time and wait in a pool, because a worker cannot finish
// starting while the thread that created it is blocked, and the emulator's own thread blocks
// on the threads it starts (a Lambda run, a KMS key pair). A thread is handed to an idle
// worker through shared memory alone (`spawnThread`), so any thread can start one, without
// a message or the event loop.
import { ConsoleStdout, File, OpenFile, WASI } from "@bjorn3/browser_wasi_shim";

/** What starting a pool worker needs. Anything with `postMessage` works: a Web Worker, or a
 * Node `worker_threads` Worker. */
export interface WorkerLike {
  postMessage(message: ThreadInit): void;
}

/** The one message a pool worker gets. */
export interface ThreadInit {
  module: WebAssembly.Module;
  memory: WebAssembly.Memory;
  control: SharedArrayBuffer;
  slot: number;
}

/** A worker slot's state, in `control`. */
const STARTING = 0;
const IDLE = 1;
const CLAIMED = 2;
const RUNNING = 3;

/** Int32 words: [0] the last thread id handed out, [1] the slot count, then 3 per slot:
 * state, thread id, start argument. */
const HEADER = 2;
const PER_SLOT = 3;

export function controlBuffer(slots: number): SharedArrayBuffer {
  const buffer = new SharedArrayBuffer((HEADER + slots * PER_SLOT) * 4);
  new Int32Array(buffer)[1] = slots;
  return buffer;
}

/** `wasi.thread-spawn`: hand `arg` to an idle worker and answer the new thread's id, or a
 * negative errno (EAGAIN) when every worker is busy. */
export function spawnThread(control: Int32Array, arg: number): number {
  const slots = control[1];
  for (let slot = 0; slot < slots; slot++) {
    const base = HEADER + slot * PER_SLOT;
    if (Atomics.compareExchange(control, base, IDLE, CLAIMED) === IDLE) {
      const tid = Atomics.add(control, 0, 1) + 1;
      Atomics.store(control, base + 1, tid);
      Atomics.store(control, base + 2, arg);
      Atomics.store(control, base, RUNNING);
      Atomics.notify(control, base);
      return tid;
    }
  }
  return -6; // EAGAIN
}

/** The WASI preview 1 imports for one thread, on `memory`. The shim reads its memory from
 * `inst.exports.memory`, and on shared memory it fills `random_get` with `Math.random`, so
 * both are replaced: the emulator mints keys from these bytes. */
export function wasiImports(memory: WebAssembly.Memory): WebAssembly.ModuleImports {
  const wasi = new WASI([], [], [
    new OpenFile(new File([])),
    ConsoleStdout.lineBuffered((line) => console.log(`[emulator] ${line}`)),
    ConsoleStdout.lineBuffered((line) => console.warn(`[emulator] ${line}`)),
  ], { debug: false });
  wasi.inst = { exports: { memory } } as unknown as typeof wasi.inst;
  const imports = wasi.wasiImport as unknown as Record<string, WebAssembly.ImportValue>;
  imports.random_get = (ptr: number, len: number): number => {
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536));
    new Uint8Array(memory.buffer, ptr, len).set(bytes);
    return 0;
  };
  imports.poll_oneoff = (inPtr: number, outPtr: number, count: number, eventsPtr: number) =>
    pollClocks(memory, inPtr, outPtr, count, eventsPtr);
  return imports;
}

/** What a sleeping thread waits on: nothing ever notifies it, so the wait is the timeout. */
const SLEEP = new Int32Array(new SharedArrayBuffer(4));

/** `poll_oneoff` for clock subscriptions, which is how `std::thread::sleep` and timed waits
 * reach the host. The shim's version spins until the deadline, which keeps a CPU core busy
 * for every sleeping thread; this one blocks the thread in `Atomics.wait`. */
function pollClocks(
  memory: WebAssembly.Memory,
  inPtr: number,
  outPtr: number,
  count: number,
  eventsPtr: number,
): number {
  const view = new DataView(memory.buffer);
  const now = BigInt(Math.round(performance.now() * 1e6));
  const wall = BigInt(Date.now()) * 1_000_000n;
  let soonest = -1;
  let wait = 0n;
  for (let i = 0; i < count; i++) {
    const at = inPtr + i * 48;
    if (view.getUint8(at + 8) !== 0) return 58; // ENOTSUP: only clock subscriptions
    const clock = view.getUint32(at + 16, true);
    let timeout = view.getBigUint64(at + 24, true);
    if (view.getUint16(at + 40, true) & 1) timeout -= clock === 0 ? wall : now; // absolute
    if (timeout < 0n) timeout = 0n;
    if (soonest < 0 || timeout < wait) {
      soonest = i;
      wait = timeout;
    }
  }
  if (soonest < 0) return 28; // EINVAL
  const ms = Number(wait / 1_000_000n);
  if (ms > 0) Atomics.wait(SLEEP, 0, 0, ms);
  const event = outPtr;
  const write = new DataView(memory.buffer);
  write.setBigUint64(event, write.getBigUint64(inPtr + soonest * 48, true), true);
  write.setUint16(event + 8, 0, true);
  write.setUint8(event + 10, 0);
  write.setUint32(eventsPtr, 1, true);
  return 0;
}

/** The limits of the memory a module imports, read from its import section, or `null` for a
 * module that imports none (the single-threaded build). */
export function importedMemory(bytes: Uint8Array): WebAssembly.MemoryDescriptor | null {
  let at = 8;
  const leb = (): number => {
    let result = 0;
    let shift = 0;
    for (;;) {
      const byte = bytes[at++];
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7;
    }
  };
  const name = (): string => {
    const len = leb();
    const text = new TextDecoder().decode(bytes.subarray(at, at + len));
    at += len;
    return text;
  };
  const limits = (): { flags: number; initial: number; maximum?: number } => {
    const flags = bytes[at++];
    const initial = leb();
    const maximum = flags & 1 ? leb() : undefined;
    return { flags, initial, maximum };
  };
  while (at < bytes.length) {
    const id = bytes[at++];
    const size = leb();
    const end = at + size;
    if (id === 2) {
      const count = leb();
      for (let i = 0; i < count; i++) {
        const module = name();
        const field = name();
        const kind = bytes[at++];
        if (kind === 0) leb();
        else if (kind === 1) {
          at++;
          limits();
        } else if (kind === 2) {
          const { flags, initial, maximum } = limits();
          if (module === "env" && field === "memory") {
            return { initial, maximum, shared: (flags & 2) !== 0 };
          }
        } else if (kind === 3) at += 2;
        else throw new Error(`unknown import kind ${kind}`);
      }
      return null;
    }
    at = end;
  }
  return null;
}

/** Start a pool worker for each slot of `buffer` (`controlBuffer`), on `module` and
 * `memory`, and resolve once each has instantiated and is waiting for a thread. */
export async function startPool(
  module: WebAssembly.Module,
  memory: WebAssembly.Memory,
  createWorker: () => WorkerLike,
  buffer: SharedArrayBuffer,
): Promise<void> {
  const control = new Int32Array(buffer);
  const slots = control[1];
  for (let slot = 0; slot < slots; slot++) {
    createWorker().postMessage({ module, memory, control: buffer, slot });
  }
  const started = performance.now();
  for (;;) {
    let ready = 0;
    for (let slot = 0; slot < slots; slot++) {
      if (Atomics.load(control, HEADER + slot * PER_SLOT) !== STARTING) ready++;
    }
    if (ready === slots) return;
    if (performance.now() - started > 60_000) {
      throw new Error(`only ${ready} of ${slots} emulator threads started`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

interface ThreadExports {
  wasi_thread_start(tid: number, arg: number): void;
}

/** A pool worker's whole life: instantiate, then run one thread after another. */
export async function runPoolWorker(init: ThreadInit): Promise<never> {
  const control = new Int32Array(init.control);
  const imports: WebAssembly.Imports = {
    env: { memory: init.memory },
    wasi: { "thread-spawn": (arg: number) => spawnThread(control, arg) },
    wasi_snapshot_preview1: wasiImports(init.memory),
  };
  const instance = await WebAssembly.instantiate(init.module, imports);
  const exports = instance.exports as unknown as ThreadExports;
  const base = HEADER + init.slot * PER_SLOT;
  Atomics.store(control, base, IDLE);
  for (;;) {
    let state = Atomics.load(control, base);
    while (state !== RUNNING) {
      Atomics.wait(control, base, state);
      state = Atomics.load(control, base);
    }
    const tid = Atomics.load(control, base + 1);
    const arg = Atomics.load(control, base + 2);
    try {
      exports.wasi_thread_start(tid, arg);
    } catch (error) {
      console.error(`[emulator] thread ${tid} stopped:`, error);
    }
    Atomics.store(control, base, IDLE);
  }
}
