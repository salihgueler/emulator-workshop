// The expected result of each command in "Explore DynamoDB with the CLI" from
// Hands-on Labs for Amazon DynamoDB, keyed by the command text. The page shows
// the lab's own text (content.json); these checks decide whether each command
// did what that text says. The step titles and text below are only used by the
// end-to-end test's second pass, which adds state checks between steps.
// Source: https://github.com/aws-samples/amazon-dynamodb-labs (Apache-2.0),
// content/hands-on-labs/setup and content/hands-on-labs/explore-cli.

/** What a check sees: the terminal result, with the output parsed when it is JSON. */
export interface CheckInput {
  status: number;
  output: string;
  json: unknown;
}

/** `null` means the step's command did what the lab says; a string says what differed. */
export type Check = (r: CheckInput) => string | null;

export interface LabCommand {
  cmd: string;
  /** Shown under the command: what to look for in the output. */
  look?: string;
  check: Check;
  /** For a status that changes over time: the runner repeats the command until this is true. */
  until?: (r: CheckInput) => boolean;
  /**
   * What the Run button types instead, for a step the lab asks the reader to edit
   * first (e.g. paste a version ID from an earlier output). The page still shows
   * the lab's command; `look` should say what the button fills in.
   */
  run?: string;
}

export interface LabStep {
  id: string;
  title: string;
  text: string[];
  commands: LabCommand[];
}

export const LAB_SOURCE_URL = "https://github.com/aws-samples/amazon-dynamodb-labs";
export const LAB_SITE_URL = "https://amazon-dynamodb-labs.com/hands-on-labs/explore-cli.html";

// ---- small helpers for checks -------------------------------------------------

type Json = Record<string, unknown>;

function obj(v: unknown): Json {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
}

function items(r: CheckInput): Json[] {
  const list = obj(r.json).Items;
  return Array.isArray(list) ? (list as Json[]) : [];
}

function attr(item: Json, name: string, type: "S" | "N"): string | undefined {
  const v = obj(item[name])[type];
  return typeof v === "string" ? v : undefined;
}

const ok: Check = (r) => (r.status === 0 ? null : `the command failed: ${r.output.slice(0, 200)}`);

function counts(count: number, scanned?: number): Check {
  return (r) => {
    if (r.status !== 0) return `the command failed: ${r.output.slice(0, 200)}`;
    const j = obj(r.json);
    if (j.Count !== count) return `Count is ${String(j.Count)}, the lab says ${count}`;
    if (scanned !== undefined && j.ScannedCount !== scanned) {
      return `ScannedCount is ${String(j.ScannedCount)}, the lab says ${scanned}`;
    }
    return null;
  };
}

function capacity(units: number): Check {
  return (r) => {
    if (r.status !== 0) return `the command failed: ${r.output.slice(0, 200)}`;
    const cc = obj(obj(r.json).ConsumedCapacity);
    if (cc.CapacityUnits !== units) {
      return `ConsumedCapacity.CapacityUnits is ${String(cc.CapacityUnits)}, the lab says ${units}`;
    }
    return null;
  };
}

function fails(code: string, text?: string): Check {
  return (r) => {
    if (r.status === 0) return `the lab expects ${code}, but the command succeeded`;
    if (!r.output.includes(`(${code})`)) return `expected ${code}, got: ${r.output.slice(0, 200)}`;
    if (text && !r.output.includes(text)) return `expected the message to mention "${text}", got: ${r.output}`;
    return null;
  };
}

function all(...checks: Check[]): Check {
  return (r) => {
    for (const c of checks) {
      const failed = c(r);
      if (failed) return failed;
    }
    return null;
  };
}

function colors(expected: string[]): Check {
  return (r) => {
    const list = obj(obj(obj(r.json).Item).Color).L;
    const got = Array.isArray(list) ? list.map((c) => obj(c).S) : [];
    return got.join(",") === expected.join(",") ? null : `Color is [${got.join(", ")}], expected [${expected.join(", ")}]`;
  };
}

