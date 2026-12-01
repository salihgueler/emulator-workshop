// Runs every workshop from start to finish through the workshop terminal
// (src/workshop/cli) and the shipped emulator module, and checks every command
// against what the lab text says. Then it checks the general terminal:
// commands for the other services in the build. Only the Web Worker hop is
// skipped; the browser check covers it.
// Run: npm run workshop:e2e   (add --verbose to print every output)
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { CallLog, EmulatorHandler } from "../src/emulator/handler.ts";
import { Shell } from "../src/workshop/cli/shell.ts";
import { setEmulatorBuild } from "../src/workshop/cli/services.ts";
import { LAB } from "../src/workshop/lab.ts";
import { checkFor, prepare, runnableCommands } from "../src/workshop/model.ts";
import { parseOutput } from "../src/workshop/output.ts";
import { runCommand } from "../src/workshop/runBlock.ts";
import { WORKSHOPS } from "../src/workshop/workshops/index.ts";
import { EXPLORE_CLI } from "../src/workshop/workshops/explore-cli.ts";
import { nodeAwsCli } from "./node-aws-cli.mjs";
import { loadCore } from "./node-core.mjs";

// Both builds, and one core that forwards to the build the current workshop runs on.
const small = (await loadCore()).core;
const full = (await loadCore(new URL("../src/generated/emulator_wasm_full.wasm.gz", import.meta.url))).core;
let active = small;
const core = { dispatch: (r) => active.dispatch(r), reset: () => active.reset() };
const selectBuild = (workshop) => {
  active = workshop.build === "full" ? full : small;
  setEmulatorBuild(workshop.build ?? "small");
};
const handler = new EmulatorHandler(async (r) => core.dispatch(r), new CallLog(), (b) => Readable.from([Buffer.from(b)]));

// The browser bundles these with import.meta.glob (src/workshop/files.ts); here they come from disk.
const workshopDir = new URL("../src/workshop/", import.meta.url);
async function filesOf(workshop) {
  const files = new Map();
  for (const [name, path] of workshop.files) files.set(name, new Uint8Array(await readFile(new URL(path, workshopDir))));
  return files;
}
const shellFor = async (workshop, awsCli) => {
  const shell = await Shell.create({ handler, files: await filesOf(workshop), sleep: pause, programs: workshop.programs, awsCli });
  await prepare(workshop, (line) => shell.run(line));
  return shell;
};

// The real AWS CLI under Pyodide, as the site runs it by default; Part 1 runs every
// workshop on it and then on the terminal's built-in CLI.
const realCli = await nodeAwsCli(core);
const CLIS = [
  [`the AWS CLI ${realCli.version}`, realCli.run],
  ["the built-in CLI", undefined],
];

const pause = (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 200)));
// How many times a step with an `until` rule (an index becoming ACTIVE) runs before the
// test gives up. With the 200 ms pause that is about 15 s, well past the 6 s an index
// added to a table that holds items takes to build in AWS Emulator v1.0.918 (two 3 s
// status spans). At 30 repeats the built-in CLI polled for only about 6 s and lost the race.
const UNTIL_REPEATS = 75;
// A step whose `until` rule never held is a failure of its own, so a status that never
// settles is reported where it happens rather than by the next command.
const neverSettled = (until, result) =>
  until && !until({ status: result.status, output: result.output, json: parseOutput(result.output) })
    ? `still not settled after ${UNTIL_REPEATS} tries: ${result.output.trim().slice(0, 120)}`
    : null;
const verbose = process.argv.includes("--verbose");
const started = performance.now();
const failures = [];
const show = (output) => verbose && console.log(output.split("\n").map((l) => `        | ${l}`).join("\n"));
// Commands whose exit status is their whole result: shell steps, `watch` (the
// terminal prints a note), and `aws <service> wait`.
const SHELL_ONLY = new Set(["cd", "curl", "unzip", "ls", "cat", "echo", "watch"]);
const statusOnly = (command) => SHELL_ONLY.has(command.split(/\s/)[0]) || /^aws \S+ wait /.test(command);

