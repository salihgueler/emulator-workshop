// Writes what agents and crawlers read, after `vite build` and route-pages.mjs:
//
// - a Markdown alternate of every page: /index.md, /how-it-works.md,
//   /playground.md and /workshops/<id>.md (the whole lab, all its pages);
// - /llms.txt (the site guide for agents), /sitemap.xml and /robots.txt;
// - in every route's index.html: its own <title>, description, canonical URL
//   and a <link rel="alternate" type="text/markdown"> to its Markdown.
//
// The app is a single-page React app, so an agent that does not run JavaScript
// sees an empty <div id="root">. The Markdown files carry the same text. The
// CDN also serves them for `Accept: text/markdown` and advertises them in a
// Link header (SalihDevWorkshop stack in the salih.dev infrastructure).
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WORKSHOPS } from "../src/workshop/workshops/index.ts";

const SITE_URL = (process.env.SITE_URL ?? "https://workshop.salih.dev").replace(/\/$/, "");
const SITE = "AWS Emulator workshops";
const DESCRIPTION =
  "Hands-on AWS labs that run start to finish in a browser tab: the lab text next to a terminal with bash and the AWS CLI, answered by AWS Emulator compiled to WebAssembly. No AWS account needed.";
const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const HOW = fileURLToPath(new URL("../src/workshop/how-it-works.md", import.meta.url));
const DIAGRAM_MARKER = "<!-- diagram -->";

const DIAGRAM_TEXT = [
  "```text",
  "Built on a laptop                                   Hosted on AWS        Runs in your browser",
  "[1 AWS Emulator source] -> [2 Build] -> [3 Static files] -> [4 S3 and CloudFront] -> [5 Your browser tab]",
  "```",
].join("\n");

const absolute = (path) => (/^https?:/.test(path) ? path : `${SITE_URL}${path.startsWith("/") ? "" : "/"}${path}`);

/** One lab block as Markdown. */
function blockMarkdown(block) {
  switch (block.kind) {
    case "md":
      return block.text.trim();
    case "code":
      return `\`\`\`${block.lang || ""}\n${block.text.replace(/\n+$/, "")}\n\`\`\``;
    case "expand":
      return [`**${block.header}**`, ...block.blocks.map(blockMarkdown)].join("\n\n");
    case "image":
      return `![${block.alt}](${absolute(block.src)})`;
    case "note":
      return `> **Note:** ${block.text.trim().replace(/\n/g, "\n> ")}`;
    default:
      return "";
  }
}

function creditMarkdown(workshop) {
  const credit = workshop.credit;
  if (credit.kind === "lab") {
    return `The lab text is from [${credit.name}](${credit.url}) (source: ${credit.imported.source}, ${credit.imported.license}), shown as written. Notes marked "In this browser workshop" are this site's.`;
  }
  const refs = credit.references.map((r) => `[${r.label}](${r.url})`).join(" and ");
  return `This workshop was written for this site, following ${refs}.`;
}

function workshopMarkdown(workshop) {
  const parts = [
    `# ${workshop.title}`,
    `> ${workshop.summary}`,
    `${workshop.level}. Services: ${workshop.services.join(", ")}. Open it at ${SITE_URL}/workshops/${workshop.id}`,
    creditMarkdown(workshop),
    "You'll learn:\n\n" + workshop.learn.map((item) => `- ${item}`).join("\n"),
  ];
  workshop.pages.forEach((page, i) => {
    const url = `${SITE_URL}/workshops/${workshop.id}${i === 0 ? "" : `/${page.id}`}`;
    parts.push(`## ${i + 1}. ${page.title}\n\nPage: ${url}`);
    const note = workshop.notes[page.id];
    if (note) parts.push(`> **In this browser workshop:** ${note}`);
    for (const block of page.blocks) {
      const md = blockMarkdown(block);
      if (md) parts.push(md);
    }
  });
  return `${parts.join("\n\n")}\n`;
}

function homeMarkdown() {
  return [
    `# ${SITE}`,
    `> ${DESCRIPTION}`,
    `Read [how it works](${SITE_URL}/how-it-works) ([Markdown](${SITE_URL}/how-it-works.md)).`,
    "## Workshops",
    WORKSHOPS.map(
      (w) =>
        `- [${w.title}](${SITE_URL}/workshops/${w.id}) ([Markdown](${SITE_URL}/workshops/${w.id}.md)): ${w.summary} ${w.level}.`,
    ).join("\n"),
    "## Playground",
    `The [service playground](${SITE_URL}/playground) calls the emulator from the AWS SDK for JavaScript directly: publish an EventBridge event to an SQS queue, and read and write S3 objects and DynamoDB items.`,
  ].join("\n\n") + "\n";
}

