# Third-party content

`content.json`, `data/*.json` (the lab's `sampledata.zip`) and the images in
`public/lab-images/` come from
[Hands-on Labs for Amazon DynamoDB](https://github.com/aws-samples/amazon-dynamodb-labs)
at commit `b4f86938021cc4584d32d765ea40249fa9597c12`, licensed under the Apache
License 2.0. The pages are `content/hands-on-labs/setup/index`, `create-tables`,
`load-sample-data`, `cleanup` and every page of `content/hands-on-labs/explore-cli`.

`scripts/import-lab.mjs` imports them unchanged except for three mechanical
conversions: Workshop Studio directives (`:::expand`, `:image`, `:link`,
`::alert`) become plain blocks, lab-site links become absolute URLs, and image
paths point at the copies in `public/lab-images/`.

Text about the AWS account and the Visual Studio Code environment the lab sets up
is left out, because AWS Emulator replaces both: the three environment pages
(hosted event, own account, VS Code), the Prerequisites section of Getting
Started with its Account setup subsection, the VS Code and architecture sentences
and diagram on Getting Started, and the account and CloudFormation passages on
Cleanup. Each cut is listed in `CUT_SECTIONS` and `CUT_TEXT` in the script, and
the import fails if one no longer matches the upstream text. The notes marked
"In this browser workshop" on the page are ours.

## Advanced Design Patterns for Amazon DynamoDB

`design-patterns/content.json`, the images it uses, and the files in
`design-patterns/files/` (the `.py` scripts, `lab_config.py`, the GSI JSON files
and `data/employees.csv` and `data/invoice-data.csv`) come from the same
repository and commit. The pages are every page of
`content/design-patterns/ex4gsioverload`, `ex5sparse`, `ex6compos` and
`ex7adjlists`, except `ex7adjlists/Step2`, which is a tour of the DynamoDB
console. The scripts are from the repository's `design-patterns/` folder.

The import makes the same mechanical conversions as above. Passages that send
the reader to the VS Code environment or the DynamoDB console are cut, and each
cut is listed in the `design-patterns` entry of `WORKSHOPS` in the script.

`design-patterns/scripts.ts` is our JavaScript port of the eight lab scripts the
pages run. Each port makes the same DynamoDB calls with the same keys and
prints the same lines. The two loaders send BatchWriteItem in batches of 25
instead of one PutItem per item, so the data loads in a few seconds.

## AWS developer tutorials

`tutorials/s3-cli.json` and `tutorials/cloudwatch-dashboard.json` come from
[sample-developer-tutorials](https://github.com/aws-samples/sample-developer-tutorials)
at commit `e56401c964fe15431e0f9c139d9ab88e4f77ce03`, licensed under the Apache
License 2.0. They are `tuts/003-s3-gettingstarted/s3-gettingstarted.md` and
`tuts/031-cloudwatch-dynamicdash/cloudwatch-dynamicdash.md`.

`scripts/import-tutorials.mjs` splits each file into pages at its `## `
headings and keeps the text unchanged, apart from the one change and the cuts
listed below (each is in the script, which fails if one no longer matches):

- Both tutorials: the Prerequisites section (installing the AWS CLI, account
  credentials and permissions, and costs).
- S3: the sentence about deleting resources to avoid charges, at the start of
  Clean up resources.
- S3: one change. The command that sets `BUCKET_NAME` uses the prefix `s3api-`
  in place of `amzn-s3-demo-`. The tutorial's text uses that prefix because S3
  reserves it for documentation, and S3 refuses to create a bucket with it. The
  tutorial's own script, `s3-gettingstarted.sh`, uses `s3api-`.
- CloudWatch: "Access and use the dashboard in the console", and the two
  Troubleshooting items about the console's dropdown and charts. The item on
  dashboard validation errors is kept.

## Written for this site

`workshops/sqs-eventbridge.ts` ("Route events to a queue with EventBridge and
SQS") is our own text. It follows the Amazon SQS Developer Guide and the Amazon
EventBridge User Guide.

## The terminal's shell

The terminal's bash is [just-bash](https://github.com/vercel-labs/just-bash)
3.6.0 by Vercel Labs, licensed under the Apache License 2.0.

## The AWS CLI and Pyodide

`public/cli/` (built by `scripts/pack-cli.mjs`) holds the
[AWS CLI](https://github.com/aws/aws-cli) 2.43.5 with its bundled botocore and
s3transfer (Apache License 2.0), with the service models cut to the services in
this build and the help examples left out; its dependencies docutils (public
domain, BSD and GPL parts), colorama (BSD), jmespath (MIT), ruamel.yaml (MIT),
prompt_toolkit (BSD), distro (Apache 2.0), wcwidth (MIT), python-dateutil
(Apache 2.0 and BSD), six (MIT) and urllib3 (MIT); and
[Pyodide](https://github.com/pyodide/pyodide) 0.29.0 (Mozilla Public License
2.0) with CPython (PSF License), OpenSSL 1.1.1 (OpenSSL and SSLeay licenses) and
SQLite (public domain). Their code is not changed;
`src/emulator/awscli/runtime.ts` adjusts how the CLI runs at load time. The AWS
CLI's awscrt dependency is replaced by a stand-in written for this site
(`web/cli/awscrt`).
