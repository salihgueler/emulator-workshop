// Imports the lab text from a checkout of aws-samples/amazon-dynamodb-labs into
// src/workshop/content.json, keeping the pages as written. Workshop Studio
// directives become plain blocks: :::expand -> an expandable block, :image ->
// an image (copied to public/lab-images/), :link -> a link to the lab site,
// ::alert -> a note. Code fences stay where they are.
//
// Run: node scripts/import-lab.mjs <path-to-amazon-dynamodb-labs-checkout>
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

const repo = process.argv[2];
if (!repo) {
  console.error("usage: node scripts/import-lab.mjs <path-to-amazon-dynamodb-labs-checkout>");
  process.exit(1);
}

const LAB_SITE = "https://amazon-dynamodb-labs.com";
const imageDir = new URL("../public/lab-images/", import.meta.url);

// Each workshop: the lab pages it shows (in the lab's own order, by weight), the
// text it leaves out, and the lab files it bundles into the terminal's folder.
//
// Text is left out where AWS Emulator replaces what it sets up: the AWS account,
// the hosted-event account, the Visual Studio Code environment, and the AWS
// console (there is none in the tab). A section runs from its heading to the next
// heading of the same or a higher level; a passage must be found exactly as
// written, so a change upstream fails the import instead of slipping through.
const WORKSHOPS = [
  {
    id: "explore-cli",
    out: "../src/workshop/content.json",
    // The lab's own Getting Started page (setup/index) is about the AWS account and
    // the VS Code environment, so the workshop has its own (src/workshop/gettingStarted.ts).
    pages: [
      ["create-tables", "content/hands-on-labs/setup/create-tables.en.md"],
      ["load-sample-data", "content/hands-on-labs/setup/load-sample-data.en.md"],
      ["explore-cli", "content/hands-on-labs/explore-cli/index.en.md"],
      ["read-data", "content/hands-on-labs/explore-cli/cli-read-data.en.md"],
      ["item-collections", "content/hands-on-labs/explore-cli/cli-read-item-collection.en.md"],
      ["scans", "content/hands-on-labs/explore-cli/cli-scan.en.md"],
      ["writing-data", "content/hands-on-labs/explore-cli/cli-writing-data.en.md"],
      ["deleting-data", "content/hands-on-labs/explore-cli/cli-deleting-data.en.md"],
      ["transactions", "content/hands-on-labs/explore-cli/cli-transactions.en.md"],
      ["gsi", "content/hands-on-labs/explore-cli/cli-gsi.en.md"],
      ["cleanup", "content/hands-on-labs/setup/cleanup.en.md"],
    ],
    cutSections: {},
    cutText: {
      cleanup: [
        "If you used an account provided by Workshop Studio Event Delivery, you do not need to do any cleanup. The account terminates when the event is over.",
        "If you used your own account, please remove the following resources:",
        // The CloudFormation stack that created the VS Code environment, and its screenshot.
        "* The Cloudformation template that was launched during the getting started section.  Navigate to the Cloudformation console, select the `amazon-dynamodb-labs` stack and click `Delete`.",
        "![Cleanup Delete dynamodb-labs CFN Stack](/static/images/hands-on-labs/dynamodb-labs-cfn-delete-stack.png)",
      ],
    },
    replaceText: {
      "create-tables": [["your VS Code terminal", "the terminal"]],
    },
    files: [],
  },
  {
    id: "design-patterns",
    out: "../src/workshop/design-patterns/content.json",
    // Exercises 4-7 of LADV. The setup pages (IDE, Python and boto3 checks) are
    // replaced by the workshop's own Getting Started page. Exercises 1-3 measure
    // throttling, CloudWatch metrics and parallel-scan speed against provisioned
    // capacity, which a browser tab doesn't reproduce, and exercise 8 needs AWS
    // Lambda, which AWS Emulator doesn't implement.
    pages: [
      ["ex4", "content/design-patterns/ex4gsioverload/index.en.md"],
      ["ex4-step1", "content/design-patterns/ex4gsioverload/Step1.en.md"],
      ["ex4-step2", "content/design-patterns/ex4gsioverload/Step2.en.md"],
      ["ex4-step3", "content/design-patterns/ex4gsioverload/Step3.en.md"],
      ["ex5", "content/design-patterns/ex5sparse/index.en.md"],
      ["ex5-step1", "content/design-patterns/ex5sparse/Step1.en.md"],
      ["ex5-step2", "content/design-patterns/ex5sparse/Step2.en.md"],
      ["ex5-step3", "content/design-patterns/ex5sparse/Step3.en.md"],
      ["ex6", "content/design-patterns/ex6compos/index.en.md"],
      ["ex6-step1", "content/design-patterns/ex6compos/Step1.en.md"],
      ["ex6-step2", "content/design-patterns/ex6compos/Step2.en.md"],
      ["ex6-step3", "content/design-patterns/ex6compos/Step3.en.md"],
      ["ex6-step4", "content/design-patterns/ex6compos/Step4.en.md"],
      ["ex7", "content/design-patterns/ex7adjlists/index.en.md"],
      ["ex7-step1", "content/design-patterns/ex7adjlists/Step1.en.md"],
      // Step 2 is a tour of the table in the DynamoDB console, which the tab does not have.
      ["ex7-step3", "content/design-patterns/ex7adjlists/Step3.en.md"],
      ["ex7-step4", "content/design-patterns/ex7adjlists/Step4.en.md"],
    ],
    cutSections: {},
    cutText: {
      // The DynamoDB console tour after loading the data, with its screenshots.
      "ex4-step2": [
        "Review the `employees` table in the DynamoDB console (as shown in the following screenshot) by choosing the **employees** table and then choosing the **Items** menu item.",
        "![Employees table](/static/images/employeestablenew.png)",
        "On the same page in the right pane, choose **[Index]** from the dropdown menu and then click **Run**.",
        "![Searching the GSI](/static/images/awsconsolescan.png)",
        "Now you can see result of \"Scan\" operation on an overloaded global secondary index. There are many different entity types in the result set: a root, a previous title, and a current title.",
        "![Global Secondary Index](/static/images/employees-scan-GSI.png)",
      ],
    },
    replaceText: {},
    // The lab's workshop folder (~/workshop/LADV): the data files, the index
    // definitions, and the original Python scripts (for `cat`; the terminal runs
    // JavaScript ports of them, src/workshop/design-patterns/scripts.ts).
    files: [
      ["design-patterns/data/employees.csv", "data/employees.csv"],
      ["design-patterns/data/invoice-data.csv", "data/invoice-data.csv"],
      ["design-patterns/gsi_manager.json", "gsi_manager.json"],
      ["design-patterns/gsi_city_dept.json", "gsi_city_dept.json"],
      ...[
        "lab_config.py",
        "load_employees.py",
        "query_employees.py",
        "scan_for_managers.py",
        "scan_for_managers_gsi.py",
        "query_city_dept.py",
        "load_invoice.py",
        "query_invoiceandbilling.py",
        "query_index_invoiceandbilling.py",
      ].map((name) => [`design-patterns/${name}`, name]),
    ],
    filesOut: "../src/workshop/design-patterns/files/",
  },
];

