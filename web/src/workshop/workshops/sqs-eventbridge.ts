// "Route events to a queue with Amazon EventBridge and Amazon SQS": written for this
// site, since no published lab covers these two services from the AWS CLI. It follows
// the SQS Developer Guide and the EventBridge User Guide.
import type { Block, Page, Workshop } from "../model.ts";
import { at, checksByPage, json, ok, prints, silent, type Expect } from "./checks.ts";

const md = (text: string): Block => ({ kind: "md", text });
const sh = (text: string): Block => ({ kind: "code", lang: "bash", text });
const page = (id: string, title: string, blocks: Block[]): Page => ({ id, title, source: "", ours: true, blocks });

const PAGES: Page[] = [
  page("getting-started", "Getting started", [
    md(`In this workshop you build a small event-driven flow from the AWS CLI. A shop publishes events such as "order placed" and "order shipped" to Amazon EventBridge. A rule picks out the "order placed" events and delivers them to an Amazon SQS queue, where an order service would read them.

## What you'll learn

- Creating an SQS queue, and finding its URL and ARN.
- Sending, receiving and deleting messages, and what the visibility timeout does to a message you have received but not deleted.
- Writing an EventBridge event pattern, and testing it against an event before you rely on it.
- Giving EventBridge permission to send to a queue with a queue policy, and adding the queue as a rule's target.
- Publishing events with \`put-events\` and reading the ones the rule routed.

## How this workshop runs

- The terminal on the right is bash with the AWS CLI, and AWS Emulator answers the SQS and EventBridge calls inside this tab. You don't need an AWS account.
- Shell variables carry over between commands. The first page stores the queue's URL and ARN in \`QUEUE_URL\` and \`QUEUE_ARN\`, and later pages use them.
- Each command has a **Run** button that runs it and checks the result. A ✓ means it did what the page says.
- This workshop was written for this site, following the [Amazon SQS Developer Guide](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/welcome.html) and the [Amazon EventBridge User Guide](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-what-is.html). The other workshops here are published labs.

Start with the next page.`),
  ]),
  page("create-queue", "Create a queue", [
    md(`A queue holds messages until a consumer receives and deletes them. Create a standard queue named \`orders\`:`),
    sh(`aws sqs create-queue --queue-name orders`),
    md(`The response is the queue URL. SQS commands take the URL (\`--queue-url\`); other services, such as EventBridge and IAM policies, refer to the queue by its ARN. Store both in shell variables for the rest of the workshop:`),
    sh(`QUEUE_URL=$(aws sqs get-queue-url --queue-name orders --query QueueUrl --output text)
QUEUE_ARN=$(aws sqs get-queue-attributes --queue-url "$QUEUE_URL" --attribute-names QueueArn --query Attributes.QueueArn --output text)
echo "Queue URL: $QUEUE_URL"
echo "Queue ARN: $QUEUE_ARN"`),
    md(`\`--query\` picks one value out of the response, and \`--output text\` prints it without JSON quotes, so it can go straight into a variable.`),
  ]),
  page("send-receive", "Send and receive a message", [
    md(`Send a message to the queue:`),
    sh(`aws sqs send-message --queue-url "$QUEUE_URL" --message-body "Order 1001 placed"`),
    md(`SQS returns a message ID and an MD5 digest of the body, which a client can use to check that the body arrived intact.

Now receive it, as a consumer would. \`tee\` prints the response and also saves it to \`message.json\`, which the next page uses:`),
    sh(`aws sqs receive-message --queue-url "$QUEUE_URL" --visibility-timeout 30 | tee message.json`),
    md(`Receiving a message does not remove it from the queue. SQS hides it for the visibility timeout (30 seconds here), so that no other consumer processes it at the same time. Try to receive again:`),
    sh(`aws sqs receive-message --queue-url "$QUEUE_URL"`),
    md(`There is no output: the only message is hidden. The queue's attributes show where it is. \`ApproximateNumberOfMessagesNotVisible\` counts messages that have been received and not yet deleted:`),
    sh(`aws sqs get-queue-attributes --queue-url "$QUEUE_URL" --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible`),
    md(`If the consumer doesn't delete the message before the timeout ends, the message becomes visible again and another receive gets it. That is how SQS retries work when a consumer fails partway through.`),
  ]),
  page("delete-message", "Delete the message", [
    md(`A consumer deletes a message once it has processed it, using the receipt handle from that receive. The receipt handle is in \`message.json\`; \`jq\` reads it out:`),
    sh(`RECEIPT=$(jq -r '.Messages[0].ReceiptHandle' message.json)
aws sqs delete-message --queue-url "$QUEUE_URL" --receipt-handle "$RECEIPT"`),
    md(`Check the queue again. This time, ask for all attributes. Both message counts are now 0, and the list also shows the queue's settings, such as \`VisibilityTimeout\` (the default for receives that don't set one) and \`MessageRetentionPeriod\` (how long SQS keeps a message that is never deleted, 4 days by default):`),
    sh(`aws sqs get-queue-attributes --queue-url "$QUEUE_URL" --attribute-names All`),
  ]),
  page("create-rule", "Create an EventBridge rule", [
    md(`EventBridge receives events on an event bus. Every account has a bus named \`default\`. A rule on the bus has an event pattern, and EventBridge sends each event that matches the pattern to the rule's targets.

An event pattern lists the fields to match, each with the values it accepts. This rule matches events whose \`source\` is \`shop.orders\` and whose \`detail-type\` is \`OrderPlaced\`. Fields that the pattern doesn't name can have any value. The command stores the rule's ARN for the queue policy on the next page:`),
    sh(`RULE_ARN=$(aws events put-rule --name order-placed \\
    --event-pattern '{"source": ["shop.orders"], "detail-type": ["OrderPlaced"]}' \\
    --query RuleArn --output text)
echo "Rule ARN: $RULE_ARN"`),
    md(`Before a rule goes live, you can check its pattern against a sample event with \`test-event-pattern\`. This event is an order being placed, so the pattern matches:`),
    sh(`aws events test-event-pattern \\
    --event-pattern '{"source": ["shop.orders"], "detail-type": ["OrderPlaced"]}' \\
    --event '{"id": "1", "account": "123456789012", "source": "shop.orders", "time": "2026-01-01T00:00:00Z", "region": "us-east-1", "resources": [], "detail-type": "OrderPlaced", "detail": {"orderId": "1002"}}'`),
    md(`The same pattern against a shipping event doesn't match, because its \`detail-type\` is \`OrderShipped\`:`),
    sh(`aws events test-event-pattern \\
    --event-pattern '{"source": ["shop.orders"], "detail-type": ["OrderPlaced"]}' \\
    --event '{"id": "2", "account": "123456789012", "source": "shop.orders", "time": "2026-01-01T00:00:00Z", "region": "us-east-1", "resources": [], "detail-type": "OrderShipped", "detail": {"orderId": "1001"}}'`),
  ]),
  page("add-target", "Send matching events to the queue", [
    md(`EventBridge needs permission to send messages to the queue. You grant it with a queue policy: a resource-based policy that allows the EventBridge service principal, \`events.amazonaws.com\`, to call \`sqs:SendMessage\` on this queue. The condition limits that to events sent by this rule.

Write the policy to a file. The heredoc fills in \`$QUEUE_ARN\` and \`$RULE_ARN\` from the variables you set earlier:`),
    sh(`cat > policy.json << EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Service": "events.amazonaws.com" },
      "Action": "sqs:SendMessage",
      "Resource": "$QUEUE_ARN",
      "Condition": { "ArnEquals": { "aws:SourceArn": "$RULE_ARN" } }
    }
  ]
}
EOF
cat policy.json`),
    md(`The queue's \`Policy\` attribute takes the policy as a JSON string. \`jq\` wraps the file's text into the \`{"Policy": "..."}\` map that \`set-queue-attributes\` expects:`),
    sh(`aws sqs set-queue-attributes --queue-url "$QUEUE_URL" \\
    --attributes "$(jq -n --arg policy "$(cat policy.json)" '{Policy: $policy}')"`),
    md(`Now add the queue as the rule's target. Each target has an ID that is unique within the rule:`),
    sh(`aws events put-targets --rule order-placed --targets "Id=orders-queue,Arn=$QUEUE_ARN"`),
    md(`\`FailedEntryCount\` is 0, so the target was added. List the rule's targets to see it:`),
    sh(`aws events list-targets-by-rule --rule order-placed`),
  ]),
  page("send-events", "Publish events", [
    md(`Publish two events to the default bus: one order placed and one order shipped. \`Detail\` is the event's own data, passed as a JSON string:`),
    sh(`aws events put-events --entries '[
    {"Source": "shop.orders", "DetailType": "OrderPlaced", "Detail": "{\\"orderId\\": \\"1002\\", \\"total\\": 42.50}"},
    {"Source": "shop.orders", "DetailType": "OrderShipped", "Detail": "{\\"orderId\\": \\"1001\\"}"}
]'`),
    md(`EventBridge gives each entry an event ID. Only the first event matches the rule, so only it goes to the queue. Receive up to 10 messages and print their bodies. The body is the whole event as JSON, so \`jq\` formats it:`),
    sh(`aws sqs receive-message --queue-url "$QUEUE_URL" --max-number-of-messages 10 \\
    --query 'Messages[].Body' --output text | jq .`),
    md(`There is one event: \`OrderPlaced\` for order 1002, with the \`Detail\` you sent as its \`detail\` field. EventBridge added the event's \`id\`, \`time\`, \`account\` and \`region\`. The \`OrderShipped\` event matched no rule, so EventBridge didn't deliver it anywhere.`),
  ]),
  page("clean-up", "Clean up", [
    md(`A rule's targets must be removed before the rule can be deleted:`),
    sh(`aws events remove-targets --rule order-placed --ids orders-queue`),
    sh(`aws events delete-rule --name order-placed`),
    md(`Delete the queue. Its messages go with it:`),
    sh(`aws sqs delete-queue --queue-url "$QUEUE_URL"`),
    md(`And remove the local files:`),
    sh(`rm -f message.json policy.json`),
  ]),
];

