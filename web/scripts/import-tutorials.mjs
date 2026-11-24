// Imports AWS CLI tutorials from a checkout of aws-samples/sample-developer-tutorials
// into src/workshop/tutorials/<id>.json, keeping the text as written. Each tutorial
// is one markdown file; its introduction (before the first "## " heading) and each
// "## " section become one page. Code fences stay where they are, with the
// tutorial's own language tag ("" when it has none).
//
// Run: node scripts/import-tutorials.mjs <path-to-sample-developer-tutorials-checkout>
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const repo = process.argv[2];
if (!repo) {
  console.error("usage: node scripts/import-tutorials.mjs <path-to-sample-developer-tutorials-checkout>");
  process.exit(1);
}

// Text is left out where AWS Emulator replaces what it sets up (the AWS account,
// credentials, permissions and costs) and where a section only works in the AWS
// console, which the tab does not have. A section is a "## " heading and
// everything up to the next one; a passage must be found exactly as written, so
// a change upstream fails the import instead of slipping through.
const TUTORIALS = [
  {
    id: "s3-cli",
    path: "tuts/003-s3-gettingstarted/s3-gettingstarted.md",
    cutSections: ["Prerequisites"],
    cutText: {
      "clean-up-resources": ["When you're finished with this tutorial, you should delete the resources to avoid incurring charges.\n\n"],
    },
    // The text names buckets with S3's reserved documentation prefix `amzn-s3-demo-`,
    // which CreateBucket refuses; the tutorial's own script uses `s3api-` instead.
    replaceText: {
      "create-your-first-s3-bucket": [['BUCKET_NAME="amzn-s3-demo-$(', 'BUCKET_NAME="s3api-$(']],
    },
  },
  {
    id: "cloudwatch-dashboard",
    path: "tuts/031-cloudwatch-dynamicdash/cloudwatch-dynamicdash.md",
    // Prerequisites (with its Cost considerations) is about the account. The console
    // section, and the two troubleshooting items about the console's dropdown and
    // charts, need the CloudWatch console. Troubleshooting's validation errors stay.
    cutSections: ["Prerequisites", "Access and use the dashboard in the console"],
    cutText: {
      troubleshooting: [
        `**Lambda functions not appearing in dropdown**

If Lambda functions don't appear in your dropdown:
- Verify that you have Lambda functions in your account
- Check that the functions have metrics available in CloudWatch
- Ensure you have permissions to view the Lambda metrics

**Metrics not displaying**

If metrics don't display for selected functions:
- Confirm the function has been invoked recently (Lambda metrics only appear after function invocation)
- Check that you're looking at the appropriate time range in the dashboard
- Verify that the region in the widget configuration matches the region where your Lambda functions are deployed
`,
      ],
    },
  },
  {
    id: "lambda-cli",
    path: "tuts/019-lambda-gettingstarted/lambda-gettingstarted.md",
    // Prerequisites (with its cost note) is about the account; Going to production and
    // Next steps point at AWS documentation rather than steps to run.
    cutSections: ["Prerequisites", "Going to production", "Next steps"],
    cutText: {
      "clean-up-resources": ["When you're finished with this tutorial, you should clean up the resources you created to avoid incurring additional charges.\n\n"],
    },
  },
];

const slug = (title) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** One page body as blocks: markdown between code fences, and the fences themselves. */
function blocks(body) {
  const lines = body.split("\n");
  const out = [];
  let md = [];
  const flush = () => {
    const text = md.join("\n").trim();
    if (text) out.push({ kind: "md", text });
    md = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const fence = lines[i].match(/^\s*```(\w*)\s*$/);
    if (!fence) {
      md.push(lines[i]);
      continue;
    }
    flush();
    const code = [];
    for (i += 1; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) code.push(lines[i]);
    out.push({ kind: "code", lang: fence[1], text: code.join("\n") });
  }
  flush();
  return out;
}

/** Split a tutorial into its introduction and its "## " sections, ignoring headings inside code fences. */
function sections(text) {
  const lines = text.split("\n");
  const title = lines[0].replace(/^#\s+/, "").trim();
  const out = [{ title, lines: [] }];
  let inFence = false;
  for (const line of lines.slice(1)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const h2 = !inFence && line.match(/^##\s+(.*)$/);
    if (h2) out.push({ title: h2[1].trim(), lines: [] });
    else out[out.length - 1].lines.push(line);
  }
  return out;
}

const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const outDir = new URL("../src/workshop/tutorials/", import.meta.url);
await mkdir(outDir, { recursive: true });

for (const tutorial of TUTORIALS) {
  const all = sections(await readFile(join(repo, tutorial.path), "utf8"));
  for (const cut of tutorial.cutSections) {
    if (!all.some((s) => s.title === cut)) throw new Error(`${tutorial.id}: section "${cut}" not found; update cutSections`);
  }
  const pages = all
    .filter((s) => !tutorial.cutSections.includes(s.title))
    .map((s, i) => {
      const id = i === 0 ? "introduction" : slug(s.title);
      let body = s.lines.join("\n");
      for (const passage of tutorial.cutText[id] ?? []) {
        if (!body.includes(passage)) throw new Error(`${tutorial.id}/${id}: passage not found; update cutText: ${passage.slice(0, 60)}`);
        body = body.replace(passage, "");
      }
      for (const [from, to] of tutorial.replaceText?.[id] ?? []) {
        if (!body.includes(from)) throw new Error(`${tutorial.id}/${id}: text not found; update replaceText: ${from.slice(0, 60)}`);
        body = body.replace(from, to);
      }
      if (/VS ?Code|Visual Studio/i.test(body)) throw new Error(`${tutorial.id}/${id}: names VS Code`);
      return { id, title: s.title, source: tutorial.path, blocks: blocks(body) };
    });
  const content = { source: "https://github.com/aws-samples/sample-developer-tutorials", license: "Apache-2.0", commit, pages };
  await writeFile(new URL(`${tutorial.id}.json`, outDir), `${JSON.stringify(content, null, 2)}\n`);
  console.log(`${tutorial.id}: ${pages.length} pages (${pages.map((p) => p.id).join(", ")})`);
}
console.log(`from ${commit.slice(0, 9)}`);
