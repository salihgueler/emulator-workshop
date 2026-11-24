// Every workshop the platform offers, in the order the picker lists them.
import type { Workshop } from "../model.ts";
import { CLOUDWATCH_DASHBOARD } from "./cloudwatch-dashboard.ts";
import { DESIGN_PATTERNS } from "./design-patterns.ts";
import { EXPLORE_CLI } from "./explore-cli.ts";
import { LAMBDA_CLI } from "./lambda-cli.ts";
import { S3_CLI } from "./s3-cli.ts";
import { SQS_EVENTBRIDGE } from "./sqs-eventbridge.ts";

export const WORKSHOPS: Workshop[] = [EXPLORE_CLI, DESIGN_PATTERNS, S3_CLI, SQS_EVENTBRIDGE, CLOUDWATCH_DASHBOARD, LAMBDA_CLI];

export const WORKSHOP_BY_ID = new Map(WORKSHOPS.map((w) => [w.id, w]));
