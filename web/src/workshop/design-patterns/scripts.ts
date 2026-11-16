// The Python scripts of "Advanced Design Patterns for Amazon DynamoDB"
// (design-patterns/*.py in aws-samples/amazon-dynamodb-labs), ported to the AWS
// SDK for JavaScript so `python <script>.py ...` runs in the browser terminal.
// Each port makes the same DynamoDB calls with the same keys and prints the same
// lines as the original; `cat <script>.py` shows the original.
//
// One deliberate difference: the two loaders write with BatchWriteItem (25 items
// a call) instead of one PutItem per item, so loading 4,000 items takes seconds in
// the tab. The items written are the same; where the CSV repeats a key, the later
// row wins, as it does with the original's sequential put_item calls.
import { textDecoder, type FileSystem } from "../cli/coerce.ts";
import { parseCsv } from "../cli/csv.ts";
import { clientFor, type CliContext, type Program, type RunResult } from "../cli/run.ts";
import { SERVICE_BY_CLI } from "../cli/services.ts";

type AttributeValue = { S: string } | { N: string };
type Item = Record<string, AttributeValue>;
type RawItem = Record<string, Record<string, unknown>>;
type CommandClass = new (input: Record<string, unknown>) => object;

const S = (value: string): AttributeValue => ({ S: value });
const N = (value: number): AttributeValue => ({ N: String(value) });

/** Plain values out of a DynamoDB item, as boto3's resource API returns them. */
function plainItem(item: RawItem): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(item)) {
    const value = v.S ?? v.N;
    out[k] = typeof value === "string" ? value : JSON.stringify(v);
  }
  return out;
}

function readText(files: FileSystem, path: string): string | null {
  const bytes = files.get(path.replace(/^\.\//, ""));
  return bytes ? textDecoder.decode(bytes) : null;
}

async function dynamodb(ctx: CliContext) {
  const spec = SERVICE_BY_CLI.get("dynamodb");
  if (!spec) throw new Error("dynamodb is not configured");
  const { client, module } = await clientFor(ctx, spec);
  return (name: string, input: Record<string, unknown>) => {
    const Command = module[`${name}Command`] as CommandClass;
    return client.send(new Command(input)) as Promise<Record<string, unknown>>;
  };
}

/** Python's traceback for an AWS error, shortened to the line people read. */
function botoError(e: unknown, operation: string): RunResult {
  const name = e instanceof Error ? e.name : "Error";
  const message = e instanceof Error ? e.message : String(e);
  return {
    output: `botocore.exceptions.ClientError: An error occurred (${name}) when calling the ${operation} operation: ${message}`,
    status: 1,
  };
}

const usage = (text: string): RunResult => ({ output: `usage: ${text}`, status: 2 });
const seconds = (since: number) => String((performance.now() - since) / 1000);

/** Write items in batches of 25, keeping the last item for each key, and retry UnprocessedItems. */
async function writeAll(
  send: (name: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>,
  table: string,
  items: Item[],
  keyOf: (item: Item) => string,
): Promise<void> {
  const byKey = new Map<string, Item>();
  for (const item of items) byKey.set(keyOf(item), item);
  const all = [...byKey.values()];
  for (let i = 0; i < all.length; i += 25) {
    let requests: unknown[] = all.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } }));
    for (let attempt = 0; requests.length > 0 && attempt < 10; attempt++) {
      const out = await send("BatchWriteItem", { RequestItems: { [table]: requests } });
      const left = (out.UnprocessedItems as Record<string, unknown[]> | undefined)?.[table] ?? [];
      requests = left;
    }
  }
}

