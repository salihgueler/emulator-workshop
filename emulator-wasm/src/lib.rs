//! A two-service AWS Emulator (SQS + EventBridge) that runs in-process.
//!
//! The native API ([`Emulator::dispatch`]) is what the tests drive. Built for
//! `wasm32-wasip1`, the same emulator is exposed through a few WASI exports
//! (`input_buffer`, `handle`, `output_ptr`, `reset`) that speak a small JSON wire
//! ([`BlockingEmulator::handle_json`]). In a browser, a WASI shim supplies the clock
//! and randomness, and an AWS SDK for JavaScript client sends its requests here
//! through a custom request handler, with no server and no network.

use smithy_server_runtime::MultiServiceRouter;
use std::sync::Arc;

/// One HTTP response from the emulator, in plain types.
#[derive(Debug, Clone)]
pub struct EmulatorResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

/// One in-memory emulator. Every call on the same value shares state.
#[derive(Clone)]
pub struct Emulator {
    router: MultiServiceRouter,
}

impl Default for Emulator {
    fn default() -> Self {
        Self::new()
    }
}

impl Emulator {
    /// A fresh emulator with SQS, EventBridge, STS, IAM, S3, DynamoDB, DynamoDB
    /// Streams and CloudWatch mounted on one engine.
    /// Request authentication is off, so any SigV4 signature is accepted.
    pub fn new() -> Self {
        let engine = Arc::new(engine::InMemoryEngine::new());
        let mut router = MultiServiceRouter::new();
        router.register_service(service_com_amazonaws_sqs_amazonsqs::EmulatedService::new(engine.clone()));
        router.register_service(
            service_com_amazonaws_eventbridge_awsevents::EmulatedService::new(engine.clone()),
        );
        router.register_service(
            service_com_amazonaws_sts_awssecuritytokenservicev20110615::EmulatedService::new(
                engine.clone(),
            ),
        );
        router.register_service(
            service_com_amazonaws_iam_awsidentitymanagementv20100508::EmulatedService::new(
                engine.clone(),
            ),
        );
        router.register_service(service_com_amazonaws_s3_amazons3::EmulatedService::new(engine.clone()));
        router.register_service(
            service_com_amazonaws_dynamodb_dynamodb_20120810::EmulatedService::new(engine.clone()),
        );
        router.register_service(
            service_com_amazonaws_dynamodbstreams_dynamodbstreams_20120810::EmulatedService::new(
                engine.clone(),
            ),
        );
        router.register_service(
            service_com_amazonaws_cloudwatch_graniteserviceversion20100801::EmulatedService::new(
                engine.clone(),
            ),
        );
        // The full build: Lambda, and the services the site's services link to.
        #[cfg(emulator_full)]
        {
            router.register_service(
                service_com_amazonaws_lambda_awsgirapiservice::EmulatedService::new(engine.clone()),
            );
            router.register_service(service_com_amazonaws_kms_trentservice::EmulatedService::new(
                engine.clone(),
            ));
            router.register_service(
                service_com_amazonaws_kinesis_kinesis_20131202::EmulatedService::new(engine.clone()),
            );
            router.register_service(
                service_com_amazonaws_cloudwatchlogs_logs_20140328::EmulatedService::new(
                    engine.clone(),
                ),
            );
            router.register_service(
                service_com_amazonaws_cognitoidentityprovider_awscognitoidentityproviderservice::EmulatedService::new(
                    engine.clone(),
                ),
            );
            router.register_service(service_com_amazonaws_glue_awsglue::EmulatedService::new(
                engine.clone(),
            ));
        }
        router.set_request_authentication(false);
        Self { router }
    }

    /// Serve one request. Header names and values that are not valid HTTP are
    /// dropped instead of failing the whole request.
    pub async fn dispatch(
        &self,
        method: &str,
        uri: &str,
        headers: &[(String, String)],
        body: Vec<u8>,
    ) -> Result<EmulatorResponse, String> {
        let mut builder = http::Request::builder().method(method).uri(uri);
        for (name, value) in headers {
            if let (Ok(n), Ok(v)) = (
                http::HeaderName::from_bytes(name.as_bytes()),
                http::HeaderValue::from_str(value),
            ) {
                builder = builder.header(n, v);
            }
        }
        let request = builder
            .body(bytes::Bytes::from(body))
            .map_err(|e| format!("bad request: {e}"))?;
        let response = self.router.dispatch(request).await;
        let status = response.status().as_u16();
        let headers = response
            .headers()
            .iter()
            .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.as_str().to_owned(), v.to_owned())))
            .collect();
        Ok(EmulatorResponse {
            status,
            headers,
            body: response.into_body().to_vec(),
        })
    }
}

/// One request on the JSON wire the JavaScript host speaks. `body` is base64.
#[derive(serde::Deserialize)]
struct WireRequest {
    method: String,
    uri: String,
    #[serde(default)]
    headers: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    body: String,
}

/// One response on the same wire. `body` is base64.
#[derive(serde::Serialize)]
struct WireResponse {
    status: u16,
    headers: std::collections::BTreeMap<String, String>,
    body: String,
}

