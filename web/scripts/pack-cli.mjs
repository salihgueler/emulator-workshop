// Builds public/cli/: Pyodide (CPython compiled to WebAssembly) and AWS CLI v2
// for the workshop terminal. The emulator's worker loads them from the site
// itself; nothing comes from a CDN at run time.
//
// - Pyodide's runtime comes from the pinned `pyodide` npm package. Its wasm file
//   is gzipped (8.4 MB -> 2.7 MB) because the host serves files uncompressed;
//   the worker decompresses it (src/emulator/awscli/load.ts).
// - ssl, libopenssl and sqlite3 are Pyodide builds, fetched once from Pyodide's
//   release on jsDelivr and checked against the sha256 in pyodide-lock.json.
// - AWS CLI v2 is not on PyPI. Its `awscli` package (with its own botocore and
//   s3transfer) comes from the official source archive on awscli.amazonaws.com,
//   pinned by sha256. Its pure-Python dependencies are wheels from PyPI, also
//   pinned. v2 needs awscrt, a C extension with no Pyodide build, so the bundle
//   carries a small stand-in from cli/awscrt instead.
// - Everything is unpacked into one zip that the worker extracts into
//   site-packages. The CLI's service models and help examples are cut to the
//   services in the emulator build.
//
// Run: npm run cli   (needs network once; downloads are cached in node_modules/.cache)
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const PYODIDE_VERSION = "0.29.0";
const pyodideDir = new URL("../node_modules/pyodide/", import.meta.url);
const cacheDir = new URL("../node_modules/.cache/aws-cli/", import.meta.url);
const outDir = new URL("../public/cli/", import.meta.url);

/** AWS CLI v2's official source archive. */
const AWSCLI_VERSION = "2.43.5";
const AWSCLI_SOURCE = [
  `https://awscli.amazonaws.com/awscli-${AWSCLI_VERSION}.tar.gz`,
  "3393bdeddc1bc07bb8114dc0af24bc2bac1af2401e5fd07d8cdb299438210692",
];

/** Wheels from PyPI: the dependencies of AWS CLI v2 that Pyodide does not ship. */
const PYPI = [
  ["https://files.pythonhosted.org/packages/93/69/e391bd51bc08ed9141ecd899a0ddb61ab6465309f1eb470905c0c8868081/docutils-0.19-py3-none-any.whl", "5e1de4d849fee02c63b040a4a3fd567f4ab104defd8a5511fbbc24a8a017efbc"],
  ["https://files.pythonhosted.org/packages/d1/d6/3965ed04c63042e047cb6a3e6ed1a63a35087b6a609aa3a15ed8ac56c221/colorama-0.4.6-py2.py3-none-any.whl", "4f1d9991f5acc0ca119f9d443620b77f9d6b33703e51011c16baf57afb285fc6"],
  ["https://files.pythonhosted.org/packages/31/b4/b9b800c45527aadd64d5b442f9b932b00648617eb5d63d2c7a6587b7cafc/jmespath-1.0.1-py3-none-any.whl", "02e2e4cc71b5bcab88332eebf907519190dd9e6e82107fa7f83b1003a6252980"],
  ["https://files.pythonhosted.org/packages/c2/36/dfc1ebc0081e6d39924a2cc53654497f967a084a436bb64402dfce4254d9/ruamel.yaml-0.18.10-py3-none-any.whl", "30f22513ab2301b3d2b577adc121c6471f28734d3d9728581245f1e76468b4f1"],
  ["https://files.pythonhosted.org/packages/ce/4f/5249960887b1fbe561d9ff265496d170b55a735b76724f10ef19f9e40716/prompt_toolkit-3.0.51-py3-none-any.whl", "52742911fde84e2d423e2f9a4cf1de7d7ac4e51958f648d9540e0fb8db077b07"],
  ["https://files.pythonhosted.org/packages/f4/2c/c90a3adaf0ddb70afe193f5ebfb539612af57cffe677c3126be533df3098/distro-1.8.0-py3-none-any.whl", "99522ca3e365cac527b44bde033f64c6945d90eb9f769703caaec52b09bbd3ff"],
  ["https://files.pythonhosted.org/packages/fd/84/fd2ba7aafacbad3c4201d395674fc6348826569da3c0937e75505ead3528/wcwidth-0.2.13-py2.py3-none-any.whl", "3da69048e4540d84af32131829ff948f1e022c1c6bdb8d6102117aac784f6859"],
];

/** Pure-Python Pyodide packages that go into the same zip as the CLI. */
const PYODIDE_PURE = ["python-dateutil", "six", "urllib3"];
/** Pyodide packages with compiled parts: served as they are and loaded by name. */
const PYODIDE_NATIVE = ["ssl", "libopenssl", "sqlite3"];

