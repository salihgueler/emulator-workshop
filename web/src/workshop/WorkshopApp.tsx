import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { WorkerEmulator } from "../emulator/client.ts";
import { MODULE_URLS } from "../emulator/modules.ts";
import { setEmulatorBuild } from "./cli/services.ts";
import type { RunResult } from "./cli/run.ts";
import { Shell, type RealCli } from "./cli/shell.ts";
import { ArrowLeft, ArrowRight, Check, Cross, Play, Reset } from "./icons.tsx";
import { checkFor, prepare, runnableCommands, type Credit, type Page, type Workshop } from "./model.ts";
import { workshopFiles } from "./files.ts";
import { LabPage } from "./LabPage.tsx";
import { runCommand, type Verdict } from "./runBlock.ts";
import { Terminal, type TerminalHandle } from "./Terminal.tsx";
import "./workshop.css";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A fresh terminal for a workshop: its starting files and scripts, on this emulator. */
async function newShell(workshop: Workshop, emulator: WorkerEmulator, awsCli: RealCli | undefined): Promise<Shell> {
  const shell = await Shell.create({ handler: emulator.handler(), files: workshopFiles(workshop), sleep, programs: workshop.programs, awsCli });
  await prepare(workshop, (line) => shell.run(line));
  return shell;
}

/**
 * Which CLI the terminal's `aws` runs. The real AWS CLI (Python, under Pyodide in
 * the emulator's worker) is the default; the built-in one starts instantly.
 */
type CliChoice = "real" | "builtin";
type CliState = { kind: "loading" } | { kind: "real"; version: string } | { kind: "builtin"; failed?: string };

const CHOICE_KEY = "aws-emulator.cli";
const savedChoice = (): CliChoice => {
  try {
    return localStorage.getItem(CHOICE_KEY) === "builtin" ? "builtin" : "real";
  } catch {
    return "real";
  }
};

type PageState = "empty" | "todo" | "partial" | "done" | "bad";
type Runnable = Map<string, { id: string; command: string }[]>;

function pageState(page: Page, runnable: Runnable, verdicts: Record<string, Verdict>, read: ReadonlySet<string>): PageState {
  const blocks = runnable.get(page.id) ?? [];
  // A page with nothing to run is complete once it has been opened.
  if (blocks.length === 0) return read.has(page.id) ? "done" : "empty";
  const seen = blocks.map((b) => verdicts[b.id]).filter((v): v is Verdict => v !== undefined);
  if (seen.some((v) => !v.ok)) return "bad";
  if (seen.length === blocks.length) return "done";
  return seen.length > 0 ? "partial" : "todo";
}

