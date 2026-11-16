import { Fragment } from "react";
import { ArrowRight } from "./icons.tsx";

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
      { title: "Static files", detail: "HTML, JavaScript, the emulator (5.3\u00a0MB) and the AWS CLI bundle (10\u00a0MB)" },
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

const STEPS: string[] = [
  "The emulator is AWS Emulator’s own Rust code for DynamoDB, S3, SQS, EventBridge and CloudWatch, plus IAM and STS. A small patch leaves out the parts a browser can’t run, such as network listeners and KMS.",
  "Cargo compiles the emulator to one WebAssembly module for the wasm32-wasip1 target. The build also packs Pyodide with the real AWS CLI 1.46.3, and Vite builds the React app.",
  "The output is a folder of static files. Each workshop page gets its own copy of index.html, so a direct link to a lab page works on any static host.",
  "That folder goes into a private S3 bucket, and CloudFront serves it over HTTPS. No server runs your commands.",
  "When you open a workshop, your browser downloads the emulator and starts it in a Web Worker. The terminal runs bash in JavaScript, and aws runs the CLI in Python in the same tab. Every request from the CLI or the SDK goes to the emulator in the tab, so no request reaches AWS and you need no account. A reload starts a fresh emulator.",
];

/** The home page's "How it works" section: a left-to-right diagram, then one paragraph per stage. */
export function HowItWorks() {
  const firstNumber = PHASES.map((_, p) => 1 + PHASES.slice(0, p).reduce((n, phase) => n + phase.stages.length, 0));
  return (
    <section className="how" aria-labelledby="how-title">
      <h2 id="how-title">How it works</h2>
      <p className="how-intro">
        This site has no backend. The AWS services that the labs call run in your browser tab, as WebAssembly.
      </p>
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
      <ol className="how-steps">
        {STEPS.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ol>
    </section>
  );
}

function Arrow() {
  return (
    <span className="how-arrow" aria-hidden="true">
      <ArrowRight />
    </span>
  );
}
