// The real AWS CLI v2 running under Pyodide, with every HTTP call botocore makes
// answered by the emulator in the same thread. Used by the
// emulator's worker (worker.ts) and by the Node tests, which load Pyodide their
// own way and pass it in.
//
// Each run gets the shell's files: they are written into Pyodide's filesystem
// under the same paths, the CLI runs in the shell's folder, and the files are
// read back afterwards, so `--body file.txt`, `file://` and `aws s3 cp` see and
// change the same folder the shell does.
import type { PyodideAPI } from "pyodide";
import type { WireRequest, WireResponse } from "../wire.ts";

export interface AwsCliRequest {
  argv: string[];
  /** The shell's working folder, an absolute path under `root`. */
  cwd: string;
  /** Every file under `root`, by absolute path. */
  files: Record<string, Uint8Array>;
}

export interface AwsCliResult {
  stdout: string;
  stderr: string;
  status: number;
  /** Every file under `root` after the run, by absolute path. */
  files: Record<string, Uint8Array>;
}

export interface AwsCli {
  version: string;
  run(request: AwsCliRequest): AwsCliResult;
}

export interface StartOptions {
  pyodide: PyodideAPI;
  /** The zip built by scripts/pack-cli.mjs: the CLI and its pure-Python dependencies. */
  bundle: Uint8Array;
  /** Pyodide packages with compiled parts, loaded by name (ssl, libopenssl, sqlite3). */
  packages: string[];
  dispatch: (request: WireRequest) => WireResponse;
  /** The folder the shell's files live in, e.g. /home/workshop. */
  root: string;
}

const SETUP = String.raw`
import base64, functools, io, json, os, shlex, sys, time
from urllib.parse import urlsplit

HOME = os.environ["HOME"]
os.makedirs(HOME + "/.aws", exist_ok=True)
with open(HOME + "/.aws/config", "w") as f:
    # The emulator serves S3 on one host, so buckets go in the path. The CRT
    # transfer client needs the native awscrt, so aws s3 uses the classic one.
    # v2 reads blob arguments (lambda invoke --payload) as base64 by default;
    # the labs pass plain JSON, so they are read as raw bytes, as in v1.
    f.write("[default]\nregion = us-east-1\noutput = json\n"
            "cli_binary_format = raw-in-base64-out\ns3 =\n"
            "  addressing_style = path\n  preferred_transfer_client = classic\n")

import awscli  # puts AWS CLI v2's own botocore and s3transfer on the import path
from awscli.clidriver import create_clidriver
from botocore.awsrequest import AWSResponse

# The bundle keeps only the models of the services in the emulator build. Some
# of the CLI's hooks rename, alias or hide a service outside it (codedeploy ->
# deploy, sms-voice, sagemaker-runtime). While the main command table is built,
# a missing service is a stand-in those hooks can change, and the stand-ins are
# dropped afterwards.
from collections import OrderedDict
import awscli.clidriver as _clidriver

class _Absent:
    def __getattr__(self, name):
        return None

class _Commands(OrderedDict):
    def __missing__(self, key):
        return _Absent()
    def __delitem__(self, key):
        if key in self:
            OrderedDict.__delitem__(self, key)

_builtin_commands = _clidriver.CLIDriver._build_builtin_commands
_clidriver.CLIDriver._build_builtin_commands = lambda self, session: _Commands(_builtin_commands(self, session))
_command_table = _clidriver.CLIDriver._build_command_table
_clidriver.CLIDriver._build_command_table = lambda self: OrderedDict(
    (name, command) for name, command in _command_table(self).items() if not isinstance(command, _Absent))
import botocore.waiter
import _emulator

class _Body(io.BytesIO):
    def stream(self, amt=1024, decode_content=None, **kwargs):
        while True:
            chunk = self.read(amt)
            if not chunk:
                break
            yield chunk

def _send(request, **kwargs):
    parts = urlsplit(request.url)
    uri = (parts.path or "/") + ("?" + parts.query if parts.query else "")
    headers = {k.lower(): (v.decode() if isinstance(v, bytes) else str(v)) for k, v in request.headers.items()}
    headers["host"] = parts.netloc
    body = request.body or b""
    if hasattr(body, "read"):
        body = body.read()
    if isinstance(body, str):
        body = body.encode()
    out = json.loads(_emulator.send(json.dumps({
        "method": request.method, "uri": uri, "headers": headers,
        "body": base64.b64encode(body).decode(),
    })))
    return AWSResponse(request.url, out["status"], out["headers"], _Body(base64.b64decode(out["body"])))

# The emulator settles a table or an index within a second, so a waiter's
# 20-second poll interval is cut to half a second.
_sleep = time.sleep
botocore.waiter.time = type("T", (), {"sleep": staticmethod(lambda s: _sleep(min(s, 0.5))), "time": staticmethod(time.time)})

# Pyodide has no threads. aws s3 runs its transfers on s3transfer's own
# single-threaded executor, and its result printer runs when the command ends.
import awscli.customizations.s3.factory as _s3factory
import awscli.customizations.s3.results as _s3results
from s3transfer.futures import NonThreadedExecutor
_s3factory.TransferManager = functools.partial(_s3factory.TransferManager, executor_cls=NonThreadedExecutor)
_s3results.ResultProcessor.start = lambda self: None
_s3results.ResultProcessor.join = lambda self, timeout=None: self.run()

# help: the CLI's plain-text renderer, written to the terminal with no pager.
import awscli.help as _help
class _TerminalHelp(_help.WindowsHelpRenderer):
    def _send_output_to_pager(self, output):
        sys.stdout.write(output.decode("utf-8") + "\n")
_help.get_renderer = lambda *args, **kwargs: _TerminalHelp()

def _run(argv_json, cwd):
    argv = json.loads(argv_json)
    os.chdir(cwd)
    driver = create_clidriver(argv)
    driver.session.register("before-send", _send)
    out, err = io.StringIO(), io.StringIO()
    saved = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = out, err
    try:
        code = driver.main(argv)
    except SystemExit as e:
        code = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
    finally:
        sys.stdout, sys.stderr = saved
    return json.dumps({"status": code or 0, "stdout": out.getvalue(), "stderr": err.getvalue()})

import awscli
_version = awscli.__version__
`;

