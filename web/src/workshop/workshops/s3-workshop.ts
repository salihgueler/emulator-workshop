// The S3 Versioning module of the "Amazon S3 Workshop" on AWS Workshop Studio
// (Data Protection Lab), imported by scripts/import-workshop-studio.mjs.
import raw from "../workshop-studio/s3-workshop.json" with { type: "json" };
import type { Imported, Page, Workshop } from "../model.ts";
import { at, checksByPage, json, ok, prints, silent, type Expect } from "./checks.ts";

const imported = raw as Imported;
const CATALOG = "https://catalog.us-east-1.prod.workshops.aws/workshops/093c6055-093f-4928-ba16-83a79874e2fe/en-US";

const GETTING_STARTED: Page = {
  id: "getting-started",
  title: "Getting started",
  source: "",
  ours: true,
  blocks: [
    {
      kind: "md",
      text: `This workshop is the **S3 Versioning** module of the [Amazon S3 Workshop](${CATALOG}) on AWS Workshop Studio, run in your browser. It is part of the workshop's Data Protection Lab.

## What you'll learn

- How a bucket behaves before versioning is on: every object has the version ID \`null\`.
- Turning versioning on, and how an overwrite then keeps the old version.
- What a delete does in a versioned bucket: it adds a delete marker instead of removing the object.
- Restoring a deleted object by removing its delete marker, and permanently deleting one version.
- A lifecycle rule that moves old versions to a cheaper storage class and expires them after 91 days.

## How this workshop runs

- At a hosted event, the workshop's account already has a bucket whose name starts with \`data-protection-versioning-\`. AWS Emulator in this tab has one too, created when the page opens. You don't need an AWS account.
- The terminal on the right is bash with the AWS CLI, in place of the event's CloudShell. Shell variables carry over between commands, so \`$versioning_bucket\` works on every page once you set it.
- Two steps ask you to paste a version ID from an earlier output. Their **Run** button looks the ID up for you; the card says which one.
- Each command has a **Run** button that runs it and checks the result against what the lab says. A ✓ means it matched.

## What is left out

- The workshop's other modules. The Security lab needs EC2, a VPC endpoint, AWS Config and Access Analyzer. Object Lock, Replication, Conditional writes, S3 Tables and S3 Metadata are not implemented in AWS Emulator, or not enforced (an object locked in compliance mode can still be deleted).
- Extra Credit 5, "Denying delete-object-version": AWS Emulator doesn't enforce bucket policies, so the delete the page expects to be refused would succeed.
- The steps that look at the bucket in the S3 console, and the tips for pasting into CloudShell. There is no console in this tab.
- The sentence about joining an AWS event account at no cost.

Start with the next page.`,
    },
  ],
};

const fromLab = imported.pages;

const noVersioning = (r: { status: number; output: string }) =>
  r.status !== 0 ? `the command failed: ${r.output.slice(0, 200)}` : r.output.includes('"Status"') ? "versioning is already on" : null;

const keys = (v: Record<string, unknown>) => (Array.isArray(v.Contents) ? v.Contents : []).map((o) => String(at(o, "Key"))).sort();
const versionsOf = (v: Record<string, unknown>, key: string) =>
  (Array.isArray(v.Versions) ? v.Versions : []).filter((o) => at(o, "Key") === key);