const playgroundMarkdown = () =>
  [
    "# AWS Emulator in your browser",
    "> SQS, EventBridge, S3 and DynamoDB from AWS Emulator, compiled to WebAssembly and running in the tab.",
    "The page calls the emulator with the AWS SDK for JavaScript, through a request handler that passes each request to the emulator instead of the network. It publishes an event that an EventBridge rule routes to an SQS queue, reads the queue, and puts and gets S3 objects and DynamoDB items. Everything stays in the tab and is gone after a reload.",
    `Open it at ${SITE_URL}/playground. For the guided labs, see ${SITE_URL}/index.md.`,
  ].join("\n\n") + "\n";

function llmsTxt() {
  return [
    `# ${SITE}`,
    "",
    `> ${DESCRIPTION}`,
    "",
    "Every page is a JavaScript app. Request any page with `Accept: text/markdown`,",
    "or follow its `.md` alternate, to read the same content as Markdown.",
    "",
    "## Pages",
    "",
    `- [Workshops](${SITE_URL}/index.md): The list of workshops`,
    `- [How it works](${SITE_URL}/how-it-works.md): How the site runs AWS Emulator in the browser, and how it is built and deployed`,
    `- [Playground](${SITE_URL}/playground.md): The service playground`,
    "",
    "## Workshops",
    "",
    ...WORKSHOPS.map((w) => `- [${w.title}](${SITE_URL}/workshops/${w.id}.md): ${w.summary}`),
    "",
    "## Source",
    "",
    "- [AWS Emulator](https://github.com/aws/aws-emulator): The emulator this site compiles to WebAssembly",
    "",
  ].join("\n");
}

function sitemap(routes) {
  const urls = routes.map((r) => `  <url><loc>${SITE_URL}${r.path}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

const ROBOTS = `# Default policy: public discovery is allowed.
User-agent: *
Allow: /
Content-Signal: search=yes, ai-input=yes, ai-train=no

# User-directed retrieval and answer-search bots.
User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Claude-User
Allow: /

# Training-focused crawlers are declined.
User-agent: GPTBot
Disallow: /

User-agent: CCBot
Disallow: /

User-agent: Google-Extended
Disallow: /

User-agent: anthropic-ai
Disallow: /

Sitemap: ${SITE_URL}/sitemap.xml
`;

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Every HTML route: its file under dist, its canonical path, its Markdown and its head text. */
const routes = [
  { file: "index.html", path: "/", markdown: "/index.md", title: SITE, description: DESCRIPTION },
  {
    file: "how-it-works/index.html",
    path: "/how-it-works",
    markdown: "/how-it-works.md",
    title: `How it works · ${SITE}`,
    description: "How the site runs AWS Emulator in the browser as WebAssembly, and how it is built and deployed.",
  },
  {
    file: "playground/index.html",
    path: "/playground",
    markdown: "/playground.md",
    title: "AWS Emulator in your browser",
    description: "Call SQS, EventBridge, S3 and DynamoDB from the AWS SDK for JavaScript, answered by AWS Emulator in the tab.",
  },
  ...WORKSHOPS.flatMap((w) =>
    w.pages.map((page, i) => {
      const path = `/workshops/${w.id}${i === 0 ? "" : `/${page.id}`}`;
      return {
        file: `${path.slice(1)}/index.html`,
        path,
        markdown: `/workshops/${w.id}.md`,
        title: i === 0 ? `${w.title} · ${SITE}` : `${page.title} · ${w.title} · ${SITE}`,
        description: w.summary,
      };
    }),
  ),
];

async function write(path, text) {
  const target = join(DIST, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, text);
}

const how = (await readFile(HOW, "utf8")).replace(DIAGRAM_MARKER, DIAGRAM_TEXT);
await write("index.md", homeMarkdown());
await write("how-it-works.md", how);
await write("playground.md", playgroundMarkdown());
for (const w of WORKSHOPS) await write(`workshops/${w.id}.md`, workshopMarkdown(w));
await write("llms.txt", llmsTxt());
await write("sitemap.xml", sitemap(routes));
await write("robots.txt", ROBOTS);

const shell = await readFile(join(DIST, "index.html"), "utf8");
if (!shell.includes("<title>") || !shell.includes("</head>")) throw new Error("dist/index.html has no <title> or </head>");
for (const route of routes) {
  const head = [
    `<meta name="description" content="${escapeHtml(route.description)}" />`,
    `<link rel="canonical" href="${SITE_URL}${route.path}" />`,
    `<link rel="alternate" type="text/markdown" href="${SITE_URL}${route.markdown}" />`,
    `<link rel="help" type="text/plain" href="${SITE_URL}/llms.txt" />`,
  ].join("\n    ");
  const html = shell
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(route.title)}</title>`)
    .replace("</head>", `  ${head}\n  </head>`)
    .replace(
      '<div id="root"></div>',
      `<div id="root"></div>\n    <noscript>This page needs JavaScript. Its content as Markdown: <a href="${route.markdown}">${route.markdown}</a></noscript>`,
    );
  await write(route.file, html);
}
console.log(`agent files: ${routes.length} pages with Markdown alternates, llms.txt, sitemap.xml, robots.txt`);
