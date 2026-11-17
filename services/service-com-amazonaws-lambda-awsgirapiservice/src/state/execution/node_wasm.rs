// SPDX-License-Identifier: CC0-1.0

//! WASM SPIKE: the browser build has no JavaScript engine. QuickJS is C, and the
//! `wasm32-wasip1` build has no C toolchain for it, so a `nodejs*` function's invocation
//! answers a `Runtime.Unsupported` error. The public surface matches `node.rs`.

use std::collections::BTreeMap;
use std::time::Duration;

use super::aws_api::AwsAccess;
use super::package::PackageModule;

pub use super::outcome::{Budget, Completion, Finished, Stop, StreamFailure};
pub use super::run_clock::Clock;

/// See `node.rs`.
#[derive(Debug)]
pub struct Run<'a> {
    pub modules: &'a [PackageModule],
    pub handler: &'a str,
    pub runtime: &'a str,
    pub architecture: &'a str,
    pub environment: &'a BTreeMap<String, String>,
    pub event: Option<&'a str>,
    pub request_id: &'a str,
    pub invoked_function_arn: &'a str,
    pub client_context: Option<&'a str>,
    pub tenant_id: Option<&'a str>,
    pub budget: Budget,
    pub heap_bytes: usize,
    pub aws: Option<&'a AwsAccess>,
}

/// The error type the run answers with.
const UNSUPPORTED: &str = "Runtime.Unsupported";

/// Answer that this build runs no Node.js handler.
#[must_use]
pub fn run(request: &Run<'_>) -> Finished {
    let _ = request;
    Finished {
        completion: Completion::Raised {
            error_type: UNSUPPORTED.to_string(),
            error_message: "Node.js handlers do not run in the browser build of AWS Emulator. \
                            Use a Python runtime."
                .to_string(),
            stack_trace: Vec::new(),
        },
        log: String::new(),
        log_records: Vec::new(),
        elapsed: Duration::ZERO,
        max_memory_bytes: None,
    }
}

/// See `node.rs`.
pub const LAYER_ID_PREFIX: &str = "layer:";

/// See `node.rs`.
pub const RUNTIME_ID_PREFIX: &str = "runtime:";

/// See `node.rs`.
pub(super) fn node_major(runtime: &str) -> String {
    runtime
        .strip_prefix(super::NODE_RUNTIME_PREFIX)
        .unwrap_or_default()
        .chars()
        .take_while(char::is_ascii_digit)
        .collect()
}
