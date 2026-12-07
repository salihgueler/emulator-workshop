// SPDX-License-Identifier: CC0-1.0

//! WASM SPIKE: the browser build carries no Amazon MQ store (its crate links a real AMQP TCP
//! client, which does not build for WASI), so no mapping on a broker has a queue to consume
//! and no poller is started.

use std::sync::Arc;

/// Start no poller: there is no broker store to consume from in the browser build.
pub fn drive_mq_pollers<Eng: Send + Sync + 'static>(
    ctx: &smithy_server_runtime::OperationContext<'_>,
    engine: &Arc<Eng>,
) {
    let _ = (ctx, engine);
}

/// The same, over the mapping `only` names: no poller either.
pub fn drive_mq_pollers_of<Eng: Send + Sync + 'static>(
    ctx: &smithy_server_runtime::OperationContext<'_>,
    engine: &Arc<Eng>,
    only: Option<&str>,
) {
    let _ = (ctx, engine, only);
}
