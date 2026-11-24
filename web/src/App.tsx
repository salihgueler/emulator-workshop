import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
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
import { WorkerEmulator } from "./emulator/client.ts";
import type { CallRecord } from "./emulator/handler.ts";
// Content-hashed by Vite, so a new build never collides with a cached old module.
import { canRunFull, MODULE_URLS } from "./emulator/modules.ts";
import "./App.css";

/** What this page needs from the browser, named so a failure says which one. */
function missingBrowserFeatures(): string[] {
  const needs: [string, boolean][] = [
    ["WebAssembly", typeof WebAssembly === "object"],
    ["Web Workers", typeof Worker === "function"],
    ["DecompressionStream", typeof DecompressionStream === "function"],
  ];
  return needs.filter(([, ok]) => !ok).map(([name]) => name);
}

const BUCKET = "launch-day";
const TABLE = "launch-day";

const RULE_PATTERN = { source: ["shop.orders"], "detail-type": ["OrderPlaced"] };

const PRESETS = [
  { label: "OrderPlaced (matches the rule)", source: "shop.orders", detailType: "OrderPlaced", detail: '{"orderId":42,"total":19.5}' },
  { label: "PaymentTaken (no rule matches)", source: "shop.payments", detailType: "PaymentTaken", detail: '{"orderId":42}' },
];

interface Clients {
  sqs: SQSClient;
  events: EventBridgeClient;
  s3: S3Client;
  ddb: DynamoDBClient;
  queueUrl: string;
}

interface Delivered {
  id: string;
  body: string;
}

// The SDK still signs every request; the emulator runs with authentication off,
// so these placeholder keys are never checked and never leave the tab.
const placeholderCredentials = { accessKeyId: "AKIDINTAB", secretAccessKey: "in-tab-only" };

async function setUp(emulator: WorkerEmulator): Promise<Clients> {
  const common = {
    region: "us-east-1",
    endpoint: "https://emulator.invalid",
    credentials: placeholderCredentials,
    requestHandler: emulator.handler(),
  };
  const sqs = new SQSClient({ ...common, useQueueUrlAsEndpoint: false });
  const events = new EventBridgeClient(common);

  const { QueueUrl } = await sqs.send(new CreateQueueCommand({ QueueName: "orders" }));
  if (!QueueUrl) throw new Error("CreateQueue returned no QueueUrl");
  const attrs = await sqs.send(
    new GetQueueAttributesCommand({ QueueUrl, AttributeNames: ["QueueArn"] }),
  );
  const queueArn = attrs.Attributes?.QueueArn;
  if (!queueArn) throw new Error("GetQueueAttributes returned no QueueArn");
  const { RuleArn } = await events.send(
    new PutRuleCommand({ Name: "order-placed", EventPattern: JSON.stringify(RULE_PATTERN) }),
  );
  // The queue's own policy governs a delivery to it, as in AWS: EventBridge sends
  // as events.amazonaws.com, so the queue grants that principal sqs:SendMessage
  // for messages from this rule.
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
              Resource: queueArn,
              Condition: { ArnEquals: { "aws:SourceArn": RuleArn } },
            },
          ],
        }),
      },
    }),
  );
  await events.send(
    new PutTargetsCommand({
      Rule: "order-placed",
      Targets: [{ Id: "orders-queue", Arn: queueArn }],
    }),
  );

  // Path-style: there is no DNS for bucket subdomains inside a tab.
  const s3 = new S3Client({ ...common, forcePathStyle: true });
  await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));

  const ddb = new DynamoDBClient(common);
  await ddb.send(
    new CreateTableCommand({
      TableName: TABLE,
      AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
      KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
      BillingMode: "PAY_PER_REQUEST",
    }),
  );
  // A new table stays CREATING for 3 seconds, as in DynamoDB. The emulator holds a
  // DescribeTable poll until the table is ACTIVE; that wait happens in the
  // emulator's worker, so the page stays responsive.
  await waitUntilTableExists({ client: ddb, minDelay: 1, maxWaitTime: 10 }, { TableName: TABLE });

  return { sqs, events, s3, ddb, queueUrl: QueueUrl };
}

function shortOperation(op: string): string {
  return op
    .replace(/^AmazonSQS\./, "SQS ")
    .replace(/^AWSEvents\./, "EventBridge ")
    .replace(/^DynamoDB_20120810\./, "DynamoDB ");
}

function mb(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1);
}

