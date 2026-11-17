// The AWS CLI services this terminal can run: every service the AWS Emulator
// build in this tab serves. Each maps to its AWS SDK for JavaScript v3 client,
// loaded on first use so the page does not download clients nobody runs.
// The operations and their parameters come from each client's own API schemas
// (`<Operation>$` exports), so every operation the SDK has is available.

/** A loaded SDK client module, read by name: `<Operation>Command`, `<Operation>$`, the client class. */
export type SdkModule = Record<string, unknown>;

export interface ServiceSpec {
  /** The AWS CLI name: `aws <cli> <operation>`. */
  cli: string;
  title: string;
  clientClass: string;
  load: () => Promise<SdkModule>;
  /** Extra client settings the emulator needs (path-style S3, SQS queue URLs). */
  config?: Record<string, unknown>;
  /** `full`: served by the full emulator build only. */
  build?: "full";
}

export const SERVICES: ServiceSpec[] = [
  {
    cli: "dynamodb",
    title: "Amazon DynamoDB",
    clientClass: "DynamoDBClient",
    load: () => import("@aws-sdk/client-dynamodb"),
  },
  {
    cli: "dynamodbstreams",
    title: "Amazon DynamoDB Streams",
    clientClass: "DynamoDBStreamsClient",
    load: () => import("@aws-sdk/client-dynamodb-streams"),
  },
  {
    cli: "s3api",
    title: "Amazon S3",
    clientClass: "S3Client",
    load: () => import("@aws-sdk/client-s3"),
    // There is no DNS for bucket subdomains inside a tab.
    config: { forcePathStyle: true },
  },
  {
    cli: "sqs",
    title: "Amazon SQS",
    clientClass: "SQSClient",
    load: () => import("@aws-sdk/client-sqs"),
    config: { useQueueUrlAsEndpoint: false },
  },
  {
    cli: "events",
    title: "Amazon EventBridge",
    clientClass: "EventBridgeClient",
    load: () => import("@aws-sdk/client-eventbridge"),
  },
  {
    cli: "cloudwatch",
    title: "Amazon CloudWatch",
    clientClass: "CloudWatchClient",
    load: () => import("@aws-sdk/client-cloudwatch"),
  },
  {
    cli: "iam",
    title: "AWS Identity and Access Management",
    clientClass: "IAMClient",
    load: () => import("@aws-sdk/client-iam"),
  },
  {
    cli: "sts",
    title: "AWS Security Token Service",
    clientClass: "STSClient",
    load: () => import("@aws-sdk/client-sts"),
  },
  // The full build only (src/emulator/modules.ts).
  {
    cli: "lambda",
    title: "AWS Lambda",
    clientClass: "LambdaClient",
    load: () => import("@aws-sdk/client-lambda"),
    build: "full",
  },
  {
    cli: "kms",
    title: "AWS Key Management Service",
    clientClass: "KMSClient",
    load: () => import("@aws-sdk/client-kms"),
    build: "full",
  },
  {
    cli: "kinesis",
    title: "Amazon Kinesis Data Streams",
    clientClass: "KinesisClient",
    load: () => import("@aws-sdk/client-kinesis"),
    build: "full",
  },
  {
    cli: "logs",
    title: "Amazon CloudWatch Logs",
    clientClass: "CloudWatchLogsClient",
    load: () => import("@aws-sdk/client-cloudwatch-logs"),
    build: "full",
  },
  {
    cli: "cognito-idp",
    title: "Amazon Cognito user pools",
    clientClass: "CognitoIdentityProviderClient",
    load: () => import("@aws-sdk/client-cognito-identity-provider"),
    build: "full",
  },
  {
    cli: "glue",
    title: "AWS Glue",
    clientClass: "GlueClient",
    load: () => import("@aws-sdk/client-glue"),
    build: "full",
  },
];

/** Which emulator build the terminal talks to; set when a page loads one. */
let currentBuild: "small" | "full" = "small";

export function setEmulatorBuild(build: "small" | "full"): void {
  currentBuild = build;
}

/** The services the loaded emulator build serves. */
export function servicesInBuild(): ServiceSpec[] {
  return SERVICES.filter((s) => (s.build ?? "small") === "small" || currentBuild === "full");
}

/** The spec for `aws <cli>`, or `undefined` when the loaded build does not serve it. */
export function serviceInBuild(cli: string): ServiceSpec | undefined {
  const spec = SERVICE_BY_CLI.get(cli);
  return spec && servicesInBuild().includes(spec) ? spec : undefined;
}

export const SERVICE_BY_CLI = new Map(SERVICES.map((s) => [s.cli, s]));

/** `ListTables` -> `list-tables`, `GetBucketACL`-style runs of capitals kept together. */
export function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
}

/** The operations a loaded module offers, as `[cli name, API name]` pairs, sorted. */
export function operationsOf(module: SdkModule): [string, string][] {
  return Object.keys(module)
    .filter((k) => k.endsWith("Command") && k !== "Command" && typeof module[k] === "function")
    .map((k) => k.slice(0, -"Command".length))
    .filter((name) => Array.isArray(module[`${name}$`]))
    .map((name): [string, string] => [kebab(name), name])
    .sort((a, b) => a[0].localeCompare(b[0]));
}
