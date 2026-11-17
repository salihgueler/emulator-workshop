// WASM SPIKE: create and invoke a Python Lambda function in the shipped module, in Node.
// Run: node --no-warnings scripts/lambda-spike.mjs
import { deflateRawSync, crc32 } from "node:zlib";
import { loadCore } from "./node-core.mjs";

/** A one-file .zip archive (deflate), enough for a deployment package. */
function zipOne(name, text) {
  const data = Buffer.from(text);
  const packed = deflateRawSync(data);
  const nameBytes = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  const localSize = local.length + nameBytes.length + packed.length;
  const centralSize = central.length + nameBytes.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(localSize, 16);
  return Buffer.concat([local, nameBytes, packed, central, nameBytes, end]);
}

let t = performance.now();
const { core, gzBytes, rawBytes, threads } = await loadCore(process.env.MODULE);
console.log(`module: ${(gzBytes / 1048576).toFixed(1)} MB gzip, ${(rawBytes / 1048576).toFixed(1)} MB raw, ${threads} thread workers, ready in ${(performance.now() - t).toFixed(0)} ms`);

const auth = (service) => ({
  authorization: `AWS4-HMAC-SHA256 Credential=AKIDINTAB/20260101/us-east-1/${service}/aws4_request, SignedHeaders=host;x-amz-date, Signature=00`,
  "x-amz-date": "20260101T000000Z",
});
function call(service, method, uri, body, extra = {}) {
  const host = `${service}.us-east-1.amazonaws.com`;
  const { response, ms } = core.dispatch({
    method,
    uri: `https://${host}${uri}`,
    headers: { host, ...auth(service), ...extra },
    body: Buffer.from(body ?? "").toString("base64"),
  });
  const text = Buffer.from(response.body, "base64").toString();
  console.log(`  ${method} ${uri} -> ${response.status} in ${ms.toFixed(0)} ms`);
  return { status: response.status, text, headers: response.headers };
}
const form = (params) => new URLSearchParams(params).toString();
const formHeaders = { "content-type": "application/x-www-form-urlencoded" };

// The execution role.
call("iam", "POST", "/", form({
  Action: "CreateRole", Version: "2010-05-08", RoleName: "spike-role",
  AssumeRolePolicyDocument: JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }] }),
}), formHeaders);
const roleArn = "arn:aws:iam::000000000000:role/spike-role";
call("iam", "POST", "/", form({
  Action: "PutRolePolicy", Version: "2010-05-08", RoleName: "spike-role", PolicyName: "table",
  PolicyDocument: JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: ["dynamodb:PutItem", "dynamodb:GetItem"], Resource: "arn:aws:dynamodb:us-east-1:000000000000:table/spike" }] }),
}), formHeaders);

// A DynamoDB table the second handler writes to.
const ddb = (target, body) => call("dynamodb", "POST", "/", JSON.stringify(body), { "content-type": "application/x-amz-json-1.0", "x-amz-target": `DynamoDB_20120810.${target}` });
ddb("CreateTable", { TableName: "spike", AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }], KeySchema: [{ AttributeName: "id", KeyType: "HASH" }], BillingMode: "PAY_PER_REQUEST" });
for (let i = 0; i < 40; i++) {
  const described = ddb("DescribeTable", { TableName: "spike" });
  if (JSON.parse(described.text).Table?.TableStatus === "ACTIVE") break;
  await new Promise((r) => setTimeout(r, 250));
}

const handlers = {
  hello: { runtime: "python3.13", file: "lambda_function.py", event: { name: "Salih" }, source: `
import json
def handler(event, context):
    print("hello from", context.function_name)
    return {"statusCode": 200, "body": json.dumps({"greeting": "Hello, " + event.get("name", "world")})}
` },
  boto: { runtime: "python3.13", file: "lambda_function.py", event: { id: "42" }, source: `
import boto3
def handler(event, context):
    table = boto3.resource("dynamodb").Table("spike")
    table.put_item(Item={"id": event["id"], "note": "written by Lambda"})
    return table.get_item(Key={"id": event["id"]})["Item"]
` },
  node: { runtime: "nodejs22.x", file: "index.mjs", event: { name: "Salih" }, source: `
export const handler = async (event, context) => {
  console.log("hello from", context.functionName);
  return { statusCode: 200, body: JSON.stringify({ greeting: "Hello, " + event.name }) };
};
` },
  nodesdk: { runtime: "nodejs22.x", file: "index.mjs", event: { id: "43" }, source: `
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const handler = async (event) => {
  await doc.send(new PutCommand({ TableName: "spike", Item: { id: event.id, note: "written by Node" } }));
  return (await doc.send(new GetCommand({ TableName: "spike", Key: { id: event.id } }))).Item;
};
` },
};
const only = process.argv.slice(2);

const failures = [];
for (const [name, fn] of Object.entries(handlers)) {
  if (only.length && !only.includes(name)) continue;
  console.log(`\n== ${name}`);
  t = performance.now();
  const created = call("lambda", "POST", "/2015-03-31/functions", JSON.stringify({
    FunctionName: `spike-${name}`, Runtime: fn.runtime, Role: roleArn, Timeout: Number(process.env.FN_TIMEOUT ?? 3),
    Handler: `${fn.file.split(".")[0]}.handler`,
    Code: { ZipFile: zipOne(fn.file, fn.source).toString("base64") },
  }), { "content-type": "application/json" });
  if (created.status >= 300) { failures.push(`${name} create: ${created.text}`); console.log(created.text); continue; }
  // A new function is Pending until it settles, as on AWS.
  let state = "";
  for (let i = 0; i < 60 && state !== "Active"; i++) {
    const got = call("lambda", "GET", `/2015-03-31/functions/spike-${name}/configuration`, "");
    state = JSON.parse(got.text).State;
    if (state !== "Active") await new Promise((r) => setTimeout(r, 250));
  }
  console.log(`  state: ${state} after ${(performance.now() - t).toFixed(0)} ms`);
  const event = fn.event;
  for (let warm = 1; warm <= Number(process.env.REPEAT ?? 0); warm++) {
    const again = call("lambda", "POST", `/2015-03-31/functions/spike-${name}/invocations`, JSON.stringify(event), { "content-type": "application/json" });
    console.log(`  repeat ${warm}: ${again.status} ${again.text.slice(0, 80)}`);
  }
  const invoked = call("lambda", "POST", `/2015-03-31/functions/spike-${name}/invocations`, JSON.stringify(event), { "content-type": "application/json", "x-amz-log-type": "Tail" });
  console.log(`  answer: ${invoked.text}`);
  if (invoked.status >= 300) failures.push(`${name}: HTTP ${invoked.status}: ${invoked.text}`);
  const fnError = invoked.headers["x-amz-function-error"];
  if (fnError) failures.push(`${name}: ${fnError}: ${invoked.text}`);
  const tail = invoked.headers["x-amz-log-result"];
  if (tail) console.log(`  log: ${Buffer.from(tail, "base64").toString().trim().split("\n").join(" | ")}`);
  console.log(`  create + invoke took ${(performance.now() - t).toFixed(0)} ms`);
}
console.log(failures.length ? `\nFAIL\n${failures.join("\n")}` : "\nPASS");
process.exit(failures.length ? 1 : 0);