function messages(n: string): Check {
  return (r) => {
    const got = attr(obj(obj(r.json).Item), "Messages", "N");
    return got === n ? null : `Messages is ${String(got)}, expected ${n}`;
  };
}

const tableStatus: Check = (r) =>
  r.status === 0 && (r.json === "CREATING" || r.json === "ACTIVE")
    ? null
    : `expected "CREATING" or "ACTIVE", got: ${r.output}`;

const noUnprocessed: Check = (r) => {
  if (r.status !== 0) return `the command failed: ${r.output.slice(0, 200)}`;
  const left = obj(obj(r.json).UnprocessedItems);
  return Object.keys(left).length === 0 ? null : `UnprocessedItems is not empty: ${JSON.stringify(left)}`;
};

// ---- the lab --------------------------------------------------------------------

const THREAD_1 = "Amazon DynamoDB#DynamoDB Thread 1";

export const LAB: LabStep[] = [
  {
    id: "create-tables",
    title: "1. Create the tables",
    text: [
      "The lab uses four tables from a forum app. ProductCatalog and Forum have a partition key only. Thread and Reply also have a sort key, so each of their partition keys can hold a group of items (an item collection).",
      "create-table returns at once with the table in CREATING. The wait command returns when the table is ACTIVE.",
    ],
    commands: [
      {
        cmd: `aws dynamodb create-table \\
    --table-name ProductCatalog \\
    --attribute-definitions \\
        AttributeName=Id,AttributeType=N \\
    --key-schema \\
        AttributeName=Id,KeyType=HASH \\
    --billing-mode PAY_PER_REQUEST \\
    --query "TableDescription.TableStatus"`,
        look: 'Prints "CREATING".',
        check: tableStatus,
      },
      {
        cmd: `aws dynamodb create-table \\
    --table-name Forum \\
    --attribute-definitions \\
        AttributeName=Name,AttributeType=S \\
    --key-schema \\
        AttributeName=Name,KeyType=HASH \\
    --billing-mode PAY_PER_REQUEST \\
    --query "TableDescription.TableStatus"`,
        check: tableStatus,
      },
      {
        cmd: `aws dynamodb create-table \\
    --table-name Thread \\
    --attribute-definitions \\
        AttributeName=ForumName,AttributeType=S \\
        AttributeName=Subject,AttributeType=S \\
    --key-schema \\
        AttributeName=ForumName,KeyType=HASH \\
        AttributeName=Subject,KeyType=RANGE \\
    --billing-mode PAY_PER_REQUEST \\
    --query "TableDescription.TableStatus"`,
        check: tableStatus,
      },
      {
        cmd: `aws dynamodb create-table \\
    --table-name Reply \\
    --attribute-definitions \\
        AttributeName=Id,AttributeType=S \\
        AttributeName=ReplyDateTime,AttributeType=S \\
    --key-schema \\
        AttributeName=Id,KeyType=HASH \\
        AttributeName=ReplyDateTime,KeyType=RANGE \\
    --billing-mode PAY_PER_REQUEST \\
    --query "TableDescription.TableStatus"`,
        check: tableStatus,
      },
      { cmd: "aws dynamodb wait table-exists --table-name ProductCatalog", look: "Prints nothing when the table is ACTIVE.", check: ok },
      { cmd: "aws dynamodb wait table-exists --table-name Forum", check: ok },
      { cmd: "aws dynamodb wait table-exists --table-name Thread", check: ok },
      { cmd: "aws dynamodb wait table-exists --table-name Reply", check: ok },
    ],
  },
  {
    id: "load-data",
    title: "2. Load the sample data",
    text: [
      "The lab downloads sampledata.zip and unzips it. Here the four JSON files are already in the terminal's folder; run ls to see them.",
      "batch-write-item sends up to 25 writes in one call. An empty UnprocessedItems means every write went through.",
    ],
    commands: [
      { cmd: "ls", check: (r) => (r.output.includes("Reply.json") ? null : "the sample files are missing") },
      { cmd: "aws dynamodb batch-write-item --request-items file://ProductCatalog.json", look: 'Prints "UnprocessedItems": {}.', check: noUnprocessed },
      { cmd: "aws dynamodb batch-write-item --request-items file://Forum.json", check: noUnprocessed },
      { cmd: "aws dynamodb batch-write-item --request-items file://Thread.json", check: noUnprocessed },
      { cmd: "aws dynamodb batch-write-item --request-items file://Reply.json", check: noUnprocessed },
    ],
  },
  {
    id: "read-data",
    title: "3. Read data",
    text: [
      "scan reads the whole table. get-item reads one item by its full primary key.",
      "A strongly consistent read (--consistent-read) costs 1 read unit for an item up to 4 KB. An eventually consistent read costs half of that.",
    ],
    commands: [
      { cmd: "aws dynamodb scan --table-name ProductCatalog", look: "8 products.", check: counts(8, 8) },
      {
        cmd: `aws dynamodb get-item \\
    --table-name ProductCatalog \\
    --key '{"Id":{"N":"101"}}'`,
        check: (r) => (attr(obj(obj(r.json).Item), "Id", "N") === "101" ? null : "item 101 was not returned"),
      },
      {
        cmd: `aws dynamodb get-item \\
    --table-name ProductCatalog \\
    --key '{"Id":{"N":"101"}}' \\
    --consistent-read \\
    --projection-expression "ProductCategory, Price, Title" \\
    --return-consumed-capacity TOTAL`,
        look: "Only the three projected attributes, and CapacityUnits 1.0.",
        check: all(capacity(1), (r) => {
          const keys = Object.keys(obj(obj(r.json).Item)).sort().join(",");
          return keys === "Price,ProductCategory,Title" ? null : `returned attributes are ${keys}`;
        }),
      },
      {
        cmd: `aws dynamodb get-item \\
    --table-name ProductCatalog \\
    --key '{"Id":{"N":"101"}}' \\
    --projection-expression "ProductCategory, Price, Title" \\
    --return-consumed-capacity TOTAL`,
        look: "The same item for CapacityUnits 0.5.",
        check: capacity(0.5),
      },
    ],
  },
  {
    id: "item-collections",
    title: "4. Read item collections with query",
    text: [
      "Reply has a partition key (Id) and a sort key (ReplyDateTime), so all replies to one thread form an item collection. query reads one collection, optionally narrowed by a sort key condition.",
      "A filter expression runs after the read. ScannedCount is what was read and paid for; Count is what came back.",
    ],
    commands: [
      { cmd: "aws dynamodb scan --table-name Reply", look: "4 replies across two threads.", check: counts(4, 4) },
      {
        cmd: `aws dynamodb query \\
    --table-name Reply \\
    --key-condition-expression 'Id = :Id' \\
    --expression-attribute-values '{
        ":Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 1"}
    }' \\
    --return-consumed-capacity TOTAL`,
        check: counts(2, 2),
      },
      {
        cmd: `aws dynamodb query \\
    --table-name Reply \\
    --key-condition-expression 'Id = :Id and ReplyDateTime > :ts' \\
    --expression-attribute-values '{
        ":Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 1"},
        ":ts" : {"S": "2015-09-21"}
    }' \\
    --return-consumed-capacity TOTAL`,
        look: "Only the reply posted after September 21.",
        check: counts(1, 1),
      },
      {
        cmd: `aws dynamodb query \\
    --table-name Reply \\
    --key-condition-expression 'Id = :Id' \\
    --filter-expression 'PostedBy = :user' \\
    --expression-attribute-values '{
        ":Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 1"},
        ":user" : {"S": "User B"}
    }' \\
    --return-consumed-capacity TOTAL`,
        look: '"Count": 1 and "ScannedCount": 2.',
        check: counts(1, 2),
      },
      {
        cmd: `aws dynamodb query \\
    --table-name Reply \\
    --key-condition-expression 'Id = :Id' \\
    --expression-attribute-values '{
        ":Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 1"}
    }' \\
    --max-items 1 \\
    --scan-index-forward  \\
    --return-consumed-capacity TOTAL`,
        look: "Exercise: the first reply in the thread.",
        check: (r) =>
          items(r).length === 1 && attr(items(r)[0], "ReplyDateTime", "S") === "2015-09-15T19:58:22.947Z"
            ? null
            : "expected only the 2015-09-15 reply",
      },
      {
        cmd: `aws dynamodb query \\
    --table-name Reply \\
    --key-condition-expression 'Id = :Id' \\
    --expression-attribute-values '{
        ":Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 1"}
    }' \\
    --max-items 1 \\
    --no-scan-index-forward  \\
    --return-consumed-capacity TOTAL`,
        look: "Exercise: the most recent reply.",
        check: (r) =>
          items(r).length === 1 && attr(items(r)[0], "ReplyDateTime", "S") === "2015-09-22T19:58:22.947Z"
            ? null
            : "expected only the 2015-09-22 reply",
      },
    ],
  },
  {
    id: "scan",
    title: "5. Work with scans",
    text: [
      "scan takes a filter expression too, but it always reads the whole table.",
      "With --max-items the CLI stops early and prints a NextToken. Pass it to --starting-token to continue. The token in the lab text is a real CLI token, and it works here as written.",
      "Exercise: find forums with more than 1 thread and more than 50 views. Views is a reserved word, so the first try fails on purpose.",
    ],
    commands: [
      {
        cmd: `aws dynamodb scan \\
    --table-name Reply \\
    --filter-expression 'PostedBy = :user' \\
    --expression-attribute-values '{
        ":user" : {"S": "User A"}
    }' \\
    --return-consumed-capacity TOTAL`,
        look: '"Count": 3 and "ScannedCount": 4.',
        check: counts(3, 4),
      },
      {
        cmd: `aws dynamodb scan \\
    --table-name Reply \\
    --filter-expression 'PostedBy = :user' \\
    --expression-attribute-values '{
        ":user" : {"S": "User A"}
    }' \\
    --max-items 2 \\
    --return-consumed-capacity TOTAL`,
        look: "2 replies and a NextToken.",
        check: (r) =>
          items(r).length === 2 && typeof obj(r.json).NextToken === "string" ? null : "expected 2 items and a NextToken",
      },
      {
        cmd: `aws dynamodb scan \\
    --table-name Reply \\
    --filter-expression 'PostedBy = :user' \\
    --expression-attribute-values '{
        ":user" : {"S": "User A"}
    }' \\
    --max-items 2 \\
    --starting-token eyJFeGNsdXNpdmVTdGFydEtleSI6IG51bGwsICJib3RvX3RydW5jYXRlX2Ftb3VudCI6IDJ9 \\
    --return-consumed-capacity TOTAL`,
        look: "The third reply by User A, and no NextToken.",
        check: (r) =>
          items(r).length === 1 && obj(r.json).NextToken === undefined ? null : "expected the last item and no NextToken",
      },
      {
        cmd: `aws dynamodb scan \\
    --table-name Forum`,
        check: counts(2, 2),
      },
      {
        cmd: `aws dynamodb scan \\
    --table-name Forum \\
    --filter-expression 'Threads >= :threads AND Views >= :views' \\
    --expression-attribute-values '{
        ":threads" : {"N": "1"},
        ":views" : {"N": "50"}
    }' \\
    --return-consumed-capacity TOTAL`,
        look: "Fails on purpose: Views is a reserved keyword.",
        check: fails("ValidationException", "reserved keyword"),
      },
      {
        cmd: `aws dynamodb scan \\
    --table-name Forum \\
    --filter-expression 'Threads >= :threads AND #Views >= :views' \\
    --expression-attribute-values '{
        ":threads" : {"N": "1"},
        ":views" : {"N": "50"}
    }' \\
    --expression-attribute-names '{"#Views" : "Views"}' \\
    --return-consumed-capacity TOTAL`,
        look: "Only the Amazon DynamoDB forum.",
        check: all(counts(1, 2), (r) =>
          attr(items(r)[0] ?? {}, "Name", "S") === "Amazon DynamoDB" ? null : "expected the Amazon DynamoDB forum",
        ),
      },
    ],
  },
  {
    id: "write-data",
    title: "6. Insert and update data",
    text: [
      "put-item creates an item or replaces it completely. update-item changes some attributes, and a condition expression makes it run only if the item still looks the way you expect.",
      "The update below changes Messages from 4 to 5. Running it a second time fails on purpose, because Messages is no longer 4.",
      "Exercise: add Blue and Yellow to the colors of bike 201, then remove them again. Lists are 0-based, so the new entries are at index 2 and 3.",
    ],
    commands: [
      {
        cmd: `aws dynamodb put-item \\
    --table-name Reply \\
    --item '{
        "Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 2"},
        "ReplyDateTime" : {"S": "2021-04-27T17:47:30Z"},
        "Message" : {"S": "DynamoDB Thread 2 Reply 3 text"},
        "PostedBy" : {"S": "User C"}
    }' \\
    --return-consumed-capacity TOTAL`,
        look: "CapacityUnits 1.0: one write unit.",
        check: capacity(1),
      },
      {
        cmd: `aws dynamodb update-item \\
    --table-name Forum \\
    --key '{
        "Name" : {"S": "Amazon DynamoDB"}
    }' \\
    --update-expression "SET Messages = :newMessages" \\
    --condition-expression "Messages = :oldMessages" \\
    --expression-attribute-values '{
        ":oldMessages" : {"N": "4"},
        ":newMessages" : {"N": "5"}
    }' \\
    --return-consumed-capacity TOTAL`,
        check: ok,
      },
      {
        cmd: `aws dynamodb update-item \\
    --table-name Forum \\
    --key '{
        "Name" : {"S": "Amazon DynamoDB"}
    }' \\
    --update-expression "SET Messages = :newMessages" \\
    --condition-expression "Messages = :oldMessages" \\
    --expression-attribute-values '{
        ":oldMessages" : {"N": "4"},
        ":newMessages" : {"N": "5"}
    }' \\
    --return-consumed-capacity TOTAL`,
        look: "The same command again: fails with ConditionalCheckFailedException.",
        check: fails("ConditionalCheckFailedException"),
      },
      {
        cmd: `aws dynamodb get-item \\
    --table-name ProductCatalog \\
    --key '{"Id":{"N":"201"}}'`,
        look: "Color is [Red, Black].",
        check: colors(["Red", "Black"]),
      },
      {
        cmd: `aws dynamodb update-item \\
    --table-name ProductCatalog \\
    --key '{
        "Id" : {"N": "201"}
    }' \\
    --update-expression "SET #Color = list_append(#Color, :values)" \\
    --expression-attribute-names '{"#Color": "Color"}' \\
    --expression-attribute-values '{
        ":values" : {"L": [{"S" : "Blue"}, {"S" : "Yellow"}]}
    }' \\
    --return-consumed-capacity TOTAL`,
        check: ok,
      },
      {
        cmd: `aws dynamodb get-item \\
    --table-name ProductCatalog \\
    --key '{"Id":{"N":"201"}}'`,
        look: "Color is now [Red, Black, Blue, Yellow].",
        check: colors(["Red", "Black", "Blue", "Yellow"]),
      },
      {
        cmd: `aws dynamodb update-item \\
    --table-name ProductCatalog \\
    --key '{
        "Id" : {"N": "201"}
    }' \\
    --update-expression "REMOVE #Color[2], #Color[3]" \\
    --expression-attribute-names '{"#Color": "Color"}' \\
    --return-consumed-capacity TOTAL`,
        check: ok,
      },
      {
        cmd: `aws dynamodb get-item \\
    --table-name ProductCatalog \\
    --key '{"Id":{"N":"201"}}'`,
        look: "Back to [Red, Black].",
        check: colors(["Red", "Black"]),
      },
    ],
  },
  {
    id: "delete-data",
    title: "7. Delete data",
    text: [
      "delete-item removes one item by its full primary key. The last command puts the forum's message count back to 4.",
    ],
    commands: [
      {
        cmd: `aws dynamodb get-item \\
    --table-name Reply \\
    --key '{
        "Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 2"},
        "ReplyDateTime" : {"S": "2021-04-27T17:47:30Z"}
    }'`,
        look: "The reply you added in step 6.",
        check: (r) => (attr(obj(obj(r.json).Item), "PostedBy", "S") === "User C" ? null : "the User C reply is missing"),
      },
      {
        cmd: `aws dynamodb delete-item \\
    --table-name Reply \\
    --key '{
        "Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 2"},
        "ReplyDateTime" : {"S": "2021-04-27T17:47:30Z"}
    }'`,
        check: ok,
      },
      {
        cmd: `aws dynamodb update-item \\
    --table-name Forum \\
    --key '{
        "Name" : {"S": "Amazon DynamoDB"}
    }' \\
    --update-expression "SET Messages = :newMessages" \\
    --condition-expression "Messages = :oldMessages" \\
    --expression-attribute-values '{
        ":oldMessages" : {"N": "5"},
        ":newMessages" : {"N": "4"}
    }' \\
    --return-consumed-capacity TOTAL`,
        check: ok,
      },
    ],
  },
  {
    id: "transactions",
    title: "8. Transactions",
    text: [
      "transact-write-items applies several writes as one unit: all of them happen or none do. Here a new reply and the forum's message count change together.",
    ],
    commands: [
      {
        cmd: `aws dynamodb transact-write-items --client-request-token TRANSACTION1 --transact-items '[
    {
        "Put": {
            "TableName" : "Reply",
            "Item" : {
                "Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 2"},
                "ReplyDateTime" : {"S": "2021-04-27T17:47:30Z"},
                "Message" : {"S": "DynamoDB Thread 2 Reply 3 text"},
                "PostedBy" : {"S": "User C"}
            }
        }
    },
    {
        "Update": {
            "TableName" : "Forum",
            "Key" : {"Name" : {"S": "Amazon DynamoDB"}},
            "UpdateExpression": "ADD Messages :inc",
            "ExpressionAttributeValues" : { ":inc": {"N" : "1"} }
        }
    }
]'`,
        check: ok,
      },
      {
        cmd: `aws dynamodb get-item \\
    --table-name Forum \\
    --key '{"Name" : {"S": "Amazon DynamoDB"}}'`,
        look: '"Messages": {"N": "5"}.',
        check: messages("5"),
      },
      {
        cmd: `aws dynamodb transact-write-items --client-request-token TRANSACTION2 --transact-items '[
    {
        "Delete": {
            "TableName" : "Reply",
            "Key" : {
                "Id" : {"S": "Amazon DynamoDB#DynamoDB Thread 2"},
                "ReplyDateTime" : {"S": "2021-04-27T17:47:30Z"}
            }
        }
    },
    {
        "Update": {
            "TableName" : "Forum",
            "Key" : {"Name" : {"S": "Amazon DynamoDB"}},
            "UpdateExpression": "ADD Messages :inc",
            "ExpressionAttributeValues" : { ":inc": {"N" : "-1"} }
        }
    }
]'`,
        check: ok,
      },
      {
        cmd: `aws dynamodb get-item \\
    --table-name Forum \\
    --key '{"Name" : {"S": "Amazon DynamoDB"}}'`,
        look: "Back to 4. (This check is not in the lab text.)",
        check: messages("4"),
      },
    ],
  },
  {
    id: "gsi",
    title: "9. Global secondary indexes",
    text: [
      "Finding replies by user needs a scan of the whole table. A global secondary index keyed on PostedBy lets query read only that user's replies.",
      "The lab watches the index status with watch. Here, run the describe-table command again until it prints ACTIVE.",
    ],
    commands: [
      {
        cmd: `aws dynamodb scan \\
    --table-name Reply \\
    --filter-expression 'PostedBy = :user' \\
    --expression-attribute-values '{
        ":user" : {"S": "User A"}
    }' \\
    --return-consumed-capacity TOTAL`,
        check: counts(3, 4),
      },
      {
        cmd: `aws dynamodb update-table \\
    --table-name Reply \\
    --attribute-definitions AttributeName=PostedBy,AttributeType=S AttributeName=ReplyDateTime,AttributeType=S \\
    --global-secondary-index-updates '[{
        "Create":{
            "IndexName": "PostedBy-ReplyDateTime-gsi",
            "KeySchema": [
                {
                    "AttributeName" : "PostedBy",
                    "KeyType": "HASH"
                },
                {
                    "AttributeName" : "ReplyDateTime",
                    "KeyType" : "RANGE"
                }
            ],
            "Projection": {
                "ProjectionType": "ALL"
            }
        }
    }
]'`,
        check: ok,
      },
      {
        cmd: `aws dynamodb describe-table --table-name Reply --query "Table.GlobalSecondaryIndexes[0].IndexStatus"`,
        look: 'Run it until it prints "ACTIVE".',
        check: (r) =>
          r.status === 0 && (r.json === "CREATING" || r.json === "ACTIVE") ? null : `unexpected index status: ${r.output}`,
        until: (r) => r.json === "ACTIVE",
      },
      {
        cmd: `aws dynamodb query \\
    --table-name Reply \\
    --key-condition-expression 'PostedBy = :pb' \\
    --expression-attribute-values '{
        ":pb" : {"S": "User A"}
    }' \\
    --index-name PostedBy-ReplyDateTime-gsi \\
    --return-consumed-capacity TOTAL`,
        look: '"Count": 3 and "ScannedCount": 3: no wasted reads.',
        check: counts(3, 3),
      },
      {
        cmd: `aws dynamodb update-table \\
    --table-name Reply \\
    --global-secondary-index-updates '[{
        "Delete":{
            "IndexName": "PostedBy-ReplyDateTime-gsi"
        }
    }
]'`,
        look: "Removes the index again.",
        check: ok,
      },
    ],
  },
  {
    id: "cleanup",
    title: "10. Clean up",
    text: [
      "Delete the four tables. Nothing here costs money, but this is where the lab ends.",
      "If you deleted the index a moment ago, Reply is still UPDATING, and DynamoDB refuses to delete a table in that state with ResourceInUseException. Run the command again after a second.",
    ],
    commands: [
      { cmd: `aws dynamodb delete-table \\\n    --table-name ProductCatalog`, check: ok },
      { cmd: `aws dynamodb delete-table \\\n    --table-name Forum`, check: ok },
      { cmd: `aws dynamodb delete-table \\\n    --table-name Thread`, check: ok },
      {
        cmd: `aws dynamodb delete-table \\\n    --table-name Reply`,
        look: "May need a second try right after the index deletion.",
        check: ok,
        until: (r) => !r.output.includes("(ResourceInUseException)"),
      },
    ],
  },
];

/** Where the threads in the sample data live; used by the page's intro text. */
export const SAMPLE_THREAD = THREAD_1;
