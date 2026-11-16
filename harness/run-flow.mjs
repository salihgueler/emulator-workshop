// Runs the EventBridge -> SQS flow against emulator_wasm.wasm under Node's WASI,
// through the same four exports the browser uses. Exits non-zero on any mismatch.
import { readFile } from "node:fs/promises";
import { WASI } from "node:wasi";
import { fileURLToPath } from "node:url";

const wasmPath = fileURLToPath(
  new URL("../target/wasm32-wasip1/release/emulator_wasm.wasm", import.meta.url),
);
const wasi = new WASI({ version: "preview1", args: [], env: {} });
const started = performance.now();
const { instance } = await WebAssembly.instantiate(await readFile(wasmPath), {
  wasi_snapshot_preview1: wasi.wasiImport,
});
wasi.initialize(instance);
const exp = instance.exports;
console.log(`instantiated in ${(performance.now() - started).toFixed(0)} ms`);

const enc = new TextEncoder();
const dec = new TextDecoder();

/** One awsJson call through the exports. */
function call(signing, target, version, body) {
  const req = enc.encode(
    JSON.stringify({
      method: "POST",
      uri: "/",
      headers: {
        "content-type": `application/x-amz-json-${version}`,
        "x-amz-target": target,
        authorization: `AWS4-HMAC-SHA256 Credential=AKIDTEST/20261104/us-east-1/${signing}/aws4_request, SignedHeaders=host, Signature=0`,
      },
      body: Buffer.from(JSON.stringify(body)).toString("base64"),
    }),
  );
  const ptr = exp.input_buffer(req.length);
  new Uint8Array(exp.memory.buffer, ptr, req.length).set(req);
  const t0 = performance.now();
  const len = exp.handle();
  const ms = performance.now() - t0;
  const out = JSON.parse(dec.decode(new Uint8Array(exp.memory.buffer, exp.output_ptr(), len)));
  const text = Buffer.from(out.body, "base64").toString();
  console.log(`${target.padEnd(32)} ${out.status}  ${ms.toFixed(2)} ms`);
  if (out.status !== 200) throw new Error(`${target} answered ${out.status}: ${text}`);
  return text ? JSON.parse(text) : {};
}
const sqs = (op, b) => call("sqs", `AmazonSQS.${op}`, "1.0", b);
const events = (op, b) => call("events", `AWSEvents.${op}`, "1.1", b);

const { QueueUrl } = sqs("CreateQueue", { QueueName: "orders" });
const arn = sqs("GetQueueAttributes", { QueueUrl, AttributeNames: ["QueueArn"] }).Attributes.QueueArn;
events("PutRule", {
  Name: "order-placed",
  EventPattern: JSON.stringify({ source: ["shop.orders"], "detail-type": ["OrderPlaced"] }),
});
events("PutTargets", { Rule: "order-placed", Targets: [{ Id: "orders-queue", Arn: arn }] });
const put = events("PutEvents", {
  Entries: [
    { Source: "shop.orders", DetailType: "OrderPlaced", Detail: '{"orderId":42}' },
    { Source: "shop.payments", DetailType: "PaymentTaken", Detail: '{"orderId":42}' },
  ],
});
const got = sqs("ReceiveMessage", { QueueUrl, MaxNumberOfMessages: 10 });
const messages = got.Messages ?? [];
const envelope = JSON.parse(messages[0]?.Body ?? "{}");

const ok =
  put.FailedEntryCount === 0 &&
  messages.length === 1 &&
  envelope.source === "shop.orders" &&
  envelope.detail?.orderId === 42;
console.log(`\ndelivered ${messages.length} message(s); event time ${envelope.time}`);
console.log(ok ? "PASS: only the matching event reached the queue" : "FAIL");
process.exit(ok ? 0 : 1);
