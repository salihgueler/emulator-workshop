import { Fragment, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import Markdown from "react-markdown";
import { ArrowRight } from "./icons.tsx";
import text from "./how-it-works.md?raw";
import "./workshop.css";

interface Stage {
  title: string;
  detail: string;
}

interface Phase {
  where: string;
  stages: Stage[];
}

/** The pipeline, left to right: where each step happens, and what it produces. */
const PHASES: Phase[] = [
  {
    where: "Built on a laptop",
    stages: [
      { title: "AWS Emulator source", detail: "Rust code from aws/aws-emulator, with a patch for the browser" },
      { title: "Build", detail: "Cargo compiles the emulator to WebAssembly. Vite builds the React app." },
      { title: "Static files", detail: "HTML, JavaScript, the emulator (5.3\u00a0MB) and the AWS CLI bundle (13\u00a0MB)" },
    ],
  },
  {
    where: "Hosted on AWS",
    stages: [{ title: "S3 and CloudFront", detail: "A private bucket, served over HTTPS" }],
  },
  {
    where: "Runs in your browser",
    stages: [
      {
        title: "Your browser tab",
        detail: "A Web Worker runs the emulator. The terminal and the SDK send their requests to it.",
      },
    ],
  },
];

/** The marker in how-it-works.md where the page shows the diagram. */
export const DIAGRAM_MARKER = "<!-- diagram -->";

/** The build-and-deploy diagram, left to right (top to bottom on narrow screens). */
export function HowItWorksDiagram() {
  const firstNumber = PHASES.map((_, p) => 1 + PHASES.slice(0, p).reduce((n, phase) => n + phase.stages.length, 0));
  return (
    <figure className="how-figure">
      <div className="how-flow">
        {PHASES.map((phase, p) => (
          <Fragment key={phase.where}>
            {p > 0 && <Arrow />}
            <div className="how-phase">
              <span className="how-where">{phase.where}</span>
              <ol className="how-stages" start={firstNumber[p]}>
                {phase.stages.map((stage, s) => (
                  <li key={stage.title} className="how-stage">
                    {s > 0 && <Arrow />}
                    <span className="how-card">
                      <span className="how-num" aria-hidden="true">
                        {firstNumber[p] + s}
                      </span>
                      <span className="how-title">{stage.title}</span>
                      <span className="how-detail">{stage.detail}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </Fragment>
        ))}
      </div>
      <figcaption className="how-caption">How the site is built, hosted and run.</figcaption>
    </figure>
  );
}

/** The home page's summary: one sentence, the diagram and a link to the full page. */
export function HowItWorksSummary() {
  return (
    <section className="how" aria-labelledby="how-title">
      <h2 id="how-title">How it works</h2>
      <p className="how-intro">
        This site has no backend. The AWS services that the labs call run in your browser tab, as WebAssembly.
      </p>
      <HowItWorksDiagram />
      <Link className="how-more" to="/how-it-works">
        Learn how it works <ArrowRight />
      </Link>
    </section>
  );
}

/** /how-it-works: the full explanation, from how-it-works.md, with the diagram in its place. */
export function HowItWorksArticle() {
  const [before, after = ""] = text.split(DIAGRAM_MARKER);
  return (
    <div className="nb-desk">
      <main className="nb-sheet how-page">
        <Link className="how-back" to="/">
          All workshops
        </Link>
        <article className="lab-md how-article">
          <Markdown components={{ a: ExternalLink }}>{before}</Markdown>
          <HowItWorksDiagram />
          <Markdown components={{ a: ExternalLink }}>{after}</Markdown>
        </article>
      </main>
    </div>
  );
}

function ExternalLink({ href, children }: { href?: string; children?: ReactNode }) {
  const external = href?.startsWith("http");
  return (
    <a href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
      {children}
    </a>
  );
}

function Arrow() {
  return (
    <span className="how-arrow" aria-hidden="true">
      <ArrowRight />
    </span>
  );
}