const EXPECTED: Record<string, Expect[]> = {
  "configure-versioning": [
    { check: prints("data-protection-versioning-"), look: "The pre-staged bucket, data-protection-versioning-…" },
    { check: ok },
    { check: prints(/^data-protection-versioning-\S+$/) },
    { check: ok },
    { check: json((v) => (typeof v.ETag === "string" ? null : "expected an ETag")) },
    { check: noVersioning, look: "No output: versioning is not on yet." },
    { check: json((v) => (keys(v).join(",") === "unversioned.txt" ? null : `expected unversioned.txt, got ${keys(v).join(", ")}`)) },
    {
      check: json((v) => (at(versionsOf(v, "unversioned.txt"), 0, "VersionId") === "null" ? null : 'expected VersionId "null"')),
      look: 'VersionId is "null".',
    },
    { check: silent },
    { check: json((v) => (v.Status === "Enabled" ? null : `expected Status Enabled, got ${String(v.Status)}`)) },
  ],
  "replace-delete": [
    { check: ok },
    { check: json((v) => (typeof v.VersionId === "string" && v.VersionId !== "null" ? null : "expected a VersionId")) },
    { check: ok },
    { check: json((v) => (typeof v.VersionId === "string" && v.VersionId !== "null" ? null : "expected a new VersionId")) },
    {
      check: json((v) =>
        keys(v).join(",") === "important.txt,unversioned.txt" ? null : `expected important.txt and unversioned.txt, got ${keys(v).join(", ")}`,
      ),
    },
    { check: json((v) => (v.ContentLength === 10 ? null : `expected ContentLength 10, got ${String(v.ContentLength)}`)) },
    { check: prints(/^Version 2$/) },
    {
      check: json((v) => {
        const versions = versionsOf(v, "important.txt");
        return versions.length === 2 && versions.filter((o) => at(o, "IsLatest") === true).length === 1
          ? null
          : `expected two versions of important.txt, one of them latest; got ${versions.length}`;
      }),
      look: "Two versions of important.txt; IsLatest marks the current one.",
    },
    { check: json((v) => (v.DeleteMarker === true ? null : "expected DeleteMarker true")) },
    { check: json((v) => (keys(v).join(",") === "unversioned.txt" ? null : `expected only unversioned.txt, got ${keys(v).join(", ")}`)) },
    {
      check: json((v) => {
        const markers = Array.isArray(v.DeleteMarkers) ? v.DeleteMarkers : [];
        return markers.length === 1 && at(markers, 0, "IsLatest") === true && versionsOf(v, "important.txt").length === 2
          ? null
          : "expected one current delete marker and both versions";
      }),
    },
  ],
  "restore-object": [
    {
      run: `aws s3api delete-object --bucket $versioning_bucket --key important.txt --version-id "$(aws s3api list-object-versions --bucket $versioning_bucket --query 'DeleteMarkers[?Key==\`important.txt\` && IsLatest].VersionId | [0]' --output text)"`,
      look: "Run fills in the version ID of important.txt's delete marker, from list-object-versions.",
      check: json((v) => (v.DeleteMarker === true ? null : "expected the delete marker to be removed (DeleteMarker true)")),
    },
    {
      check: json((v) =>
        keys(v).join(",") === "important.txt,unversioned.txt" ? null : `expected important.txt back, got ${keys(v).join(", ")}`,
      ),
      look: "important.txt is back.",
    },
  ],
  "delete-object-version": [
    { check: json((v) => (versionsOf(v, "important.txt").length === 2 ? null : "expected two versions of important.txt")) },
    {
      run: `aws s3api delete-object --bucket $versioning_bucket --key important.txt --version-id "$(aws s3api list-object-versions --bucket $versioning_bucket --query 'Versions[?Key==\`important.txt\` && IsLatest].VersionId | [0]' --output text)"`,
      look: "Run fills in the version ID of the current version of important.txt.",
      check: json((v) => (typeof v.VersionId === "string" && v.DeleteMarker === undefined ? null : "expected a version-specific delete")),
    },
    {
      check: json((v) => {
        const versions = versionsOf(v, "important.txt");
        return versions.length === 1 && at(versions, 0, "IsLatest") === true ? null : "expected one version of important.txt left";
      }),
    },
    { check: json((v) => (v.ContentLength === 10 ? null : `expected ContentLength 10, got ${String(v.ContentLength)}`)) },
    { check: prints(/^Version 1$/), look: "Version 1: the older version is current again." },
  ],
  // The page says this prints nothing. S3 now also returns the bucket's default
  // minimum size for transitions, which the AWS CLI prints, so any success counts.
  lifecycle: [{ check: ok }, { check: ok }],
};

export const S3_WORKSHOP: Workshop = {
  id: "s3-workshop",
  title: "Amazon S3 Workshop: S3 Versioning",
  level: "200 level · about 20 minutes",
  summary:
    "From the Amazon S3 Workshop on AWS Workshop Studio: turn on versioning, overwrite and delete objects, restore one from its delete marker, delete a single version, and add a lifecycle rule for old versions.",
  learn: ["Version IDs, before and after versioning", "Delete markers and restoring objects", "Deleting a specific version", "Lifecycle rules for noncurrent versions"],
  services: ["Amazon S3"],
  credit: {
    kind: "lab",
    name: "Amazon S3 Workshop (AWS Workshop Studio)",
    url: CATALOG,
    sourcePath: "",
    sourceUrl: `${CATALOG}/02-data-protection/010-versioning`,
    imported,
  },
  pages: [GETTING_STARTED, ...fromLab],
  notes: {
    "configure-versioning":
      "The bucket the lab looks for was created when this page opened, as an event's account would have it. Its name ends in random characters, like the event's.",
  },
  checks: checksByPage(fromLab, EXPECTED),
  files: [],
  programs: {},
  setup: [`aws s3api create-bucket --bucket "data-protection-versioning-$(cat /dev/urandom | tr -dc 'a-f0-9' | fold -w 8 | head -n 1)" > /dev/null`],
};
