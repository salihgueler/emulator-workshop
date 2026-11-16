import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import type { RunResult } from "./cli/run.ts";
import { needsMoreInput } from "./cli/tokenize.ts";

interface Entry {
  id: number;
  command: string;
  prompt: string;
  result: RunResult | null;
}

export interface TerminalHandle {
  /** Type a command into the prompt and run it, as if the user pressed Enter. */
  run: (command: string) => Promise<RunResult | null>;
  clear: () => void;
  /** Clear the scrollback and show the starting folder again. */
  reset: () => void;
}

interface Props {
  ref: Ref<TerminalHandle>;
  disabled: boolean;
  execute: (command: string) => Promise<RunResult>;
}

const HOME = "/home/workshop";
const promptFor = (cwd: string) => `workshop:${cwd.startsWith(HOME) ? `~${cwd.slice(HOME.length)}` : cwd} $`;

export function Terminal({ ref, disabled, execute }: Props) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState(promptFor(`${HOME}/LHOL`));
  const history = useRef<string[]>([]);
  const historyAt = useRef<number>(-1);
  const nextId = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [entries]);

  const runOne = async (command: string): Promise<RunResult> => {
    const id = ++nextId.current;
    setEntries((prev) => [...prev, { id, command, prompt, result: null }]);
    const result = await execute(command);
    if (result.cwd) setPrompt(promptFor(result.cwd));
    if (result.clear) {
      setEntries([]);
    } else {
      setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, result } : e)));
    }
    return result;
  };

  const runText = async (text: string): Promise<RunResult | null> => {
    // The shell runs what was typed as one script, the way bash reads a paste.
    const command = text.trim();
    if (command === "") return null;
    setBusy(true);
    let last: RunResult | null = null;
    try {
      history.current.push(command);
      last = await runOne(command);
    } finally {
      historyAt.current = -1;
      setBusy(false);
      input.current?.focus();
    }
    return last;
  };

  useImperativeHandle(ref, () => ({
    reset: () => {
      setEntries([]);
      setPrompt(promptFor(`${HOME}/LHOL`));
    },
    run: async (command) => {
      setDraft("");
      return runText(command);
    },
    clear: () => setEntries([]),
  }));

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // A trailing backslash or an open quote continues the command on the next line,
    // the way a shell keeps reading.
    if (e.key === "Enter" && !e.shiftKey && !needsMoreInput(draft)) {
      e.preventDefault();
      if (busy || disabled) return;
      const text = draft;
      setDraft("");
      void runText(text);
      return;
    }
    const atStart = e.currentTarget.selectionStart === 0;
    if (e.key === "ArrowUp" && atStart && history.current.length > 0) {
      e.preventDefault();
      const at = historyAt.current === -1 ? history.current.length - 1 : Math.max(0, historyAt.current - 1);
      historyAt.current = at;
      setDraft(history.current[at]);
    } else if (e.key === "ArrowDown" && historyAt.current !== -1) {
      e.preventDefault();
      const at = historyAt.current + 1;
      if (at >= history.current.length) {
        historyAt.current = -1;
        setDraft("");
      } else {
        historyAt.current = at;
        setDraft(history.current[at]);
      }
    }
  };

  return (
    <section className="terminal" aria-label="Terminal">
      <header className="terminal-head">
        <span className="terminal-name">Terminal</span>
        <span className="terminal-where">{prompt.replace(/ \$$/, "")}</span>
      </header>
      <div className="terminal-scroll" ref={scroller} onClick={() => input.current?.focus()}>
        <p className="terminal-banner">
          bash with the AWS CLI, answered by AWS Emulator in this tab. Type help for the commands.
        </p>
        {entries.map((entry) => (
          <div key={entry.id} className="terminal-entry">
            <pre className="terminal-command">
              <span className="terminal-prompt">{entry.prompt}</span> {entry.command}
            </pre>
            {entry.result === null ? (
              <pre className="terminal-output muted">running…</pre>
            ) : (
              entry.result.output && (
                <pre className={entry.result.status === 0 ? "terminal-output" : "terminal-output terminal-failed"}>
                  {entry.result.output}
                </pre>
              )
            )}
          </div>
        ))}
      </div>
      <label className="terminal-input">
        <span className="terminal-prompt" aria-hidden="true">
          {prompt}
        </span>
        <textarea
          ref={input}
          aria-label="Command"
          rows={Math.min(8, Math.max(1, draft.split("\n").length))}
          value={draft}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder={disabled ? "starting…" : "type help"}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </label>
    </section>
  );
}
