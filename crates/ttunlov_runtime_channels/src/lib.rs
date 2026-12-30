//! Cross-thread and cross-process channel messaging (`MessageChannel`, `MessagePort`, and
//! `BroadcastChannel`) for `ttunlov` runtimes.
//!
//! Exposes reusable Rust primitives ([`ChannelBroker`], [`global_channel_broker`]) plus the thin
//! C ABI initializer [`ttunlov_register_runtime_channels`] registering `"runtime_channels_call"`.

pub mod broker;
pub mod rpc;

use ttunlov_interop::{RpcRequest, RpcResult, define_host_channel};

pub use broker::{BroadcastRelayHook, ChannelBroker, PortWakeHook, global_channel_broker};

define_host_channel!(
    register_fn = ttunlov_register_runtime_channels,
    binding_name = c"runtime_channels_call",
    handler = handle_runtime_channels_rpc,
);

fn handle_runtime_channels_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    rpc::dispatch_runtime_channels_value(
        global_channel_broker(),
        request.operation,
        &request.payload,
    )
}

#[cfg(test)]
mod tests;