/// Runs one dispatch to completion on a single-threaded runtime: the shape the
/// WASI exports need, since a WASI module has no event loop of its own.
pub struct BlockingEmulator {
    emulator: Emulator,
    runtime: std::sync::Arc<tokio::runtime::Runtime>,
}

impl Default for BlockingEmulator {
    fn default() -> Self {
        Self::new()
    }
}

impl BlockingEmulator {
    pub fn new() -> Self {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .expect("a current-thread runtime builds");
        let runtime = std::sync::Arc::new(runtime);
        // The full build has threads: one of them drives the runtime for good, so its timers
        // fire and the tasks services spawn (event source pollers, deliveries, settling
        // resources) run between requests too, and a thread blocked on the runtime's handle
        // (a Lambda handler's SDK call) is woken by them. Requests are then served through the
        // handle; on a current-thread runtime only `Runtime::block_on` drives the timers.
        #[cfg(any(emulator_full, not(target_family = "wasm")))]
        {
            let driver = std::sync::Arc::clone(&runtime);
            std::thread::Builder::new()
                .name("emulator-runtime".to_string())
                .spawn(move || driver.block_on(std::future::pending::<()>()))
                .expect("the runtime thread starts");
        }
        Self {
            emulator: Emulator::new(),
            runtime,
        }
    }

    fn run<F: std::future::Future>(&self, future: F) -> F::Output {
        #[cfg(any(emulator_full, not(target_family = "wasm")))]
        {
            self.runtime.handle().block_on(future)
        }
        #[cfg(not(any(emulator_full, not(target_family = "wasm"))))]
        {
            self.runtime.block_on(future)
        }
    }

    /// Serve a JSON-encoded request and answer a JSON-encoded response. A request
    /// that cannot be read is answered as a 400 from the host side, never a panic.
    pub fn handle_json(&self, request: &[u8]) -> Vec<u8> {
        use base64::Engine as _;
        let b64 = base64::engine::general_purpose::STANDARD;
        let response = match serde_json::from_slice::<WireRequest>(request) {
            Ok(req) => match b64.decode(req.body.as_bytes()) {
                Ok(body) => {
                    let headers: Vec<(String, String)> = req.headers.into_iter().collect();
                    self.run(self.emulator.dispatch(&req.method, &req.uri, &headers, body))
                }
                Err(e) => Err(format!("body is not base64: {e}")),
            },
            Err(e) => Err(format!("request is not valid JSON: {e}")),
        };
        let wire = match response {
            Ok(r) => WireResponse {
                status: r.status,
                headers: r.headers.into_iter().collect(),
                body: b64.encode(r.body),
            },
            Err(message) => WireResponse {
                status: 400,
                headers: [("content-type".to_owned(), "text/plain".to_owned())].into(),
                body: b64.encode(message),
            },
        };
        serde_json::to_vec(&wire).expect("a response serializes")
    }
}

/// The WASI exports. JavaScript asks for an input buffer, writes the request JSON
/// into it, calls `handle`, then reads `output_len` bytes at `output_ptr`. Rust
/// owns both buffers, so no raw-pointer dereference happens on this side.
#[cfg(target_family = "wasm")]
mod wasi_exports {
    use super::BlockingEmulator;
    use std::cell::RefCell;

    thread_local! {
        static EMULATOR: RefCell<BlockingEmulator> = RefCell::new(BlockingEmulator::new());
        static INPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
        static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    extern "C" {
        fn __wasm_call_ctors();
    }

    /// The reactor entry point: runs the static constructors of the C code linked in
    /// (QuickJS, aws-lc) once. Without an `_initialize` export the linker builds a
    /// "command" module, which runs the constructors before every export call and the
    /// destructors after it.
    #[no_mangle]
    pub extern "C" fn _initialize() {
        // SAFETY: the linker-generated constructor function, called once by the host
        // before any other export, which is what it is for.
        unsafe { __wasm_call_ctors() }
    }

    /// A buffer of `len` bytes for the next request; valid until the next call.
    #[no_mangle]
    pub extern "C" fn input_buffer(len: u32) -> *mut u8 {
        INPUT.with(|b| {
            let mut b = b.borrow_mut();
            b.clear();
            b.resize(len as usize, 0);
            b.as_mut_ptr()
        })
    }

    /// Serve the request in the input buffer. Answers the response length.
    #[no_mangle]
    pub extern "C" fn handle() -> u32 {
        let response = INPUT.with(|input| {
            EMULATOR.with(|emulator| emulator.borrow().handle_json(&input.borrow()))
        });
        OUTPUT.with(|o| {
            *o.borrow_mut() = response;
            o.borrow().len() as u32
        })
    }

    #[no_mangle]
    pub extern "C" fn output_ptr() -> *const u8 {
        OUTPUT.with(|o| o.borrow().as_ptr())
    }

    /// Drop every queue, rule and event: a fresh emulator.
    #[no_mangle]
    pub extern "C" fn reset() {
        EMULATOR.with(|e| *e.borrow_mut() = BlockingEmulator::new());
    }
}
