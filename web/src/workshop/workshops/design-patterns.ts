// Workshop 2: exercises 4-7 of "Advanced Design Patterns for Amazon DynamoDB"
// (LADV) from Hands-on Labs for Amazon DynamoDB. The lab drives DynamoDB with
// Python scripts; the terminal runs JavaScript ports of them (../design-patterns/scripts.ts).
import raw from "../design-patterns/content.json" with { type: "json" };
import { DESIGN_PATTERN_SCRIPTS } from "../design-patterns/scripts.ts";
import type { Check, CheckInput, LabCommand } from "../lab.ts";
import { checkMap, type Imported, type Page, type Workshop } from "../model.ts";

const imported = raw as Imported;

const failed = (r: CheckInput) => `the command failed: ${r.output.slice(0, 200)}`;
const ok: Check = (r) => (r.status === 0 ? null : failed(r));

/** The script printed this line (its numbers are what the lab text shows). */
function prints(text: string): Check {
  return (r) => (r.status !== 0 ? failed(r) : r.output.includes(text) ? null : `expected "${text}" in the output`);
}

function printsAll(...lines: string[]): Check {
  return (r) => {
    if (r.status !== 0) return failed(r);
    const missing = lines.filter((l) => !r.output.includes(l));
    return missing.length ? `missing from the output: ${missing.join(" | ")}` : null;
  };
}

const indexStatus: Check = (r) =>
  r.status === 0 && Array.isArray(r.json) && r.json.every((s) => s === "CREATING" || s === "ACTIVE" || s === "UPDATING")
    ? null
    : `unexpected index status: ${r.output}`;
const allActive = (r: CheckInput) => Array.isArray(r.json) && r.json.length > 0 && r.json.every((s) => s === "ACTIVE");

const tableCreated: Check = (r) =>
  r.status === 0 && typeof r.json === "object" && r.json !== null && "TableDescription" in r.json ? null : failed(r);

