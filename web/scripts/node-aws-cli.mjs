// The real AWS CLI for the Node tests: the same runtime the browser worker uses
// (src/emulator/awscli/runtime.ts), with Pyodide from node_modules and the CLI
// bundle and packages from public/cli (built by npm run cli).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadPyodide } from "pyodide";
import { startAwsCli } from "../src/emulator/awscli/runtime.ts";
import { HOME } from "../src/workshop/cli/shell.ts";

export async function nodeAwsCli(core) {
  const cliDir = new URL("../public/cli/", import.meta.url);
  const manifest = JSON.parse(await readFile(new URL("manifest.json", cliDir), "utf8"));
  const pyodide = await loadPyodide({ packageCacheDir: fileURLToPath(cliDir), stdout: () => {}, stderr: () => {} });
  const cli = await startAwsCli({
    pyodide,
    bundle: new Uint8Array(await readFile(new URL(manifest.bundle, cliDir))),
    packages: manifest.packages,
    dispatch: (request) => core.dispatch(request).response,
    root: HOME,
  });
  return { version: cli.version, run: async (request) => cli.run(request) };
}
