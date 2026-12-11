// Shared pieces of the workshop terminal: the result type every command returns,
// the context the workshop's `python` scripts run in (they call the emulator through
// the AWS SDK for JavaScript), and the terminal's own `help`. `aws` itself is the real
// AWS CLI (src/emulator/awscli/); the shell around it is ./shell.ts.
import type { HttpHandler } from "@smithy/protocol-http";
import type { FileSystem } from "./coerce.ts";
import { servicesInBuild, type SdkModule, type ServiceSpec } from "./services.ts";

export interface RunResult {
  /** Text for the terminal. */
  output: string;
  /** Exit status, as a shell would report it. 0 is success. */
  status: number;
  /** Set when the terminal should clear its scrollback. */
  clear?: boolean;
  /** The shell's working folder after the command, for the prompt. */
  cwd?: string;
}

export interface CliContext {
  /** The request handler that sends SDK requests to the emulator. */
  handler: HttpHandler<object>;
  /** The files in the shell's working folder, by path relative to it. */
  files: FileSystem;
  /** Pause between polls. */
  sleep: (ms: number) => Promise<void>;
  /** Scripts a workshop provides, run as `python <name> ...`. */
  programs?: Record<string, Program>;
}

/** A workshop script, run as `python <name> args...`. */
export type Program = (ctx: CliContext, args: string[]) => Promise<RunResult>;

interface SdkClient {
  send: (command: object) => Promise<object>;
}

type ClientClass = new (config: Record<string, unknown>) => SdkClient;

export const fail = (output: string, status = 254): RunResult => ({ output, status });

// ---- SDK clients for workshop scripts ---------------------------------------------

const modules = new Map<string, Promise<SdkModule>>();
const clients = new WeakMap<HttpHandler<object>, Map<string, SdkClient>>();

function loadModule(spec: ServiceSpec): Promise<SdkModule> {
  let p = modules.get(spec.cli);
  if (!p) {
    p = spec.load();
    modules.set(spec.cli, p);
  }
  return p;
}

export async function clientFor(ctx: CliContext, spec: ServiceSpec): Promise<{ client: SdkClient; module: SdkModule }> {
  const module = await loadModule(spec);
  let byService = clients.get(ctx.handler);
  if (!byService) {
    byService = new Map();
    clients.set(ctx.handler, byService);
  }
  let client = byService.get(spec.cli);
  if (!client) {
    const Client = module[spec.clientClass] as ClientClass;
    client = new Client({
      region: "us-east-1",
      endpoint: "https://emulator.invalid",
      // The emulator runs with authentication off; these keys never leave the tab.
      credentials: { accessKeyId: "AKIDWORKSHOP", secretAccessKey: "in-tab-only" },
      requestHandler: ctx.handler,
      maxAttempts: 1,
      ...spec.config,
    });
    byService.set(spec.cli, client);
  }
  return { client, module };
}

// ---- help -------------------------------------------------------------------------

export function topHelp(): string {
  const lines = servicesInBuild().map((s) => `  aws ${s.cli.padEnd(16)} ${s.title}`);
  return [
    "This terminal runs the AWS CLI against AWS Emulator, inside this browser tab.",
    "No AWS account is used. The services in this build:",
    "",
    ...lines,
    "",
    "  aws help                            the AWS CLI's own help",
    "  aws <service> help                  list the service's commands",
    "  aws <service> <command> help        list a command's parameters",
    "",
    "The shell is bash: variables, pipes, loops, heredocs, > and >>, and commands such as",
    "ls, cat, echo, grep, jq, head, sort and wc work on the files in this folder.",
    "Workshop scripts: python <script>.py ... (cat <script>.py shows the lab's original).",
  ].join("\n");
}

/** The answer to `aws <service>` for a service the loaded emulator build does not serve. */
export function notInBuild(service: string): RunResult {
  return fail(
    `aws ${service}: not in this AWS Emulator build. The services here are: ${servicesInBuild().map((s) => s.cli).join(", ")}, s3. Type help.`,
    252,
  );
}
