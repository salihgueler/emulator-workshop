# AWS Emulator in the browser

AWS Emulator, compiled to WebAssembly and run in a browser tab. The page calls it
with the stock AWS SDK for JavaScript v3 through a custom request handler, and the
terminal runs the real AWS CLI against it. There is no server: the built site is
static files.

## Two builds

| | Small (`npm run wasm`) | Full (`npm run wasm:full`) |
|---|---|---|
| Target | `wasm32-wasip1` | `wasm32-wasip1-threads`, `--cfg emulator_full` |
| Services | SQS, EventBridge, S3, DynamoDB, DynamoDB Streams, CloudWatch, IAM, STS | the same, plus Lambda (Python and Node.js handlers), KMS, Kinesis, CloudWatch Logs, Cognito user pools, Glue |
| Download | 6.9 MB gzipped | 31.8 MB gzipped |
| Page needs | any modern browser | cross-origin isolation (COOP and COEP headers), for shared memory |

A workshop picks its build (`build` in its `Workshop`, small by default); the
playground uses the full build when the page is isolated. A browser downloads only
the build it runs, once per version (hashed asset, cached for a year).

## What the small build cannot do

- No KMS. Queues, buckets, tables and event buses on a customer managed key are
  accepted without key checks.
- No Kinesis, Glue, Amazon Cognito or CloudWatch Logs, which the emulator's
  DynamoDB, EventBridge and STS call into. A DynamoDB Kinesis streaming
  destination never becomes active, an EventBridge target that is a Glue
  workflow is not delivered to, an EventBridge bus with log delivery writes no
  logs, and STS verifies no web identity token issued by a Cognito user pool.
- No outbound web identity federation. IAM and STS cannot sign a web identity
  token, because the signing key code needs native crypto.
- No SQS long polling. A `ReceiveMessage` with `WaitTimeSeconds` above 0 holds
  the emulator worker for the whole wait, so other calls queue behind it.
- No Lambda.
- Very deeply nested EventBridge `Detail` JSON is rejected (the parser needs a
  thread, and WASI preview 1 has none).

## What the full build cannot do

- No Amazon MQ: its store links a real AMQP network client, so a Lambda event
  source mapping on an MQ broker is not checked against the broker, and no
  poller consumes its queue.
- No Amazon MSK listener: the MSK crate is compiled in (Lambda's event source mappings read
  its store) but not mounted, and a cluster's broker endpoints open no listener in the
  browser, so `GetBootstrapBrokers` would answer its modelled error.
- A Lambda handler cannot open a stream socket (it is refused), also to a service's
  endpoint host that a client library bundled in the deployment package dials (the name
  still resolves, to loopback). A handler's own AWS SDK calls do not use sockets and are
  answered.
- A Function URL gets no listener of its own. It still answers through the same
  request handler as every other call, addressed by its host.
- No JSONata (Step Functions uses it; Step Functions is not in the build): it
  needs panics to unwind, and WebAssembly panics abort.
- Requests are served one at a time: while one waits (a long poll), the next
  waits behind it. Background work (event source mappings, deliveries, timers)
  runs between and during requests on the emulator's own threads.

Both builds keep state in memory only: it is gone on reload.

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
  capacity measurements), 8 (Lambda and DynamoDB Streams triggers; not ported
  yet, though the full build can now run it) and the console tour in exercise 7
  are left out.
