# AWS Emulator in the browser

SQS, EventBridge, S3 and DynamoDB from AWS Emulator, compiled to WebAssembly
(`wasm32-wasip1`) and run in a browser tab. The page calls them with the stock
AWS SDK for JavaScript v3 through a custom request handler. There is no server:
the built site is static files.

## What it cannot do

- No KMS. Queues, buckets, tables and event buses on a customer managed key are
  accepted without key checks.
- No Kinesis, Glue or Amazon Cognito, which the emulator's DynamoDB,
  EventBridge and STS now call into. A DynamoDB Kinesis streaming destination
  never becomes active, an EventBridge target that is a Glue workflow is not
  delivered to, and STS verifies no web identity token issued by a Cognito user
  pool.
- No SQS long polling. A `ReceiveMessage` with `WaitTimeSeconds` above 0 holds
  the emulator worker for the whole wait, so other calls queue behind it.
- Very deeply nested EventBridge `Detail` JSON is rejected (the parser needs a
  thread, and WASI preview 1 has none).
- State lives in memory and is gone on reload.

## Workshops

The site is one React app routed with TanStack Router (`web/src/router.tsx`):

- `/` lists the workshops.
- `/workshops/<id>` opens a workshop, and `/workshops/<id>/<page>` opens one of
  its lab pages. Moving between lab pages keeps the emulator and the terminal;
  opening another workshop starts a fresh emulator.
- `/playground` is the service playground.
- The old `/workshop.html?w=<id>`, `/?w=<id>` and `/playground.html` addresses
  redirect to these.

Each workshop shows a lab's full text next to a bash terminal with the AWS CLI,
answered by the emulator, and checks every command against what the lab says. A command that matches shows a check mark, and a page whose
commands all match gets one in the page list.

- `explore-cli`: "Explore DynamoDB with the CLI" (52 commands). The sample data
  (`sampledata.zip`) is bundled in `web/src/workshop/data/`.
- `design-patterns`: exercises 4 to 7 of "Advanced Design Patterns for Amazon
  DynamoDB" (25 commands): overloaded and sparse GSIs, composite sort keys and
  adjacency lists. The lab runs Python scripts; `python <script>.py` runs a
  JavaScript port of each one (`web/src/workshop/design-patterns/scripts.ts`)
  that makes the same DynamoDB calls and prints the same lines, and
  `cat <script>.py` shows the original. Exercises 1 to 3 (throttling and
  capacity measurements), 8 (needs Lambda, which AWS Emulator doesn't
  implement) and the console tour in exercise 7
  are left out.
