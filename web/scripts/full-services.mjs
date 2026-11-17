// Full build check: the services and links the small build cuts, through raw API calls.
// Run: node --no-warnings scripts/full-services.mjs
import { loadCore, zipOne } from "./node-core.mjs";

const { core, gzBytes, rawBytes, threads } = await loadCore(process.env.MODULE);
console.log(`module: ${(gzBytes / 1048576).toFixed(1)} MB gzip, ${(rawBytes / 1048576).toFixed(1)} MB raw, ${threads} thread workers`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function raw(service, method, uri, body, headers = {}) {
  const host = `${service}.us-east-1.amazonaws.com`;
  const { response } = core.dispatch({
    method,
    uri: `https://${host}${uri}`,
    headers: {
      host,
      authorization: `AWS4-HMAC-SHA256 Credential=AKIDINTAB/20260101/us-east-1/${service}/aws4_request, SignedHeaders=host, Signature=00`,
      ...headers,
    },
    body: Buffer.from(body ?? "").toString("base64"),
  });
  return { status: response.status, text: Buffer.from(response.body, "base64").toString(), headers: response.headers };
}
/** An awsJson call; throws on a non-2xx answer. */
function json(service, target, input, version = "1.1") {
  const r = raw(service, "POST", "/", JSON.stringify(input), { "content-type": `application/x-amz-json-${version}`, "x-amz-target": target });
  if (r.status >= 300) throw new Error(`${target}: ${r.status} ${r.text}`);
  return r.text ? JSON.parse(r.text) : {};
}
const query = (service, params) => {
  const r = raw(service, "POST", "/", new URLSearchParams(params).toString(), { "content-type": "application/x-www-form-urlencoded" });
  if (r.status >= 300) throw new Error(`${params.Action}: ${r.status} ${r.text}`);
  return r.text;
};

const results = [];
async function check(name, fn) {
  const t = performance.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`ok    ${name} (${(performance.now() - t).toFixed(0)} ms)${detail ? `: ${detail}` : ""}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}: ${error.message.slice(0, 400)}`);
  }
}

let keyId;
await check("KMS: create a key, encrypt, decrypt", () => {
  keyId = json("kms", "TrentService.CreateKey", { Description: "workshop" }).KeyMetadata.KeyId;
  const blob = json("kms", "TrentService.Encrypt", { KeyId: keyId, Plaintext: Buffer.from("secret").toString("base64") }).CiphertextBlob;
  const plain = Buffer.from(json("kms", "TrentService.Decrypt", { CiphertextBlob: blob }).Plaintext, "base64").toString();
  if (plain !== "secret") throw new Error(`decrypted ${plain}`);
  return `key ${keyId.slice(0, 8)}…`;
});

await check("KMS: a disabled key refuses to encrypt", () => {
  json("kms", "TrentService.DisableKey", { KeyId: keyId });
  try {
    json("kms", "TrentService.Encrypt", { KeyId: keyId, Plaintext: "eA==" });
  } catch (error) {
    json("kms", "TrentService.EnableKey", { KeyId: keyId });
    if (/DisabledException/.test(error.message)) return "DisabledException";
    throw error;
  }
  throw new Error("encrypt with a disabled key succeeded");
});

await check("SQS: a queue on a customer managed key sends and receives", () => {
  const url = json("sqs", "AmazonSQS.CreateQueue", { QueueName: "kms-queue", Attributes: { KmsMasterKeyId: keyId } }, "1.0").QueueUrl;
  json("sqs", "AmazonSQS.SendMessage", { QueueUrl: url, MessageBody: "hello" }, "1.0");
  const got = json("sqs", "AmazonSQS.ReceiveMessage", { QueueUrl: url }, "1.0").Messages?.[0]?.Body;
  if (got !== "hello") throw new Error(`received ${got}`);
});

await check("SQS: a queue on a disabled key refuses SendMessage", () => {
  const url = json("sqs", "AmazonSQS.CreateQueue", { QueueName: "kms-queue-2", Attributes: { KmsMasterKeyId: keyId } }, "1.0").QueueUrl;
  json("kms", "TrentService.DisableKey", { KeyId: keyId });
  try {
    json("sqs", "AmazonSQS.SendMessage", { QueueUrl: url, MessageBody: "x" }, "1.0");
  } catch (error) {
    json("kms", "TrentService.EnableKey", { KeyId: keyId });
    return error.message.match(/"__type":"([^"]+)"/)?.[1] ?? error.message.slice(0, 80);
  }
  json("kms", "TrentService.EnableKey", { KeyId: keyId });
  throw new Error("SendMessage on a disabled key succeeded");
});

