import { Link } from "@tanstack/react-router";
import { HowItWorksSummary } from "./HowItWorks.tsx";
import { ArrowRight } from "./icons.tsx";
import type { Workshop } from "./model.ts";
import "./workshop.css";

/** The level number of "200 level · about 45 minutes", and the rest of it. */
function levelOf(level: string): { number: string; duration: string } {
  const [first = "", ...rest] = level.split("·").map((s) => s.trim());
  return { number: first.replace(/\s*level$/i, ""), duration: rest.join(" · ") };
}

/** The workshop list at the site root; each entry links to /workshops/<id>. */
export function Picker({ workshops }: { workshops: readonly Workshop[] }) {
  return (
    <div className="nb-desk">
      <main className="nb-sheet contents">
        <header className="contents-head">
          <h1>Workshops</h1>
          <p className="contents-intro">
            Hands-on AWS labs that run start to finish in this tab. Each one pairs the lab’s text with a terminal: bash and
            the AWS CLI, answered by AWS Emulator inside the browser. No AWS account, no credentials, nothing to clean up.
          </p>
          <p className="contents-legend">
            <span className="lvl-key">100–300</span> is the lab’s level, from introductory to advanced.
          </p>
        </header>
        <HowItWorksSummary />
        <ol className="contents-list">
          {workshops.map((w) => {
            const { number, duration } = levelOf(w.level);
            return (
              <li key={w.id}>
                <Link className="entry" to="/workshops/$workshopId/{-$pageId}" params={{ workshopId: w.id }}>
                  <span className="entry-level" aria-label={`${number} level`}>
                    {number}
                  </span>
                  <span className="entry-body">
                    <span className="entry-title">
                      <span className="entry-name">{w.title}</span>
                      <span className="entry-leader" aria-hidden="true" />
                      <span className="entry-open">
                        Open <ArrowRight />
                      </span>
                    </span>
                    <span className="entry-summary">{w.summary}</span>
                    <span className="entry-learn">
                      {w.learn.map((item) => (
                        <span key={item}>{item}</span>
                      ))}
                    </span>
                    <span className="entry-foot">
                      <span>{w.services.join(" · ")}</span>
                      <span>{duration}</span>
                      <span>{w.pages.length} pages</span>
                      <span>{w.credit.kind === "lab" ? `From ${w.credit.name}` : "Written for this site"}</span>
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
        <footer className="contents-foot">
          AWS Emulator is about 5.3 MB of WebAssembly. The AWS CLI (Python, about 10 MB) loads when you open a workshop.{" "}
          <Link to="/playground">The service playground</Link> calls the emulator from the AWS SDK directly.
        </footer>
      </main>
    </div>
  );
}
