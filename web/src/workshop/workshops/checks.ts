// Building blocks for a workshop's checks, and a way to attach them to the
// commands of imported pages without copying each command's text.
import type { Check, CheckInput, LabCommand } from "../lab.ts";
import { idKey, normalize, runnableCommands, type Page } from "../model.ts";

export const failed = (r: CheckInput) => `the command failed: ${r.output.slice(0, 200)}`;

/** The command exited 0. */
export const ok: Check = (r) => (r.status === 0 ? null : failed(r));

/** Any outcome: for a command the lab offers as an alternative that does not apply here. */
export const either: Check = () => null;

/** The command printed nothing and exited 0, as an empty receive or a put with no response body does. */
export const silent: Check = (r) => (r.status !== 0 ? failed(r) : r.output.trim() === "" ? null : `expected no output, got: ${r.output.slice(0, 120)}`);

/** The output contains every one of these lines or fragments. */
export function prints(...parts: (string | RegExp)[]): Check {
  return (r) => {
    if (r.status !== 0) return failed(r);
    const missing = parts.filter((p) => (typeof p === "string" ? !r.output.includes(p) : !p.test(r.output)));
    return missing.length ? `missing from the output: ${missing.map(String).join(" | ")}` : null;
  };
}

/** The output is JSON and `test` says what about it differs (or null). */
export function json(test: (value: Record<string, unknown>) => string | null): Check {
  return (r) => {
    if (r.status !== 0) return failed(r);
    if (typeof r.json !== "object" || r.json === null) return `expected JSON output, got: ${r.output.slice(0, 120)}`;
    return test(r.json as Record<string, unknown>);
  };
}

/** A path into parsed JSON, e.g. at(v, "Attributes", "QueueArn"). */
export function at(value: unknown, ...path: (string | number)[]): unknown {
  let v = value;
  for (const key of path) {
    if (typeof v !== "object" || v === null) return undefined;
    v = (v as Record<string | number, unknown>)[key];
  }
  return v;
}

export interface Expect {
  check: Check;
  look?: string;
  /** What Run types instead, for a step the reader is asked to edit (see LabCommand). */
  run?: string;
}

/**
 * Pair each page's runnable commands, in order, with its expectations. The count
 * must match, so a change to the imported text fails here instead of leaving a
 * command unchecked or checked against the wrong expectation.
 *
 * The map holds each check twice: by the command's id (its place on the page),
 * which is what a Run button looks up, and by its text, for a command typed into
 * the terminal. A lab that runs the same command on several pages expects
 * different results each time, so the id decides.
 */
export function checksByPage(pages: Page[], expected: Record<string, Expect[]>): Map<string, LabCommand> {
  const map = new Map<string, LabCommand>();
  for (const page of pages) {
    const commands = runnableCommands(page);
    const expectations = expected[page.id] ?? [];
    if (expectations.length !== commands.length) {
      throw new Error(`${page.id}: ${commands.length} commands but ${expectations.length} expectations`);
    }
    commands.forEach((c, i) => {
      const lab = { cmd: c.command, ...expectations[i] };
      map.set(idKey(c.id), lab);
      const key = normalize(c.command);
      if (!map.has(key)) map.set(key, lab);
    });
  }
  for (const id of Object.keys(expected)) {
    if (!pages.some((p) => p.id === id)) throw new Error(`expectations for a page that does not exist: ${id}`);
  }
  return map;
}
