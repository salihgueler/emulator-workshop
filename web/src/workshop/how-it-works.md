# How it works

The workshops on this site run AWS services in your browser tab. The commands you type never reach AWS, and you need no AWS account. The services are AWS Emulator, compiled to WebAssembly.

## The emulator in WebAssembly

[AWS Emulator](https://github.com/aws/aws-emulator) is a local emulator of the AWS APIs, written in Rust. This site uses its code for DynamoDB, DynamoDB Streams, S3, SQS, EventBridge and CloudWatch. IAM and STS come with them, because those services ask IAM and STS who sent a request and what it may do.

Cargo compiles that code to one WebAssembly module for the `wasm32-wasip1` target. The module is about 23 MB, and the site ships it gzipped at 5.7 MB. Your browser unpacks it with `DecompressionStream` when a workshop opens.

A browser tab cannot open network sockets, start threads or load a native crypto library. A small patch changes the emulator's code for the WebAssembly build only. It leaves out the HTTPS server, telemetry and KMS, whose key code needs native crypto. Newer emulator versions also connect DynamoDB to Kinesis, EventBridge to Glue, STS to Amazon Cognito, and DynamoDB and EventBridge to CloudWatch Logs, and the patch cuts those links too. A native build of the same code keeps all of it.

## The path of a request

The page starts the emulator in a Web Worker, a background thread of the tab. A request that makes the emulator wait, such as a new DynamoDB table that needs a few seconds to become active, never freezes the page.

When you run `aws dynamodb list-tables`, the AWS CLI builds the HTTP request as usual. A botocore `before-send` hook then gives that request to the emulator instead of the network. The playground uses the AWS SDK for JavaScript, which does the same through a custom request handler. In both cases the emulator answers with an AWS response: the same status codes, headers and error bodies that AWS sends.

All state lives in the worker's memory. A reload, or a switch to another workshop, starts a fresh emulator.

## The terminal

The terminal runs bash from [just-bash](https://github.com/vercel-labs/just-bash), a bash written in JavaScript. Variables and the working folder carry over between commands. Pipes, loops, heredocs and tools such as `jq`, `grep` and `sort` work on a folder in memory.

`aws` is the real AWS CLI 2.43.5. It runs in Python under [Pyodide](https://pyodide.org) 0.29.0, inside the emulator's worker. Its output, its error messages, `--output table` and `help` all come from the CLI itself. Version 2 imports awscrt, a native library Pyodide cannot load, so the site ships a small stand-in for the parts the workshops use.

The **AWS CLI** menu on a workshop page switches to a built-in CLI written in JavaScript, which starts at once. It runs any command for the services in the build, from the operation schemas of the AWS SDK clients.

## How the checks work

Every command in a lab has a Run button and a check. The check reads the command's output and compares it with what the lab says you should see. For example, it checks a table's status or the attributes of an item. A command that matches gets a check mark, and a page whose commands all match gets one in the page list.

You can also type your own commands. Any AWS CLI command for the services in the build runs, whether the lab uses it or not.

## What it cannot do

- **No KMS.** Queues, buckets, tables and event buses on a customer managed key are accepted without key checks.
- **No Kinesis, Glue or Amazon Cognito.** A DynamoDB Kinesis streaming destination never becomes active. An EventBridge target that is a Glue workflow gets no events. STS verifies no web identity token from a Cognito user pool.
- **No CloudWatch Logs.** An EventBridge bus with log delivery writes no logs, and a DynamoDB table import writes no import log group.
- **No outbound web identity federation.** IAM and STS cannot sign a web identity token, because the signing key code needs native crypto.
- **No SQS long polling.** A `ReceiveMessage` with `WaitTimeSeconds` above 0 holds the worker for the whole wait, and other calls wait behind it.
- **Lambda, KMS, Kinesis, CloudWatch Logs, Cognito and Glue need the larger build.** Workshops that use them load a 23 MB build with threads, which needs a cross-origin isolated page. The other workshops load the small build, where commands for those services answer "not in this build".
- **No saved state.** Everything is in memory and is gone after a reload.

## How the site is built and deployed

<!-- diagram -->

1. The emulator is AWS Emulator's own Rust code for the services above. The patch leaves out the parts a browser cannot run.
2. Cargo compiles the emulator to the WebAssembly module. The build also packs Pyodide with the AWS CLI, and Vite builds the React app.
3. The output is a folder of static files. Each page gets its own copy of `index.html`, so a direct link to a lab page works on any static host.
4. That folder goes into a private S3 bucket, and CloudFront serves it over HTTPS. No server runs your commands.
5. Your browser downloads the files and runs everything in the tab.
