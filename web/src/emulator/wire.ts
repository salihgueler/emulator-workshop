// The JSON wire between the page and the WebAssembly module, and the
// conversions to and from the Smithy HTTP types the AWS SDK uses.
import type { HttpRequest } from "@smithy/protocol-http";

/** One request as the module reads it (see emulator-wasm/src/lib.rs). `body` is base64. */
export interface WireRequest {
  method: string;
  uri: string;
  headers: Record<string, string>;
  body: string;
}

/** One response as the module writes it. `body` is base64. */
export interface WireResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** A response plus how long the module spent on it. */
export interface TimedResponse {
  response: WireResponse;
  ms: number;
}

const encoder = new TextEncoder();

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bodyBytes(body: unknown): Uint8Array {
  if (body === undefined || body === null) return new Uint8Array();
  if (typeof body === "string") return encoder.encode(body);
  if (body instanceof Uint8Array) return body;
  throw new Error("the in-tab emulator handles only string and byte request bodies");
}

/** An SDK request in wire form. The host header carries the SDK's own hostname. */
export function toWire(request: HttpRequest): WireRequest {
  const query = Object.entries(request.query ?? {})
    .flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((one) => [k, one ?? ""]))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return {
    method: request.method,
    uri: `${request.path || "/"}${query ? `?${query}` : ""}`,
    headers: { ...request.headers, host: request.hostname },
    body: toBase64(bodyBytes(request.body)),
  };
}
