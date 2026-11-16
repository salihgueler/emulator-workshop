//! The DynamoDB reads this spike adds to the emulator: GetItem with a
//! top-level ProjectionExpression, and Query and Scan with IndexName.

use emulator_wasm::Emulator;
use serde_json::{json, Value};

async fn ddb(e: &Emulator, op: &str, body: Value) -> (u16, Value) {
    let headers = vec![
        ("content-type".to_owned(), "application/x-amz-json-1.0".to_owned()),
        ("x-amz-target".to_owned(), format!("DynamoDB_20120810.{op}")),
        (
            "authorization".to_owned(),
            "AWS4-HMAC-SHA256 Credential=AKIDTEST/20261105/us-east-1/dynamodb/aws4_request, \
             SignedHeaders=host, Signature=0"
                .to_owned(),
        ),
    ];
    let r = e
        .dispatch("POST", "/", &headers, body.to_string().into_bytes())
        .await
        .expect("request builds");
    let parsed = if r.body.is_empty() { Value::Null } else { serde_json::from_slice(&r.body).unwrap() };
    (r.status, parsed)
}

async fn ok(e: &Emulator, op: &str, body: Value) -> Value {
    let (status, out) = ddb(e, op, body).await;
    assert_eq!(status, 200, "{op}: {out}");
    out
}