function CreditLine({ credit }: { credit: Credit }) {
  if (credit.kind === "ours") {
    return (
      <p className="ws-credit">
        This workshop was written for this site. It follows{" "}
        {credit.references.map((r, i) => (
          <span key={r.url}>
            {i > 0 && (i === credit.references.length - 1 ? " and " : ", ")}
            <a href={r.url} target="_blank" rel="noopener noreferrer">
              {r.label}
            </a>
          </span>
        ))}
        .
      </p>
    );
  }
  const { imported } = credit;
  return (
    <p className="ws-credit">
      The lab text is{" "}
      <a href={credit.url} target="_blank" rel="noopener noreferrer">
        {credit.name}
      </a>{" "}
      (
      <a
        href={credit.sourceUrl ?? `${imported.source}/tree/${imported.commit}/${credit.sourcePath}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        source
      </a>
      , {imported.license}), shown as written. The Getting started page and the notes marked "In this browser workshop" are
      ours.
    </p>
  );
}

interface Props {
  workshop: Workshop;
  /** The open lab page, from the URL. */
  current: number;
  /** Open a lab page by changing the URL; `replace` skips a history entry. */
  onOpen: (index: number, replace?: boolean) => void;
}

export default function WorkshopApp({ workshop, current, onOpen }: Props) {
  const pages = workshop.pages;
  const runnableByPage: Runnable = useMemo(() => new Map(pages.map((p) => [p.id, runnableCommands(p)])), [pages]);
  const emulatorRef = useRef<WorkerEmulator | null>(null);
  const terminal = useRef<TerminalHandle>(null);
  const guide = useRef<HTMLElement>(null);
  // The shell lives in a ref: "Start over" swaps it while a run is in progress, and the
  // next command must reach the new one, not the one an older render captured.
  const shellRef = useRef<Shell | null>(null);
  const [ready, setReady] = useState(false);
  const realCli = useRef<RealCli | undefined>(undefined);
  const [cli, setCli] = useState<CliState>(() => (savedChoice() === "real" ? { kind: "loading" } : { kind: "builtin" }));

  /** Load the real AWS CLI into the worker (once) and point the terminal's `aws` at it. */
  const loadRealCli = useCallback(async (emulator: WorkerEmulator, signal?: AbortSignal) => {
    setCli({ kind: "loading" });
    try {
      const { version } = await emulator.loadCli();
      if (signal?.aborted) return;
      realCli.current = (request) => emulator.awsCli(request);
      shellRef.current?.setAwsCli(realCli.current);
      setCli({ kind: "real", version });
    } catch (e) {
      if (signal?.aborted) return;
      shellRef.current?.setAwsCli(undefined);
      setCli({ kind: "builtin", failed: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  const chooseCli = (choice: CliChoice) => {
    try {
      localStorage.setItem(CHOICE_KEY, choice);
    } catch {
      // Private windows can refuse storage; the choice still holds for this page.
    }
    if (choice === "builtin") {
      shellRef.current?.setAwsCli(undefined);
      setCli({ kind: "builtin" });
    } else if (emulatorRef.current) {
      void loadRealCli(emulatorRef.current);
    }
  };
  const [status, setStatus] = useState("Starting AWS Emulator in this tab…");
  const [error, setError] = useState<string | null>(null);
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  const [runningId, setRunningId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const unmounted = new AbortController();
    setEmulatorBuild(workshop.build ?? "small");
    WorkerEmulator.load(MODULE_URLS[workshop.build ?? "small"])
      .then(async ({ emulator, downloaded, ms }) => {
        if (unmounted.signal.aborted) {
          emulator.terminate();
          return;
        }
        emulatorRef.current = emulator;
        const started = await newShell(workshop, emulator, undefined);
        if (unmounted.signal.aborted) return;
        shellRef.current = started;
        setReady(true);
        setStatus(
          `AWS Emulator is running in this tab (${(downloaded / 1024 / 1024).toFixed(1)} MB, started in ${ms.toFixed(0)} ms). No AWS account is used.`,
        );
        if (savedChoice() === "real") await loadRealCli(emulator, unmounted.signal);
      })
      .catch((e: unknown) => {
        setStatus("AWS Emulator could not start in this browser.");
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      unmounted.abort();
      emulatorRef.current?.terminate();
      emulatorRef.current = null;
    };
  }, [workshop, loadRealCli]);

  const [read, setRead] = useState<ReadonlySet<string>>(() => new Set([pages[current].id]));

  // The URL decides the open page, so the browser's back and forward buttons and
  // a shared link count as opening it too, not only the page list and the Next button.
  const [shown, setShown] = useState(current);
  if (shown !== current) {
    setShown(current);
    setRead((prev) => new Set(prev).add(pages[current].id));
  }

  useEffect(() => {
    guide.current?.scrollTo({ top: 0 });
  }, [current]);

  const open = (index: number, replace?: boolean) => {
    if (index !== current) onOpen(index, replace);
  };

  const execute = useCallback(
    async (line: string): Promise<RunResult> => {
      const shell = shellRef.current;
      if (!shell) return { output: "AWS Emulator is still starting.", status: 1 };
      try {
        return await shell.run(line);
      } catch (e) {
        return { output: `Unexpected error: ${e instanceof Error ? e.message : String(e)}`, status: 255 };
      }
    },
    [],
  );

  /** Run one command of the lab in the terminal, the way a reader would paste it. */
  const runOne = useCallback(async (id: string, command: string): Promise<Verdict> => {
    setRunningId(id);
    try {
      const run = await runCommand(
        workshop,
        command,
        async (line) => (await terminal.current?.run(line)) ?? { output: "the terminal is not ready", status: 1 },
        sleep,
        id,
      );
      setVerdicts((prev) => ({ ...prev, [id]: run.verdict }));
      return run.verdict;
    } finally {
      setRunningId(null);
    }
  }, [workshop]);

  const guard = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const runPage = (index: number) =>
    guard(async () => {
      for (const c of runnableByPage.get(pages[index].id) ?? []) await runOne(c.id, c.command);
    });

  const reset = async () => {
    const emulator = emulatorRef.current;
    if (!emulator) return;
    await emulator.reset();
    // A new shell: files written in the terminal go, and so do variables and the working folder.
    shellRef.current = await newShell(workshop, emulator, cli.kind === "real" ? realCli.current : undefined);
    setVerdicts({});
    setRead(new Set([pages[current].id]));
    terminal.current?.reset();
  };

  const runAll = () =>
    guard(async () => {
      await reset();
      for (let p = 0; p < pages.length; p++) {
        // Replace, so a full run doesn't leave one history entry per page.
        onOpen(p, true);
        const blocks = runnableByPage.get(pages[p].id) ?? [];
        if (blocks.length === 0) continue;
        for (const c of blocks) await runOne(c.id, c.command);
      }
    });

  const allBlocks = [...runnableByPage.values()].flat();
  const passed = allBlocks.filter((b) => verdicts[b.id]?.ok).length;
  const failed = allBlocks.filter((b) => verdicts[b.id] && !verdicts[b.id]?.ok).length;
  const page = pages[current];
  const state = pageState(page, runnableByPage, verdicts, read);
  const disabled = !ready || cli.kind === "loading" || busy || runningId !== null;
  const runnable = runnableByPage.get(page.id) ?? [];
  const finished = passed === allBlocks.length;

  return (
    <div className="ws">
      <header className="ws-header">
        <Link className="ws-back" to="/">
          <ArrowLeft /> All workshops
        </Link>
        <div className="ws-titleblock">
          <h1>{workshop.title}</h1>
          <p className="ws-meta">
            {workshop.level} · {workshop.services.join(", ")}
          </p>
        </div>
        <div className={finished ? "ws-progress done" : "ws-progress"} aria-live="polite">
          <span
            className="ws-bar"
            role="progressbar"
            aria-label="Commands checked"
            aria-valuemin={0}
            aria-valuemax={allBlocks.length}
            aria-valuenow={passed}
          >
            <i style={{ width: `${allBlocks.length ? (100 * passed) / allBlocks.length : 0}%` }} />
          </span>
          <span className="ws-progress-text">
            {finished && <Check />}
            {passed} of {allBlocks.length} commands checked
            {failed > 0 && <span className="ws-progress-bad"> · {failed} differ</span>}
          </span>
        </div>
        <div className="ws-actions">
          <label className="ws-cli">
            AWS CLI
            <select
              value={cli.kind === "builtin" ? "builtin" : "real"}
              disabled={!ready || cli.kind === "loading" || busy || runningId !== null}
              onChange={(e) => chooseCli(e.target.value === "builtin" ? "builtin" : "real")}
            >
              <option value="real">{cli.kind === "real" ? `AWS CLI ${cli.version}` : "AWS CLI (Python)"}</option>
              <option value="builtin">Built-in (instant)</option>
            </select>
          </label>
          <button type="button" className="ghost" onClick={() => void guard(reset)} disabled={disabled}>
            <Reset /> Start over
          </button>
          <button type="button" onClick={() => void runAll()} disabled={disabled}>
            <Play /> Run the whole lab
          </button>
        </div>
        <p className="ws-status" role="status">
          <span>{status}</span>
          <span>
            {cli.kind === "loading" && "Loading the AWS CLI (Python, about 10 MB the first time)…"}
            {cli.kind === "real" && `The terminal runs the AWS CLI ${cli.version}, in Python in this tab.`}
            {cli.kind === "builtin" &&
              (cli.failed
                ? `The AWS CLI could not load (${cli.failed}), so the terminal uses its built-in CLI.`
                : "The terminal uses its built-in AWS CLI, which starts instantly.")}
          </span>
        </p>
      </header>

      {error && (
        <p className="ws-error" role="alert">
          {error}
        </p>
      )}

      <div className="ws-body">
        <nav className="ws-steps" aria-label="Lab pages">
          <h2 className="ws-steps-head">Lab pages</h2>
          <ol>
            {pages.map((p, i) => {
              const s = pageState(p, runnableByPage, verdicts, read);
              const blocks = runnableByPage.get(p.id) ?? [];
              const done = blocks.filter((b) => verdicts[b.id]?.ok).length;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    className={i === current ? "ws-step active" : "ws-step"}
                    aria-current={i === current ? "page" : undefined}
                    onClick={() => open(i)}
                  >
                    {s === "done" ? (
                      <span className="step-mark ok" role="img" aria-label="complete">
                        <Check />
                      </span>
                    ) : s === "bad" ? (
                      <span className="step-mark bad" role="img" aria-label="has a difference">
                        <Cross />
                      </span>
                    ) : (
                      <span className={s === "partial" ? "step-mark partial" : "step-mark"} aria-hidden="true" />
                    )}
                    <span className="step-title">{p.title}</span>
                    {blocks.length > 0 && (
                      <span className="step-count">
                        {done}/{blocks.length}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
          <CreditLine credit={workshop.credit} />
        </nav>

        <main className="ws-guide" ref={guide}>
          <div className="ws-page-head">
            <div>
              <h2>{page.title}</h2>
              <p className="ws-page-sub">
                Page {current + 1} of {pages.length}
                {runnable.length > 0 && ` · ${runnable.length} ${runnable.length === 1 ? "command" : "commands"}`}
              </p>
            </div>
            {runnable.length > 0 && (
              <button type="button" className="ghost" onClick={() => void runPage(current)} disabled={disabled}>
                Run every command on this page
              </button>
            )}
          </div>
          {state === "done" && runnable.length > 0 && (
            <p className="ws-done" role="status">
              <Check />
              {runnable.length === 1
                ? "The command on this page matches the lab."
                : `All ${runnable.length} commands on this page match the lab.`}
            </p>
          )}
          {workshop.notes[page.id] && (
            <aside className="ws-platform-note">
              <strong>In this browser workshop:</strong> {workshop.notes[page.id]}
            </aside>
          )}
          <LabPage
            page={page}
            editNote={(id, command) => {
              const lab = checkFor(workshop, command, id);
              return lab.run ? lab.look : undefined;
            }}
            verdicts={verdicts}
            runningId={runningId}
            disabled={disabled}
            onRun={(id, command) => void runOne(id, command)}
          />
          <div className="ws-nav">
            <button type="button" className="ghost" onClick={() => open(Math.max(0, current - 1))} disabled={current === 0}>
              <ArrowLeft /> Previous page
            </button>
            <button
              type="button"
              onClick={() => open(Math.min(pages.length - 1, current + 1))}
              disabled={current === pages.length - 1}
            >
              Next page <ArrowRight />
            </button>
          </div>
        </main>

        <Terminal ref={terminal} disabled={!ready || cli.kind === "loading"} execute={execute} />
      </div>
    </div>
  );
}