type FS = PyodideAPI["FS"];

function clearTree(fs: FS, dir: string): void {
  for (const name of fs.readdir(dir) as string[]) {
    if (name === "." || name === "..") continue;
    const path = `${dir}/${name}`;
    if (fs.isDir(fs.stat(path).mode)) {
      clearTree(fs, path);
      fs.rmdir(path);
    } else {
      fs.unlink(path);
    }
  }
}

function readTree(fs: FS, dir: string, out: Record<string, Uint8Array>, skip: string): void {
  for (const name of fs.readdir(dir) as string[]) {
    if (name === "." || name === "..") continue;
    const path = `${dir}/${name}`;
    if (path === skip) continue;
    if (fs.isDir(fs.stat(path).mode)) readTree(fs, path, out, skip);
    else out[path] = fs.readFile(path) as Uint8Array;
  }
}

export async function startAwsCli(options: StartOptions): Promise<AwsCli> {
  const { pyodide, root } = options;
  await pyodide.loadPackage(options.packages, { messageCallback: () => {} });
  const sitePackages = String(pyodide.runPython("import site; site.getsitepackages()[0]"));
  pyodide.unpackArchive(options.bundle, "zip", { extractDir: sitePackages });
  pyodide.registerJsModule("_emulator", {
    send: (wire: string) => JSON.stringify(options.dispatch(JSON.parse(wire) as WireRequest)),
  });
  // The CLI reads its credentials and settings from the environment, as on a
  // laptop; the keys only work against the emulator in this tab.
  const env: Record<string, string> = {
    HOME: root,
    AWS_ACCESS_KEY_ID: "AKIDWORKSHOP",
    AWS_SECRET_ACCESS_KEY: "in-tab-only",
    AWS_DEFAULT_REGION: "us-east-1",
    AWS_ENDPOINT_URL: "https://emulator.invalid",
    AWS_PAGER: "",
    AWS_CONFIG_FILE: `${root}/.aws/config`,
    AWS_SHARED_CREDENTIALS_FILE: `${root}/.aws/credentials`,
  };
  pyodide.FS.mkdirTree(root);
  const os = pyodide.pyimport("os");
  for (const [k, v] of Object.entries(env)) os.environ.__setitem__(k, v);
  os.destroy();
  pyodide.runPython(SETUP);
  const run = pyodide.globals.get("_run") as (argv: string, cwd: string) => string;
  const version = String(pyodide.globals.get("_version"));
  const fs = pyodide.FS;
  const awsDir = `${root}/.aws`;

  return {
    version,
    run(request) {
      // The shell's folder replaces whatever the last run left, except the CLI's own
      // config. The last run's working folder can't be removed while it is current.
      fs.chdir(root);
      for (const name of fs.readdir(root) as string[]) {
        if (name === "." || name === ".." || `${root}/${name}` === awsDir) continue;
        const path = `${root}/${name}`;
        if (fs.isDir(fs.stat(path).mode)) {
          clearTree(fs, path);
          fs.rmdir(path);
        } else fs.unlink(path);
      }
      for (const [path, bytes] of Object.entries(request.files)) {
        fs.mkdirTree(path.slice(0, path.lastIndexOf("/")));
        fs.writeFile(path, bytes);
      }
      fs.mkdirTree(request.cwd);
      const result = JSON.parse(run(JSON.stringify(request.argv), request.cwd)) as Omit<AwsCliResult, "files">;
      const files: Record<string, Uint8Array> = {};
      readTree(fs, root, files, awsDir);
      return { ...result, files };
    },
  };
}
