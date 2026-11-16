// Runs one command from a workshop and decides whether it did what the lab says.
// Shared by the page and the end-to-end test.
import type { RunResult } from "./cli/run.ts";
import { checkFor, type Workshop } from "./model.ts";
import { parseOutput } from "./output.ts";

export type Verdict = { ok: true } | { ok: false; why: string };

export interface CommandRun {
  verdict: Verdict;
  result: RunResult;
}

/** How the command reaches the terminal: run one command line and return what it printed. */
export type Execute = (command: string) => Promise<RunResult>;

export async function runCommand(
  workshop: Workshop,
  command: string,
  execute: Execute,
  pause: (ms: number) => Promise<void>,
  /** The command's runnable id, so a command that appears on several pages gets its own page's check. */
  id?: string,
  maxRepeats = 30,
): Promise<CommandRun> {
  const lab = checkFor(workshop, command, id);
  // A step the reader is asked to edit runs in its filled-in form.
  const typed = lab.run ?? command;
  let result = await execute(typed);
  // A status that changes over time (an index becoming ACTIVE): run it again, as the lab says to.
  for (let attempt = 1; lab.until && attempt < maxRepeats; attempt++) {
    if (lab.until({ status: result.status, output: result.output, json: parseOutput(result.output) })) break;
    await pause(1000);
    result = await execute(typed);
  }
  const why = lab.check({ status: result.status, output: result.output, json: parseOutput(result.output) });
  return { verdict: why === null ? { ok: true } : { ok: false, why }, result };
}
