//! Pure-Rust ECMA-402 `Intl` capability crate powered by `ICU4X`.

use ttunlov_interop::{RpcRequest, RpcResult, define_host_channel};

pub mod collator;
pub mod datetime;
pub mod display_rel_dur;
pub mod locale;
pub mod number;
pub mod rpc;
pub mod text;

define_host_channel!(
    register_fn = ttunlov_register_js_intl,
    binding_name = c"js_intl_call",
    handler = handle_intl_rpc,
);

/// Handles a single `js_intl_call` RPC request.
///
/// # Errors
///
/// Returns an [`ttunlov_interop::InteropError`] if the operation or payload is invalid.
pub fn handle_intl_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    rpc::dispatch_intl_value(request.operation, &request.payload)
}
