// The full build through the terminal, as a Lambda lab would use it: bash, zip, and the
// AWS CLI, on the real CLI and on the built-in one, each on a fresh emulator.
// Run: node --no-warnings scripts/full-terminal.mjs [--verbose]
import { Readable } from "node:stream";
import { CallLog, EmulatorHandler } from "../src/emulator/handler.ts";
import { Shell } from "../src/workshop/cli/shell.ts";
import { setEmulatorBuild } from "../src/workshop/cli/services.ts";
import { nodeAwsCli } from "./node-aws-cli.mjs";
import { loadCore } from "./node-core.mjs";

setEmulatorBuild("full");
const { core } = await loadCore(new URL("../src/generated/emulator_wasm_full.wasm.gz", import.meta.url));
const handler = new EmulatorHandler(async (r) => core.dispatch(r), new CallLog(), (b) => Readable.from([Buffer.from(b)]));
const realCli = await nodeAwsCli(core);
const verbose = process.argv.includes("--verbose");
const pause = (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 500)));

const TRUST = `{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}`;
/** [command, what its output must contain] */
const STEPS = [
  ["cat > lambda_function.py <<'EOF'\nimport json, boto3\ndef handler(event, context):\n    print('order', event['id'])\n    boto3.client('sqs').send_message(QueueUrl=event['queue'], MessageBody=json.dumps(event))\n    return {'ok': True, 'id': event['id']}\nEOF", ""],
  ["zip function.zip lambda_function.py", ""],
  [`aws iam create-role --role-name fn-role --assume-role-policy-document '${TRUST}' --query Role.Arn --output text`, "role/fn-role"],
  [`aws iam put-role-policy --role-name fn-role --policy-name sqs --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["sqs:SendMessage","logs:CreateLogGroup","logs:CreateLogStream","logs:PutLogEvents"],"Resource":"*"}]}'`, ""],
  ["QUEUE=$(aws sqs create-queue --queue-name orders --query QueueUrl --output text); echo $QUEUE", "orders"],
  ["aws lambda create-function --function-name orders --runtime python3.13 --handler lambda_function.handler --role arn:aws:iam::000000000000:role/fn-role --zip-file fileb://function.zip --timeout 30 --query State --output text", "Pending"],
  ["aws lambda wait function-active-v2 --function-name orders", ""],
  [`aws lambda invoke --function-name orders --cli-binary-format raw-in-base64-out --payload "{\\"id\\": \\"7\\", \\"queue\\": \\"$QUEUE\\"}" out.json`, "200"],
  ["cat out.json", '"ok": true'],
  ["aws sqs receive-message --queue-url $QUEUE --query 'Messages[0].Body' --output text", '"id": "7"'],
  ["aws logs filter-log-events --log-group-name /aws/lambda/orders --query 'events[].message' --output text", "order 7"],
  ["KEY=$(aws kms create-key --query KeyMetadata.KeyId --output text); echo $KEY", "-"],
  ["aws kms encrypt --key-id $KEY --plaintext fileb://out.json --query CiphertextBlob --output text > blob.b64 && base64 -d blob.b64 > blob.bin && aws kms decrypt --ciphertext-blob fileb://blob.bin --query Plaintext --output text | base64 -d", '"ok": true'],
  ["aws kinesis create-stream --stream-name clicks --shard-count 1 && aws kinesis wait stream-exists --stream-name clicks && aws kinesis describe-stream-summary --stream-name clicks --query StreamDescriptionSummary.StreamStatus --output text", "ACTIVE"],
  ["aws lambda list-functions --query 'Functions[].Runtime' --output text", "python3.13"],
];

const failures = [];
for (const [cliName, awsCli] of [[`the AWS CLI ${realCli.version}`, realCli.run], ["the built-in CLI", undefined]]) {
  core.reset();
  console.log(`\n== ${cliName}`);
  const shell = await Shell.create({ handler, files: new Map(), sleep: pause, programs: {}, awsCli });
  for (const [command, wanted] of STEPS) {
    const t = performance.now();
    const result = await shell.run(command);
    const ok = result.status === 0 && result.output.includes(wanted);
    const label = command.split("\n")[0].slice(0, 90);
    console.log(`  ${ok ? "ok  " : "FAIL"}  ${label} (${(performance.now() - t).toFixed(0)} ms)`);
    if (verbose || !ok) console.log(result.output.split("\n").slice(0, 12).map((l) => `        | ${l}`).join("\n"));
    if (!ok) failures.push(`${cliName}: ${label}`);
  }
}
console.log(failures.length ? `\nFAIL\n${failures.join("\n")}` : "\nPASS: the Lambda workflow runs on both CLIs");
process.exit(failures.length ? 1 : 0);