/** botocore's model folders for the services in the emulator build (see src/workshop/cli/services.ts). */
const MODELS = new Set([
  "dynamodb", "dynamodbstreams", "s3", "sqs", "events", "cloudwatch", "iam", "sts",
  // The full build only.
  "lambda", "kms", "kinesis", "logs", "cognito-idp", "glue",
]);

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function download(url, expected) {
  const name = url.slice(url.lastIndexOf("/") + 1);
  const cached = new URL(name, cacheDir);
  let bytes = await readFile(cached).catch(() => null);
  if (!bytes) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  const actual = sha256(bytes);
  if (actual !== expected) throw new Error(`${name}: sha256 ${actual}, expected ${expected}`);
  await writeFile(cached, bytes);
  return { name, bytes };
}

const pkg = JSON.parse(await readFile(new URL("package.json", pyodideDir), "utf8"));
if (pkg.version !== PYODIDE_VERSION) throw new Error(`node_modules/pyodide is ${pkg.version}, expected ${PYODIDE_VERSION}`);
const lock = JSON.parse(await readFile(new URL("pyodide-lock.json", pyodideDir), "utf8"));
const cdn = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const fromLock = (name) => {
  const entry = lock.packages[name];
  if (!entry) throw new Error(`${name} is not in pyodide-lock.json`);
  return download(cdn + entry.file_name, entry.sha256);
};

await mkdir(cacheDir, { recursive: true });
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

// The runtime.
for (const name of ["pyodide.mjs", "pyodide.asm.js", "python_stdlib.zip", "pyodide-lock.json"]) {
  await copyFile(new URL(name, pyodideDir), new URL(name, outDir));
}
await writeFile(new URL("pyodide.asm.wasm.gz", outDir), gzipSync(await readFile(new URL("pyodide.asm.wasm", pyodideDir)), { level: 9 }));

// Compiled packages, loaded by name through the lock file.
for (const name of PYODIDE_NATIVE) {
  const { name: file, bytes } = await fromLock(name);
  await writeFile(new URL(file, outDir), bytes);
}

// The CLI and its pure-Python dependencies, unpacked into one tree and zipped.
const tree = new URL("tree/", cacheDir);
await rm(tree, { recursive: true, force: true });
await mkdir(tree, { recursive: true });
const wheels = [...(await Promise.all(PYPI.map(([url, hash]) => download(url, hash)))), ...(await Promise.all(PYODIDE_PURE.map(fromLock)))];
for (const { name } of wheels) {
  execFileSync("unzip", ["-q", "-o", new URL(name, cacheDir).pathname, "-d", tree.pathname]);
}
// AWS CLI v2: only the `awscli` package from the source archive, plus the awscrt stand-in.
const source = await download(...AWSCLI_SOURCE);
execFileSync("tar", ["-xzf", new URL(source.name, cacheDir).pathname, "-C", tree.pathname,
  "--strip-components=1", `awscli-${AWSCLI_VERSION}/awscli`]);
execFileSync("cp", ["-R", new URL("../cli/awscrt", import.meta.url).pathname, tree.pathname]);
// Pyodide has no fcntl; the CLI's cache-file lock gets a no-op one (cli/fcntl.py).
execFileSync("cp", [new URL("../cli/fcntl.py", import.meta.url).pathname, tree.pathname]);
const data = new URL("awscli/botocore/data/", tree);
for (const entry of await readdir(data)) {
  if ((await stat(new URL(entry, data))).isDirectory() && !MODELS.has(entry)) await rm(new URL(entry, data), { recursive: true });
}
// `help` reads its pages from awscli/examples: the global options and synopsis
// files at the top, and one folder of examples per command. Keep those for the
// commands in the build; the other 400-odd services' examples are 22 MB.
const examples = new URL("awscli/examples/", tree);
const KEEP_EXAMPLES = new Set([...MODELS, "s3api", "configure"]);
for (const entry of await readdir(examples)) {
  if ((await stat(new URL(entry, examples))).isDirectory() && !KEEP_EXAMPLES.has(entry)) await rm(new URL(entry, examples), { recursive: true });
}
const bundle = new URL("aws-cli.zip", outDir);
execFileSync("zip", ["-q", "-r", "-9", "-X", bundle.pathname, "."], { cwd: tree.pathname });

const awscli = AWSCLI_VERSION;
await writeFile(
  new URL("manifest.json", outDir),
  `${JSON.stringify({ awscli, pyodide: PYODIDE_VERSION, packages: PYODIDE_NATIVE, bundle: "aws-cli.zip" }, null, 2)}\n`,
);

let total = 0;
for (const name of await readdir(outDir)) {
  const { size } = await stat(new URL(name, outDir));
  total += size;
  console.log(`${name.padEnd(48)} ${(size / 1024).toFixed(0).padStart(6)} KB`);
}
console.log(`public/cli: ${(total / 1024 / 1024).toFixed(1)} MB (AWS CLI ${awscli}, Pyodide ${PYODIDE_VERSION})`);
