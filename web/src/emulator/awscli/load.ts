// Loads Pyodide and the AWS CLI in the emulator's worker, from the site's own
// cli/ folder (built by scripts/pack-cli.mjs).
import type { PyodideAPI } from "pyodide";
import type { WireRequest, WireResponse } from "../wire.ts";
import { startAwsCli, type AwsCli } from "./runtime.ts";

interface Manifest {
  awscli: string;
  pyodide: string;
  packages: string[];
  bundle: string;
}

type LoadPyodide = (options: { indexURL: string; stdout?: (s: string) => void; stderr?: (s: string) => void }) => Promise<PyodideAPI>;

/**
 * Pyodide fetches pyodide.asm.wasm by name. The site serves files uncompressed,
 * so the wasm ships gzipped (8.4 MB -> 2.7 MB) and this answers that one fetch
 * from the .gz file, decompressed as it arrives.
 */
function serveGzippedWasm(): void {
  const fetchFromNetwork = self.fetch.bind(self);
  self.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.endsWith("/pyodide.asm.wasm")) return fetchFromNetwork(input, init);
    return fetchFromNetwork(`${url}.gz`, init).then((response) => {
      if (!response.ok || !response.body) return response;
      return new Response(response.body.pipeThrough(new DecompressionStream("gzip")), {
        status: 200,
        headers: { "content-type": "application/wasm" },
      });
    });
  };
}

async function bytesOf(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`could not download ${url.slice(url.lastIndexOf("/") + 1)} (HTTP ${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function loadAwsCli(base: string, dispatch: (request: WireRequest) => WireResponse, root: string): Promise<AwsCli> {
  serveGzippedWasm();
  const manifest = (await (await fetch(`${base}manifest.json`)).json()) as Manifest;
  const [{ loadPyodide }, bundle] = await Promise.all([
    import(/* @vite-ignore */ `${base}pyodide.mjs`) as Promise<{ loadPyodide: LoadPyodide }>,
    bytesOf(`${base}${manifest.bundle}`),
  ]);
  const pyodide = await loadPyodide({ indexURL: base, stdout: () => {}, stderr: () => {} });
  return startAwsCli({ pyodide, bundle, packages: manifest.packages, dispatch, root });
}
