//! The JSON wire the WASI exports speak, driven natively.

use base64::Engine as _;
use emulator_wasm::BlockingEmulator;
use serde_json::{json, Value};

fn call(e: &BlockingEmulator, target: &str, signing: &str, version: &str, body: Value) -> Value {
    let b64 = base64::engine::general_purpose::STANDARD;
    let request = json!({
        "method": "POST",
        "uri": "/",
        "headers": {
            "content-type": format!("application/x-amz-json-{version}"),
            "x-amz-target": target,
            "authorization": format!(
                "AWS4-HMAC-SHA256 Credential=AKIDTEST/20261104/us-east-1/{signing}/aws4_request, SignedHeaders=host, Signature=0"
            ),
        },
        "body": b64.encode(body.to_string()),
    });
    let out: Value = serde_json::from_slice(&e.handle_json(request.to_string().as_bytes())).unwrap();
    assert_eq!(out["status"], json!(200), "{target}: {out}");
    serde_json::from_slice(&b64.decode(out["body"].as_str().unwrap()).unwrap()).unwrap()
}

#[test]
fn the_wire_serves_create_queue() {
    let e = BlockingEmulator::new();
    let out = call(&e, "AmazonSQS.CreateQueue", "sqs", "1.0", json!({ "QueueName": "wire" }));
    assert!(out["QueueUrl"].as_str().unwrap().ends_with("/wire"), "{out}");
}

#[test]
fn an_unreadable_request_is_a_400_not_a_panic() {
    let e = BlockingEmulator::new();
    let out: Value = serde_json::from_slice(&e.handle_json(b"not json")).unwrap();
    assert_eq!(out["status"], json!(400));
}
