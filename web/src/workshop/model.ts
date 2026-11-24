// What every workshop is made of, and the rules for running one: which code
// blocks hold commands, how they split into one runnable command each, and how a
// command finds its check.
import { splitCommands, tokenize } from "./cli/tokenize.ts";
import type { Program } from "./cli/run.ts";
import type { Check, LabCommand } from "./lab.ts";

export type Block =
  | { kind: "md"; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "expand"; header: string; blocks: Block[] }
  | { kind: "image"; alt: string; src: string }
  | { kind: "note"; text: string };

export interface Page {
  id: string;
  title: string;
  source: string;
  /** Written for this workshop rather than taken from the lab. */
  ours?: boolean;
  blocks: Block[];
}

/** The imported lab text (content.json files, written by scripts/import-lab.mjs). */
export interface Imported {
  source: string;
  license: string;
  commit: string;
  pages: Page[];
}

/** Where a workshop's text comes from, for the credit line and the picker. */
export type Credit =
  | {
      kind: "lab";
      /** The published lab or tutorial, and a page of it to link to. */
      name: string;
      url: string;
      /** The folder or file in the source repository the pages come from. */
      sourcePath: string;
      /** Where the source link points, when it is not a GitHub repository (Workshop Studio). */
      sourceUrl?: string;
      imported: Imported;
    }
  | {
      /** Written for this site; the references are the AWS documentation it follows. */
      kind: "ours";
      references: { label: string; url: string }[];
    };

export interface Workshop {
  id: string;
  title: string;
  /** e.g. "200 level · about 45 minutes". */
  level: string;
  summary: string;
  /** What the picker lists under "You'll learn". */
  learn: string[];
  services: string[];
  credit: Credit;
  pages: Page[];
  notes: Record<string, string>;
  /** Expected results, keyed by the command text (whitespace-insensitive). */
  checks: Map<string, LabCommand>;
  /** Files in the terminal's folder at the start, as [name, path under src/workshop]. */
  files: [string, string][];
  programs: Record<string, Program>;
  /**
   * Shell commands run, unseen, on a fresh emulator before the reader starts: what
   * a hosted event's account would already contain (for example a pre-staged bucket).
   */
  setup?: string[];
  /**
   * Which emulator build the workshop runs on. `small` (the default) has the site's eight
   * services; `full` adds Lambda, KMS, Kinesis, CloudWatch Logs, Cognito and Glue, and needs
   * a cross-origin isolated page.
   */
  build?: "small" | "full";
}

/** Run a workshop's setup commands in a fresh shell; a failure stops with its output. */
export async function prepare(workshop: Workshop, run: (line: string) => Promise<{ output: string; status: number }>): Promise<void> {
  for (const line of workshop.setup ?? []) {
    const result = await run(line);
    if (result.status !== 0) throw new Error(`${workshop.id} setup failed: ${line}: ${result.output.slice(0, 200)}`);
  }
}

const SHELL_COMMANDS = new Set([
  "aws", "cd", "curl", "unzip", "watch", "ls", "cat", "echo", "python", "python3",
  "rm", "cp", "mv", "mkdir", "touch", "export", "zip", "jq", "head", "tail", "grep", "wc", "sort",
]);

/** Shell code that only works as a whole: a heredoc, a loop or test, or a command substitution. */
const SCRIPT = /<<-?\s*['"]?\w+|^\s*(while|for|until|if)\b|\$\(/m;
const ASSIGNMENT = /^\s*[A-Za-z_]\w*=/;

/** A line that sets a shell variable (not a `Name=Value` argument continued from the line above). */
function setsVariable(text: string): boolean {
  let continued = false;
  for (const line of text.split("\n")) {
    if (!continued && ASSIGNMENT.test(line)) return true;
    continued = /\\\s*$/.test(line);
  }
  return false;
}

const firstCommandLine = (text: string) => text.split("\n").map((l) => l.trim()).find((l) => l !== "" && !l.startsWith("#"));

/** One command of a code block, with the comment line the lab put above it, if any. */
export interface BlockCommand {
  command: string;
  comment?: string;
}

/**
 * The commands in a code block, one entry each, or none when the block is example
 * output or code to read. A block that lists several independent commands (four
 * create-table calls, say) becomes several commands, each run and checked on its own.
 * A block of shell code that only works as a whole (a loop, a heredoc, variables)
 * is one command.
 */
export function commandsOf(block: Block): BlockCommand[] {
  // Untagged blocks count too: whether the first word is a command tells code from output.
  if (block.kind !== "code" || !["bash", "sh", "shell", ""].includes(block.lang)) return [];
  if (SCRIPT.test(block.text) || setsVariable(block.text)) {
    const first = firstCommandLine(block.text);
    const word = first?.split(/[\s=]/)[0] ?? "";
    const assignment = first !== undefined && /^[A-Za-z_]\w*=/.test(first);
    return first !== undefined && (assignment || SHELL_COMMANDS.has(word)) ? [{ command: block.text.trim() }] : [];
  }
  const out: BlockCommand[] = [];
  let comment: string | undefined;
  for (const line of splitCommands(block.text)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) {
      comment = trimmed.replace(/^#+\s*/, "");
      continue;
    }
    let words: string[];
    try {
      words = tokenize(line);
    } catch {
      return [];
    }
    if (words.length === 0) continue;
    if (!SHELL_COMMANDS.has(words[0])) return []; // e.g. a fenced `"Count": 1,`
    out.push({ command: trimmed, comment });
    comment = undefined;
  }
  return out;
}

export const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

const ok: Check = (r) => (r.status === 0 ? null : `the command failed: ${r.output.slice(0, 200)}`);

/** A check map from a list of expectations; the first one for a command wins. */
export function checkMap(commands: LabCommand[]): Map<string, LabCommand> {
  const map = new Map<string, LabCommand>();
  for (const command of commands) {
    const key = normalize(command.cmd);
    if (!map.has(key)) map.set(key, command);
  }
  return map;
}

/** A check map's key for a command's place on a page (its runnable id). */
export const idKey = (id: string) => `#${id}`;

/**
 * The check for one command: the workshop's expectation for that command on its
 * page when the id is known, then for that command text, or "it ran" for shell steps.
 */
export function checkFor(workshop: Workshop, command: string, id?: string): LabCommand {
  return (
    (id === undefined ? undefined : workshop.checks.get(idKey(id))) ??
    workshop.checks.get(normalize(command)) ?? { cmd: command, check: ok }
  );
}

/** Every runnable command on a page, in reading order, each with a stable id. */
export function runnableCommands(page: Page): { id: string; command: string }[] {
  const out: { id: string; command: string }[] = [];
  const walk = (blocks: Block[], path: string) => {
    blocks.forEach((block, i) => {
      const id = `${path}.${i}`;
      if (block.kind === "expand") walk(block.blocks, id);
      commandsOf(block).forEach((c, k) => out.push({ id: `${id}.${k}`, command: c.command }));
    });
  };
  walk(page.blocks, page.id);
  return out;
}
