// SPDX-License-Identifier: CC0-1.0

//! WASM SPIKE: the browser build carries no Amazon EC2 inventory, so a function's VPC
//! configuration stands no interface up and resolves to no VPC. This is the same answer the
//! native module gives on an engine with no EC2 store. The public surface matches
//! `vpc_interfaces.rs`.

use crate::ops::types::VpcConfig;

/// See `vpc_interfaces.rs`.
pub const SERVICE_ATTACHMENT_OWNER: &str = "amazon-aws";

/// See `vpc_interfaces.rs`.
pub const INTERFACE_TYPE: &str = "lambda";

/// See `vpc_interfaces.rs`.
#[must_use]
pub fn interface_description(function_name: &str) -> String {
    format!("AWS Lambda VPC ENI-{function_name}")
}

/// See `vpc_interfaces.rs`.
#[derive(Debug, Clone, Default)]
pub struct VpcAttachment {
    /// `VpcConfigResponse$VpcId`; always `None` here.
    pub vpc_id: Option<String>,
    /// The interfaces the attachment holds; always empty here.
    pub network_interface_ids: Vec<String>,
}

/// No EC2 inventory: nothing is stood up.
pub fn place_function_interfaces<Eng: Send + Sync + 'static>(
    _engine: &Eng,
    _region: &str,
    _function_name: &str,
    _vpc_config: Option<&VpcConfig>,
) -> VpcAttachment {
    VpcAttachment::default()
}

/// No EC2 inventory: `held` stands, as on a native engine with no EC2 store.
pub fn reconcile_function_interfaces<Eng: Send + Sync + 'static>(
    _engine: &Eng,
    _region: &str,
    _function_name: &str,
    _vpc_config: Option<&VpcConfig>,
    held: &[String],
) -> VpcAttachment {
    VpcAttachment {
        vpc_id: None,
        network_interface_ids: held.to_vec(),
    }
}

/// No EC2 inventory: nothing to give back.
pub fn release_function_interfaces<Eng: Send + Sync + 'static>(
    _engine: &Eng,
    _network_interface_ids: &[String],
) {
}

/// See `vpc_interfaces.rs`.
pub const MAX_ATTACHED_SUBNETS: usize = 16;

/// See `vpc_interfaces.rs`.
pub const MAX_ATTACHED_SECURITY_GROUPS: usize = 5;