await check("S3: SSE-KMS put and get", () => {
  raw("s3", "PUT", "/kms-bucket", "");
  const put = raw("s3", "PUT", "/kms-bucket/a.txt", "data", { "x-amz-server-side-encryption": "aws:kms", "x-amz-server-side-encryption-aws-kms-key-id": keyId });
  if (put.status !== 200) throw new Error(`put ${put.status} ${put.text}`);
  const got = raw("s3", "GET", "/kms-bucket/a.txt", "");
  if (got.text !== "data") throw new Error(`get ${got.status} ${got.text}`);
  return got.headers["x-amz-server-side-encryption"];
});

await check("Kinesis: create a stream, put and get a record", async () => {
  json("kinesis", "Kinesis_20131202.CreateStream", { StreamName: "orders", ShardCount: 1 });
  for (let i = 0; i < 40; i++) {
    if (json("kinesis", "Kinesis_20131202.DescribeStreamSummary", { StreamName: "orders" }).StreamDescriptionSummary.StreamStatus === "ACTIVE") break;
    await sleep(250);
  }
  json("kinesis", "Kinesis_20131202.PutRecord", { StreamName: "orders", PartitionKey: "a", Data: Buffer.from("order-1").toString("base64") });
  const shard = json("kinesis", "Kinesis_20131202.ListShards", { StreamName: "orders" }).Shards[0].ShardId;
  const it = json("kinesis", "Kinesis_20131202.GetShardIterator", { StreamName: "orders", ShardId: shard, ShardIteratorType: "TRIM_HORIZON" }).ShardIterator;
  const rec = json("kinesis", "Kinesis_20131202.GetRecords", { ShardIterator: it }).Records[0];
  return Buffer.from(rec.Data, "base64").toString();
});

await check("DynamoDB: Kinesis streaming destination becomes active", async () => {
  json("dynamodb", "DynamoDB_20120810.CreateTable", { TableName: "ksd", AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }], KeySchema: [{ AttributeName: "id", KeyType: "HASH" }], BillingMode: "PAY_PER_REQUEST" }, "1.0");
  for (let i = 0; i < 40 && json("dynamodb", "DynamoDB_20120810.DescribeTable", { TableName: "ksd" }, "1.0").Table.TableStatus !== "ACTIVE"; i++) await sleep(250);
  const arn = json("kinesis", "Kinesis_20131202.DescribeStreamSummary", { StreamName: "orders" }).StreamDescriptionSummary.StreamARN;
  json("dynamodb", "DynamoDB_20120810.EnableKinesisStreamingDestination", { TableName: "ksd", StreamArn: arn }, "1.0");
  let status = "";
  for (let i = 0; i < 60; i++) {
    status = json("dynamodb", "DynamoDB_20120810.DescribeKinesisStreamingDestination", { TableName: "ksd" }, "1.0").KinesisDataStreamDestinations?.[0]?.DestinationStatus;
    if (status === "ACTIVE") break;
    await sleep(250);
  }
  if (status !== "ACTIVE") throw new Error(`destination ${status}`);
  return status;
});

await check("CloudWatch Logs: group, stream, put and read events", () => {
  json("logs", "Logs_20140328.CreateLogGroup", { logGroupName: "/workshop" });
  json("logs", "Logs_20140328.CreateLogStream", { logGroupName: "/workshop", logStreamName: "s" });
  json("logs", "Logs_20140328.PutLogEvents", { logGroupName: "/workshop", logStreamName: "s", logEvents: [{ timestamp: Date.now(), message: "hello logs" }] });
  return json("logs", "Logs_20140328.GetLogEvents", { logGroupName: "/workshop", logStreamName: "s" }).events[0].message;
});