const count = (r: unknown, name: string) => at(r, "Attributes", name);

const EXPECTED: Record<string, Expect[]> = {
  "create-queue": [
    { check: json((v) => (String(v.QueueUrl ?? "").endsWith("/orders") ? null : "expected a queue URL ending in /orders")) },
    { check: prints(/Queue URL: \S+\/orders\n/, /Queue ARN: arn:aws:sqs:us-east-1:\d{12}:orders/) },
  ],
  "send-receive": [
    { check: json((v) => (typeof v.MessageId === "string" ? null : "expected a MessageId")) },
    {
      check: json((v) => (at(v, "Messages", 0, "Body") === "Order 1001 placed" ? null : "expected the message Order 1001 placed")),
      look: "The message, with its ReceiptHandle.",
    },
    { check: silent, look: "No output: the message is hidden while it is in flight." },
    {
      check: json((v) =>
        count(v, "ApproximateNumberOfMessages") === "0" && count(v, "ApproximateNumberOfMessagesNotVisible") === "1"
          ? null
          : `expected 0 visible and 1 in flight, got ${JSON.stringify(v.Attributes)}`,
      ),
      look: "0 messages visible, 1 not visible.",
    },
  ],
  "delete-message": [
    { check: ok },
    {
      check: json((v) =>
        count(v, "ApproximateNumberOfMessages") === "0" && count(v, "ApproximateNumberOfMessagesNotVisible") === "0"
          ? null
          : `expected no messages, got ${JSON.stringify(v.Attributes)}`,
      ),
      look: "Both message counts are 0.",
    },
  ],
  "create-rule": [
    { check: prints(/Rule ARN: arn:aws:events:us-east-1:\d{12}:rule\/order-placed/) },
    { check: json((v) => (v.Result === true ? null : "expected Result true")), look: "Result: true." },
    { check: json((v) => (v.Result === false ? null : "expected Result false")), look: "Result: false." },
  ],
  "add-target": [
    { check: prints('"Service": "events.amazonaws.com"', /"Resource": "arn:aws:sqs:/, /"aws:SourceArn": "arn:aws:events:/) },
    { check: ok },
    { check: json((v) => (v.FailedEntryCount === 0 ? null : `FailedEntryCount is ${String(v.FailedEntryCount)}`)) },
    {
      check: json((v) =>
        at(v, "Targets", 0, "Id") === "orders-queue" && String(at(v, "Targets", 0, "Arn")).endsWith(":orders")
          ? null
          : "expected the orders-queue target",
      ),
    },
  ],
  "send-events": [
    {
      check: json((v) =>
        v.FailedEntryCount === 0 && Array.isArray(v.Entries) && v.Entries.length === 2 ? null : "expected two entries and no failures",
      ),
    },
    {
      check: (r) => {
        if (r.status !== 0) return `the command failed: ${r.output.slice(0, 200)}`;
        if (!r.output.includes('"detail-type": "OrderPlaced"') || !r.output.includes('"orderId": "1002"')) return "expected the OrderPlaced event for order 1002";
        return r.output.includes("OrderShipped") ? "the OrderShipped event should not reach the queue" : null;
      },
      look: "Only the OrderPlaced event.",
    },
  ],
  "clean-up": [
    { check: json((v) => (v.FailedEntryCount === 0 ? null : "the target was not removed")) },
    { check: ok },
    { check: ok },
    { check: ok },
  ],
};

export const SQS_EVENTBRIDGE: Workshop = {
  id: "sqs-eventbridge",
  title: "Route events to a queue with EventBridge and SQS",
  level: "200 level · about 25 minutes",
  summary:
    "Create an SQS queue, send and receive messages, then route matching events from an EventBridge rule to the queue with a queue policy and a target.",
  learn: [
    "Queue URLs, ARNs and the visibility timeout",
    "Receiving and deleting messages",
    "Event patterns and test-event-pattern",
    "Queue policies and rule targets",
  ],
  services: ["Amazon SQS", "Amazon EventBridge"],
  credit: {
    kind: "ours",
    references: [
      { label: "the Amazon SQS Developer Guide", url: "https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/welcome.html" },
      { label: "the Amazon EventBridge User Guide", url: "https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-what-is.html" },
    ],
  },
  pages: PAGES,
  notes: {},
  checks: checksByPage(PAGES, EXPECTED),
  files: [],
  programs: {},
};