// Part 1: every runnable command of each workshop, as the page shows it, in order,
// each on a fresh emulator.
let shell;
let p1 = 0;
let p1Total = 0;
const unchecked = [];
for (const [cliName, awsCli] of CLIS) for (const workshop of WORKSHOPS) {
  selectBuild(workshop);
  core.reset();
  shell = await shellFor(workshop, awsCli);
  console.log(`\nPart 1 on ${cliName}: ${workshop.title}, command by command`);
  for (const page of workshop.pages) {
    const commands = runnableCommands(page);
    if (commands.length === 0) continue;
    console.log(`\n${page.title}`);
    for (const c of commands) {
      p1Total += 1;
      const first = c.command.split("\n")[0].slice(0, 70);
      // aws and python commands need a check that looks at the result, not only the exit status.
      if (!workshop.checks.has(`#${c.id}`) && !workshop.checks.has(c.command.replace(/\s+/g, " ").trim()) && !statusOnly(c.command)) {
        if (!awsCli) unchecked.push(`${workshop.id}: ${first}`);
      }
      const run = await runCommand(workshop, c.command, (line) => shell.run(line), pause, c.id, UNTIL_REPEATS);
      const stalled = neverSettled(checkFor(workshop, c.command, c.id).until, run.result);
      if (stalled) run.verdict = { ok: false, why: stalled };
      if (run.verdict.ok) {
        p1 += 1;
        console.log(`  ok    ${first}`);
      } else {
        failures.push(`[${cliName}] ${workshop.id} ${page.title} (${first}): ${run.verdict.why}`);
        console.log(`  FAIL  ${first}\n        ${run.verdict.why}`);
      }
      show(run.result.output);
    }
  }
}
console.log(`\n${p1}/${p1Total} workshop commands matched the lab text`);
if (unchecked.length) console.log(`commands checked only by exit status:\n- ${unchecked.join("\n- ")}`);

// The real CLI's help pages read text files the bundle must keep (awscli/examples).
console.log(`\nhelp on ${CLIS[0][0]}`);
for (const [argv, expected] of [
  [["help"], "The AWS Command Line Interface is a unified tool"],
  [["dynamodb", "help"], "Amazon DynamoDB is a fully managed NoSQL database"],
  [["sqs", "send-message", "help"], "Delivers a message to the specified queue"],
  [["s3", "cp", "help"], "Copies a local file or S3 object"],
]) {
  const r = await realCli.run({ argv, cwd: "/home/workshop/LHOL", files: {} });
  const ok = r.status === 0 && r.stdout.includes(expected);
  if (!ok) failures.push(`aws ${argv.join(" ")}: ${(r.stdout + r.stderr).slice(0, 200)}`);
  console.log(`  ${ok ? "ok  " : "FAIL"}  aws ${argv.join(" ")}`);
}

// Part 2: the same lab on a fresh emulator, with extra get-item checks between
// steps (lab.ts), so the state each step leaves behind is verified too.
selectBuild(EXPLORE_CLI);
core.reset();
shell = await shellFor(EXPLORE_CLI);
console.log("\nPart 2: the lab with state checks between steps");
let p2 = 0;
for (const step of LAB) {
  console.log(`\n${step.title}`);
  for (const [n, command] of step.commands.entries()) {
    let result;
    let input;
    for (let attempt = 0; ; attempt++) {
      result = await shell.run(command.cmd);
      input = { status: result.status, output: result.output, json: parseOutput(result.output) };
      if (!command.until || command.until(input) || attempt >= UNTIL_REPEATS - 1) break;
      await pause(200);
    }
    const failed = neverSettled(command.until, result) ?? command.check(input);
    const first = command.cmd.split("\n")[0].slice(0, 70);
    if (failed) {
      failures.push(`${step.title} #${n + 1} (${first}): ${failed}`);
      console.log(`  FAIL  ${first}\n        ${failed}`);
    } else {
      p2 += 1;
      console.log(`  ok    ${first}`);
    }
    show(result.output);
  }
}
const p2Total = LAB.reduce((sum, s) => sum + s.commands.length, 0);
console.log(`\n${p2}/${p2Total} commands with state checks matched`);

