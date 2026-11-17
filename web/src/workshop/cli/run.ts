// The `aws` command of the workshop terminal: runs against AWS Emulator in this
// tab and prints what the AWS CLI would. Any `aws <service> <operation>` for a
// service in the emulator build works: the operation and its parameters come
// from the SDK client's own API schema. The shell around it is ./shell.ts.
import type { HttpHandler } from "@smithy/protocol-http";
import { NormalizedSchema } from "@smithy/core/schema";
import type { StaticOperationSchema } from "@smithy/types";
import jmespath from "jmespath";
import { ArgError, flagsOf, parseCall, typeName, type CliOptions, type FileSystem } from "./coerce.ts";
import { runS3 } from "./s3.ts";
import { kebab, operationsOf, serviceInBuild, servicesInBuild, type SdkModule, type ServiceSpec } from "./services.ts";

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
  /** Pause between waiter polls. */
  sleep: (ms: number) => Promise<void>;
  /** Scripts a workshop provides, run as `python <name> ...`. */
  programs?: Record<string, Program>;
}

/** A workshop script, run as `python <name> args...`. */
export type Program = (ctx: CliContext, args: string[]) => Promise<RunResult>;

/** A sent SDK command's response, before the CLI formats it. */
export type ApiOutput = Record<string, unknown>;

interface SdkClient {
  send: (command: object) => Promise<object>;
}

type CommandClass = new (input: Record<string, unknown>) => object;
type ClientClass = new (config: Record<string, unknown>) => SdkClient;

// ---- loading clients ------------------------------------------------------------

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

// ---- output -----------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The response as the AWS CLI shows it: no $metadata, blobs as base64, dates as ISO 8601. */
function plain(value: unknown): unknown {
  if (value instanceof Uint8Array) return bytesToBase64(value);
  if (value instanceof Date) return value.toISOString().replace(/\.000Z$/, "+00:00").replace(/Z$/, "+00:00");
  if (Array.isArray(value)) return value.map(plain);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "$metadata" || v === undefined) continue;
      out[k] = plain(v);
    }
    return out;
  }
  return value;
}

/**
 * `--output text`, as the AWS CLI prints it: scalars as they are, a list of
 * scalars on one tab-separated line, and one line per object in a list, with the
 * object's values separated by tabs. A missing value prints None.
 */
function textOf(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) {
    if (value.every((v) => v === null || typeof v !== "object")) return value.map(textOf).join("\t");
    return value.map(textOf).join("\n");
  }
  const entries = Object.values(value as Record<string, unknown>);
  const scalars = entries.filter((v) => v === null || typeof v !== "object").map(textOf);
  const nested = entries.filter((v) => v !== null && typeof v === "object").map(textOf);
  return [scalars.join("\t"), ...nested].filter((line) => line !== "").join("\n");
}

function format(value: unknown, options: CliOptions): string {
  if (options.output === "text") return value === undefined && !options.query ? "" : textOf(value);
  if (value === null || value === undefined) return options.query ? "null" : "";
  if (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0 && !options.query) return "";
  return JSON.stringify(value, null, 4);
}

