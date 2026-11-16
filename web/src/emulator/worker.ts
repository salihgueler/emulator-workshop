// The emulator's own thread. Requests are served one at a time in arrival
// order; while one waits (an SQS long poll, a DynamoDB table settling), later
// ones queue here and the page stays responsive.
//
// The real AWS CLI runs here too, under Pyodide (awscli/load.ts): botocore makes
// blocking HTTP calls, and the emulator answers them synchronously in this thread.
import type { AwsCli } from "./awscli/runtime.ts";
import { instantiateCore, readModuleBytes, type EmulatorCore } from "./core.ts";
import type { FromWorker, ToWorker } from "./protocol.ts";

let core: EmulatorCore | null = null;
let cli: Promise<AwsCli> | null = null;

/** The folder the terminal's files live in (src/workshop/cli/shell.ts). */
const ROOT = "/home/workshop";

function post(message: FromWorker): void {
  self.postMessage(message);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === "load") {
    try {
      const started = performance.now();
      const { bytes, downloaded } = await readModuleBytes(await fetch(message.url));
      core = await instantiateCore(bytes);
      post({
        type: "loaded",
        bytes: bytes.byteLength,
        downloaded,
        ms: performance.now() - started,
      });
    } catch (error) {
      post({ type: "load-failed", message: describe(error) });
    }
    return;
  }
  const loaded = core;
  if (!loaded) {
    post({ type: "failed", id: message.id, message: "the emulator is not loaded yet" });
    return;
  }
  try {
    if (message.type === "dispatch") {
      post({ type: "dispatched", id: message.id, result: loaded.dispatch(message.request) });
    } else if (message.type === "reset") {
      loaded.reset();
      post({ type: "reset-done", id: message.id });
    } else if (message.type === "cli-load") {
      const started = performance.now();
      if (!cli) {
        const { loadAwsCli } = await import("./awscli/load.ts");
        cli = loadAwsCli(message.base, (request) => loaded.dispatch(request).response, ROOT);
        // A failed load can be tried again.
        cli.catch(() => {
          cli = null;
        });
      }
      const { version } = await cli;
      post({ type: "cli-loaded", id: message.id, version, ms: performance.now() - started });
    } else {
      if (!cli) throw new Error("the AWS CLI is not loaded");
      post({ type: "aws-done", id: message.id, result: (await cli).run(message.request) });
    }
  } catch (error) {
    post({ type: "failed", id: message.id, message: describe(error) });
  }
};