const loadEmployees: Program = async (ctx, args) => {
  const [tableName, fileName] = args;
  if (!tableName || !fileName) return usage("python load_employees.py <table> <csv file>");
  const text = readText(ctx.files, fileName);
  if (text === null) return { output: `FileNotFoundError: [Errno 2] No such file or directory: '${fileName}'`, status: 1 };
  const begin = performance.now();
  const send = await dynamodb(ctx);
  const lines: string[] = [];
  const rows = parseCsv(text).filter((r) => r.length > 1);
  let time1 = performance.now();
  const items: Item[] = [];
  let count = 0;
  for (const row of rows) {
    count += 1;
    const employee: Item = {
      PK: S(`e#${row[0]}`),
      SK: S("root"),
      GSI_1_PK: S("root"),
      GSI_1_SK: S(row[1]),
      GSI_3_PK: S(`state#${row[5]}`),
      GSI_3_SK: S(`${row[4]}#${row[3]}`),
      employeeid: N(Number.parseInt(row[0], 10)),
      name: S(row[1]),
      title: S(row[2]),
      dept: S(row[3]),
      city: S(row[4]),
      state: S(row[5]),
      city_dept: S(`${row[4]}#${row[3]}`),
      dob: S(row[6]),
      hire_date: S(row[7]),
      previous_title: S(row[8]),
      previous_title_end: S(row[9]),
      lock: S("0"),
    };
    if (row.length === 11) {
      employee.is_manager = S(row[10]);
      employee.GSI_2_PK = S(row[10]);
      employee.GSI_2_SK = S("root");
    }
    const shared = { employeeid: employee.employeeid, name: employee.name, hire_date: employee.hire_date, PK: employee.PK };
    const currentTitle = `current_title#${row[2]}`;
    const previousTitle = `previous_title#${row[8]}`;
    const location = `state#${row[5]}`;
    items.push(
      employee,
      { ...shared, SK: S(currentTitle), GSI_1_PK: S(currentTitle), GSI_1_SK: employee.name },
      { ...shared, SK: S(previousTitle), GSI_1_PK: S(previousTitle), GSI_1_SK: employee.name },
      { ...shared, city_dept: employee.city_dept, SK: S(location), GSI_1_PK: S(location), GSI_1_SK: employee.name },
    );
    if (count % 100 === 0) {
      try {
        await writeAll(send, tableName, items.splice(0), (i) => `${JSON.stringify(i.PK)}|${JSON.stringify(i.SK)}`);
      } catch (e) {
        return botoError(e, "BatchWriteItem");
      }
      lines.push(`employee count: ${count} in ${seconds(time1)}`);
      time1 = performance.now();
    }
  }
  try {
    await writeAll(send, tableName, items, (i) => `${JSON.stringify(i.PK)}|${JSON.stringify(i.SK)}`);
  } catch (e) {
    return botoError(e, "BatchWriteItem");
  }
  lines.push(`RowCount: ${count}, Total seconds: ${seconds(begin)}`);
  return { output: lines.join("\n"), status: 0 };
};

const queryEmployees: Program = async (ctx, args) => {
  const [tableName, attribute, value] = args;
  if (!tableName || !attribute || value === undefined) return usage("python query_employees.py <table> <attribute> <value>");
  const begin = performance.now();
  const send = await dynamodb(ctx);
  const input =
    attribute === "name"
      ? {
          KeyConditionExpression: "GSI_1_PK = :pk AND GSI_1_SK = :sk",
          ExpressionAttributeValues: { ":pk": S("root"), ":sk": S(value) },
        }
      : { KeyConditionExpression: "GSI_1_PK = :pk", ExpressionAttributeValues: { ":pk": S(`${attribute}#${value}`) } };
  let out: Record<string, unknown>;
  try {
    out = await send("Query", { TableName: tableName, IndexName: "GSI_1", ...input });
  } catch (e) {
    return botoError(e, "Query");
  }
  const items = ((out.Items as RawItem[] | undefined) ?? []).map(plainItem);
  return {
    output: [
      `List of employees with ${value} in the attribute ${attribute}:`,
      ...items.map((i) => `\tEmployee name: ${i.name} - hire date: ${i.hire_date}`),
      `Total of employees: ${String(out.Count)}. Execution time: ${seconds(begin)} seconds`,
    ].join("\n"),
    status: 0,
  };
};

async function scanCounting(ctx: CliContext, input: Record<string, unknown>): Promise<{ scanned: number; matched: number }> {
  const send = await dynamodb(ctx);
  let scanned = 0;
  let matched = 0;
  let start: unknown;
  do {
    const out = await send("Scan", start === undefined ? input : { ...input, ExclusiveStartKey: start });
    scanned += Number(out.ScannedCount ?? 0);
    matched += Number(out.Count ?? 0);
    start = out.LastEvaluatedKey;
  } while (start !== undefined);
  return { scanned, matched };
}

const scanForManagers: Program = async (ctx, args) => {
  const [tableName, pageSize] = args;
  if (!tableName || !pageSize) return usage("python scan_for_managers.py <table> <page size>");
  const begin = performance.now();
  try {
    const { scanned, matched } = await scanCounting(ctx, {
      TableName: tableName,
      FilterExpression: "is_manager = :f",
      ExpressionAttributeValues: { ":f": S("1") },
      Limit: Number.parseInt(pageSize, 10),
    });
    return {
      output: `Managers count: ${matched}. # of records scanned: ${scanned}. Execution time: ${seconds(begin)} seconds`,
      status: 0,
    };
  } catch (e) {
    return botoError(e, "Scan");
  }
};

