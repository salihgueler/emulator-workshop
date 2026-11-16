// "Getting started with Amazon S3 using the AWS CLI", from aws-samples/sample-developer-tutorials.
import raw from "../tutorials/s3-cli.json" with { type: "json" };
import type { Imported, Page, Workshop } from "../model.ts";
import { at, checksByPage, either, json, ok, prints, type Expect } from "./checks.ts";

const imported = raw as Imported;

const GETTING_STARTED: Page = {
  id: "getting-started",
  title: "Getting started",
  source: "",
  ours: true,
  blocks: [
    {
      kind: "md",
      text: `This workshop is the tutorial **Getting started with Amazon S3 using the AWS CLI** from the [AWS developer tutorials](https://github.com/aws-samples/sample-developer-tutorials/tree/main/tuts/003-s3-gettingstarted), run in your browser.

## What you'll learn

- Creating a bucket, uploading an object, and downloading it again with \`aws s3api\`.
- Using key prefixes such as \`backup/\` to organize objects like folders.
- Turning on versioning, so a second upload of the same key keeps the first one as an older version.
- Setting default encryption, blocking public access, and tagging a bucket.
- Deleting every version of every object, then the bucket, with a shell loop.

## How this workshop runs

- The terminal on the right is bash with the AWS CLI, and AWS Emulator answers the S3 calls inside this tab. You don't need an AWS account.
- Shell variables carry over between commands, as in a real terminal. The first command sets \`BUCKET_NAME\`, and every later command uses it.
- Each command has a **Run** button that runs it and checks the result against what the tutorial says. A ✓ means it matched.
- You can type your own commands too, for example \`aws s3 ls\` or \`aws s3api head-object --bucket "$BUCKET_NAME" --key sample.txt\`.

## What is left out

The tutorial's Prerequisites section is about installing the AWS CLI and setting up an account with S3 permissions. The terminal here already has both, so that section is left out, along with one sentence about avoiding charges.

Start with the next page.`,
    },
  ],
};

const fromLab = imported.pages;

const etag = json((v) => (typeof v.ETag === "string" ? null : "expected an ETag"));

const EXPECTED: Record<string, Expect[]> = {
  "create-your-first-s3-bucket": [
    {
      check: prints(/Using bucket name: s3api-[0-9a-f]{12}\n/, "Using region: us-east-1"),
      look: "A bucket name ending in 12 random hex characters, and the Region us-east-1.",
    },
    {
      check: json((v) =>
        typeof v.Location === "string" && /^\/s3api-[0-9a-f]{12}$/.test(v.Location) ? null : `unexpected Location: ${String(v.Location)}`,
      ),
      look: "The bucket's location, /s3api-…",
    },
    {
      check: either,
      look: "This one is for Regions other than us-east-1. The terminal is in us-east-1, where S3 refuses a us-east-1 location constraint, so an error is expected here.",
    },
  ],
  "upload-an-object": [{ check: ok }, { check: etag, look: "An ETag for the new object." }],
  "download-and-verify-objects": [
    {
      check: json((v) => (v.ContentLength === 74 ? null : `expected ContentLength 74, got ${String(v.ContentLength)}`)),
      look: "ContentLength 74, the size of sample.txt. The file is now downloaded-sample.txt (try cat downloaded-sample.txt).",
    },
  ],
  "copy-an-object-to-a-folder-prefix": [
    { check: json((v) => (typeof at(v, "CopyObjectResult", "ETag") === "string" ? null : "expected CopyObjectResult.ETag")) },
  ],
  "enable-versioning": [
    { check: ok },
    { check: ok },
    { check: etag, look: "With versioning on, the response also has a VersionId." },
  ],
  "configure-default-encryption": [{ check: ok }],
  "block-public-access": [{ check: ok }],
  "add-tags-to-your-bucket": [
    { check: ok },
    {
      check: json((v) => {
        const tags = at(v, "TagSet");
        const pairs = Array.isArray(tags) ? tags.map((t) => `${String(at(t, "Key"))}=${String(at(t, "Value"))}`).sort() : [];
        return pairs.join(",") === "Environment=Tutorial,Project=S3-GettingStarted" ? null : `unexpected tags: ${pairs.join(", ")}`;
      }),
    },
  ],
  "list-objects-and-versions": [
    {
      check: json((v) => {
        const keys = (Array.isArray(v.Contents) ? v.Contents : []).map((o) => String(at(o, "Key"))).sort();
        return keys.join(",") === "backup/sample.txt,sample.txt" ? null : `expected backup/sample.txt and sample.txt, got ${keys.join(", ")}`;
      }),
      look: "Two objects: sample.txt and backup/sample.txt.",
    },
    {
      check: json((v) => {
        const versions = (Array.isArray(v.Versions) ? v.Versions : []).filter((o) => at(o, "Key") === "sample.txt");
        return versions.length === 2 ? null : `expected two versions of sample.txt, got ${versions.length}`;
      }),
      look: "Two versions of sample.txt, and one of backup/sample.txt.",
    },
  ],
  "clean-up-resources": [
    { check: ok, look: "One delete-object response per version." },
    { check: ok },
    { check: ok },
  ],
};

export const S3_CLI: Workshop = {
  id: "s3-cli",
  title: "Getting started with Amazon S3 using the AWS CLI",
  level: "100 level · about 20 minutes",
  summary:
    "Create a bucket, upload, download and copy objects, turn on versioning and default encryption, block public access, tag the bucket, and clean up every version.",
  learn: [
    "Buckets, objects and key prefixes",
    "Versioning and object versions",
    "Default encryption and Block Public Access",
    "Cleaning up a versioned bucket with a shell loop",
  ],
  services: ["Amazon S3"],
  credit: {
    kind: "lab",
    name: "AWS developer tutorials: Getting started with Amazon S3",
    url: "https://github.com/aws-samples/sample-developer-tutorials/tree/main/tuts/003-s3-gettingstarted",
    sourcePath: "tuts/003-s3-gettingstarted",
    imported,
  },
  pages: [GETTING_STARTED, ...fromLab],
  notes: {
    "create-your-first-s3-bucket":
      "The terminal's Region is us-east-1, so the first create-bucket command is the one for you. The second one is refused with InvalidLocationConstraint, as in real S3.",
  },
  checks: checksByPage(fromLab, EXPECTED),
  files: [],
  programs: {},
};
