// The page side of the emulator worker.
import type { AwsCliRequest, AwsCliResult } from "./awscli/runtime.ts";
import type { FromWorker, ToWorker } from "./protocol.ts";
import { CallLog, EmulatorHandler } from "./handler.ts";
import type { TimedResponse } from "./wire.ts";
import EmulatorWorker from "./worker.ts?worker";

type Reply = TimedResponse | AwsCliResult | { version: string; ms: number } | null;

interface Pending {
  resolve: (value: Reply) => void;
  reject: (error: Error) => void;
}

export class WorkerEmulator {
  readonly log = new CallLog();
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 0;

  private constructor(worker: Worker) {
    this.worker = worker;
    worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
  }

  /**
   * Start the worker and load the module at `moduleUrl`. Resolves once the
   * emulator is ready to serve requests.
   */
  static load(
    moduleUrl: string,
  ): Promise<{ emulator: WorkerEmulator; bytes: number; downloaded: number; ms: number }> {
    const emulator = new WorkerEmulator(new EmulatorWorker());
    return new Promise((resolve, reject) => {
      emulator.onLoad = (message) => {
        if (message.type === "loaded") {
          resolve({
            emulator,
            bytes: message.bytes,
            downloaded: message.downloaded,
            ms: message.ms,
          });
        } else {
          emulator.worker.terminate();
          reject(new Error(message.message));
        }
      };
      emulator.worker.onerror = (event) => {
        emulator.worker.terminate();
        reject(new Error(event.message || "the emulator worker failed to start"));
      };
      emulator.send({ type: "load", url: new URL(moduleUrl, document.baseURI).href });
    });
  }

  private onLoad: ((message: Extract<FromWorker, { type: "loaded" | "load-failed" }>) => void) | null =
    null;

  private send(message: ToWorker): void {
    this.worker.postMessage(message);
  }

  private receive(message: FromWorker): void {
    if (message.type === "loaded" || message.type === "load-failed") {
      this.onLoad?.(message);
      this.onLoad = null;
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.type === "dispatched" || message.type === "aws-done") pending.resolve(message.result);
    else if (message.type === "cli-loaded") pending.resolve({ version: message.version, ms: message.ms });
    else if (message.type === "reset-done") pending.resolve(null);
    else pending.reject(new Error(message.message));
  }

  private request(build: (id: number) => ToWorker): Promise<Reply> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send(build(id));
    });
  }

  /** The handler to pass as an SDK client's `requestHandler`. */
  handler(): EmulatorHandler {
    return new EmulatorHandler(async (request) => {
      const result = await this.request((id) => ({ type: "dispatch", id, request }));
      if (!result || !("response" in result)) throw new Error("the emulator answered a dispatch with no response");
      return result;
    }, this.log);
  }

  /**
   * Load the real AWS CLI (Pyodide and the CLI bundle, from the site's cli/
   * folder) into the worker. Later calls return the same CLI.
   */
  async loadCli(): Promise<{ version: string; ms: number }> {
    // From the site root, not the page: a workshop page's path is nested.
    const base = new URL(`${import.meta.env.BASE_URL}cli/`, document.baseURI).href;
    const result = await this.request((id) => ({ type: "cli-load", id, base }));
    if (!result || !("version" in result)) throw new Error("the AWS CLI did not report a version");
    return result;
  }

  /** Run the real AWS CLI in the worker on a copy of the terminal's files. */
  async awsCli(request: AwsCliRequest): Promise<AwsCliResult> {
    const result = await this.request((id) => ({ type: "aws", id, request }));
    if (!result || !("stdout" in result)) throw new Error("the AWS CLI returned no result");
    return result;
  }

  /** Drop every queue, rule, message, bucket and table. */
  async reset(): Promise<void> {
    await this.request((id) => ({ type: "reset", id }));
    this.log.clear();
  }

  terminate(): void {
    this.worker.terminate();
    this.pending.forEach((p) => p.reject(new Error("the emulator was stopped")));
    this.pending.clear();
  }
}