const scanForManagersGsi: Program = async (ctx, args) => {
  const [tableName, pageSize] = args;
  if (!tableName || !pageSize) return usage("python scan_for_managers_gsi.py <table> <page size>");
  const begin = performance.now();
  try {
    const { scanned, matched } = await scanCounting(ctx, {
      TableName: tableName,
      IndexName: "GSI_2",
      Limit: Number.parseInt(pageSize, 10),
    });
    return {
      output: `Number of managers: ${matched}. # of records scanned: ${scanned}. Execution time: ${seconds(begin)} seconds`,
      status: 0,
    };
  } catch (e) {
    return botoError(e, "Scan");
  }
};

const queryCityDept: Program = async (ctx, args) => {
  const positional: string[] = [];
  let cityDept = "-";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--citydept") {
      cityDept = args[i + 1] ?? "-";
      i += 1;
    } else positional.push(args[i]);
  }
  const [tableName, state] = positional;
  if (!tableName || !state) return usage("python query_city_dept.py <table> <state> [--citydept CITY[#DEPT]]");
  const begin = performance.now();
  const send = await dynamodb(ctx);
  const input =
    cityDept === "-"
      ? { KeyConditionExpression: "GSI_3_PK = :pk", ExpressionAttributeValues: { ":pk": S(`state#${state}`) } }
      : {
          KeyConditionExpression: "GSI_3_PK = :pk AND begins_with(GSI_3_SK, :sk)",
          ExpressionAttributeValues: { ":pk": S(`state#${state}`), ":sk": S(cityDept) },
        };
  let out: Record<string, unknown>;
  try {
    out = await send("Query", { TableName: tableName, IndexName: "GSI_3", ...input });
  } catch (e) {
    return botoError(e, "Query");
  }
  const items = ((out.Items as RawItem[] | undefined) ?? []).map(plainItem);
  return {
    output: [
      `List of employees . State: ${state}`,
      ...items.map((i) => {
        const [city, dept] = (i.city_dept ?? "").split("#");
        return `\tName: ${i.name}. City: ${city}. Dept: ${dept}`;
      }),
      `Total of employees: ${String(out.Count)}. Execution time: ${seconds(begin)} seconds`,
    ].join("\n"),
    status: 0,
  };
};

const loadInvoice: Program = async (ctx, args) => {
  const [tableName, fileName] = args;
  if (!tableName || !fileName) return usage("python load_invoice.py <table> <csv file>");
  const text = readText(ctx.files, fileName);
  if (text === null) return { output: `FileNotFoundError: [Errno 2] No such file or directory: '${fileName}'`, status: 1 };
  const begin = performance.now();
  const send = await dynamodb(ctx);
  const lines: string[] = [];
  const rows = parseCsv(text).filter((r) => r.length > 1);
  const items: Item[] = [];
  let count = 0;
  let time1 = performance.now();
  const keyOf = (i: Item) => `${JSON.stringify(i.PK)}|${JSON.stringify(i.SK)}`;
  for (const row of rows) {
    count += 1;
    items.push(
      { PK: S(row[0]), SK: S("root"), InvoiceDate: S(row[1]), InvoiceBalance: S(row[2]), InvoiceStatus: S(row[3]), InvoiceDueDate: S(row[4]) },
      { PK: S(row[0]), SK: S(row[9]) },
      { PK: S(row[0]), SK: S(row[5]), BillAmount: S(row[7]), BillBalance: S(row[8]) },
      { PK: S(row[9]), SK: S(row[0]), CustomerName: S(row[10]), State: S(row[11]) },
      { PK: S(row[5]), SK: S(row[0]), BillDueDate: S(row[6]), BillAmount: S(row[7]) },
    );
    if (count % 100 === 0) {
      lines.push(`Entry count: ${count} in ${seconds(time1)}`);
      time1 = performance.now();
    }
  }
  try {
    await writeAll(send, tableName, items, keyOf);
  } catch (e) {
    return botoError(e, "BatchWriteItem");
  }
  lines.push(`RowCount: ${count}, Total seconds: ${seconds(begin)}`);
  return { output: lines.join("\n"), status: 0 };
};

const RULE = " ==============================================================================================================================";