function errorName(e: unknown): string {
  return e instanceof Error ? e.name : "Error";
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export const fail = (output: string, status = 254): RunResult => ({ output, status });

// ---- pagination ---------------------------------------------------------------------

/** How --max-items / --starting-token pages an operation, as botocore does. */
interface Paging {
  resultKey: string;
  inputToken: string;
  outputToken: string;
  sumKeys: string[];
}

const PAGING: Record<string, Paging> = {
  "dynamodb Scan": { resultKey: "Items", inputToken: "ExclusiveStartKey", outputToken: "LastEvaluatedKey", sumKeys: ["Count", "ScannedCount"] },
  "dynamodb Query": { resultKey: "Items", inputToken: "ExclusiveStartKey", outputToken: "LastEvaluatedKey", sumKeys: ["Count", "ScannedCount"] },
  "dynamodb ListTables": { resultKey: "TableNames", inputToken: "ExclusiveStartTableName", outputToken: "LastEvaluatedTableName", sumKeys: [] },
  "sqs ListQueues": { resultKey: "QueueUrls", inputToken: "NextToken", outputToken: "NextToken", sumKeys: [] },
  "s3api ListObjectsV2": { resultKey: "Contents", inputToken: "ContinuationToken", outputToken: "NextContinuationToken", sumKeys: ["KeyCount"] },
};

/** JSON with Python's default separators, which is how botocore writes its tokens. */
function pythonJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .map(([k, v]) => `${JSON.stringify(k)}: ${pythonJson(v)}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The same NextToken the real AWS CLI prints, so a token from the lab text or a real terminal works here. */
function encodeToken(paging: Paging, start: unknown, skip: number): string {
  const body: Record<string, unknown> = { [paging.inputToken]: start ?? null };
  if (skip > 0) body.boto_truncate_amount = skip;
  return btoa(pythonJson(body));
}

function decodeToken(paging: Paging, text: string): { start: unknown; skip: number } {
  try {
    const parsed = JSON.parse(atob(text)) as Record<string, unknown>;
    const skip = parsed.boto_truncate_amount;
    const start = parsed[paging.inputToken];
    return { start: start === null ? undefined : start, skip: typeof skip === "number" ? skip : 0 };
  } catch {
    throw new ArgError(`Bad --starting-token: ${text}`);
  }
}

async function paginate(
  send: (input: Record<string, unknown>) => Promise<ApiOutput>,
  paging: Paging | undefined,
  input: Record<string, unknown>,
  options: CliOptions,
): Promise<ApiOutput> {
  if (!paging || !options.paginate) return send(input);
  let start: unknown;
  let skip = 0;
  if (options.startingToken) ({ start, skip } = decodeToken(paging, options.startingToken));
  const items: unknown[] = [];
  const sums: Record<string, number> = {};
  let merged: ApiOutput = {};
  let nextToken: string | undefined;
  for (;;) {
    const pageInput: Record<string, unknown> = { ...input };
    if (start !== undefined) pageInput[paging.inputToken] = start;
    if (options.pageSize) pageInput[paging.resultKey === "Contents" ? "MaxKeys" : "Limit"] = options.pageSize;
    const page = await send(pageInput);
    merged = { ...merged, ...page };
    for (const key of paging.sumKeys) {
      if (typeof page[key] === "number") sums[key] = (sums[key] ?? 0) + (page[key] as number);
    }
    const remaining = ((page[paging.resultKey] as unknown[] | undefined) ?? []).slice(skip);
    const room = options.maxItems === undefined ? Infinity : options.maxItems - items.length;
    if (remaining.length > room) {
      items.push(...remaining.slice(0, room));
      nextToken = encodeToken(paging, start, skip + room);
      break;
    }
    items.push(...remaining);
    skip = 0;
    const last = page[paging.outputToken];
    if (last === undefined || last === null || last === "") break;
    start = last;
    if (options.maxItems !== undefined && items.length >= options.maxItems) {
      nextToken = encodeToken(paging, start, 0);
      break;
    }
  }
  delete merged[paging.outputToken];
  delete merged.IsTruncated;
  merged[paging.resultKey] = items;
  for (const key of paging.sumKeys) {
    if (key === "Count" || key === "KeyCount") merged[key] = items.length;
    else if (key in sums) merged[key] = sums[key];
  }
  if (nextToken) merged.NextToken = nextToken;
  return merged;
}

// ---- help -------------------------------------------------------------------------

export function topHelp(): string {
  const lines = servicesInBuild().map((s) => `  aws ${s.cli.padEnd(16)} ${s.title}`);
  return [
    "This terminal runs AWS CLI commands against AWS Emulator, inside this browser tab.",
    "No AWS account is used. The services in this build:",
    "",
    ...lines,
    `  aws ${"s3".padEnd(16)} ls, mb, rb, cp, rm (the high-level S3 commands)`,
    "",
    "  aws <service> help                  list the service's commands",
    "  aws <service> <command> help        list a command's parameters",
    "  aws <service> wait <waiter> ...     e.g. aws dynamodb wait table-exists --table-name T",
    "",
    "Global options: --query (JMESPath), --output json|text, --max-items, --starting-token, --page-size.",
    "The shell is bash: variables, pipes, loops, heredocs, > and >>, and commands such as",
    "ls, cat, echo, grep, jq, head, sort and wc work on the files in this folder.",
    "Workshop scripts: python <script>.py ... (cat <script>.py shows the lab's original).",
  ].join("\n");
}

function serviceHelp(spec: ServiceSpec, module: SdkModule): string {
  const ops = operationsOf(module).map(([cli]) => cli);
  const waiters = Object.keys(module)
    .filter((k) => k.startsWith("waitUntil"))
    .map((k) => kebab(k.slice("waitUntil".length)));
  return [
    `aws ${spec.cli}: ${spec.title}, ${ops.length} commands`,
    "",
    ...ops.map((op) => `  ${op}`),
    ...(waiters.length ? ["", "Waiters (aws " + spec.cli + " wait <name>):", ...waiters.map((w) => `  ${w}`)] : []),
  ].join("\n");
}

function operationHelp(spec: ServiceSpec, cli: string, operation: StaticOperationSchema): string {
  const flags = [...flagsOf(operation).values()];
  const input = NormalizedSchema.of(operation[4]);
  const required = new Set(
    flags.filter(([, s]) => s.getMergedTraits().required).map(([name]) => name),
  );
  return [
    `aws ${spec.cli} ${cli}${input.getName() ? `  (input: ${input.getName()})` : ""}`,
    "",
    ...(flags.length
      ? flags.map(([name, s]) => `  --${kebab(name).padEnd(34)} ${typeName(s)}${required.has(name) ? " (required)" : ""}`)
      : ["  (no parameters)"]),
  ].join("\n");
}

// ---- running ----------------------------------------------------------------------

async function runWaiter(ctx: CliContext, spec: ServiceSpec, words: string[]): Promise<RunResult> {
  const { client, module } = await clientFor(ctx, spec);
  const name = words[0];
  const fnName = name ? `waitUntil${name.split("-").map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("")}` : "";
  const waiter = module[fnName] as
    | ((params: Record<string, unknown>, input: Record<string, unknown>) => Promise<{ state: string; reason?: unknown }>)
    | undefined;
  if (!waiter) {
    return fail(`Invalid choice: '${name ?? ""}'. Run aws ${spec.cli} help to see the waiters.`, 252);
  }
  // Waiter inputs are simple names (--table-name T, --bucket B); read them as strings.
  const input: Record<string, unknown> = {};
  for (let i = 1; i < words.length; i++) {
    if (!words[i].startsWith("--")) continue;
    const member = words[i].slice(2).split("-").map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
    input[member] = words[i + 1];
  }
  try {
    const result = await waiter({ client, maxWaitTime: 60, minDelay: 1, maxDelay: 2 }, input);
    return result.state === "SUCCESS" ? { output: "", status: 0 } : fail(`Waiter ${name} failed: ${result.state}`, 255);
  } catch (e) {
    return fail(`Waiter ${name} failed: ${errorMessage(e)}`, 255);
  }
}

/** S3 GetObject and friends: the AWS CLI writes a streaming body to the outfile it was given. */
async function takeStream(out: Record<string, unknown>, outfile: string | undefined, files: FileSystem): Promise<void> {
  const body = out.Body as { transformToByteArray?: () => Promise<Uint8Array> } | undefined;
  if (!body || typeof body.transformToByteArray !== "function") return;
  delete out.Body;
  if (!outfile) throw new ArgError("This command returns a file. Name it after the parameters, e.g. ... out.txt");
  files.set(outfile.replace(/^\.\//, ""), await body.transformToByteArray());
}

/** The answer to `aws <service>` for a service the loaded emulator build does not serve. */
export function notInBuild(service: string): RunResult {
  return fail(
    `aws ${service}: not in this AWS Emulator build. The services here are: ${servicesInBuild().map((s) => s.cli).join(", ")}, s3. Type help.`,
    252,
  );
}

/** The AWS CLI's `--zip-file fileb://package.zip`, which the Lambda API has no member for:
 * `create-function` puts it in `Code.ZipFile`, `publish-layer-version` in `Content.ZipFile`,
 * and `update-function-code` in its own `ZipFile`. */
const ZIP_FILE_MEMBER: Record<string, string[]> = {
  "lambda CreateFunction": ["Code", "ZipFile"],
  "lambda PublishLayerVersion": ["Content", "ZipFile"],
  "lambda UpdateFunctionCode": ["ZipFile"],
};

function withoutZipFile(words: string[]): string[] {
  const at = words.indexOf("--zip-file");
  return at < 0 ? words : [...words.slice(0, at), ...words.slice(at + 2)];
}

function applyZipFile(service: string, apiName: string, words: string[], input: Record<string, unknown>, files: FileSystem): void {
  const at = words.indexOf("--zip-file");
  if (at < 0) return;
  const path = ZIP_FILE_MEMBER[`${service} ${apiName}`];
  if (!path) throw new ArgError("Unknown options: --zip-file. Type the command followed by help to see its parameters.");
  const value = words[at + 1] ?? "";
  if (!value.startsWith("fileb://")) throw new ArgError("--zip-file must be a zip file with the fileb:// prefix, e.g. fileb://function.zip");
  const bytes = files.get(value.slice("fileb://".length).replace(/^\.\//, ""));
  if (!bytes) throw new ArgError(`Error parsing parameter '--zip-file': Unable to load paramfile ${value}: no such file.`);
  let target = input;
  for (const member of path.slice(0, -1)) {
    target[member] = { ...((target[member] as Record<string, unknown> | undefined) ?? {}) };
    target = target[member] as Record<string, unknown>;
  }
  target[path[path.length - 1]] = bytes;
}

/** `aws lambda invoke ... outfile`: the AWS CLI writes the function's answer to the outfile
 * and prints the rest of the response. */
function takePayload(service: string, apiName: string, out: Record<string, unknown>, outfile: string | undefined, files: FileSystem): void {
  if (service !== "lambda" || apiName !== "Invoke") return;
  if (!outfile) throw new ArgError("aws lambda invoke: name the file the answer goes to, e.g. ... response.json");
  const payload = out.Payload;
  files.set(outfile.replace(/^\.\//, ""), payload instanceof Uint8Array ? payload : new Uint8Array());
  delete out.Payload;
}

export async function runAws(ctx: CliContext, words: string[]): Promise<RunResult> {
  const [service, op, ...rest] = words;
  if (!service || service === "help") return { output: topHelp(), status: 0 };
  if (service === "configure") return configure(op, rest);
  if (service === "s3") return runS3(ctx, words.slice(1));
  const spec = serviceInBuild(service);
  if (!spec) return notInBuild(service);
  const { client, module } = await clientFor(ctx, spec);
  if (!op || op === "help") return { output: serviceHelp(spec, module), status: 0 };
  if (op === "wait") return runWaiter(ctx, spec, rest);
  const entry = operationsOf(module).find(([cli]) => cli === op);
  if (!entry) {
    return fail(`aws: error: argument operation: Invalid choice: '${op}'. Run aws ${service} help to see the commands.`, 252);
  }
  const [cli, apiName] = entry;
  const operation = module[`${apiName}$`] as StaticOperationSchema;
  if (rest[0] === "help") return { output: operationHelp(spec, cli, operation), status: 0 };

  const { input, options, positional } = parseCall(withoutZipFile(rest), operation, ctx.files);
  applyZipFile(service, apiName, rest, input, ctx.files);
  const Command = module[`${apiName}Command`] as CommandClass;
  let out: ApiOutput;
  try {
    out = await paginate(
      async (i) => {
        const raw = (await client.send(new Command(i))) as Record<string, unknown>;
        await takeStream(raw, positional[0], ctx.files);
        takePayload(service, apiName, raw, positional[0], ctx.files);
        return plain(raw) as ApiOutput;
      },
      PAGING[`${service} ${apiName}`],
      input,
      options,
    );
  } catch (e) {
    if (e instanceof ArgError) throw e;
    return fail(`An error occurred (${errorName(e)}) when calling the ${apiName} operation: ${errorMessage(e)}`);
  }
  let value: unknown = out;
  if (options.query) {
    try {
      value = jmespath.search(out, options.query);
    } catch (e) {
      return fail(`Bad value for --query ${options.query}: ${errorMessage(e)}`, 252);
    }
  }
  return { output: format(value, options), status: 0 };
}

// `aws configure`: the terminal has one fixed profile, in us-east-1, with keys that only work in this tab.
const PROFILE: Record<string, string> = { region: "us-east-1", output: "json" };

function configure(op: string | undefined, rest: string[]): RunResult {
  if (op === "get") {
    const value = rest[0] ? PROFILE[rest[0].replace(/^default\./, "")] : undefined;
    return value === undefined ? { output: "", status: 1 } : { output: value, status: 0 };
  }
  if (op === "list") {
    return {
      output: [
        "      Name                    Value             Type    Location",
        "      ----                    -----             ----    --------",
        "   profile                <not set>             None    None",
        "access_key     ****************SHOP              env    ",
        "secret_key     ****************only              env    ",
        "    region                us-east-1              env    AWS_DEFAULT_REGION",
      ].join("\n"),
      status: 0,
    };
  }
  return fail("aws configure: this terminal is already set up for AWS Emulator. Try aws configure get region or aws configure list.", 252);
}
