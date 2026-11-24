// The workshop terminal's shell: bash, from just-bash (an interpreter written in
// TypeScript with an in-memory filesystem), with `aws` and the workshop's
// `python` scripts added as commands. Variables and the working folder carry
// over from one command line to the next, as in a real terminal.
//
// `aws` is the real AWS CLI when the shell is given one (`awsCli`, running under
// Pyodide in the emulator's worker), and the terminal's own TypeScript CLI
// (./run.ts) otherwise.
import type { Bash, CustomCommand, IFileSystem } from "just-bash";
import type { HttpHandler } from "@smithy/protocol-http";
import type { AwsCliRequest, AwsCliResult } from "../../emulator/awscli/runtime.ts";
import { ArgError, type FileSystem } from "./coerce.ts";
import { fail, notInBuild, runAws, topHelp, type CliContext, type Program, type RunResult } from "./run.ts";
import { serviceInBuild } from "./services.ts";
import { runZip } from "./zip.ts";

/** Runs the real AWS CLI on a copy of the shell's files. */
export type RealCli = (request: AwsCliRequest) => Promise<AwsCliResult>;

/** Where the terminal starts. The prompt shows it as ~/LHOL. */
export const HOME = "/home/workshop";
export const WORKDIR = `${HOME}/LHOL`;

export interface ShellOptions {
  handler: HttpHandler<object>;
  /** Files in the working folder at the start, by path relative to it. */
  files: FileSystem;
  sleep: (ms: number) => Promise<void>;
  programs?: Record<string, Program>;
  /** The real AWS CLI. Without it, `aws` is the terminal's built-in CLI. */
  awsCli?: RealCli;
}

// Steps of a lab that set up an environment this terminal already has.
const NOTES: Record<string, string> = {
  curl: "This terminal has no internet access. The files this workshop needs are already in this folder: run ls.",
  wget: "This terminal has no internet access. The files this workshop needs are already in this folder: run ls.",
  unzip: "The workshop's files are already unpacked in this folder: run ls.",
  watch:
    "watch is not available here. Run the command inside the quotes on its own; run it again to see the status change.",
};