const CHECKS: LabCommand[] = [
  // Exercise 4
  {
    cmd: `aws dynamodb create-table --table-name employees \\
--attribute-definitions AttributeName=PK,AttributeType=S AttributeName=SK,AttributeType=S \\
AttributeName=GSI_1_PK,AttributeType=S AttributeName=GSI_1_SK,AttributeType=S \\
--key-schema AttributeName=PK,KeyType=HASH AttributeName=SK,KeyType=RANGE \\
--provisioned-throughput ReadCapacityUnits=100,WriteCapacityUnits=100 \\
--tags Key=workshop-design-patterns,Value=targeted-for-cleanup \\
--global-secondary-indexes "IndexName=GSI_1,\\
KeySchema=[{AttributeName=GSI_1_PK,KeyType=HASH},{AttributeName=GSI_1_SK,KeyType=RANGE}],\\
Projection={ProjectionType=ALL},\\
ProvisionedThroughput={ReadCapacityUnits=100,WriteCapacityUnits=100}"`,
    check: tableCreated,
  },
  { cmd: "python load_employees.py employees ./data/employees.csv", look: "RowCount: 1000.", check: prints("RowCount: 1000,") },
  { cmd: "python query_employees.py employees state 'WA'", look: "46 employees in Washington.", check: prints("Total of employees: 46.") },
  { cmd: "python query_employees.py employees state 'TX'", check: prints("Total of employees: 197.") },
  {
    cmd: "python query_employees.py employees current_title 'Software Engineer'",
    check: printsAll("List of employees with Software Engineer in the attribute current_title:", "Total of employees: 18."),
  },
  { cmd: "python query_employees.py employees current_title 'IT Support Manager'", check: prints("Total of employees: 21.") },
  {
    cmd: "python query_employees.py employees name 'Dale Marlin'",
    check: printsAll("Employee name: Dale Marlin - hire date: 2014-10-19", "Total of employees: 1."),
  },
  // Exercise 5
  {
    cmd: `aws dynamodb update-table --table-name employees \\
--attribute-definitions AttributeName=GSI_2_PK,AttributeType=S AttributeName=GSI_2_SK,AttributeType=S \\
--global-secondary-index-updates file://gsi_manager.json`,
    check: ok,
  },
  {
    cmd: 'aws dynamodb describe-table --table-name employees --query "Table.GlobalSecondaryIndexes[].IndexStatus"',
    look: "Repeats until every index is ACTIVE.",
    check: indexStatus,
    until: allActive,
  },
  {
    cmd: "python scan_for_managers.py employees 100",
    look: "84 managers, 4000 items scanned.",
    check: prints("Managers count: 84. # of records scanned: 4000."),
  },
  {
    cmd: "python scan_for_managers_gsi.py employees 100",
    look: "84 managers, only 84 items scanned.",
    check: prints("Number of managers: 84. # of records scanned: 84."),
  },
  // Exercise 6
  {
    cmd: `aws dynamodb update-table --table-name employees \\
--attribute-definitions AttributeName=GSI_3_PK,AttributeType=S AttributeName=GSI_3_SK,AttributeType=S \\
--global-secondary-index-updates file://gsi_city_dept.json`,
    check: ok,
  },
  { cmd: "python query_city_dept.py employees TX", check: prints("Total of employees: 197.") },
  { cmd: "python query_city_dept.py employees TX --citydept Dallas", check: prints("Total of employees: 47.") },
  {
    cmd: "python query_city_dept.py employees TX --citydept 'Dallas#Op'",
    check: printsAll("City: Dallas. Dept: Operation", "Total of employees: 9."),
  },
  // Exercise 7
  {
    cmd: `aws dynamodb create-table --table-name InvoiceAndBills \\
--attribute-definitions AttributeName=PK,AttributeType=S AttributeName=SK,AttributeType=S \\
--key-schema AttributeName=PK,KeyType=HASH AttributeName=SK,KeyType=RANGE \\
--provisioned-throughput ReadCapacityUnits=100,WriteCapacityUnits=100 \\
--tags Key=workshop-design-patterns,Value=targeted-for-cleanup \\
--global-secondary-indexes "IndexName=GSI_1,\\
KeySchema=[{AttributeName=SK,KeyType=HASH}],\\
Projection={ProjectionType=ALL},\\
ProvisionedThroughput={ReadCapacityUnits=100,WriteCapacityUnits=100}"`,
    check: tableCreated,
  },
  { cmd: "python load_invoice.py InvoiceAndBills ./data/invoice-data.csv", check: prints("RowCount: 1000,") },
  {
    cmd: "python query_invoiceandbilling.py InvoiceAndBills 'I#1420'",
    check: printsAll(
      "Invoice ID:I#1420, BillID:B#2485, BillAmount:$135,986.00 , BillBalance:$28,322,352.00",
      "Invoice ID:I#1420, BillID:B#2823, BillAmount:$592,769.00 , BillBalance:$8,382,270.00",
      "Invoice ID:I#1420, Customer ID:C#1420",
      "Invoice ID:I#1420, InvoiceStatus:Cancelled, InvoiceBalance:$28,458,338.00 , InvoiceDate:10/31/17, InvoiceDueDate:11/20/17",
    ),
  },
  {
    cmd: "python query_index_invoiceandbilling.py InvoiceAndBills 'C#1249'",
    check: printsAll("Invoice ID: I#661, Customer ID: C#1249", "Invoice ID: I#1249, Customer ID: C#1249"),
  },
  {
    cmd: "python query_index_invoiceandbilling.py InvoiceAndBills 'B#3392'",
    check: printsAll(
      "Invoice ID: I#506, Bill ID: B#3392, BillAmount: $383,572.00 , BillBalance: $5,345,699.00",
      "Invoice ID: I#1721, Bill ID: B#3392",
      "Invoice ID: I#390, Bill ID: B#3392",
    ),
  },
];

