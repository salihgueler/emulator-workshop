// Imports pages of a public AWS Workshop Studio workshop into
// src/workshop/workshop-studio/<id>.json, keeping the text as written.
// Workshop Studio serves each page as markdown at
// static.<region>.prod.workshops.aws/public/<content build>/content/<path>/index.en.md.
//
// Conversions, all mechanical:
// - `:::code{language=X}` ... `:::` becomes a fenced code block in language X.
// - `:::alert{header=...}` ... `:::` becomes a note.
// - `![alt](/static/...)` images are downloaded into public/lab-images/<id>/.
// - Workshop Studio numbers every step `1.`, and the page splits at each code
//   block, so the steps are numbered in order; indentation that only placed
//   text inside a list item is removed.
//
// Passages that need the AWS console or the event's CloudShell are cut or
// reworded, each listed below; the import fails if one no longer matches.
//
// Run: node scripts/import-workshop-studio.mjs   (needs network)
import { mkdir, writeFile } from "node:fs/promises";

const WORKSHOPS = [
  {
    id: "s3-workshop",
    catalog: "https://catalog.us-east-1.prod.workshops.aws/workshops/093c6055-093f-4928-ba16-83a79874e2fe/en-US",
    content: "https://static.us-east-1.prod.workshops.aws/public/b56a9d5a-ab1c-4678-b49b-867aa8bfabdc",
    pages: [
      ["data-protection", "02-data-protection"],
      ["versioning", "02-data-protection/010-versioning"],
      ["configure-versioning", "02-data-protection/010-versioning/11-configure-versioning"],
      ["replace-delete", "02-data-protection/010-versioning/12-replace-delete"],
      ["restore-object", "02-data-protection/010-versioning/13-restore-object"],
      ["delete-object-version", "02-data-protection/010-versioning/14-delete-object-version"],
      // 15-deny-delete-obect-version is left out: AWS Emulator does not enforce bucket
      // policies, so the delete it expects to be refused would succeed.
      ["lifecycle", "02-data-protection/010-versioning/16-xc-lifecycle-non-current"],
    ],
    cutText: {
      "data-protection": [
        "As you are at an AWS event and using an AWS account provided for you (i.e. you have been instructed to join via [Workshop Studio](https://catalog.us-east-1.prod.workshops.aws/join)), you will not incur any AWS costs.",
      ],
      "configure-versioning": [
        // The copy-and-paste tip for CloudShell.
        `   :::alert{type="info"}
   All code snippets have a *copy* button to the right, and can be pasted directly into CloudShell with **ctrl+v**,  **Command+v**, or **right-click -> Paste**
   :::
`,
        // Two looks at the bucket in the S3 console.
        `1. You can further verify the status of versioning in the AWS Console, by selecting the name of your *versioning_bucket* bucket to open it, and reviewing the **Properties** tab:

   ![Versioning in AWS Console](/static/lab2/module-1/11-img-01.png)

`,
        `1. On the S3 Console, within the bucket, we can view the updated versioning configuration under the properties section.

   ![Versioning Enabled in AWS Console](/static/lab2/module-1/11-img-02.png)

`,
      ],
      "replace-delete": [
        `1. In the console, in the "Objects" tab of your bucket, you can enable the "Show versions" toggle to include versions of objects. For each object key, the console shows the versions along with the Version ID, the date and time the object version was created, and other properties.

    ![Show Object Versions in Console](/static/lab2/module-1/12-img-01.png)

`,
        `1. This can also be observed in the console:

    ![Show Object delete marker in Console](/static/lab2/module-1/12-img-02.png)

`,
      ],
      "delete-object-version": [
        `1. This can also be seen in the console. *Show versions* is enabled, yet only one version of each object is present:

    ![Show version id in AWS Console](/static/lab2/module-1/14-img-01.png)

`,
      ],
      lifecycle: [
        `1. View the updated configuration in the console, on the *"Management"* tab of the S3 bucket:

    ![Viewing the Lifecycle configuration in AWS Console](/static/lab2/module-1/15-img-01.png)

`,
      ],
    },
    replaceText: {
      "configure-versioning": [
        [
          "1. Switch to your tab with CloudShell open. Refer to the *Accessing the AWS Console* section in the navigation menu on the left, if required.",
          "1. Use the terminal on the right.",
        ],
        ["Run the following commands in CloudShell to", "Run the following commands in the terminal to"],
        ["in the CloudShell session", "in the terminal session"],
      ],
      "replace-delete": [
        ["In your AWS CloudShell, create", "In the terminal, create"],
        ["In your AWS Cloudshell, edit", "In the terminal, edit"],
      ],
      "restore-object": [["Then run it CloudShell.", "Then run it in the terminal."]],
    },
  },
];

function frontMatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta = {};
  if (m) {
    for (const line of m[1].split("\n")) {
      const kv = line.match(/^(\w+)\s*:\s*"?(.*?)"?\s*$/);
      if (kv) meta[kv[1]] = kv[2];
    }
  }
  return { meta, body: m ? text.slice(m[0].length) : text };
}

const attrs = (text) => Object.fromEntries([...text.matchAll(/(\w+)=(?:"([^"]*)"|(\S+?))(?=[\s}]|$)/g)].map((m) => [m[1], m[2] ?? m[3]]));

/** Dedent a block of code by its smallest indentation, dropping blank first and last lines. */
function dedent(lines) {
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join("\n");
}

function blocks(body, images) {
  const lines = body.split("\n");
  const out = [];
  let md = [];
  let step = 0;
  const flush = () => {
    const text = md.join("\n").trim();
    if (text) out.push({ kind: "md", text });
    md = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const directive = line.match(/^\s*:::(code|alert)(?:\{(.*)\})?\s*$/);
    if (directive) {
      flush();
      const inner = [];
      for (i += 1; i < lines.length && !/^\s*:::\s*$/.test(lines[i]); i++) inner.push(lines[i]);
      if (directive[1] === "code") out.push({ kind: "code", lang: attrs(directive[2] ?? "").language ?? "", text: dedent(inner) });
      else {
        const header = attrs(directive[2] ?? "").header;
        out.push({ kind: "note", text: `${header ? `**${header}:** ` : ""}${dedent(inner).replace(/\n+/g, " ")}` });
      }
      continue;
    }
    const image = line.match(/^\s*!\[([^\]]*)\]\((\/static\/[^)]+)\)\s*$/);
    if (image) {
      flush();
      images.add(image[2]);
      out.push({ kind: "image", alt: image[1], src: `lab-images/${images.id}/${image[2].split("/").pop()}` });
      continue;
    }
    const text = line.trimStart();
    // A heading or a rule ends the numbered steps; the next list starts again at 1.
    if (/^(#|---)/.test(text)) step = 0;
    if (/^1\.\s/.test(text)) {
      step += 1;
      md.push(text.replace(/^1\./, `${step}.`));
    } else md.push(text);
  }
  flush();
  return out;
}

for (const ws of WORKSHOPS) {
  const images = new Set();
  images.id = ws.id;
  const pages = [];
  for (const [id, path] of ws.pages) {
    const response = await fetch(`${ws.content}/content/${path}/index.en.md`);
    if (!response.ok) throw new Error(`${id}: HTTP ${response.status}`);
    const { meta, body: raw } = frontMatter(await response.text());
    let body = raw;
    for (const passage of ws.cutText[id] ?? []) {
      if (!body.includes(passage)) throw new Error(`${ws.id}/${id}: passage not found; update cutText: ${passage.slice(0, 70)}`);
      body = body.replace(passage, "");
    }
    for (const [from, to] of ws.replaceText[id] ?? []) {
      if (!body.includes(from)) throw new Error(`${ws.id}/${id}: text not found; update replaceText: ${from.slice(0, 70)}`);
      body = body.replace(from, to);
    }
    if (/CloudShell|VS ?Code|Visual Studio/i.test(body)) throw new Error(`${ws.id}/${id}: still names CloudShell or VS Code`);
    pages.push({ id, title: meta.title ?? id, source: `${ws.catalog}/${path}`, blocks: blocks(body, images) });
  }
  const outDir = new URL("../src/workshop/workshop-studio/", import.meta.url);
  await mkdir(outDir, { recursive: true });
  const content = { source: ws.catalog, license: "© Amazon Web Services, Inc. or its affiliates", commit: ws.content.split("/").pop(), pages };
  await writeFile(new URL(`${ws.id}.json`, outDir), `${JSON.stringify(content, null, 2)}\n`);

  const imageDir = new URL(`../public/lab-images/${ws.id}/`, import.meta.url);
  await mkdir(imageDir, { recursive: true });
  for (const src of images) {
    const response = await fetch(`${ws.content}${src}`);
    if (!response.ok) throw new Error(`${src}: HTTP ${response.status}`);
    await writeFile(new URL(src.split("/").pop(), imageDir), new Uint8Array(await response.arrayBuffer()));
  }
  console.log(`${ws.id}: ${pages.length} pages, ${images.size} images`);
}