function errorText(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

export default function App() {
  const emulatorRef = useRef<WorkerEmulator | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const [clients, setClients] = useState<Clients | null>(null);
  const [loadInfo, setLoadInfo] = useState<string>("Loading AWS Emulator into this tab…");
  const [error, setError] = useState<string | null>(null);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [messages, setMessages] = useState<Delivered[]>([]);
  const [lastPublish, setLastPublish] = useState<string | null>(null);
  const [source, setSource] = useState(PRESETS[0].source);
  const [detailType, setDetailType] = useState(PRESETS[0].detailType);
  const [detail, setDetail] = useState(PRESETS[0].detail);
  const [objectKey, setObjectKey] = useState("hello.txt");
  const [objectText, setObjectText] = useState("Hello from AWS Emulator");
  const [s3Result, setS3Result] = useState<string | null>(null);
  const [itemId, setItemId] = useState("order-42");
  const [itemTotal, setItemTotal] = useState("19.5");
  const [ddbResult, setDdbResult] = useState<string | null>(null);

  const run = useCallback(async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  // A service error is part of the demo, so it is shown in the panel that made
  // the call rather than in the page-level error banner.
  const show = async (set: (text: string) => void, work: () => Promise<string>) => {
    try {
      set(await work());
    } catch (e) {
      set(errorText(e));
    }
  };

  const putObject = () =>
    clients &&
    show(setS3Result, async () => {
      const out = await clients.s3.send(
        new PutObjectCommand({ Bucket: BUCKET, Key: objectKey, Body: objectText }),
      );
      return `PutObject stored ${objectKey} (ETag ${out.ETag ?? "?"})`;
    });

  const getObject = () =>
    clients &&
    show(setS3Result, async () => {
      const out = await clients.s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: objectKey }));
      const text = (await out.Body?.transformToString()) ?? "";
      return `GetObject ${objectKey} (${out.ContentLength ?? "?"} bytes):\n${text}`;
    });

  const putItem = () =>
    clients &&
    show(setDdbResult, async () => {
      await clients.ddb.send(
        new PutItemCommand({
          TableName: TABLE,
          Item: { id: { S: itemId }, total: { N: itemTotal } },
        }),
      );
      return `PutItem stored ${itemId}`;
    });

  const getItem = () =>
    clients &&
    show(setDdbResult, async () => {
      const out = await clients.ddb.send(
        new GetItemCommand({ TableName: TABLE, Key: { id: { S: itemId } } }),
      );
      return out.Item
        ? `GetItem ${itemId}:\n${JSON.stringify(out.Item, null, 2)}`
        : `GetItem ${itemId}: no item with that key`;
    });

  useEffect(() => {
    const unmounted = new AbortController();
    void run(async () => {
      const missing = missingBrowserFeatures();
      if (missing.length > 0) {
        setLoadInfo("This browser cannot run the emulator.");
        throw new Error(`Missing browser support for: ${missing.join(", ")}`);
      }
      // The playground runs every service where the page allows it.
      const build = canRunFull() ? "full" : "small";
      const { emulator, bytes, downloaded, ms } = await WorkerEmulator.load(MODULE_URLS[build]);
      if (unmounted.signal.aborted) {
        emulator.terminate();
        return;
      }
      emulatorRef.current = emulator;
      unsubscribeRef.current = emulator.log.subscribe((c) =>
        setCalls((prev) => [c, ...prev].slice(0, 50)),
      );
      setLoadInfo(
        `Downloaded ${mb(downloaded)} MB and started ${mb(bytes)} MB of WebAssembly in ${ms.toFixed(0)} ms. It runs in a worker in this tab, with no server.`,
      );
      setClients(await setUp(emulator));
    });
    return () => {
      unmounted.abort();
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      emulatorRef.current?.terminate();
      emulatorRef.current = null;
    };
  }, [run]);

  const publish = () =>
    run(async () => {
      if (!clients) return;
      JSON.parse(detail); // surface invalid JSON here instead of as a failed entry
      const out = await clients.events.send(
        new PutEventsCommand({ Entries: [{ Source: source, DetailType: detailType, Detail: detail }] }),
      );
      setLastPublish(
        out.FailedEntryCount
          ? `Rejected: ${out.Entries?.[0]?.ErrorMessage ?? "unknown error"}`
          : `Accepted as ${out.Entries?.[0]?.EventId ?? "?"}`,
      );
    });

  const receive = () =>
    run(async () => {
      if (!clients) return;
      const out = await clients.sqs.send(
        new ReceiveMessageCommand({ QueueUrl: clients.queueUrl, MaxNumberOfMessages: 10 }),
      );
      const got = (out.Messages ?? []).map((m) => ({
        id: m.MessageId ?? "?",
        body: JSON.stringify(JSON.parse(m.Body ?? "{}"), null, 2),
      }));
      setMessages(got);
    });

  const reset = () =>
    run(async () => {
      const emulator = emulatorRef.current;
      if (!emulator) return;
      setClients(null);
      await emulator.reset();
      setMessages([]);
      setLastPublish(null);
      setS3Result(null);
      setDdbResult(null);
      setCalls([]);
      setClients(await setUp(emulator));
    });

  return (
    <main className="page">
      <header>
        <h1>AWS Emulator in your browser</h1>
        <p className="lede">
          SQS, EventBridge, S3 and DynamoDB from AWS Emulator, compiled to WebAssembly and
          running in this tab. The page calls them with the AWS SDK for JavaScript, through a
          request handler that passes each request to the emulator instead of the network.
          Everything you create stays in this tab and is gone when you reload.
        </p>
        <p className="rule">
          Try a <Link to="/">workshop</Link>: hands-on AWS labs you can run start to finish here.
        </p>
        <p className="status" role="status">{loadInfo}</p>
        {clients && (
          <p className="rule">
            Rule <code>order-placed</code> on the default bus sends{" "}
            <code>{JSON.stringify(RULE_PATTERN)}</code> to queue <code>orders</code>.
          </p>
        )}
      </header>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="grid">
        <div className="panel">
          <h2>1. Publish an event</h2>
          <div className="presets">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="ghost"
                onClick={() => {
                  setSource(p.source);
                  setDetailType(p.detailType);
                  setDetail(p.detail);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
          <label>
            Source
            <input value={source} onChange={(e) => setSource(e.target.value)} />
          </label>
          <label>
            Detail type
            <input value={detailType} onChange={(e) => setDetailType(e.target.value)} />
          </label>
          <label>
            Detail (JSON)
            <textarea rows={3} value={detail} onChange={(e) => setDetail(e.target.value)} />
          </label>
          <button type="button" onClick={publish} disabled={!clients}>
            PutEvents
          </button>
          {lastPublish && <p className="note">{lastPublish}</p>}
        </div>

        <div className="panel">
          <h2>2. Read the queue</h2>
          <button type="button" onClick={receive} disabled={!clients}>
            ReceiveMessage
          </button>
          {messages.length === 0 ? (
            <p className="note">
              No messages. Events that match the rule land here. A message you have read stays
              hidden for 30 seconds, the queue's visibility timeout.
            </p>
          ) : (
            <ul className="messages">
              {messages.map((m) => (
                <li key={m.id}>
                  <pre>{m.body}</pre>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="grid">
        <div className="panel">
          <h2>S3 bucket <code>{BUCKET}</code></h2>
          <label>
            Key
            <input value={objectKey} onChange={(e) => setObjectKey(e.target.value)} />
          </label>
          <label>
            Content
            <textarea rows={2} value={objectText} onChange={(e) => setObjectText(e.target.value)} />
          </label>
          <div className="presets">
            <button type="button" onClick={putObject} disabled={!clients}>
              PutObject
            </button>
            <button type="button" className="ghost" onClick={getObject} disabled={!clients}>
              GetObject
            </button>
          </div>
          {s3Result ? (
            <pre className="result" aria-live="polite">{s3Result}</pre>
          ) : (
            <p className="note">Try GetObject on a key you have not stored to see NoSuchKey.</p>
          )}
        </div>

        <div className="panel">
          <h2>DynamoDB table <code>{TABLE}</code></h2>
          <label>
            id (partition key)
            <input value={itemId} onChange={(e) => setItemId(e.target.value)} />
          </label>
          <label>
            total (number)
            <input value={itemTotal} onChange={(e) => setItemTotal(e.target.value)} />
          </label>
          <div className="presets">
            <button type="button" onClick={putItem} disabled={!clients}>
              PutItem
            </button>
            <button type="button" className="ghost" onClick={getItem} disabled={!clients}>
              GetItem
            </button>
          </div>
          {ddbResult ? (
            <pre className="result" aria-live="polite">{ddbResult}</pre>
          ) : (
            <p className="note">Put a total that is not a number to see the ValidationException.</p>
          )}
        </div>
      </section>

      <section className="panel">
        <div className="log-head">
          <h2>Calls the emulator served</h2>
          <button type="button" className="ghost" onClick={reset} disabled={!clients}>
            Reset emulator
          </button>
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Operation</th>
              <th scope="col">Status</th>
              <th scope="col">Time in WebAssembly</th>
            </tr>
          </thead>
          <tbody>
            {calls.map((c) => (
              <tr key={c.id}>
                <td>{c.id}</td>
                <td>{shortOperation(c.operation)}</td>
                <td className={c.status === 200 ? "ok" : "bad"}>{c.status}</td>
                <td>{c.ms.toFixed(2)} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}