let current = WORKSHOPS[0];

function cutText(id, body) {
  let out = body;
  for (const passage of current.cutText[id] ?? []) {
    if (!out.includes(passage)) throw new Error(`${current.id}/${id}: passage not found; update cutText: ${passage.slice(0, 60)}`);
    out = out.replace(passage, "");
  }
  for (const [from, to] of current.replaceText[id] ?? []) {
    if (!out.includes(from)) throw new Error(`${current.id}/${id}: text not found; update replaceText: ${from}`);
    out = out.replaceAll(from, to);
  }
  if (/VS ?Code|Visual Studio/i.test(out)) throw new Error(`${current.id}/${id}: still names VS Code; add it to replaceText or cutText`);
  return out;
}

function cutSections(id, body) {
  const headings = current.cutSections[id] ?? [];
  let lines = body.split("\n");
  for (const heading of headings) {
    const level = heading.match(/^#+/)[0].length;
    const start = lines.findIndex((line) => line.trim() === heading);
    if (start === -1) throw new Error(`${id}: section "${heading}" not found; update CUT_SECTIONS`);
    let end = start + 1;
    while (end < lines.length) {
      const m = lines[end].match(/^(#+)\s/);
      if (m && m[1].length <= level) break;
      end += 1;
    }
    lines = [...lines.slice(0, start), ...lines.slice(end)];
  }
  return lines.join("\n");
}

const images = new Set();

function frontMatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta = {};
  if (m) {
    for (const line of m[1].split("\n")) {
      const kv = line.match(/^(\w+):\s*"?(.*?)"?\s*$/);
      if (kv) meta[kv[1]] = kv[2];
    }
  }
  return { meta, body: m ? text.slice(m[0].length) : text };
}

function attrs(text) {
  const out = {};
  for (const m of text.matchAll(/(\w+)=(?:"([^"]*)"|(\S+))/g)) out[m[1]] = m[2] ?? m[3];
  return out;
}

/** Inline directives inside a markdown paragraph. */
function inline(text) {
  return text
    .replace(/:link\[([^\]]*)\]\{([^}]*)\}/g, (_, label, a) => {
      const href = attrs(a).href ?? "";
      return `[${label}](${href.startsWith("/") ? LAB_SITE + href : href})`;
    })
    .replace(/\]\((\/[^)]+\.html)\)/g, (_, path) => `](${LAB_SITE}${path})`);
}