const queryInvoiceAndBilling: Program = async (ctx, args) => {
  const [tableName, value] = args;
  if (!tableName || value === undefined) return usage("python query_invoiceandbilling.py <table> <id>");
  if (value.startsWith("B#") || value.startsWith("C#")) {
    return {
      output: `\n${RULE} \n\n\n No records found for ${value}. Please use the query_index_invoiceandbilling.py script for querying Customer and Billing details.\n\n${RULE} \n`,
      status: 0,
    };
  }
  const begin = performance.now();
  const send = await dynamodb(ctx);
  let items: Record<string, string>[] = [];
  if (value.startsWith("I#")) {
    try {
      const out = await send("Query", { TableName: tableName, KeyConditionExpression: "PK = :v", ExpressionAttributeValues: { ":v": S(value) } });
      items = ((out.Items as RawItem[] | undefined) ?? []).map(plainItem);
    } catch (e) {
      return botoError(e, "Query");
    }
  }
  const lines = [`\n${RULE} \n`];
  if (items.length === 0) lines.push(`\n!!!! No Records found for ${value}. !!!!`);
  for (const i of items) {
    const size = Object.keys(i).length;
    if (size === 4) lines.push(`\n Invoice ID:${i.PK}, BillID:${i.SK}, BillAmount:${i.BillAmount}, BillBalance:${i.BillBalance}`);
    if (size === 6)
      lines.push(`\n Invoice ID:${i.PK}, InvoiceStatus:${i.InvoiceStatus}, InvoiceBalance:${i.InvoiceBalance}, InvoiceDate:${i.InvoiceDate}, InvoiceDueDate:${i.InvoiceDueDate}`);
    if (size === 2) lines.push(`\n Invoice ID:${i.PK}, Customer ID:${i.SK}`);
  }
  lines.push(`\n${RULE} \n`, `\n Results Retuned in : ${seconds(begin)}\n`);
  return { output: lines.join("\n"), status: 0 };
};

const RULE2 = " ===============================================================================================================";

const queryIndexInvoiceAndBilling: Program = async (ctx, args) => {
  const [tableName, value] = args;
  if (!tableName || value === undefined) return usage("python query_index_invoiceandbilling.py <table> <id>");
  if (value.startsWith("I#")) {
    return {
      output: `\n${RULE2} \n\n!! No records found for ${value}. Pleaes use the query_invoiceandbilling.py for Invoice details.\n\n${RULE2} \n`,
      status: 0,
    };
  }
  const begin = performance.now();
  const send = await dynamodb(ctx);
  let items: Record<string, string>[] = [];
  if (value.startsWith("C#") || value.startsWith("B#")) {
    try {
      const out = await send("Query", {
        TableName: tableName,
        IndexName: "GSI_1",
        KeyConditionExpression: "SK = :v",
        ExpressionAttributeValues: { ":v": S(value) },
      });
      items = ((out.Items as RawItem[] | undefined) ?? []).map(plainItem);
    } catch (e) {
      return botoError(e, "Query");
    }
  }
  const lines = [`\n${RULE2} \n`];
  if (items.length === 0) lines.push(`\n!!!! No Records found for ${value} !!!!`);
  if (value.startsWith("C#")) {
    for (const i of items) {
      const size = Object.keys(i).length;
      if (size === 2) lines.push(`\n Invoice ID: ${i.PK}, Customer ID: ${i.SK}\n`);
      if (size === 4) lines.push(`\n Customer ID: ${i.PK}, Customer Name: ${i.CustomerName}, Location: ${i.State}`);
    }
  }
  if (value.startsWith("B#")) {
    for (const i of items) {
      if (i.PK.startsWith("I#")) lines.push(`\n Invoice ID: ${i.PK}, Bill ID: ${i.SK}, BillAmount: ${i.BillAmount}, BillBalance: ${i.BillBalance}\n`);
      if (i.PK.startsWith("B#")) lines.push(`\n Bill ID: ${i.SK}, BillDueDate: ${i.BillDueDate}\n`);
    }
  }
  lines.push(`\n${RULE2} \n`, `\n Results Retuned in : ${seconds(begin)}\n`);
  return { output: lines.join("\n"), status: 0 };
};

export const DESIGN_PATTERN_SCRIPTS: Record<string, Program> = {
  "load_employees.py": loadEmployees,
  "query_employees.py": queryEmployees,
  "scan_for_managers.py": scanForManagers,
  "scan_for_managers_gsi.py": scanForManagersGsi,
  "query_city_dept.py": queryCityDept,
  "load_invoice.py": loadInvoice,
  "query_invoiceandbilling.py": queryInvoiceAndBilling,
  "query_index_invoiceandbilling.py": queryIndexInvoiceAndBilling,
};