await check("Cognito: user pool, client, sign up, admin confirm, sign in", () => {
  const pool = json("cognito-idp", "AWSCognitoIdentityProviderService.CreateUserPool", { PoolName: "workshop" }).UserPool.Id;
  const client = json("cognito-idp", "AWSCognitoIdentityProviderService.CreateUserPoolClient", { UserPoolId: pool, ClientName: "web", ExplicitAuthFlows: ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"] }).UserPoolClient.ClientId;
  json("cognito-idp", "AWSCognitoIdentityProviderService.SignUp", { ClientId: client, Username: "salih", Password: "Workshop-Passw0rd!" });
  json("cognito-idp", "AWSCognitoIdentityProviderService.AdminConfirmSignUp", { UserPoolId: pool, Username: "salih" });
  const auth = json("cognito-idp", "AWSCognitoIdentityProviderService.InitiateAuth", { ClientId: client, AuthFlow: "USER_PASSWORD_AUTH", AuthParameters: { USERNAME: "salih", PASSWORD: "Workshop-Passw0rd!" } }).AuthenticationResult;
  const header = JSON.parse(Buffer.from(auth.IdToken.split(".")[0], "base64url").toString());
  return `ID token signed ${header.alg}`;
});

await check("Glue: database and table", () => {
  json("glue", "AWSGlue.CreateDatabase", { DatabaseInput: { Name: "workshop" } });
  json("glue", "AWSGlue.CreateTable", { DatabaseName: "workshop", TableInput: { Name: "orders" } });
  return json("glue", "AWSGlue.GetTables", { DatabaseName: "workshop" }).TableList.map((t) => t.Name).join(",");
});

await check("Lambda: an SQS event source mapping invokes the function on its own", async () => {
  query("iam", {
    Action: "CreateRole", Version: "2010-05-08", RoleName: "esm-role",
    AssumeRolePolicyDocument: JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }] }),
  });
  query("iam", {
    Action: "PutRolePolicy", Version: "2010-05-08", RoleName: "esm-role", PolicyName: "q",
    PolicyDocument: JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: ["sqs:*", "dynamodb:PutItem"], Resource: "*" }] }),
  });
  json("dynamodb", "DynamoDB_20120810.CreateTable", { TableName: "esm-out", AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }], KeySchema: [{ AttributeName: "id", KeyType: "HASH" }], BillingMode: "PAY_PER_REQUEST" }, "1.0");
  for (let i = 0; i < 40 && json("dynamodb", "DynamoDB_20120810.DescribeTable", { TableName: "esm-out" }, "1.0").Table.TableStatus !== "ACTIVE"; i++) await sleep(250);
  const url = json("sqs", "AmazonSQS.CreateQueue", { QueueName: "esm-in" }, "1.0").QueueUrl;
  const arn = json("sqs", "AmazonSQS.GetQueueAttributes", { QueueUrl: url, AttributeNames: ["QueueArn"] }, "1.0").Attributes.QueueArn;
  const source = `
import boto3
def handler(event, context):
    table = boto3.resource("dynamodb").Table("esm-out")
    for record in event["Records"]:
        table.put_item(Item={"id": record["body"]})
`;
  const created = raw("lambda", "POST", "/2015-03-31/functions", JSON.stringify({
    FunctionName: "esm-fn", Runtime: "python3.13", Role: "arn:aws:iam::000000000000:role/esm-role",
    Handler: "lambda_function.handler", Timeout: 30,
    Code: { ZipFile: zipOne("lambda_function.py", source).toString("base64") },
  }), { "content-type": "application/json" });
  if (created.status !== 201) throw new Error(`create ${created.status} ${created.text}`);
  for (let i = 0; i < 40; i++) {
    const got = JSON.parse(raw("lambda", "GET", "/2015-03-31/functions/esm-fn/configuration", "").text);
    if (got.State === "Active") break;
    await sleep(250);
  }
  const mapping = raw("lambda", "POST", "/2015-03-31/event-source-mappings/", JSON.stringify({ FunctionName: "esm-fn", EventSourceArn: arn, BatchSize: 10 }), { "content-type": "application/json" });
  if (mapping.status >= 300) throw new Error(`mapping ${mapping.status} ${mapping.text}`);
  json("sqs", "AmazonSQS.SendMessage", { QueueUrl: url, MessageBody: "order-7" }, "1.0");
  const started = performance.now();
  // Nothing calls the emulator while it works: the poller runs on the runtime's own thread.
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    const item = json("dynamodb", "DynamoDB_20120810.GetItem", { TableName: "esm-out", Key: { id: { S: "order-7" } } }, "1.0").Item;
    if (item) return `the handler wrote the item ${((performance.now() - started) / 1000).toFixed(1)} s after SendMessage`;
  }
  throw new Error("the function never wrote the item");
});

