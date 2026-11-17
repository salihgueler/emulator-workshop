// Reads `--flag value` arguments into an API input object the way the AWS CLI
// does: the operation's schema decides each member's type, so numbers become
// numbers, booleans become flags, lists take several values, structures take
// shorthand or JSON, and blobs are base64 (the AWS CLI v2 default).
import { NormalizedSchema } from "@smithy/core/schema";
import type { StaticOperationSchema } from "@smithy/types";
import { looksLikeShorthand, parseShorthand, ShorthandError, type ShorthandValue } from "./shorthand.ts";

export class ArgError extends Error {}

/** The terminal's files: the lab's sample data, plus anything written with `>` or an outfile. */
export type FileSystem = Map<string, Uint8Array>;

export const textEncoder = new TextEncoder();
export const textDecoder = new TextDecoder();

/** Options the AWS CLI handles itself instead of sending them to the API. */
export interface CliOptions {
  query?: string;
  output: "json" | "text";
  maxItems?: number;
  startingToken?: string;
  pageSize?: number;
  paginate: boolean;
}

const GLOBAL_WITH_VALUE = new Set(["region", "profile", "endpoint-url", "cli-read-timeout", "cli-connect-timeout", "color", "ca-bundle", "cli-binary-format"]);
const GLOBAL_FLAGS = new Set(["no-cli-pager", "debug", "no-verify-ssl", "no-sign-request", "cli-auto-prompt", "no-cli-auto-prompt"]);

