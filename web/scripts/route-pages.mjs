// Writes a copy of dist/index.html at every route the site serves, so a direct
// visit or a reload of /workshops/<id>/<page> or /playground gets the app.
// A static host serves a folder's index.html for /folder, but often has no SPA
// rewrite to send unknown paths to /index.html. Runs after `vite build`; the route list
// must match src/router.tsx.
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WORKSHOPS } from "../src/workshop/workshops/index.ts";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));

const paths = [
  "playground",
  "how-it-works",
  ...WORKSHOPS.flatMap((w) => [`workshops/${w.id}`, ...w.pages.slice(1).map((p) => `workshops/${w.id}/${p.id}`)]),
];

for (const path of paths) {
  const dir = join(DIST, path);
  await mkdir(dir, { recursive: true });
  await copyFile(join(DIST, "index.html"), join(dir, "index.html"));
}
console.log(`route pages: wrote ${paths.length} copies of index.html`);
