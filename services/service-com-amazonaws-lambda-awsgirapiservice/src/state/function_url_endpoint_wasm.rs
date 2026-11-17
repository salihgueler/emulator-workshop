// SPDX-License-Identifier: CC0-1.0

//! WASM SPIKE: the browser build opens no listener, so a function URL gets no address of
//! its own and the caller falls back to the address the emulator's own endpoint carries,
//! the same answer the native module gives on an engine that vends no listeners. The
//! public surface matches `function_url_endpoint.rs`.

use ::smithy_server_runtime::EmbeddedEmulator;

/// See `function_url_endpoint.rs`.
pub const CLIENT_ORIGIN_HEADER: &str = "x-amz-emulator-function-url-origin";

/// See `function_url_endpoint.rs`. Never built here.
#[derive(Debug)]
pub struct FunctionUrlEndpoint {
    authority: String,
}

impl FunctionUrlEndpoint {
    /// The `host:port` a client reaches this function URL at.
    #[must_use]
    pub fn authority(&self) -> &str {
        &self.authority
    }
}

/// No listener: always `None`.
pub async fn open_function_url_endpoint<Eng: Send + Sync + 'static>(
    _engine: &Eng,
    _callback: EmbeddedEmulator,
    _url_id: &str,
    _region: &str,
) -> Option<FunctionUrlEndpoint> {
    None
}
