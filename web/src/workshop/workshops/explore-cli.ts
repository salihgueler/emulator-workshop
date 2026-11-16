// Workshop 1: "Explore DynamoDB with the CLI" from Hands-on Labs for Amazon DynamoDB.
import raw from "../content.json" with { type: "json" };
import { LAB, type Check } from "../lab.ts";
import { checkMap, normalize, type Imported, type Workshop } from "../model.ts";
import { GETTING_STARTED } from "./explore-cli-start.ts";

const imported = raw as Imported;

// The lab runs this update once and then says that running it again fails with
// ConditionalCheckFailedException. Both outcomes are what the lab describes.
const UPDATE_4_TO_5 = `aws dynamodb update-item \\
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
    --return-consumed-capacity TOTAL`;

const firstOrSecondRun: Check = (r) => {
  if (r.status === 0) return null;
  if (r.output.includes("(ConditionalCheckFailedException)")) return null;
  return `the command failed: ${r.output.slice(0, 200)}`;
};

const checks = checkMap(LAB.flatMap((step) => step.commands));
checks.set(normalize(UPDATE_4_TO_5), {
  cmd: UPDATE_4_TO_5,
  check: firstOrSecondRun,
  look: "The first run changes Messages to 5. The lab then shows that running it again fails.",
});

export const EXPLORE_CLI: Workshop = {
  id: "explore-cli",
  title: "Explore DynamoDB with the CLI",
  level: "200 level · about 45 minutes",
  summary:
    "Create four tables for a forum app, load sample data, and work through reads, queries, scans, writes, transactions and a global secondary index with the AWS CLI.",
  learn: [
    "Partition keys, sort keys and item collections",
    "get-item, query and scan, with filters and pagination",
    "Conditional updates and transactions",
    "Adding a global secondary index",
  ],
  services: ["Amazon DynamoDB"],
  credit: {
    kind: "lab",
    name: "Hands-on Labs for Amazon DynamoDB",
    url: "https://amazon-dynamodb-labs.com/hands-on-labs/explore-cli.html",
    sourcePath: "content/hands-on-labs",
    imported,
  },
  pages: [GETTING_STARTED, ...imported.pages],
  notes: {
    "load-sample-data":
      "The sample data is already in the terminal's folder (run ls). The cd, curl and unzip commands print a note instead of downloading anything.",
    gsi: "watch is not available in this terminal. The Run button on the describe-table command repeats it until the index is ACTIVE.",
    cleanup:
      "If you deleted the index a moment ago, Reply is still UPDATING and DynamoDB refuses to delete it with ResourceInUseException; the Run button retries until it can.",
  },
  checks,
  files: [
    ["Forum.json", "data/Forum.json"],
    ["ProductCatalog.json", "data/ProductCatalog.json"],
    ["Reply.json", "data/Reply.json"],
    ["Thread.json", "data/Thread.json"],
  ],
  programs: {},
};
