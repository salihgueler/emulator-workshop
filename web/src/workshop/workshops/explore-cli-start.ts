// The workshop's own first page, written for this platform. The lab's Getting
// Started page is about an AWS account and an IDE, which AWS Emulator replaces.
import type { Page } from "../model.ts";

export const GETTING_STARTED: Page = {
  id: "getting-started",
  title: "Getting started",
  source: "",
  ours: true,
  blocks: [
    {
      kind: "md",
      text: `This workshop is the **Explore DynamoDB with the CLI** module of [Hands-on Labs for Amazon DynamoDB](https://amazon-dynamodb-labs.com/hands-on-labs/explore-cli.html), run in your browser. You'll work with four tables from a sample forum app (ProductCatalog, Forum, Thread and Reply) using the AWS CLI.

## What you'll learn

- How to create tables with a partition key, or a partition key and a sort key, and wait for them to become active.
- How to load items in bulk with \`batch-write-item\`.
- How to read one item with \`get-item\`, and what a strongly consistent read costs compared with an eventually consistent one.
- How to read an item collection with \`query\`, narrow it with sort key conditions and filter expressions, and reverse the sort order.
- How to scan a table, page through the results with \`--max-items\` and \`--starting-token\`, and use an attribute name that is a reserved word.
- How to insert, update and delete items, including a conditional update that only applies if the item has not changed since you read it.
- How to make several writes succeed or fail together with \`transact-write-items\`.
- How to add a global secondary index so you can query by an attribute that is not part of the table's key.

## How this workshop runs

- The terminal on the right runs AWS CLI commands against AWS Emulator, which runs inside this tab. You don't need an AWS account, and nothing is created in AWS.
- Each command in the lab has a **Run** button. It types the command into the terminal, runs it, and checks the result against what the lab says. A ✓ means the result matched.
- You can type your own commands too: any DynamoDB command, and the other services in this build (S3, SQS, EventBridge, CloudWatch, IAM and STS). Type \`help\` to see them, or \`aws dynamodb help\` for every DynamoDB command.
- Everything lives in this tab. Reloading the page or pressing **Start over** gives you an empty emulator.

Start with the next page, **Create the DynamoDB Tables**.`,
    },
  ],
};