- `s3-cli`: "Getting started with Amazon S3 using the AWS CLI" from
  [sample-developer-tutorials](https://github.com/aws-samples/sample-developer-tutorials)
  (Apache-2.0, 19 commands): buckets, objects, versioning, encryption, Block
  Public Access, tags, and a cleanup loop over every version.
- `s3-workshop`: the S3 Versioning module of the "Amazon S3 Workshop" on AWS
  Workshop Studio (30 commands), imported by `node scripts/import-workshop-studio.mjs`
  from the catalog's public page markdown. A workshop's `setup` commands create the
  bucket an event's account would already have. Two steps ask the reader to paste a
  version ID; their checks carry a `run` command that looks the ID up. Its other
  modules (Security, Object Lock, Replication, Conditional writes, S3 Tables and
  Metadata) and the bucket-policy Extra Credit are left out, because AWS Emulator
  doesn't implement or enforce them. To make the lifecycle step pass, the emulator
  now accepts `NoncurrentDays` 0 on a noncurrent-version transition, as S3 does
  (`emulator-wasm/tests/s3_lifecycle.rs`).
- `sqs-eventbridge`: "Route events to a queue with EventBridge and SQS" (21
  commands), written for this site because no published lab covers these
  services from the CLI. It follows the SQS Developer Guide and the EventBridge
  User Guide.
- `cloudwatch-dashboard`: "Creating a CloudWatch dashboard with function name as
  a variable" from sample-developer-tutorials (7 commands). Its console parts
  are left out.

The two DynamoDB labs come from
[Hands-on Labs for Amazon DynamoDB](https://github.com/aws-samples/amazon-dynamodb-labs)
(Apache-2.0). Each workshop is a `Workshop` object in `web/src/workshop/workshops/`, listed in
`workshops/index.ts`. The text is imported from a checkout of each source
repository with `node scripts/import-lab.mjs <checkout>` (DynamoDB labs) and
`node scripts/import-tutorials.mjs <checkout>` (developer tutorials). See
`web/src/workshop/NOTICE.md` for exactly what each import leaves out.

- The terminal is bash, from [just-bash](https://github.com/vercel-labs/just-bash)
  (Apache-2.0, loaded when a workshop opens): variables and the working folder
  carry over between commands, and pipes, loops, heredocs, redirects and tools
  such as `jq`, `grep` and `sort` work on an in-memory folder. `aws` and the
  workshops' `python` scripts are added as commands (`web/src/workshop/cli/shell.ts`).

- By default `aws` is the real AWS CLI: version 1.46.3 from PyPI, in Python
  under [Pyodide](https://pyodide.org) 0.29.0, inside the emulator's Web Worker
  (`web/src/emulator/awscli/`). botocore's HTTP calls go to the emulator through
  a `before-send` hook, and the emulator answers them synchronously in the same
  thread. Output, errors, `--output table`, required-argument checks, `aws s3
  sync/mv/presign` and `help` are the CLI's own. Version 2 is not possible: it
  needs awscrt, a native library Pyodide lacks, and is not published on PyPI.
  The changes made to run it in a tab, all in `runtime.ts`:
  - `aws s3` transfers run on s3transfer's single-threaded executor (Pyodide has
    no threads), and its progress printer runs when the command ends.
  - Waiters poll every half second instead of every 20 seconds.
  - `help` uses the CLI's plain-text renderer with no pager.
  - Only the models of the services in the build are bundled, so command-table
    hooks that rename or hide other services see a stand-in.
- `npm run cli` (`web/scripts/pack-cli.mjs`) builds `web/public/cli/`, about
  10 MB: the Pyodide runtime (its wasm gzipped, since the host serves files
  uncompressed), Pyodide's pyyaml, ssl and libopenssl, and one zip with the CLI
  and its pure-Python dependencies. Every download is pinned by sha256.
- The **AWS CLI** menu on a workshop page switches to the built-in CLI, which
  starts instantly; shell variables and files stay. The choice is remembered.
  If the real CLI cannot load, the page says so and uses the built-in one.
- The built-in CLI runs any AWS CLI command for the services in the build:
  `dynamodb`, `dynamodbstreams`, `s3api`, `sqs`, `events`, `cloudwatch`, `iam`
  and `sts`, plus `aws s3 ls/mb/rb/cp/rm`. Operations and parameter types come
  from the AWS SDK clients' API schemas (`<Operation>$` exports), so every SDK
  operation is available, with shorthand and JSON values, `--query`,
  `--max-items`/`--starting-token` (real AWS CLI tokens), waiters, `help`,
  `file://`/`fileb://`, and `--output text` laid out as the AWS CLI does. Other
  services answer "not in this build".
- Each command in the lab has its own Run card and check, also when the lab
  puts several independent commands in one code block.
- The labs need DynamoDB reads with `ProjectionExpression` and with
  `IndexName`, which the emulator now serves itself; they stay covered by
  `emulator-wasm/tests/dynamodb_reads.rs`. Nested projection paths still answer
  501.
- `npm run workshop:e2e` runs every command of every workshop in order (124
  commands), once on the real AWS CLI and once on the built-in one, each
  workshop on a fresh emulator, and lists any `aws` or `python`
  command that has no check beyond its exit status. Then it runs the first lab
  again with extra state checks between steps, and checks the shell itself.

## Layout

- `vendor/`, `services/`: copies of the emulator crates from
  [aws/aws-emulator](https://github.com/aws/aws-emulator) at `c479b9c7e`
  (v1.0.352). The workspace builds the four services and the IAM, STS and
  CloudWatch crates they call; the other crates under `services/` are there
  only because native builds of those crates depend on them. The WebAssembly
  changes are listed in `wasm-port.patch`.
- `emulator-wasm/`: the router with the services mounted, plus the WASI exports
  (`input_buffer`, `handle`, `output_ptr`, `reset`).
- `web/`: the React page. `src/emulator/` runs the module in a Web Worker, so a
  request the emulator waits on (a new DynamoDB table settling) never freezes
  the page.

## Build

Needs Rust with the `wasm32-wasip1` target and the `llvm-tools` component
(`rustup component add llvm-tools`), and Node 20 or newer. `npm run wasm` uses
its `llvm-ar`, because the archiver macOS ships cannot index the WebAssembly
objects `ring` compiles from C.

```bash
cd web
npm install
npm run wasm    # builds the module and writes src/generated/emulator_wasm.wasm.gz
npm run cli     # Pyodide and the AWS CLI into public/cli (downloads once, pinned by sha256)
npm run build   # static site in web/dist
```

`npm run wasm` strips the build machine's home directory from panic paths and
refuses to pack a module that still contains it. The module ships gzipped
(about 5.3 MB instead of 20.8 MB) because CloudFront compresses only files up to
10 MB; the worker decompresses it with `DecompressionStream`.

## Check

```bash
cd web
npm run smoke                                  # Node: the shipped module through the SDK
npm run workshop:e2e                           # Node: every workshop, then state and shell checks
cargo test -p emulator-wasm                    # native Rust tests (run from the repo root)
npm run serve                                  # loopback only: http://127.0.0.1:4317/
```

## Deploy

`web/dist` is the whole site, and any static host can serve it. Asset URLs are
absolute (`base: '/'`), because routes are nested; to host under a path, build
with `--base /that-path/`. For a host that serves `folder/index.html` for
`/folder` but has no SPA rewrite, `npm run build` ends with
`scripts/route-pages.mjs`, which writes a copy of `index.html` at every route. A
new workshop or lab page gets its copy on the next build. Build the WebAssembly
module locally first, since a host's build step usually has no Rust toolchain:

```bash
cd web && npm run wasm && npm run cli && npm run build
```

The live site is [workshop.salih.dev](https://workshop.salih.dev/). Its hosting
(a private S3 bucket behind CloudFront) is the `SalihDevWorkshop` stack in the
salih.dev infrastructure; `web/scripts/publish.sh <aws-profile>` uploads
`web/dist` to it and invalidates the cache.