function imageBlock(alt, src) {
  const name = basename(src);
  images.add(src);
  return { kind: "image", alt, src: `lab-images/${name}` };
}

/** Splits one page body into blocks, keeping fences and expands where they are. */
function blocks(body) {
  const lines = body.split("\n");
  const out = [];
  const stack = [out];
  let md = [];
  const flushMd = () => {
    const text = inline(md.join("\n")).trim();
    if (text) stack[stack.length - 1].push({ kind: "md", text });
    md = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*```(\w*)\s*$/);
    if (fence) {
      flushMd();
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      stack[stack.length - 1].push({ kind: "code", lang: fence[1] || "text", text: code.join("\n") });
      continue;
    }
    const expand = line.match(/^:{3,}expand\{([^}]*)\}\s*$/);
    if (expand) {
      flushMd();
      const block = { kind: "expand", header: attrs(expand[1]).header ?? "Expand", blocks: [] };
      stack[stack.length - 1].push(block);
      stack.push(block.blocks);
      continue;
    }
    if (/^:{3,}\s*$/.test(line) && stack.length > 1) {
      flushMd();
      stack.pop();
      continue;
    }
    const image = line.match(/^:image\[([^\]]*)\]\{([^}]*)\}\s*$/);
    if (image) {
      flushMd();
      stack[stack.length - 1].push(imageBlock(image[1], attrs(image[2]).src ?? ""));
      continue;
    }
    const mdImage = line.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/);
    if (mdImage) {
      flushMd();
      stack[stack.length - 1].push(imageBlock(mdImage[1], mdImage[2]));
      continue;
    }
    const alert = line.match(/^::alert\[(.*)\](\{[^}]*\})?\s*$/);
    if (alert) {
      flushMd();
      stack[stack.length - 1].push({ kind: "note", text: inline(alert[1]) });
      continue;
    }
    md.push(line);
  }
  flushMd();
  return out;
}

const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const count = (list) => list.reduce((n, b) => n + 1 + (b.blocks ? count(b.blocks) : 0), 0);

for (const workshop of WORKSHOPS) {
  current = workshop;
  const pages = [];
  for (const [id, path] of workshop.pages) {
    const { meta, body } = frontMatter(await readFile(join(repo, path), "utf8"));
    pages.push({ id, title: meta.title ?? id, source: `${path}`, blocks: blocks(cutText(id, cutSections(id, body))) });
  }
  const outFile = new URL(workshop.out, import.meta.url);
  await mkdir(new URL(".", outFile), { recursive: true });
  const content = {
    source: "https://github.com/aws-samples/amazon-dynamodb-labs",
    license: "Apache-2.0",
    commit,
    pages,
  };
  await writeFile(outFile, `${JSON.stringify(content, null, 2)}\n`);
  for (const [from, to] of workshop.files) {
    const target = new URL(to, new URL(workshop.filesOut, import.meta.url));
    await mkdir(new URL(".", target), { recursive: true });
    await copyFile(join(repo, from), target);
  }
  console.log(`${workshop.id}: ${pages.length} pages, ${pages.reduce((n, p) => n + count(p.blocks), 0)} blocks, ${workshop.files.length} files`);
}

await mkdir(imageDir, { recursive: true });
for (const src of images) {
  await copyFile(join(repo, src.replace(/^\//, "")), new URL(basename(src), imageDir));
}
console.log(`${images.size} images from ${commit.slice(0, 9)}`);