- `s3-cli`: "Getting started with Amazon S3 using the AWS CLI" from
  [sample-developer-tutorials](https://github.com/aws-samples/sample-developer-tutorials)
  (Apache-2.0, 19 commands): buckets, objects, versioning, encryption, Block
  Public Access, tags, and a cleanup loop over every version.
- `sqs-eventbridge`: "Route events to a queue with EventBridge and SQS" (21
  commands), written for this site because no published lab covers these
  services from the CLI. It follows the SQS Developer Guide and the EventBridge
  User Guide.
- `cloudwatch-dashboard`: "Creating a CloudWatch dashboard with function name as
  a variable" from sample-developer-tutorials (7 commands). Its console parts
  are left out.
- `lambda-cli`: "Creating your first Lambda function with the AWS CLI" from
  sample-developer-tutorials (18 commands), on the full build: an execution
  role, `zip`, `create-function` (Node.js or Python), `invoke`, and the
  function's logs in CloudWatch Logs. The terminal's `zip` is a real one
  (`web/src/workshop/cli/zip.ts`).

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

- By default `aws` is the real AWS CLI: version 2.43.5 from the official source
  archive, in Python under [Pyodide](https://pyodide.org) 0.29.0, inside the
  emulator's Web Worker (`web/src/emulator/awscli/`). botocore's HTTP calls go to
  the emulator through a `before-send` hook, and the emulator answers them
  synchronously in the same thread. Output, errors, `--output table`,
  required-argument checks, `aws s3 sync/mv/presign` and `help` are the CLI's
  own. Version 2 imports awscrt, a native library with no Pyodide build, so the
  bundle carries a stand-in from `web/cli/awscrt`: logging is a no-op, CRC
  checksums are in Python, and anything else raises a clear error (for example
  `aws login` and SigV4a). The changes made to run it in a tab, all in
  `runtime.ts`:
  - `aws s3` uses the classic transfer client, because the CRT client needs the
    real awscrt.
  - Blob arguments such as `lambda invoke --payload` are read as raw bytes
    (`cli_binary_format = raw-in-base64-out`), so the labs' plain JSON works as
    it did in version 1.
  - `aws s3` transfers run on s3transfer's single-threaded executor (Pyodide has
    no threads), and its progress printer runs when the command ends.
  - Waiters poll every half second instead of every 20 seconds.
  - `help` uses the CLI's plain-text renderer with no pager.
  - Only the models of the services in the build are bundled, so command-table
    hooks that rename or hide other services see a stand-in.
- `npm run cli` (`web/scripts/pack-cli.mjs`) builds `web/public/cli/`, about
  13 MB: the Pyodide runtime (its wasm gzipped, since the host serves files
  uncompressed), Pyodide's ssl, libopenssl and sqlite3, and one zip with the CLI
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
  `IndexName`, which the emulator now serves itself; `npm run workshop:e2e`
  covers them. Nested projection paths still answer
  501.
- `npm run workshop:e2e` runs every command of every workshop in order (142
  commands), once on the real AWS CLI and once on the built-in one, each
  workshop on a fresh emulator, and lists any `aws` or `python`
  command that has no check beyond its exit status. Then it runs the first lab
  again with extra state checks between steps, and checks the shell itself.

## Layout

- `vendor/`, `services/`: copies of the emulator crates from
  [aws/aws-emulator](https://github.com/aws/aws-emulator) at tag v1.0.918 (commit
  `8f8590f34`, tag object `2230ae81c`). The workspace builds the four services and the IAM,
  STS and CloudWatch crates they call, plus the Account, S3 Tables and IAM Toolbox crates
  that IAM and S3 link to (they are compiled in but not mounted; S3 Tables' KMS key
  check is skipped). Since v1.0.918 Lambda also links the Amazon MSK and Amazon EFS crates,
  ACM links ACM Private CA, and Route 53 Domains links Billing (with Billing Conductor,
  Organizations, Partner Central Benefits, RAM and Support behind it); these are compiled
  into the full build but not mounted. The CloudFront and AppSync crates that S3 and EventBridge now link
  to are left out of both builds: each serves its data plane on listeners of its own, and
  neither is mounted, so a bucket policy naming a CloudFront origin access identity is
  accepted and an EventBridge target that is an AppSync API is not delivered to. The other
  crates under `services/` are there only because native builds of those crates depend on
  them, and the folders that hold only a `smithy-model/` are service models that vendored
  crates compile in (most of them for the AWS SDK calls a Lambda handler makes). The
  WebAssembly changes are listed in `wasm-port.patch`.
- `emulator-wasm/`: the router with the services mounted, plus the WASI exports
  (`input_buffer`, `handle`, `output_ptr`, `reset`).
- `web/`: the React page. `src/emulator/` runs the module in a Web Worker, so a
  request the emulator waits on (a new DynamoDB table settling) never freezes
  the page.

## Build

Needs Rust with the `wasm32-wasip1` and `wasm32-wasip1-threads` targets, Node 20
or newer, and [wasi-sdk](https://github.com/WebAssembly/wasi-sdk/releases)
(tested with wasi-sdk 34) unpacked somewhere, with `WASI_SDK_PATH` pointing at
it. Its clang and C library compile the C code in the build (`ring`, QuickJS,
aws-lc); the compiler macOS ships has no WebAssembly C library.

```bash
cd web
npm install
export WASI_SDK_PATH=~/wasi-sdk-34.0-arm64-macos
npm run wasm       # small build: src/generated/emulator_wasm.wasm.gz (about 3 min warm)
npm run wasm:full  # full build: src/generated/emulator_wasm_full.wasm.gz (about 9 min warm)
npm run cli        # Pyodide and the AWS CLI into public/cli (downloads once, pinned by sha256)
npm run build      # static site in web/dist
```

The build scripts strip the build machine's home directory from panic paths and C
file names, and refuse to pack a module that still contains it. The modules ship
gzipped because CloudFront compresses only files up to 10 MB; the worker
decompresses them with `DecompressionStream`. `wasm-opt -Oz` (Binaryen 133) cuts
the raw modules by 25% and 13% but the gzipped downloads by under 1%, so the
build does not run it.

The full build's threads (`web/src/emulator/threads.ts`): each thread the
emulator starts runs in a Web Worker from a pool started with the module, on one
shared memory. `thread-spawn` hands a thread to an idle worker through shared
memory alone, so a thread blocked waiting on another never needs the event loop.
One thread drives the async runtime for good, so timers and background tasks run
between requests. `rquickjs-sys` is vendored in `vendor/rquickjs-sys` to add
bindings for the threads target (see `WASM-THREADS.md` there).

## Check

```bash
cd web
npm run smoke                                  # Node: the small module through the SDK
npm run workshop:e2e                           # Node: every workshop on its build, then state and shell checks
node --no-warnings scripts/full-services.mjs   # Node: the full build's services, background work, Function URL
node --no-warnings scripts/full-terminal.mjs   # Node: a Lambda lab's workflow in the terminal, both CLIs
node --no-warnings scripts/lambda-spike.mjs    # Node: Python and Node.js handlers, with SDK calls
npm run serve                                  # loopback only, with COOP/COEP: http://127.0.0.1:4317/
```

`full-services.mjs` and `lambda-spike.mjs` read the module named by `MODULE`
(default: the small one): `MODULE=src/generated/emulator_wasm_full.wasm.gz`.

Known failure since v1.0.598, still there on v1.0.918: in `lambda-spike.mjs` the
`boto` handler's first DynamoDB `put_item` does not return before the function's
3-second `Timeout` (the run reports a timeout after about 7 s; the same with
`FN_TIMEOUT=4` and `6`). On v1.0.918 `FN_TIMEOUT=10` is worse: both Python
handlers (`hello` too) get no answer and the invoke is given up on after 82 s.
With `FN_TIMEOUT=30` every handler answers, `boto` in under a second. The cause is
not found yet.

The native Rust tests in `emulator-wasm/tests/` have not been run since the
v1.0.488 update (they were not run for v1.0.598 or v1.0.918 either).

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
