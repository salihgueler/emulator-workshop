//! S3 lifecycle rules the Amazon S3 Workshop's versioning lab sets: a
//! noncurrent-version transition with `NoncurrentDays` 0 is accepted (its
//! documentation, unlike `NoncurrentVersionExpiration`'s, does not require a
//! non-zero value), while a negative one is still refused.

use emulator_wasm::Emulator;

fn headers() -> Vec<(String, String)> {
    vec![
        ("host".to_owned(), "emulator.invalid".to_owned()),
        ("content-type".to_owned(), "application/xml".to_owned()),
        (
            "authorization".to_owned(),
            "AWS4-HMAC-SHA256 Credential=AKIDTEST/20261106/us-east-1/s3/aws4_request, \
             SignedHeaders=host, Signature=0"
                .to_owned(),
        ),
    ]
}

async fn s3(e: &Emulator, method: &str, uri: &str, body: &str) -> (u16, String) {
    let r = e
        .dispatch(method, uri, &headers(), body.as_bytes().to_vec())
        .await
        .expect("request builds");
    (r.status, String::from_utf8_lossy(&r.body).into_owned())
}

fn lifecycle(noncurrent_days: i64) -> String {
    format!(
        "<LifecycleConfiguration xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">\
           <Rule><ID>gir</ID><Filter><Prefix>example/</Prefix></Filter><Status>Enabled</Status>\
             <NoncurrentVersionTransition><NoncurrentDays>{noncurrent_days}</NoncurrentDays>\
               <StorageClass>GLACIER_IR</StorageClass></NoncurrentVersionTransition>\
           </Rule>\
         </LifecycleConfiguration>"
    )
}

#[tokio::test]
async fn a_noncurrent_transition_after_zero_days_is_accepted_and_a_negative_one_is_not() {
    let e = Emulator::new();
    let (status, body) = s3(&e, "PUT", "/lab-bucket", "").await;
    assert_eq!(status, 200, "{body}");

    let (status, body) = s3(&e, "PUT", "/lab-bucket?lifecycle", &lifecycle(0)).await;
    assert_eq!(status, 200, "{body}");
    let (status, body) = s3(&e, "GET", "/lab-bucket?lifecycle", "").await;
    assert_eq!(status, 200, "{body}");
    assert!(body.contains("<NoncurrentDays>0</NoncurrentDays>"), "{body}");

    let (status, body) = s3(&e, "PUT", "/lab-bucket?lifecycle", &lifecycle(-1)).await;
    assert_eq!(status, 400, "{body}");
    assert!(body.contains("must be 0 or a positive integer"), "{body}");
}
