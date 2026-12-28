//! Streaming WHATWG `fetch()` (HTTP/1.1, HTTP/2, HTTP/3).

pub mod client;

use ttunlov_interop::{BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel};

pub use client::{ChannelBody, HttpHeaderPair, HttpProtocolVersion};

define_host_channel!(
    register_fn = ttunlov_register_web_fetch,
    binding_name = c"web_fetch_call",
    handler = handle_web_fetch_rpc,
    binary_binding_name = c"web_fetch_binary_call",
    binary_handler = handle_web_fetch_binary_rpc,
    event_queue = &client::EVENT_QUEUE,
);

fn handle_web_fetch_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "fetch_body_end" => client::handle_body_end(request),
        "fetch_read_chunk" => client::handle_read_chunk(request),
        "abort_fetch" => client::handle_abort_fetch(request),
        "drain_events" => {
            let drained_json = client::EVENT_QUEUE.drain_json_array();
            serde_json::from_str(&drained_json)
                .map_err(|error| InteropError::operation(error.to_string()))
        }
        other => Err(InteropError::new(
            "Error",
            format!("Unknown web_fetch_call operation '{other}'"),
        )),
    }
}

fn handle_web_fetch_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    match request.operation {
        "start_fetch" => client::handle_start_fetch_binary(request),
        "fetch_body_chunk" => client::handle_body_chunk_binary(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown web_fetch_binary_call operation '{other}'"),
        )),
    }
}

#[cfg(test)]
mod tests;
