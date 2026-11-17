// "Creating your first Lambda function with the AWS CLI", from aws-samples/sample-developer-tutorials.
import raw from "../tutorials/lambda-cli.json" with { type: "json" };
import type { Check } from "../lab.ts";
import type { Imported, Page, Workshop } from "../model.ts";
import { at, checksByPage, failed, json, ok, prints, type Expect } from "./checks.ts";

const imported = raw as Imported;

const GETTING_STARTED: Page = {
  id: "getting-started",
  title: "Getting started",
  source: "",
  ours: true,
  blocks: [
    {
      kind: "md",
      text: `This workshop is the tutorial **Creating your first Lambda function with the AWS CLI** from the [AWS developer tutorials](https://github.com/aws-samples/sample-developer-tutorials/tree/main/tuts/019-lambda-gettingstarted), run in your browser.

## What you'll learn

- Creating an execution role a Lambda function runs as, from a trust policy.
- Packaging a function as a .zip file, and creating it with \`aws lambda create-function\`.
- Waiting for a new function to become \`Active\`, invoking it with a test event, and reading its answer.
- Finding the function's log group and reading its log events in CloudWatch Logs.

## How this workshop runs

- The terminal on the right is bash with the AWS CLI. AWS Emulator answers the IAM, Lambda and CloudWatch Logs calls inside this tab, and runs your function there too: Python handlers on RustPython, Node.js handlers on QuickJS. You don't need an AWS account.
- This workshop loads the larger build of the emulator (about 24 MB), which has Lambda in it. The page downloads it once.
- Each command has a **Run** button that runs it and checks the result against what the tutorial says. A ✓ means it matched.

## What is left out

- The Prerequisites section is about installing the AWS CLI, account permissions, and costs. The terminal here already has what it needs.
- Going to production and Next steps point to AWS documentation, with no steps to run.

Start with the next page.`,
    },
  ],
};

const fromLab = imported.pages;

const FUNCTION_NAME = "my-lambda-function-a1b2c3d4";

/** create-function: the tutorial offers a Node.js and a Python version of the same function.
 * Whichever runs second finds the function there already. */
const created: Check = (r) => {
  if (r.status !== 0) return r.output.includes("ResourceConflictException") ? null : failed(r);
  if (typeof r.json !== "object" || r.json === null) return `expected JSON output, got: ${r.output.slice(0, 120)}`;
  return at(r.json, "FunctionName") === FUNCTION_NAME ? null : `expected the function ${FUNCTION_NAME}`;
};

const EXPECTED: Record<string, Expect[]> = {
  "create-an-iam-role-for-lambda": [
    { check: ok, look: "No output: the file trust-policy.json now holds the trust policy." },
    { check: prints("Created IAM role: arn:aws:iam::000000000000:role/lambda-execution-role-a1b2c3d4") },
    { check: ok, look: "No output: the managed policy is attached." },
  ],
  "create-function-code": [
    { check: prints("index.mjs"), look: "zip lists the file it added." },
    { check: prints("lambda_function.py"), look: "zip lists the file it added. function.zip now holds both files, so either handler works." },
  ],
  "create-a-lambda-function": [
    { check: created, look: "The new function's configuration, with State Pending. If you already created the Python version, Lambda answers ResourceConflictException: the function exists." },
    { check: created, look: "The new function's configuration, with State Pending. If you already created the Node.js version, Lambda answers ResourceConflictException: the function exists." },
    { check: prints("Function is active.") },
  ],
  "test-your-lambda-function": [
    { check: json((v) => (v.StatusCode === 200 ? null : `StatusCode ${String(v.StatusCode)}`)), look: "StatusCode 200 and the version that ran ($LATEST)." },
    { check: prints(/area\\?"?:\s*42/), look: 'The handler returns a JSON string, so the file holds that string: "{\\"area\\": 42}".' },
  ],
  "view-cloudwatch-logs": [
    { check: ok },
    { check: json((v) => (Array.isArray(v.logStreams) && v.logStreams.length === 1 ? null : "expected one log stream")) },
    { check: prints("The area is 42", "REPORT RequestId") },
  ],
  "clean-up-resources": [{ check: ok }, { check: ok }, { check: ok }, { check: ok }, { check: ok }],
};

export const LAMBDA_CLI: Workshop = {
  id: "lambda-cli",
  title: "Create your first Lambda function",
  level: "100 level · about 15 minutes",
  summary:
    "Create an execution role, package a function as a .zip file, create and invoke it with the AWS CLI, and read its logs in CloudWatch Logs.",
  learn: [
    "Execution roles and trust policies",
    "create-function from a .zip deployment package",
    "Invoking a function and reading its answer",
    "A function's log group and log events",
  ],
  services: ["AWS Lambda", "AWS IAM", "Amazon CloudWatch Logs"],
  credit: {
    kind: "lab",
    name: "AWS developer tutorials: Creating your first Lambda function with the AWS CLI",
    url: "https://github.com/aws-samples/sample-developer-tutorials/tree/main/tuts/019-lambda-gettingstarted",
    sourcePath: "tuts/019-lambda-gettingstarted",
    imported,
  },
  pages: [GETTING_STARTED, ...fromLab],
  notes: {
    "create-function-code":
      "Both files are already in this folder, as the tutorial shows them: run cat index.mjs or cat lambda_function.py. Zip the one for the runtime you pick, or both.",
    "create-an-iam-role-for-lambda":
      "IAM changes take effect at once here, so the tutorial's sleep 10 is not needed. It does no harm.",
  },
  checks: checksByPage(fromLab, EXPECTED),
  files: [
    ["index.mjs", "data/lambda-cli/index.mjs"],
    ["lambda_function.py", "data/lambda-cli/lambda_function.py"],
  ],
  programs: {},
  build: "full",
};
