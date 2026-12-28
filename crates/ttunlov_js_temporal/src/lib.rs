//! Rust-backed `Temporal` capability crate powered by `temporal_rs`.
//!
//! Exports [`ttunlov_register_js_temporal`] for Stage 3 `app_config.c` `module_initializers`
//! dispatch so `temporal_rs` and its compiled IANA TZDB tables are linked strictly when
//! `Temporal` (or dynamic `globalThis[key]`) is referenced and stripped by `lld --gc-sections`
//! otherwise.

mod parse;
pub mod rpc;
pub mod timezone;

use ttunlov_interop::{RpcRequest, RpcResult, define_host_channel};

define_host_channel!(
    register_fn = ttunlov_register_js_temporal,
    binding_name = c"js_temporal_call",
    handler = handle_temporal_rpc,
);

fn handle_temporal_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    rpc::dispatch_temporal_value(request.operation, &request.payload)
}

#[cfg(test)]
mod tests;
