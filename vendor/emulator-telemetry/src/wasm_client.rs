// WASM SPIKE: telemetry is off in the browser build. The native client owns a
// worker thread, an HTTPS sender (reqwest) and a SQLite outbox, none of which
// exist in a WASI browser tab, so this keeps only the API the request path calls
// and records nothing.

use crate::metadata::SanitizedRequestMetadata;
use crate::policy;
use crate::types::{ErrorType, Namespace, OperationName, Outcome};
use std::time::Duration;

/// Copy of `config::SwitchSource` (that module is native only); `policy` names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SwitchSource {
    Env,
    ConfigFile,
    Api,
    Default,
    InvalidEnv,
    InvalidFile,
}

/// Never recording: the router skips all telemetry-only work.
pub fn recording_active() -> bool {
    false
}

/// A no-op; [`recording_active`] is always `false`, so this is never reached.
pub fn record_generated_operation_with_handle(
    _handle: &OperationHandle,
    _latency: Duration,
    _failure: Option<OperationFailure>,
    _request_metadata: Option<SanitizedRequestMetadata>,
) {
}

#[derive(Debug, Clone)]
pub struct OperationHandle {
    #[allow(dead_code)]
    namespace: Namespace,
    #[allow(dead_code)]
    operation: OperationName,
}

impl OperationHandle {
    pub fn folded(namespace: &str, operation: &str) -> Self {
        Self {
            namespace: Namespace::fold(namespace),
            operation: OperationName::fold(operation),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OperationFailure {
    outcome: Outcome,
    error_type: Option<ErrorType>,
}

impl OperationFailure {
    pub fn classify(http_status: u16, error_shape_name: &str) -> Self {
        if http_status == policy::NOT_EMULATED_HTTP_STATUS
            && error_shape_name == policy::NOT_EMULATED_SHAPE_NAME
        {
            return Self {
                outcome: Outcome::NotEmulated,
                error_type: None,
            };
        }
        Self {
            outcome: Outcome::from_http_status(http_status),
            error_type: Some(ErrorType::from_code(error_shape_name)),
        }
    }

    pub fn outcome(self) -> Outcome {
        self.outcome
    }

    pub fn error_type(self) -> Option<ErrorType> {
        self.error_type
    }
}

/// Stand-in for the native process-wide client; [`global`] never hands one out.
#[derive(Debug)]
pub struct TelemetryClient {
    _private: (),
}

/// Stand-in for the native in-flight guard.
#[derive(Debug)]
pub struct TelemetryRequestGuard {
    _private: (),
}

impl TelemetryClient {
    pub fn begin_request(&self) -> TelemetryRequestGuard {
        TelemetryRequestGuard { _private: () }
    }

    pub fn mark_startup_failed(&self) {}
}

/// No process-wide client exists in the browser build.
pub fn global() -> Option<&'static TelemetryClient> {
    None
}