await check("SQS: long polling returns a message EventBridge delivers during the wait", async () => {
  const url = json("sqs", "AmazonSQS.CreateQueue", { QueueName: "lp" }, "1.0").QueueUrl;
  const arn = json("sqs", "AmazonSQS.GetQueueAttributes", { QueueUrl: url, AttributeNames: ["QueueArn"] }, "1.0").Attributes.QueueArn;
  json("events", "AWSEvents.PutRule", { Name: "lp", EventPattern: JSON.stringify({ source: ["lp.test"] }) });
  const ruleArn = "arn:aws:events:us-east-1:000000000000:rule/lp";
  json("sqs", "AmazonSQS.SetQueueAttributes", { QueueUrl: url, Attributes: { Policy: JSON.stringify({
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { Service: "events.amazonaws.com" }, Action: "sqs:SendMessage", Resource: arn, Condition: { ArnEquals: { "aws:SourceArn": ruleArn } } }],
  }) } }, "1.0");
  json("events", "AWSEvents.PutTargets", { Rule: "lp", Targets: [{ Id: "q", Arn: arn }] });
  json("events", "AWSEvents.PutEvents", { Entries: [{ Source: "lp.test", DetailType: "t", Detail: "{}" }] });
  const started = performance.now();
  const got = json("sqs", "AmazonSQS.ReceiveMessage", { QueueUrl: url, WaitTimeSeconds: 5 }, "1.0").Messages?.length ?? 0;
  const empty = performance.now();
  const none = json("sqs", "AmazonSQS.ReceiveMessage", { QueueUrl: url, WaitTimeSeconds: 2 }, "1.0").Messages?.length ?? 0;
  const waited = (performance.now() - empty) / 1000;
  if (got !== 1 || none !== 0 || waited < 1.8) throw new Error(`got ${got}, then ${none} after ${waited.toFixed(1)} s`);
  return `message after ${((empty - started) / 1000).toFixed(1)} s; an empty queue waited ${waited.toFixed(1)} s`;
});

await check("Lambda: a Function URL answers through the router, with no listener", async () => {
  const source = `
import json
def handler(event, context):
    return {"statusCode": 200, "headers": {"content-type": "application/json"},
            "body": json.dumps({"path": event["rawPath"], "method": event["requestContext"]["http"]["method"]})}
`;
  const created = raw("lambda", "POST", "/2015-03-31/functions", JSON.stringify({
    FunctionName: "url-fn", Runtime: "python3.13", Role: "arn:aws:iam::000000000000:role/esm-role",
    Handler: "lambda_function.handler", Timeout: 30,
    Code: { ZipFile: zipOne("lambda_function.py", source).toString("base64") },
  }), { "content-type": "application/json" });
  if (created.status !== 201) throw new Error(`create ${created.status} ${created.text}`);
  for (let i = 0; i < 40; i++) {
    if (JSON.parse(raw("lambda", "GET", "/2015-03-31/functions/url-fn/configuration", "").text).State === "Active") break;
    await sleep(250);
  }
  const config = raw("lambda", "POST", "/2021-10-31/functions/url-fn/url", JSON.stringify({ AuthType: "NONE" }), { "content-type": "application/json" });
  if (config.status >= 300) throw new Error(`url ${config.status} ${config.text}`);
  raw("lambda", "POST", "/2015-03-31/functions/url-fn/policy", JSON.stringify({ StatementId: "url", Action: "lambda:InvokeFunctionUrl", Principal: "*", FunctionUrlAuthType: "NONE" }), { "content-type": "application/json" });
  raw("lambda", "POST", "/2015-03-31/functions/url-fn/policy", JSON.stringify({ StatementId: "invoke", Action: "lambda:InvokeFunction", Principal: "*", InvokedViaFunctionUrl: true }), { "content-type": "application/json" });
  const functionUrl = new URL(JSON.parse(config.text).FunctionUrl);
  const { response } = core.dispatch({
    method: "GET",
    uri: `${functionUrl.origin}/orders/7`,
    headers: { host: functionUrl.host },
    body: "",
  });
  const text = Buffer.from(response.body, "base64").toString();
  if (response.status !== 200) throw new Error(`${functionUrl.host}: ${response.status} ${text.slice(0, 200)}`);
  return `${functionUrl.host} -> ${text}`;
});

await check("IAM/STS: GetCallerIdentity still answers", () => {
  const text = query("sts", { Action: "GetCallerIdentity", Version: "2011-06-15" });
  return text.match(/<Arn>([^<]+)<\/Arn>/)?.[1];
});

const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\nFAIL: ${failed} of ${results.length}` : `\nPASS: ${results.length} checks`);
process.exit(failed ? 1 : 0);
