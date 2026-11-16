// "Creating a CloudWatch dashboard with function name as a variable", from aws-samples/sample-developer-tutorials.
import raw from "../tutorials/cloudwatch-dashboard.json" with { type: "json" };
import type { Imported, Page, Workshop } from "../model.ts";
import { at, checksByPage, json, ok, type Expect } from "./checks.ts";

const imported = raw as Imported;

const GETTING_STARTED: Page = {
  id: "getting-started",
  title: "Getting started",
  source: "",
  ours: true,
  blocks: [
    {
      kind: "md",
      text: `This workshop is the tutorial **Creating a CloudWatch dashboard with function name as a variable** from the [AWS developer tutorials](https://github.com/aws-samples/sample-developer-tutorials/tree/main/tuts/031-cloudwatch-dynamicdash), run in your browser.

## What you'll learn

- Creating and replacing a CloudWatch dashboard with \`aws cloudwatch put-dashboard\`.
- Writing a dashboard body as JSON: metric widgets, their position and size, and the metrics each one shows.
- Adding a property variable, so one dashboard can show the metrics of whichever Lambda function you pick.
- Listing, reading back and deleting dashboards.

## How this workshop runs

- The terminal on the right is bash with the AWS CLI, and AWS Emulator answers the CloudWatch calls inside this tab. You don't need an AWS account.
- The tutorial writes the dashboard body with a heredoc (\`cat > dashboard-body.json << EOF\`). That works here as it does in bash, and \`cat dashboard-body.json\` shows the file.
- Each command has a **Run** button that runs it and checks the result against what the tutorial says. A ✓ means it matched.

## What is left out

- The Prerequisites section is about installing the AWS CLI, account permissions, and costs. The terminal here already has what it needs.
- Some of the text uses the CloudWatch console: the section on opening the dashboard to use its dropdown, and two troubleshooting items about that dropdown and its charts. There is no console in this tab, so those parts are left out. The troubleshooting item on validation errors is kept. The dashboard you create is stored, and \`aws cloudwatch get-dashboard\` shows the variable it defines.
- The dashboard's widgets chart Lambda metrics. AWS Emulator doesn't implement Lambda, so there are no Lambda metrics for the dashboard to draw. The tutorial's commands don't need any.

Start with the next page.`,
    },
  ],
};

const fromLab = imported.pages;

const valid = json((v) =>
  Array.isArray(v.DashboardValidationMessages) && v.DashboardValidationMessages.length === 0
    ? null
    : `validation messages: ${JSON.stringify(v.DashboardValidationMessages)}`,
);

const EXPECTED: Record<string, Expect[]> = {
  "create-a-cloudwatch-dashboard": [{ check: valid, look: "An empty list of validation messages." }],
  "add-lambda-metrics-widgets-with-a-function-name-variable": [
    { check: ok, look: "No output: the file dashboard-body.json now holds the dashboard body." },
    { check: valid },
  ],
  "verify-the-dashboard": [
    {
      check: json((v) =>
        (Array.isArray(v.DashboardEntries) ? v.DashboardEntries : []).some((d) => at(d, "DashboardName") === "LambdaMetricsDashboard")
          ? null
          : "LambdaMetricsDashboard is not listed",
      ),
    },
    {
      check: json((v) => {
        let body: unknown;
        try {
          body = JSON.parse(String(v.DashboardBody));
        } catch {
          return "DashboardBody is not JSON";
        }
        const widgets = at(body, "widgets");
        if (!Array.isArray(widgets) || widgets.length !== 3) return "expected 3 widgets";
        return at(body, "variables", 0, "id") === "FunctionName" ? null : "expected the FunctionName variable";
      }),
      look: "The body you wrote: three widgets and the FunctionName variable.",
    },
  ],
  "clean-up-resources": [{ check: ok }, { check: ok }],
};

export const CLOUDWATCH_DASHBOARD: Workshop = {
  id: "cloudwatch-dashboard",
  title: "Create a CloudWatch dashboard with a variable",
  level: "100 level · about 10 minutes",
  summary:
    "Build a CloudWatch dashboard from a JSON body with metric widgets and a property variable, so one dashboard can switch between Lambda functions.",
  learn: [
    "The dashboard body: widgets, layout and metrics",
    "Property variables in a dashboard",
    "put-dashboard, list-dashboards, get-dashboard",
    "Writing JSON files with a heredoc",
  ],
  services: ["Amazon CloudWatch"],
  credit: {
    kind: "lab",
    name: "AWS developer tutorials: CloudWatch dashboard with a function name variable",
    url: "https://github.com/aws-samples/sample-developer-tutorials/tree/main/tuts/031-cloudwatch-dynamicdash",
    sourcePath: "tuts/031-cloudwatch-dynamicdash",
    imported,
  },
  pages: [GETTING_STARTED, ...fromLab],
  notes: {
    "add-lambda-metrics-widgets-with-a-function-name-variable":
      "The tutorial says to replace us-east-1 with your Region. The terminal's Region is us-east-1, so you can run the file as it is.",
  },
  checks: checksByPage(fromLab, EXPECTED),
  files: [],
  programs: {},
};
