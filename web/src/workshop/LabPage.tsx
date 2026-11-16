import Markdown, { type Components } from "react-markdown";
import { commandsOf, type Block, type Page } from "./model.ts";
import { Check, Cross, Play } from "./icons.tsx";
import type { Verdict } from "./runBlock.ts";

interface Props {
  page: Page;
  verdicts: Record<string, Verdict>;
  runningId: string | null;
  disabled: boolean;
  onRun: (id: string, command: string) => void;
  /** For a step the reader is asked to edit: what the Run button fills in. */
  editNote?: (id: string, command: string) => string | undefined;
}

// Lab links leave the workshop, so they open in a new tab.
const markdown: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

function CommandCard({
  id,
  command,
  comment,
  note,
  verdict,
  running,
  disabled,
  onRun,
}: {
  id: string;
  command: string;
  comment?: string;
  note?: string;
  verdict: Verdict | undefined;
  running: boolean;
  disabled: boolean;
  onRun: (id: string, command: string) => void;
}) {
  const state = running ? "running" : verdict ? (verdict.ok ? "ok" : "bad") : "idle";
  return (
    <figure className={`lab-code lab-command ${state}`}>
      {comment && <figcaption>{comment}</figcaption>}
      <pre>{command}</pre>
      {note && <p className="lab-edit-note">{note}</p>}
      <div className="lab-code-foot">
        <button type="button" className={verdict ? "ghost" : undefined} onClick={() => onRun(id, command)} disabled={disabled}>
          <Play /> {verdict ? "Run again" : "Run"}
        </button>
        {state === "running" && <span className="ws-look">Running…</span>}
        {state === "ok" && (
          <span className="ws-stamp ok" key={`ok-${id}`}>
            <Check /> Matches the lab
          </span>
        )}
        {state === "bad" && verdict && !verdict.ok && (
          <>
            <span className="ws-stamp bad" key={`bad-${id}`}>
              <Cross /> Differs
            </span>
            <span className="ws-verdict bad">{verdict.why}</span>
          </>
        )}
      </div>
    </figure>
  );
}

/** What a code block without commands holds: the lab's code, its data, or what a command prints. */
function captionOf(lang: string): string {
  if (lang === "py" || lang === "python") return "Code from the lab";
  if (lang === "csv") return "Sample of the data";
  return "Example output from the lab";
}

function Blocks({ blocks, path, ...rest }: Omit<Props, "page"> & { blocks: Block[]; path: string }) {
  return (
    <>
      {blocks.map((block, i) => {
        const id = `${path}.${i}`;
        switch (block.kind) {
          case "md":
            return (
              <div key={id} className="lab-md">
                <Markdown components={markdown}>{block.text}</Markdown>
              </div>
            );
          case "code": {
            const commands = commandsOf(block);
            if (commands.length === 0) {
              return (
                <figure key={id} className="lab-code lab-output">
                  <figcaption>{captionOf(block.lang)}</figcaption>
                  <pre>{block.text}</pre>
                </figure>
              );
            }
            // One card per command, so independent commands run and pass on their own.
            return commands.map((c, k) => (
              <CommandCard
                key={`${id}.${k}`}
                id={`${id}.${k}`}
                command={c.command}
                comment={c.comment}
                note={rest.editNote?.(`${id}.${k}`, c.command)}
                verdict={rest.verdicts[`${id}.${k}`]}
                running={rest.runningId === `${id}.${k}`}
                disabled={rest.disabled}
                onRun={rest.onRun}
              />
            ));
          }
          case "expand":
            return (
              <details key={id} className="lab-expand">
                <summary>{block.header}</summary>
                <Blocks blocks={block.blocks} path={id} {...rest} />
              </details>
            );
          case "image":
            return <img key={id} className="lab-image" src={`${import.meta.env.BASE_URL}${block.src}`} alt={block.alt} loading="lazy" />;
          case "note":
            return (
              <aside key={id} className="lab-note">
                <Markdown components={markdown}>{block.text}</Markdown>
              </aside>
            );
          default:
            return null;
        }
      })}
    </>
  );
}

export function LabPage({ page, ...rest }: Props) {
  return <Blocks blocks={page.blocks} path={page.id} {...rest} />;
}
