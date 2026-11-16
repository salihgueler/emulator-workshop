# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: workshop learners working through hands-on AWS labs (DynamoDB, S3, SQS, EventBridge, CloudWatch) in a browser tab, usually on a laptop, reading lab text, running commands, and checking results, for 10 to 60 minutes at a time. Secondary: colleagues seeing the demo that AWS Emulator runs whole workshops in the browser.

## Product Purpose

Run published AWS workshops end to end in the browser, with no AWS account: AWS Emulator (Rust compiled to WebAssembly, about 3.5 MB) answers the AWS calls inside the tab, and a terminal runs bash and the real AWS CLI 1.46.3 (Python under Pyodide, about 10 MB). Success is a learner finishing a lab, every command showing a ✓ that matches what the lab says.

## Positioning

Nothing leaves the tab: no account, no credentials, no cost, no cleanup. Each workshop's commands are checked against the lab's own stated results.

## Operating Context

Three routes: the workshop list (`/`), a workshop page (`/workshops/<id>`, and `/workshops/<id>/<page>` for each lab page), and the original service playground (`/playground`). The old `workshop.html?w=<id>`, `/?w=<id>` and `playground.html` addresses redirect to them. A workshop page has a step list, the lab's text with a Run button and verdict on every command, and a terminal. Learners read, click Run or type, and watch for the ✓. "Run the whole lab" and "Start over" run or reset everything; an AWS CLI menu switches between the real CLI and the built-in one.

## Capabilities and Constraints

- Six workshops: Explore DynamoDB with the CLI; Advanced Design Patterns for DynamoDB; Getting started with Amazon S3 using the AWS CLI; Amazon S3 Workshop: S3 Versioning; Route events to a queue with EventBridge and SQS (written for this site); Create a CloudWatch dashboard with a variable.
- Lab text is shown as written, with credit and source links; notes marked "In this browser workshop" are ours.
- Static site, relative URLs, no network access from the app beyond its own files; no remote fonts.
- Services in the build: DynamoDB, DynamoDB Streams, S3, SQS, EventBridge, CloudWatch, IAM, STS. Lambda is not implemented.
- Copy rules: say "the terminal", never "VS Code terminal"; no account-setup text.

## Brand Commitments

The workshop page keeps three columns: steps, lab text, terminal. No AWS branding was requested either way.

## Evidence on Hand

Real lab content and images under `src/workshop/` and `public/lab-images/`. No testimonials, usage numbers or endorsements exist; do not invent them.

## Product Principles

- The lab text and the terminal are the work; chrome stays out of their way.
- Every claim of success is a check that ran, shown where the command is.
- Credit the source lab plainly, and say what was left out and why.