const GETTING_STARTED: Page = {
  id: "getting-started",
  title: "Getting started",
  source: "",
  ours: true,
  blocks: [
    {
      kind: "md",
      text: `This workshop is exercises 4 to 7 of **Advanced Design Patterns for Amazon DynamoDB** (LADV), part of [Hands-on Labs for Amazon DynamoDB](https://amazon-dynamodb-labs.com/design-patterns/index.html), run in your browser. It is a 300-level lab: you model one table so that it serves several access patterns, using a dataset of 1,000 employees and 1,000 invoices.

## What you'll learn

- **Global secondary index key overloading:** one index that answers queries by state, current title, previous title and name, because each item type stores a different value in the same index key.
- **Sparse indexes:** an index that only holds the items carrying an uncommon attribute, so finding the 84 managers reads 84 items instead of 4,000.
- **Composite sort keys:** a sort key like \`Dallas#Operation\` that lets one query narrow by city, or by city and department, with \`begins_with\`.
- **Adjacency lists:** invoices, bills and customers in one table, with an index that reverses the relationship so you can look up from either side.

## How this workshop runs

- The terminal on the right runs AWS CLI commands against AWS Emulator, inside this tab. You don't need an AWS account.
- The lab drives DynamoDB with Python scripts. Here, \`python <script>.py\` runs a JavaScript port of the same script: the same DynamoDB calls, keys and printed lines. \`cat <script>.py\` shows the lab's original code, and \`ls\` shows the lab's files.
- Each command has a **Run** button that runs it and checks the result against what the lab says. A ✓ means it matched.
- You can type your own commands, for example \`aws dynamodb scan --table-name employees --index-name GSI_2 --max-items 3\`.

## What is left out

- Exercises 1 to 3 measure throttling, CloudWatch metrics and parallel-scan speed against provisioned capacity, which an emulator in a browser tab doesn't reproduce.
- Exercise 8 replicates a table with DynamoDB Streams and AWS Lambda. AWS Emulator doesn't implement Lambda, so it is left out.
- Exercise 7, Step 2 is a tour of the table in the DynamoDB console. There's no console here, so it is left out.

Start with the next page, **Exercise 4**.`,
    },
  ],
};

export const DESIGN_PATTERNS: Workshop = {
  id: "design-patterns",
  title: "Advanced Design Patterns for DynamoDB",
  level: "300 level · about 60 minutes",
  summary:
    "Model one table for many access patterns: overloaded and sparse global secondary indexes, composite sort keys and adjacency lists, on 1,000 employees and 1,000 invoices.",
  learn: [
    "Global secondary index key overloading",
    "Sparse indexes for uncommon attributes",
    "Composite sort keys with begins_with",
    "Adjacency lists for many-to-many data",
  ],
  services: ["Amazon DynamoDB"],
  credit: {
    kind: "lab",
    name: "Hands-on Labs for Amazon DynamoDB: Advanced Design Patterns",
    url: "https://amazon-dynamodb-labs.com/design-patterns/index.html",
    sourcePath: "content/design-patterns",
    imported,
  },
  pages: [GETTING_STARTED, ...imported.pages],
  notes: {
    "ex4-step2":
      "python load_employees.py runs a JavaScript port of the lab's script. It writes the same 4,000 items, in batches of 25, so it finishes in a few seconds. The lab's next part, a look at the table in the DynamoDB console, is left out because there is no console here.",
    "ex4-step3":
      "The query_employees.py port makes the same Query call on GSI_1 as the code shown here. Run cat query_employees.py to see the lab's original.",
    "ex5-step1":
      "watch is not available in this terminal. The Run button on the describe-table command repeats it until every index is ACTIVE.",
    "ex6-step1":
      "watch is not available in this terminal. The Run button on the describe-table command repeats it until every index is ACTIVE.",
    "ex7-step1":
      "The lab's Step 2 is a tour of this table in the DynamoDB console, which the tab doesn't have. To see the same items, run aws dynamodb scan --table-name InvoiceAndBills --index-name GSI_1 --max-items 10.",
  },
  checks: checkMap(CHECKS),
  files: [
    ["data/employees.csv", "design-patterns/files/data/employees.csv"],
    ["data/invoice-data.csv", "design-patterns/files/data/invoice-data.csv"],
    ["gsi_manager.json", "design-patterns/files/gsi_manager.json"],
    ["gsi_city_dept.json", "design-patterns/files/gsi_city_dept.json"],
    ["lab_config.py", "design-patterns/files/lab_config.py"],
    ...[
      "load_employees.py",
      "query_employees.py",
      "scan_for_managers.py",
      "scan_for_managers_gsi.py",
      "query_city_dept.py",
      "load_invoice.py",
      "query_invoiceandbilling.py",
      "query_index_invoiceandbilling.py",
    ].map((name): [string, string] => [name, `design-patterns/files/${name}`]),
  ],
  programs: DESIGN_PATTERN_SCRIPTS,
};
