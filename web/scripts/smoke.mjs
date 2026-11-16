// Smoke test of the page's emulator path in Node: the shipped gzipped module,
// the same decompression and WASI shim the worker uses (core.ts), the same SDK
// handler (handler.ts), and stock AWS SDK v3 clients. Only the worker hop is
// skipped; the browser check covers that. Run: npm run smoke
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import {
  EventBridgeClient,
  PutEventsCommand,
  PutRuleCommand,
  PutTargetsCommand,
} from "@aws-sdk/client-eventbridge";
import {
  CreateQueueCommand,
  GetQueueAttributesCommand,
  ReceiveMessageCommand,
  SetQueueAttributesCommand,
  SQSClient,
} from "@aws-sdk/client-sqs";
import {
  CreateBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  CreateTableCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  waitUntilTableExists,
} from "@aws-sdk/client-dynamodb";
import { instantiateCore, readModuleBytes } from "../src/emulator/core.ts";
import { CallLog, EmulatorHandler } from "../src/emulator/handler.ts";

const gz = await readFile(new URL("../src/generated/emulator_wasm.wasm.gz", import.meta.url));
const started = performance.now();
const { bytes } = await readModuleBytes(new Response(gz));
const core = await instantiateCore(bytes);
console.log(`decompressed and instantiated ${(gz.length / 1048576).toFixed(1)} MB gzip in ${(performance.now() - started).toFixed(0)} ms`);

const log = new CallLog();
log.subscribe((c) => console.log(`  #${c.id} ${c.operation.padEnd(34)} ${c.status}  ${c.ms.toFixed(2)} ms`));
// Node's SDK build wants a Node stream for streaming bodies; the browser gets a
// web ReadableStream (the handler's default).
const handler = new EmulatorHandler(
  async (request) => core.dispatch(request),
  log,
  (bytes) => Readable.from([Buffer.from(bytes)]),
);

const common = {
  region: "us-east-1",
  endpoint: "https://emulator.invalid",
  credentials: { accessKeyId: "AKIDINTAB", secretAccessKey: "in-tab-only" },
  requestHandler: handler,
};
const failures = [];
const expect = (label, actual, wanted) => {
  if (actual !== wanted) failures.push(`${label}: got ${JSON.stringify(actual)}, wanted ${JSON.stringify(wanted)}`);
};
const errorName = async (work) => {
  try {
    await work();
    return "none";
  } catch (e) {
    return e.name;
  }
};

// SQS + EventBridge
const sqs = new SQSClient({ ...common, useQueueUrlAsEndpoint: false });
const events = new EventBridgeClient(common);
const { QueueUrl } = await sqs.send(new CreateQueueCommand({ QueueName: "orders" }));
const { Attributes } = await sqs.send(
  new GetQueueAttributesCommand({ QueueUrl, AttributeNames: ["QueueArn"] }),
);
const { RuleArn } = await events.send(
  new PutRuleCommand({
    Name: "order-placed",
    EventPattern: JSON.stringify({ source: ["shop.orders"], "detail-type": ["OrderPlaced"] }),
  }),
);
// The queue's own policy governs a delivery to it, as in AWS: EventBridge sends as
// events.amazonaws.com, so the queue grants that principal sqs:SendMessage from this rule.
await sqs.send(
  new SetQueueAttributesCommand({
    QueueUrl,
    Attributes: {
      Policy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: { Service: "events.amazonaws.com" },
            Action: "sqs:SendMessage",
            Resource: Attributes.QueueArn,
            Condition: { ArnEquals: { "aws:SourceArn": RuleArn } },
          },
        ],
      }),
    },
  }),
);
await events.send(
  new PutTargetsCommand({ Rule: "order-placed", Targets: [{ Id: "orders-queue", Arn: Attributes.QueueArn }] }),
);
const put = await events.send(
  new PutEventsCommand({
    Entries: [
      { Source: "shop.orders", DetailType: "OrderPlaced", Detail: '{"orderId":42}' },
      { Source: "shop.payments", DetailType: "PaymentTaken", Detail: '{"orderId":42}' },
    ],
  }),
);
const got = await sqs.send(new ReceiveMessageCommand({ QueueUrl, MaxNumberOfMessages: 10 }));
const messages = got.Messages ?? [];
const envelope = JSON.parse(messages[0]?.Body ?? "{}");
expect("PutEvents failed entries", put.FailedEntryCount, 0);
expect("messages delivered", messages.length, 1);
expect("delivered source", envelope.source, "shop.orders");
expect("delivered orderId", envelope.detail?.orderId, 42);
expect(
  "missing queue",
  await errorName(() => sqs.send(new GetQueueAttributesCommand({ QueueUrl: `${QueueUrl}-missing` }))),
  "QueueDoesNotExist",
);

// S3 (path-style: no DNS for bucket subdomains in a tab)
const s3 = new S3Client({ ...common, forcePathStyle: true });
await s3.send(new CreateBucketCommand({ Bucket: "launch-day" }));
await s3.send(new PutObjectCommand({ Bucket: "launch-day", Key: "hello.txt", Body: "Hello from AWS Emulator" }));
const object = await s3.send(new GetObjectCommand({ Bucket: "launch-day", Key: "hello.txt" }));
expect("GetObject body", await object.Body.transformToString(), "Hello from AWS Emulator");
expect(
  "missing key",
  await errorName(() => s3.send(new GetObjectCommand({ Bucket: "launch-day", Key: "missing.txt" }))),
  "NoSuchKey",
);

// DynamoDB (no JavaScript-side delay: the emulator holds DescribeTable until ACTIVE)
const ddb = new DynamoDBClient(common);
await ddb.send(
  new CreateTableCommand({
    TableName: "launch-day",
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    BillingMode: "PAY_PER_REQUEST",
  }),
);
await waitUntilTableExists({ client: ddb, minDelay: 1, maxWaitTime: 10 }, { TableName: "launch-day" });
await ddb.send(new PutItemCommand({ TableName: "launch-day", Item: { id: { S: "hello" }, n: { N: "42" } } }));
const item = await ddb.send(new GetItemCommand({ TableName: "launch-day", Key: { id: { S: "hello" } } }));
expect("GetItem n", item.Item?.n?.N, "42");
expect(
  "missing table",
  await errorName(() => ddb.send(new GetItemCommand({ TableName: "missing-table", Key: { id: { S: "hello" } } }))),
  "ResourceNotFoundException",
);

// Reset drops everything.
core.reset();
expect(
  "queue after reset",
  await errorName(() => sqs.send(new GetQueueAttributesCommand({ QueueUrl }))),
  "QueueDoesNotExist",
);

if (failures.length > 0) {
  console.log(`\nFAIL\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nPASS: SQS/EventBridge, S3, DynamoDB and reset");