async fn wait_active(e: &Emulator, table: &str) {
    for _ in 0..50 {
        let out = ok(e, "DescribeTable", json!({ "TableName": table })).await;
        let table_ok = out["Table"]["TableStatus"] == json!("ACTIVE");
        let indexes_ok = out["Table"]["GlobalSecondaryIndexes"]
            .as_array()
            .map_or(true, |all| all.iter().all(|i| i["IndexStatus"] == json!("ACTIVE")));
        if table_ok && indexes_ok {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    panic!("{table} never became ACTIVE");
}

/// A Reply-like table with a GSI on PostedBy + ReplyDateTime, and five replies.
async fn replies() -> Emulator {
    let e = Emulator::new();
    ok(
        &e,
        "CreateTable",
        json!({
            "TableName": "Reply",
            "BillingMode": "PAY_PER_REQUEST",
            "AttributeDefinitions": [
                { "AttributeName": "Id", "AttributeType": "S" },
                { "AttributeName": "ReplyDateTime", "AttributeType": "S" },
                { "AttributeName": "PostedBy", "AttributeType": "S" }
            ],
            "KeySchema": [
                { "AttributeName": "Id", "KeyType": "HASH" },
                { "AttributeName": "ReplyDateTime", "KeyType": "RANGE" }
            ],
            "GlobalSecondaryIndexes": [{
                "IndexName": "by-user",
                "KeySchema": [
                    { "AttributeName": "PostedBy", "KeyType": "HASH" },
                    { "AttributeName": "ReplyDateTime", "KeyType": "RANGE" }
                ],
                "Projection": { "ProjectionType": "KEYS_ONLY" }
            }]
        }),
    )
    .await;
    wait_active(&e, "Reply").await;
    let rows = [
        ("t1", "2015-09-15", Some("A")),
        ("t1", "2015-09-22", Some("B")),
        ("t2", "2015-09-29", Some("A")),
        ("t2", "2015-10-05", Some("A")),
        ("t3", "2015-11-01", None), // no PostedBy: not in the index
    ];
    for (id, at, by) in rows {
        let mut item = json!({ "Id": { "S": id }, "ReplyDateTime": { "S": at }, "Message": { "S": "hi" } });
        if let Some(by) = by {
            item["PostedBy"] = json!({ "S": by });
        }
        ok(&e, "PutItem", json!({ "TableName": "Reply", "Item": item })).await;
    }
    e
}

fn dates(out: &Value) -> Vec<String> {
    out["Items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["ReplyDateTime"]["S"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn get_item_returns_only_the_projected_top_level_attributes() {
    let e = replies().await;
    let key = json!({ "Id": { "S": "t1" }, "ReplyDateTime": { "S": "2015-09-15" } });
    let out = ok(
        &e,
        "GetItem",
        json!({ "TableName": "Reply", "Key": key, "ProjectionExpression": "PostedBy, #m, NotOnThisItem",
                "ExpressionAttributeNames": { "#m": "Message" } }),
    )
    .await;
    assert_eq!(out["Item"], json!({ "PostedBy": { "S": "A" }, "Message": { "S": "hi" } }));

    // A reserved word is still refused, and a nested path is still not served.
    let (status, err) = ddb(
        &e,
        "GetItem",
        json!({ "TableName": "Reply", "Key": key, "ProjectionExpression": "Views" }),
    )
    .await;
    assert_eq!(status, 400, "{err}");
    let (status, _) = ddb(
        &e,
        "GetItem",
        json!({ "TableName": "Reply", "Key": key, "ProjectionExpression": "Message.Text" }),
    )
    .await;
    assert_eq!(status, 501);
}

#[tokio::test]
async fn query_on_a_gsi_reads_only_that_users_items_in_sort_key_order() {
    let e = replies().await;
    let q = |forward: bool| {
        json!({
            "TableName": "Reply",
            "IndexName": "by-user",
            "KeyConditionExpression": "PostedBy = :u",
            "ExpressionAttributeValues": { ":u": { "S": "A" } },
            "ScanIndexForward": forward
        })
    };
    let out = ok(&e, "Query", q(true)).await;
    assert_eq!(out["Count"], json!(3));
    assert_eq!(out["ScannedCount"], json!(3));
    assert_eq!(dates(&out), ["2015-09-15", "2015-09-29", "2015-10-05"]);
    // KEYS_ONLY: the index and table key attributes, nothing else.
    let keys: Vec<&String> = out["Items"][0].as_object().unwrap().keys().collect();
    assert_eq!(keys, ["Id", "PostedBy", "ReplyDateTime"]);

    let out = ok(&e, "Query", q(false)).await;
    assert_eq!(dates(&out), ["2015-10-05", "2015-09-29", "2015-09-15"]);
}

#[tokio::test]
async fn a_gsi_query_pages_with_limit_and_resumes_from_last_evaluated_key() {
    let e = replies().await;
    let mut body = json!({
        "TableName": "Reply",
        "IndexName": "by-user",
        "KeyConditionExpression": "PostedBy = :u AND ReplyDateTime > :t",
        "ExpressionAttributeValues": { ":u": { "S": "A" }, ":t": { "S": "2015-09-01" } },
        "Limit": 2
    });
    let first = ok(&e, "Query", body.clone()).await;
    assert_eq!(dates(&first), ["2015-09-15", "2015-09-29"]);
    let lek = first["LastEvaluatedKey"].clone();
    assert_eq!(lek["PostedBy"], json!({ "S": "A" }), "{lek}");
    assert_eq!(lek["Id"], json!({ "S": "t2" }), "{lek}");

    body["ExclusiveStartKey"] = lek;
    let second = ok(&e, "Query", body).await;
    assert_eq!(dates(&second), ["2015-10-05"]);
    assert!(second.get("LastEvaluatedKey").is_none(), "{second}");
}

#[tokio::test]
async fn a_gsi_refuses_consistent_reads_and_unknown_names() {
    let e = replies().await;
    let base = json!({
        "TableName": "Reply",
        "KeyConditionExpression": "PostedBy = :u",
        "ExpressionAttributeValues": { ":u": { "S": "A" } }
    });
    let mut consistent = base.clone();
    consistent["IndexName"] = json!("by-user");
    consistent["ConsistentRead"] = json!(true);
    let (status, err) = ddb(&e, "Query", consistent).await;
    assert_eq!(status, 400);
    assert!(err.to_string().contains("Consistent reads are not supported"), "{err}");

    let mut unknown = base;
    unknown["IndexName"] = json!("nope");
    let (status, err) = ddb(&e, "Query", unknown).await;
    assert_eq!(status, 400);
    assert!(err.to_string().contains("The table does not have the specified index: nope"), "{err}");
}

#[tokio::test]
async fn a_scan_on_a_sparse_gsi_reads_only_the_items_that_carry_its_key() {
    let e = replies().await;
    // Four of the five replies have PostedBy; t3 is not in the index.
    let out = ok(&e, "Scan", json!({ "TableName": "Reply", "IndexName": "by-user" })).await;
    assert_eq!(out["Count"], json!(4), "{out}");
    assert_eq!(out["ScannedCount"], json!(4), "{out}");
    let keys: Vec<&String> = out["Items"][0].as_object().unwrap().keys().collect();
    assert_eq!(keys, ["Id", "PostedBy", "ReplyDateTime"]);

    // A filter runs after the read: ScannedCount is still the whole index.
    let out = ok(
        &e,
        "Scan",
        json!({ "TableName": "Reply", "IndexName": "by-user", "FilterExpression": "PostedBy = :u",
                "ExpressionAttributeValues": { ":u": { "S": "B" } } }),
    )
    .await;
    assert_eq!(out["Count"], json!(1), "{out}");
    assert_eq!(out["ScannedCount"], json!(4), "{out}");

    // Limit pages through the index, and ExclusiveStartKey resumes where it stopped.
    let mut body = json!({ "TableName": "Reply", "IndexName": "by-user", "Limit": 3 });
    let first = ok(&e, "Scan", body.clone()).await;
    assert_eq!(first["Count"], json!(3), "{first}");
    body["ExclusiveStartKey"] = first["LastEvaluatedKey"].clone();
    let second = ok(&e, "Scan", body).await;
    assert_eq!(second["Count"], json!(1), "{second}");
    assert!(second.get("LastEvaluatedKey").is_none(), "{second}");
    let mut seen = dates(&first);
    seen.extend(dates(&second));
    seen.sort();
    assert_eq!(seen, ["2015-09-15", "2015-09-22", "2015-09-29", "2015-10-05"]);

    let (status, err) = ddb(&e, "Scan", json!({ "TableName": "Reply", "IndexName": "nope" })).await;
    assert_eq!(status, 400);
    assert!(err.to_string().contains("The table does not have the specified index: nope"), "{err}");
}
