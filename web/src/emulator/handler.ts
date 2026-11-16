// The SDK side: an HttpHandler that sends each request to the emulator through
// a transport and records the call for the on-page log. The browser uses the
// worker transport (client.ts); the Node smoke test calls the core directly.
import { HttpResponse, type HttpHandler, type HttpRequest } from "@smithy/protocol-http";
import type { HttpHandlerOptions } from "@smithy/types";
import { fromBase64, toWire, type TimedResponse, type WireRequest } from "./wire.ts";

export type Transport = (request: WireRequest) => Promise<TimedResponse>;

/**
 * How a response body is handed to the SDK. The default is a web
 * `ReadableStream`, the shape the browser's own `fetch` handler returns, which
 * buffered and streaming responses (S3 `GetObject`) both accept.
 */
export type BodyAdapter = (bytes: Uint8Array) => unknown;

export const readableStreamBody: BodyAdapter = (bytes) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      if (bytes.length > 0) controller.enqueue(bytes);
      controller.close();
    },
  });

/** One call the emulator served. */
export interface CallRecord {
  id: number;
  operation: string;
  status: number;
  ms: number;
}

export class CallLog {
  private next = 0;
  private readonly listeners = new Set<(call: CallRecord) => void>();

  subscribe(listener: (call: CallRecord) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  record(operation: string, status: number, ms: number): void {
    const call: CallRecord = { id: ++this.next, operation, status, ms };
    this.listeners.forEach((l) => l(call));
  }

  clear(): void {
    this.next = 0;
  }
}

/** JSON protocols name the operation in X-Amz-Target; S3 (REST) is method and path. */
function operationOf(request: HttpRequest): string {
  return request.headers["x-amz-target"] ?? `S3 ${request.method} ${request.path}`;
}

export class EmulatorHandler implements HttpHandler<object> {
  private readonly transport: Transport;
  private readonly log: CallLog;
  private readonly wrapBody: BodyAdapter;

  constructor(transport: Transport, log: CallLog, wrapBody: BodyAdapter = readableStreamBody) {
    this.transport = transport;
    this.log = log;
    this.wrapBody = wrapBody;
  }

  async handle(
    request: HttpRequest,
    options?: HttpHandlerOptions,
  ): Promise<{ response: HttpResponse }> {
    if (options?.abortSignal?.aborted) {
      throw Object.assign(new Error("Request aborted"), { name: "AbortError" });
    }
    const { response, ms } = await this.transport(toWire(request));
    this.log.record(operationOf(request), response.status, ms);
    return {
      response: new HttpResponse({
        statusCode: response.status,
        headers: response.headers,
        body: this.wrapBody(fromBase64(response.body)),
      }),
    };
  }

  updateHttpClientConfig(): void {}

  httpHandlerConfigs(): object {
    return {};
  }
}