const squash = (text: string) => text.replace(/[-_]/g, "").toLowerCase();

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function fileName(path: string): string {
  return path.replace(/^\.\//, "").replace(/^\/home\/workshop\/LHOL\//, "");
}

/** A value's text, reading `file://` (text) references from the terminal's files. */
function textOf(raw: string, files: FileSystem): string {
  if (!raw.startsWith("file://")) return raw;
  const bytes = files.get(fileName(raw.slice("file://".length)));
  if (!bytes) throw new ArgError(`Error parsing parameter: Unable to load paramfile ${raw}: no such file. Run ls to see the files here.`);
  return textDecoder.decode(bytes);
}

function parseJson(member: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new ArgError(`Error parsing parameter '--${member}': Invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** One value of a member, typed by its schema. JSON and shorthand values are typed member by member. */
function coerce(schema: NormalizedSchema, value: unknown, member: string): unknown {
  if (value === null || value === undefined) return value;
  if (schema.isStructSchema() || schema.isUnionSchema()) {
    if (typeof value !== "object" || Array.isArray(value)) {
      throw new ArgError(`Error parsing parameter '--${member}': expected a structure, got ${JSON.stringify(value)}`);
    }
    const out: Record<string, unknown> = {};
    const members = new Map<string, [string, NormalizedSchema]>();
    for (const [name, s] of schema.structIterator()) members.set(squash(name), [name, s]);
    for (const [k, v] of Object.entries(value)) {
      const found = members.get(squash(k));
      if (!found) throw new ArgError(`Error parsing parameter '--${member}': Unknown parameter in ${member}: "${k}", must be one of: ${[...members.values()].map(([n]) => n).join(", ")}`);
      out[found[0]] = coerce(found[1], v, member);
    }
    return out;
  }
  if (schema.isListSchema()) {
    const list = Array.isArray(value) ? value : [value];
    return list.map((v) => coerce(schema.getValueSchema(), v, member));
  }
  if (schema.isMapSchema()) {
    if (typeof value !== "object" || Array.isArray(value)) {
      throw new ArgError(`Error parsing parameter '--${member}': expected a map, got ${JSON.stringify(value)}`);
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, coerce(schema.getValueSchema(), v, member)]));
  }
  if (schema.isBooleanSchema()) {
    if (typeof value === "boolean") return value;
    if (value === "true" || value === "false") return value === "true";
    throw new ArgError(`Error parsing parameter '--${member}': expected true or false, got ${JSON.stringify(value)}`);
  }
  if (schema.isNumericSchema() || schema.isBigIntegerSchema() || schema.isBigDecimalSchema()) {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) throw new ArgError(`Error parsing parameter '--${member}': expected a number, got ${JSON.stringify(value)}`);
    return n;
  }
  if (schema.isTimestampSchema()) {
    const d = typeof value === "number" ? new Date(value * 1000) : new Date(String(value));
    if (Number.isNaN(d.getTime())) throw new ArgError(`Error parsing parameter '--${member}': expected a timestamp, got ${JSON.stringify(value)}`);
    return d;
  }
  if (schema.isBlobSchema()) {
    if (value instanceof Uint8Array) return value;
    const text = String(value);

    try {
      return base64ToBytes(text);
    } catch {
      throw new ArgError(`Invalid base64 for '--${member}': ${text.slice(0, 40)}. Use fileb://<file> for raw bytes.`);
    }
  }
  if (schema.isDocumentSchema()) return value;
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** The raw CLI words of one flag, turned into a JS value the schema then types. */
function rawValue(schema: NormalizedSchema, values: string[], flag: string, files: FileSystem): unknown {
  // fileb:// is raw bytes, for a blob or a streaming body.
  if (values.length === 1 && values[0].startsWith("fileb://")) {
    const bytes = files.get(fileName(values[0].slice("fileb://".length)));
    if (!bytes) throw new ArgError(`Error parsing parameter '--${flag}': Unable to load paramfile ${values[0]}: no such file.`);
    return bytes;
  }
  const texts = values.map((v) => textOf(v, files));
  const parse = (text: string): unknown => {
    const t = text.trim();
    if (t.startsWith("{") || t.startsWith("[")) return parseJson(flag, t);
    if (looksLikeShorthand(t) && (schema.isStructSchema() || schema.isMapSchema() || schema.isListSchema())) {
      try {
        return parseShorthand(t) as ShorthandValue;
      } catch (e) {
        throw new ArgError(`Error parsing parameter '--${flag}': ${e instanceof ShorthandError ? e.message : String(e)}`);
      }
    }
    return text;
  };
  if (schema.isListSchema()) {
    const item = schema.getValueSchema();
    // One JSON array, or one value per word: shorthand structures, or scalars.
    if (texts.length === 1 && texts[0].trim().startsWith("[")) return parseJson(flag, texts[0]);
    if (item.isStructSchema() || item.isMapSchema()) return texts.map(parse);
    if (texts.length === 1 && texts[0].includes(",") && !texts[0].trim().startsWith("{")) {
      return texts[0].split(",").map((s) => s.trim());
    }
    return texts;
  }
  if (schema.isStructSchema() || schema.isMapSchema() || schema.isDocumentSchema() || schema.isUnionSchema()) {
    return parse(texts.join(" "));
  }
  return texts.join(" ");
}

export interface ParsedCall {
  input: Record<string, unknown>;
  options: CliOptions;
  /** Words that were not flags, such as the outfile of `s3api get-object`. */
  positional: string[];
}

/** The operation's input members, keyed by the kebab-case flag the AWS CLI uses. */
export function flagsOf(operation: StaticOperationSchema): Map<string, [string, NormalizedSchema]> {
  const input = NormalizedSchema.of(operation[4]);
  const flags = new Map<string, [string, NormalizedSchema]>();
  for (const [name, schema] of input.structIterator()) flags.set(squash(name), [name, schema]);
  return flags;
}

export function parseCall(words: string[], operation: StaticOperationSchema, files: FileSystem): ParsedCall {
  // As in AWS CLI version 1, which the terminal's real CLI is: a blob parameter given as
  // text is that text's bytes (`--payload '{"a": 1}'`, `--plaintext hello`), unless
  // `--cli-binary-format base64` says the text is base64. Blobs inside JSON are base64.
  const format = words.indexOf("--cli-binary-format");
  const base64Blobs = format >= 0 && words[format + 1] === "base64";
  const flags = flagsOf(operation);
  const input: Record<string, unknown> = {};
  const options: CliOptions = { output: "json", paginate: true };
  const positional: string[] = [];
  let i = 0;
  while (i < words.length) {
    const word = words[i];
    if (!word.startsWith("--")) {
      positional.push(word);
      i += 1;
      continue;
    }
    const flag = word.slice(2);
    const values: string[] = [];
    let j = i + 1;
    while (j < words.length && !words[j].startsWith("--")) {
      values.push(words[j]);
      j += 1;
    }
    i = j;

    if (GLOBAL_FLAGS.has(flag)) {
      positional.push(...values);
      continue;
    }
    if (GLOBAL_WITH_VALUE.has(flag)) {
      // One value; words after it are positional (the outfile of `lambda invoke`).
      positional.push(...values.slice(1));
      continue;
    }
    if (flag === "query") options.query = values[0];
    else if (flag === "output") options.output = values[0] === "text" ? "text" : "json";
    else if (flag === "max-items") options.maxItems = Number(values[0]);
    else if (flag === "starting-token") options.startingToken = values[0];
    else if (flag === "page-size") options.pageSize = Number(values[0]);
    else if (flag === "no-paginate") options.paginate = false;
    else {
      const negated = flag.startsWith("no-") ? flags.get(squash(flag.slice(3))) : undefined;
      if (negated && negated[1].isBooleanSchema() && values.length === 0) {
        input[negated[0]] = false;
        continue;
      }
      const found = flags.get(squash(flag));
      if (!found) {
        throw new ArgError(`Unknown options: --${flag}. Type the command followed by help to see its parameters.`);
      }
      const [name, schema] = found;
      if (schema.isBooleanSchema() && values.length === 0) {
        input[name] = true;
        continue;
      }
      if (values.length === 0) throw new ArgError(`argument --${flag}: expected one argument`);
      // Only a list takes several words. Any other parameter takes one, and the
      // words after it are positional (the outfile of `s3api get-object`).
      if (!schema.isListSchema()) positional.push(...values.splice(1));
      // A streaming body (S3 PutObject --body) names a file, as in the AWS CLI.
      if (schema.isBlobSchema() && schema.isStreaming()) {
        const bytes = files.get(fileName(values[0].replace(/^fileb?:\/\//, "")));
        if (!bytes) throw new ArgError(`Error parsing parameter '--${flag}': ${values[0]}: no such file. Run ls to see the files here.`);
        input[name] = bytes;
        continue;
      }
      const value = rawValue(schema, values, flag, files);
      input[name] = schema.isBlobSchema() && typeof value === "string" && !base64Blobs ? textEncoder.encode(value) : coerce(schema, value, flag);
    }
  }
  return { input, options, positional };
}

/** A one-line type for `help`: string, integer, boolean, list, structure, map, blob, timestamp. */
export function typeName(schema: NormalizedSchema): string {
  if (schema.isStructSchema()) return "structure";
  if (schema.isUnionSchema()) return "union";
  if (schema.isListSchema()) return `list of ${typeName(schema.getValueSchema())}`;
  if (schema.isMapSchema()) return `map of ${typeName(schema.getValueSchema())}`;
  if (schema.isBooleanSchema()) return "boolean";
  if (schema.isNumericSchema()) return "number";
  if (schema.isBlobSchema()) return schema.isStreaming() ? "file" : "blob (base64)";
  if (schema.isTimestampSchema()) return "timestamp";
  if (schema.isDocumentSchema()) return "document (JSON)";
  return "string";
}