const join = (dir: string, name: string) => (dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`);
const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

/** The files under `dir`, keyed by their path relative to it, as the aws command reads them. */
async function snapshot(fs: IFileSystem, dir: string): Promise<FileSystem> {
  const prefix = dir.endsWith("/") ? dir : `${dir}/`;
  const files: FileSystem = new Map();
  for (const path of fs.getAllPaths()) {
    if (!path.startsWith(prefix)) continue;
    const stat = await fs.stat(path);
    if (stat.isFile) files.set(path.slice(prefix.length), await fs.readFileBuffer(path));
  }
  return files;
}

/** Write back the files a command added or replaced (an outfile, a downloaded object). */
async function writeBack(fs: IFileSystem, dir: string, before: FileSystem, after: FileSystem): Promise<void> {
  for (const [name, bytes] of after) {
    if (before.get(name) === bytes) continue;
    const path = join(dir, name);
    await fs.mkdir(dirOf(path), { recursive: true });
    await fs.writeFile(path, bytes);
  }
}

/**
 * Apply carriage returns the way a terminal does: `aws s3` redraws its progress
 * line with \r, so only the text after the last \r on each line stays, and a
 * line that ends in a bare progress update disappears.
 */
function overwrite(text: string): string {
  if (!text.includes("\r")) return text;
  return text
    .split("\n")
    .map((line) => (line.split("\r").pop() ?? "").trimEnd())
    .filter((line, i, all) => line !== "" || i === all.length - 1)
    .join("\n");
}

const asExec = (r: RunResult) =>
  r.status === 0
    ? { stdout: r.output ? `${r.output}\n` : "", stderr: "", exitCode: 0 }
    : { stdout: "", stderr: r.output ? `${r.output}\n` : "", exitCode: r.status };

type JustBash = typeof import("just-bash");

export class Shell {
  private readonly bash: Bash;
  private readonly lib: JustBash;
  private env: Record<string, string> | undefined;
  private clearRequested = false;
  private options: ShellOptions;

  /** Start a shell. The bash interpreter loads on first use, so the workshop list stays small. */
  static async create(options: ShellOptions): Promise<Shell> {
    return new Shell(await import("just-bash"), options);
  }

  private constructor(lib: JustBash, options: ShellOptions) {
    this.lib = lib;
    this.options = options;
    const files: Record<string, Uint8Array> = {};
    for (const [name, bytes] of options.files) files[join(WORKDIR, name)] = bytes;
    // Enough random bytes for the `cat /dev/urandom | tr ... | head` name generators labs use.
    files["/dev/urandom"] = crypto.getRandomValues(new Uint8Array(8192));
    this.bash = new lib.Bash({
      cwd: WORKDIR,
      files,
      env: { HOME, USER: "workshop", AWS_DEFAULT_REGION: "us-east-1", AWS_REGION: "us-east-1" },
      customCommands: this.commands(),
    });
  }

  /** The working folder, for the prompt. */
  get cwd(): string {
    return this.env?.PWD ?? WORKDIR;
  }

  private context(files: FileSystem): CliContext {
    return { handler: this.options.handler, files, sleep: this.options.sleep, programs: this.options.programs };
  }

  /** Run a command that works on the folder's files as a map: read them all, then write back what changed. */
  private withFiles(run: (ctx: CliContext, args: string[]) => Promise<RunResult>) {
    return async (args: string[], ctx: { fs: IFileSystem; cwd: string }) => {
      const before = await snapshot(ctx.fs, ctx.cwd);
      const files: FileSystem = new Map(before);
      let result: RunResult;
      try {
        result = await run(this.context(files), args);
      } catch (e) {
        if (e instanceof ArgError) return asExec(fail(e.message, 252));
        return asExec(fail(`Unexpected error: ${e instanceof Error ? e.message : String(e)}`, 255));
      }
      await writeBack(ctx.fs, ctx.cwd, before, files);
      return asExec(result);
    };
  }

  /** `aws` on the real CLI: every file under HOME goes in, and comes back changed. */
  private realAws(cli: RealCli) {
    return async (args: string[], ctx: { fs: IFileSystem; cwd: string }) => {
      // A service the loaded build does not serve gets the same answer on both CLIs.
      const service = args.find((a) => !a.startsWith("-"));
      if (service && !["s3", "help", "configure"].includes(service) && !serviceInBuild(service)) {
        return asExec(notInBuild(service));
      }
      // AWS CLI version 1 already reads a blob given as text as its raw bytes, and has no
      // `--cli-binary-format`; labs written for version 2 pass it.
      const format = args.indexOf("--cli-binary-format");
      if (format >= 0 && args[format + 1] === "raw-in-base64-out") args = [...args.slice(0, format), ...args.slice(format + 2)];
      const before: Record<string, Uint8Array> = {};
      for (const path of ctx.fs.getAllPaths()) {
        if (!path.startsWith(`${HOME}/`)) continue;
        if ((await ctx.fs.stat(path)).isFile) before[path] = await ctx.fs.readFileBuffer(path);
      }
      let result: AwsCliResult;
      try {
        result = await cli({ argv: args, cwd: ctx.cwd, files: before });
      } catch (e) {
        const message = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : String(e);
        return asExec(fail(`The AWS CLI stopped: ${message}`, 255));
      }
      for (const [path, bytes] of Object.entries(result.files)) {
        const old = before[path];
        if (old && old.length === bytes.length && old.every((b, i) => b === bytes[i])) continue;
        await ctx.fs.mkdir(dirOf(path), { recursive: true });
        await ctx.fs.writeFile(path, bytes);
      }
      for (const path of Object.keys(before)) if (!(path in result.files)) await ctx.fs.rm(path, { force: true });
      return { stdout: overwrite(result.stdout), stderr: overwrite(result.stderr), exitCode: result.status };
    };
  }

  /** Switch `aws` between the real CLI and the built-in one. Variables and files stay. */
  setAwsCli(cli: RealCli | undefined): void {
    this.options.awsCli = cli;
  }

  private commands(): CustomCommand[] {
    const { defineCommand } = this.lib;
    const python = this.withFiles(async (ctx, args) => {
      const script = args[0]?.replace(/^\.\//, "");
      const program = script ? ctx.programs?.[script] : undefined;
      if (program) return program(ctx, args.slice(1));
      const known = Object.keys(ctx.programs ?? {});
      return fail(
        script
          ? `python: can't run '${script}' here. ${known.length ? `This workshop's scripts: ${known.join(", ")}.` : "This workshop has no scripts."}`
          : "python: name a script to run, e.g. python load_employees.py employees ./data/employees.csv",
        2,
      );
    });
    return [
      defineCommand("aws", (args, ctx) => {
        const cli = this.options.awsCli;
        return cli ? this.realAws(cli)(args, ctx) : this.withFiles(runAws)(args, ctx);
      }),
      defineCommand("zip", async (args, ctx) => {
        const at = (path: string) => (path.startsWith("/") ? path : join(ctx.cwd, path));
        const result = await runZip(
          {
            isFile: async (path) => (await ctx.fs.exists(at(path))) && (await ctx.fs.stat(at(path))).isFile,
            isDir: async (path) => (await ctx.fs.exists(at(path))) && (await ctx.fs.stat(at(path))).isDirectory,
            read: (path) => ctx.fs.readFileBuffer(at(path)),
            filesUnder: async (dir) => {
              const prefix = `${at(dir).replace(/\/$/, "")}/`;
              const base = ctx.cwd.endsWith("/") ? ctx.cwd : `${ctx.cwd}/`;
              const found: string[] = [];
              for (const path of ctx.fs.getAllPaths()) {
                if (path.startsWith(prefix) && (await ctx.fs.stat(path)).isFile) {
                  found.push(path.startsWith(base) ? path.slice(base.length) : path);
                }
              }
              return found;
            },
            write: (path, bytes) => ctx.fs.writeFile(at(path), bytes),
          },
          args,
        );
        return { stdout: result.output ? `${result.output}\n` : "", stderr: "", exitCode: result.status };
      }),
      defineCommand("python", python),
      defineCommand("python3", python),
      defineCommand("clear", async () => {
        this.clearRequested = true;
        return { stdout: "", stderr: "", exitCode: 0 };
      }),
      ...Object.entries(NOTES).map(([name, note]) =>
        defineCommand(name, async () => ({ stdout: `${note}\n`, stderr: "", exitCode: 0 })),
      ),
    ];
  }

  /** Run one command line (or a multi-line script) and return what it printed. */
  async run(line: string): Promise<RunResult> {
    const text = line.trim();
    if (text === "") return { output: "", status: 0 };
    // `help` is a bash builtin; here it lists what the terminal can do.
    if (text === "help") return { output: topHelp(), status: 0, cwd: this.cwd };
    // A lab's `cd <folder>` into the folder this terminal already starts in.
    const cd = /^cd\s+(\S+)$/.exec(text);
    if (cd && !(await this.bash.fs.exists(this.bash.fs.resolvePath(this.cwd, cd[1])))) {
      return { output: "This terminal already starts in the workshop's folder. Run ls to see its files.", status: 0, cwd: this.cwd };
    }
    this.clearRequested = false;
    const result = await this.bash.exec(line, this.env ? { env: this.env, replaceEnv: true, cwd: this.cwd } : {});
    this.env = result.env;
    const output = `${result.stdout}${result.stderr}`.replace(/\n$/, "");
    return { output, status: result.exitCode, clear: this.clearRequested || undefined, cwd: this.cwd };
  }
}
