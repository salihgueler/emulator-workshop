//! The demo flow, natively: a rule on the default bus routes a matching event to
//! an SQS queue, and a non-matching event is not delivered.

use emulator_wasm::Emulator;
use serde_json::{json, Value};

const REGION: &str = "us-east-1";

async fn rpc(
    emulator: &Emulator,
    signing_name: &str,
    target: &str,
    json_version: &str,
    body: &Value,
) -> (u16, Value) {
    let headers = vec![
        ("host".to_owned(), format!("{signing_name}.{REGION}.amazonaws.com")),
        ("content-type".to_owned(), format!("application/x-amz-json-{json_version}")),
        ("x-amz-target".to_owned(), target.to_owned()),
        (
            "authorization".to_owned(),
            format!(
                "AWS4-HMAC-SHA256 Credential=AKIDTEST/20261104/{REGION}/{signing_name}/aws4_request, \
                 SignedHeaders=host, Signature=0000"
            ),
        ),
    ];
    let response = emulator
        .dispatch("POST", "/", &headers, body.to_string().into_bytes())
        .await
        .expect("request builds");
    let parsed = if response.body.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&response.body).expect("JSON body")
    };
    (response.status, parsed)
}

async fn sqs(e: &Emulator, op: &str, body: Value) -> Value {
    let (status, out) = rpc(e, "sqs", &format!("AmazonSQS.{op}"), "1.0", &body).await;
    assert_eq!(status, 200, "{op}: {out}");
    out
}

async fn events(e: &Emulator, op: &str, body: Value) -> Value {
    let (status, out) = rpc(e, "events", &format!("AWSEvents.{op}"), "1.1", &body).await;
    assert_eq!(status, 200, "{op}: {out}");
    out
}

#[tokio::test]
async fn a_matching_event_lands_in_the_queue() {
    let e = Emulator::new();

    let url = sqs(&e, "CreateQueue", json!({ "QueueName": "orders" })).await["QueueUrl"]
        .as_str()
        .unwrap()
        .to_owned();
    let arn = sqs(
        &e,
        "GetQueueAttributes",
        json!({ "QueueUrl": url, "AttributeNames": ["QueueArn"] }),
    )
    .await["Attributes"]["QueueArn"]
        .as_str()
        .unwrap()
        .to_owned();

    let rule = events(
        &e,
        "PutRule",
        json!({
            "Name": "order-placed",
            "EventPattern": json!({ "source": ["shop.orders"], "detail-type": ["OrderPlaced"] }).to_string(),
        }),
    )
    .await;
    // The queue's own policy governs a delivery to it, as in AWS: EventBridge sends as
    // events.amazonaws.com, so the queue grants that principal sqs:SendMessage from this rule.
    let policy = json!({
        "Version": "2012-10-17",
        "Statement": [{
            "Effect": "Allow",
            "Principal": { "Service": "events.amazonaws.com" },
            "Action": "sqs:SendMessage",
            "Resource": arn,
            "Condition": { "ArnEquals": { "aws:SourceArn": rule["RuleArn"] } },
        }],
    });
    sqs(
        &e,
        "SetQueueAttributes",
        json!({ "QueueUrl": url, "Attributes": { "Policy": policy.to_string() } }),
    )
    .await;
    events(
        &e,
        "PutTargets",
        json!({ "Rule": "order-placed", "Targets": [{ "Id": "orders-queue", "Arn": arn }] }),
    )
    .await;

    let put = events(
        &e,
        "PutEvents",
        json!({ "Entries": [
            { "Source": "shop.orders", "DetailType": "OrderPlaced", "Detail": "{\"orderId\":42}" },
            { "Source": "shop.payments", "DetailType": "PaymentTaken", "Detail": "{\"orderId\":42}" }
        ] }),
    )
    .await;
    assert_eq!(put["FailedEntryCount"], json!(0), "{put}");

    let received = sqs(
        &e,
        "ReceiveMessage",
        json!({ "QueueUrl": url, "MaxNumberOfMessages": 10 }),
    )
    .await;
    let messages = received["Messages"].as_array().cloned().unwrap_or_default();
    assert_eq!(messages.len(), 1, "only the matching event is delivered: {received}");
    let envelope: Value = serde_json::from_str(messages[0]["Body"].as_str().unwrap()).unwrap();
    assert_eq!(envelope["source"], json!("shop.orders"));
    assert_eq!(envelope["detail"]["orderId"], json!(42));
}