// Part 3: the terminal runs other commands too: AWS commands for every service in the build, and bash.
selectBuild(EXPLORE_CLI);
core.reset();
shell = await shellFor(EXPLORE_CLI);
console.log("\nPart 3: other AWS commands");
const json = (r) => parseOutput(r.output) ?? {};
const general = [
  ["aws sts get-caller-identity", (r) => (json(r).Account ? null : "no Account")],
  ["aws s3 mb s3://demo-bucket", (r) => (r.output.includes("make_bucket: demo-bucket") ? null : r.output)],
  ["echo Hello from AWS Emulator > hello.txt", (r) => (r.status === 0 ? null : r.output)],
  ["aws s3 cp hello.txt s3://demo-bucket/hello.txt", (r) => (r.output.includes("upload:") ? null : r.output)],
  ["aws s3 ls s3://demo-bucket", (r) => (r.output.includes("hello.txt") ? null : r.output)],
  ["aws s3api head-object --bucket demo-bucket --key hello.txt", (r) => (json(r).ContentLength === 24 ? null : r.output)],
  ["aws s3api get-object --bucket demo-bucket --key hello.txt copy.txt", (r) => (r.status === 0 ? null : r.output)],
  ["cat copy.txt", (r) => (r.output.trim() === "Hello from AWS Emulator" ? null : r.output)],
  ["aws s3api get-object --bucket demo-bucket --key missing.txt out.txt", (r) => (r.output.includes("(NoSuchKey)") ? null : r.output)],
  ["aws sqs create-queue --queue-name orders", (r) => (String(json(r).QueueUrl ?? "").endsWith("/orders") ? null : r.output)],
  ["aws sqs send-message --queue-url http://sqs.us-east-1.localhost/000000000000/orders --message-body hi --delay-seconds 0", (r) => (json(r).MessageId ? null : r.output)],
  ["aws sqs list-queues", (r) => ((json(r).QueueUrls ?? []).length === 1 ? null : r.output)],
  // The shell is bash: variables carry over between lines, and pipes, jq and loops work.
  ["QUEUE=orders", (r) => (r.status === 0 ? null : r.output)],
  ['echo "queue: $QUEUE"', (r) => (r.output === "queue: orders" ? null : r.output)],
  ["aws sqs list-queues | jq -r '.QueueUrls | length'", (r) => (r.output === "1" ? null : r.output)],
  ["for n in 1 2 3; do aws sqs send-message --queue-url \"$(aws sqs get-queue-url --queue-name $QUEUE --query QueueUrl --output text)\" --message-body \"m$n\" > /dev/null; done; aws sqs get-queue-attributes --queue-url \"$(aws sqs get-queue-url --queue-name $QUEUE --query QueueUrl --output text)\" --attribute-names ApproximateNumberOfMessages --query Attributes.ApproximateNumberOfMessages --output text", (r) => (r.output === "4" ? null : r.output)],
  ["mkdir -p work && cd work && pwd", (r) => (r.output === "/home/workshop/LHOL/work" ? null : r.output)],
  ["pwd", (r) => (r.output === "/home/workshop/LHOL/work" ? null : `the working folder did not carry over: ${r.output}`)],
  ["cd ~/LHOL && ls hello.txt", (r) => (r.output === "hello.txt" ? null : r.output)],
  ["aws configure get region", (r) => (r.output === "us-east-1" ? null : r.output)],
  ["help", (r) => (r.output.includes("aws dynamodb") && r.output.includes("bash") ? null : r.output)],
  ["aws events put-rule --name every-order --event-pattern '{\"source\":[\"shop\"]}'", (r) => (json(r).RuleArn ? null : r.output)],
  ["aws events list-rules", (r) => ((json(r).Rules ?? []).length === 1 ? null : r.output)],
  ["aws iam create-role --role-name demo --assume-role-policy-document '{\"Version\":\"2012-10-17\",\"Statement\":[]}'", (r) => (json(r).Role ? null : r.output)],
  ["aws cloudwatch put-metric-data --namespace Shop --metric-data MetricName=Orders,Value=3,Unit=Count", (r) => (r.status === 0 ? null : r.output)],
  ["aws cloudwatch list-metrics --namespace Shop", (r) => ((json(r).Metrics ?? []).length === 1 ? null : r.output)],
  ["aws dynamodb create-table --table-name tags-demo --attribute-definitions AttributeName=id,AttributeType=S --key-schema AttributeName=id,KeyType=HASH --billing-mode PAY_PER_REQUEST --tags Key=team,Value=web", (r) => (json(r).TableDescription ? null : r.output)],
  ["aws dynamodb wait table-exists --table-name tags-demo", (r) => (r.status === 0 ? null : r.output)],
  ["aws dynamodb describe-table --table-name tags-demo --query Table.TableStatus --output text", (r) => (r.output === "ACTIVE" ? null : r.output)],
  ["aws dynamodb help", (r) => (r.output.includes("batch-execute-statement") ? null : "help is missing commands")],
  ["aws dynamodb query help", (r) => (r.output.includes("--key-condition-expression") ? null : r.output)],
  ["aws lambda list-functions", (r) => (r.status !== 0 && r.output.includes("not in this AWS Emulator build") ? null : r.output)],
];
let p3 = 0;
for (const [line, check] of general) {
  // The queue URL the emulator hands out is read back rather than guessed.
  let command = line;
  if (command.includes("--queue-url http://sqs")) {
    const url = json(await shell.run("aws sqs get-queue-url --queue-name orders")).QueueUrl;
    command = command.replace(/--queue-url \S+/, `--queue-url ${url}`);
  }
  const r = await shell.run(command);
  const why = check(r);
  if (why) {
    failures.push(`Part 3 (${command.slice(0, 60)}): ${why.slice(0, 200)}`);
    console.log(`  FAIL  ${command.slice(0, 80)}\n        ${why.slice(0, 200)}`);
  } else {
    p3 += 1;
    console.log(`  ok    ${command.slice(0, 80)}`);
  }
  show(r.output);
}
console.log(`\n${p3}/${general.length} other commands worked`);

console.log(`\nall parts took ${((performance.now() - started) / 1000).toFixed(1)} s`);
if (failures.length) {
  console.log(`\nFAIL\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("PASS: every workshop runs from start to finish, and the terminal runs other commands");
