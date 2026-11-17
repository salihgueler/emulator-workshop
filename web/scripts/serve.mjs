// Serves web/dist on loopback only, for local checks of the built page.
// Run: npm run serve   (http://127.0.0.1:4317)
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "127.0.0.1"; // never another interface
const PORT = Number(process.env.SPIKE_PORT ?? 4317);
const ROOT = fileURLToPath(new URL("../dist/", import.meta.url));
// Optional mount path (for example /demo/), to check the build works under a path.
const MOUNT = process.env.SPIKE_MOUNT ?? "/";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  // Pyodide's loader is an ES module; browsers refuse a module without a JavaScript type.
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".zip": "application/zip",
  ".whl": "application/zip",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  // As S3 would serve it: an opaque file, not a Content-Encoding. The worker
  // decompresses it (src/emulator/core.ts).
  ".gz": "application/gzip",
};

createServer(async (req, res) => {
  const full = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  if (!full.startsWith(MOUNT)) {
    res.writeHead(404).end("not found");
    return;
  }
  const pathname = full.slice(MOUNT.length - 1);
  const file = normalize(join(ROOT, pathname === "/" ? "index.html" : pathname));
  if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  try {
    // Like a static host: /folder and /folder/ serve folder/index.html (the router's route pages).
    const target = (await stat(file)).isDirectory() ? join(file, "index.html") : file;
    const body = await readFile(target);
    const headers = {
      "content-type": TYPES[extname(target)] ?? "application/octet-stream",
      // Cross-origin isolation, which the full emulator build needs for shared memory.
      // The live site sends the same two headers from CloudFront.
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-embedder-policy": "require-corp",
    };
    // Optional: a Content-Security-Policy header, to check the page still loads under one.
    if (process.env.SPIKE_CSP) headers["content-security-policy"] = process.env.SPIKE_CSP;
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(PORT, HOST, () => console.log(`serving ${ROOT} at http://${HOST}:${PORT}${MOUNT}`));
