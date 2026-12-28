//! Unix domain socket transport module (`ttunlov:net/unix`).
//!
//! Provides [`tokio::net::UnixListener`] servers (`serve`), outbound
//! [`tokio::net::UnixStream`] clients (`connect`), pull-driven chunk reads,
//! zero-copy binary writes, write-side half-close shutdown, socket file cleanup
//! on `close_server`, and push-based JS wakeups via `__dispatch_net_unix_event`.
//!
//! On non-Unix targets, `serve` and `connect` return `UnsupportedPlatformError`.

pub mod stream_transport;

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(unix)]
use std::sync::{Arc, OnceLock};

use serde::Deserialize;
use serde_json::json;
#[cfg(not(unix))]
use stream_transport::StreamHandleIdRequest;
#[cfg(unix)]
use stream_transport::{
    StreamConnection, StreamServer, StreamTransportContext, emit_error_event,
    handle_close_connection as shared_close_connection, handle_close_server as shared_close_server,
    handle_read_chunk as shared_read_chunk, handle_shutdown_write as shared_shutdown_write,
    handle_write_binary as shared_write_binary, run_accept_loop,
};
#[cfg(unix)]
use tokio::net::{UnixListener, UnixStream};
#[cfg(unix)]
use tokio::sync::Notify;
#[cfg(unix)]
use ttunlov_host_runtime::event_loop::acquire_tokio_handle_and_guard;
use ttunlov_interop::{
    BinaryRpcResult, InteropError, JsEventQueue, RpcRequest, RpcResult, define_host_channel,
    dispatch_binary_channel, dispatch_json_channel,
};
#[cfg(unix)]
use ttunlov_interop::{HandleTable, current_js_wake_notifier};

const WAKE_CALLBACK_NAME: &str = "__dispatch_net_unix_event";

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
#[cfg(unix)]
static SERVERS: OnceLock<HandleTable<StreamServer<String>>> = OnceLock::new();
#[cfg(unix)]
static CONNECTIONS: OnceLock<HandleTable<StreamConnection>> = OnceLock::new();

#[cfg(unix)]
fn servers_table() -> &'static HandleTable<StreamServer<String>> {
    SERVERS.get_or_init(HandleTable::new)
}

#[cfg(unix)]
fn connections_table() -> &'static HandleTable<StreamConnection> {
    CONNECTIONS.get_or_init(HandleTable::new)
}

#[cfg(unix)]
fn transport_context() -> StreamTransportContext {
    StreamTransportContext {
        event_queue: &EVENT_QUEUE,
        connections: connections_table(),
        closed_message: "Unix socket connection is closed",
        shutdown_event_type: "write_result",
    }
}

#[cfg(not(unix))]
fn unsupported_platform_error() -> InteropError {
    InteropError::new(
        "UnsupportedPlatformError",
        "Unix domain sockets are not supported on this platform",
    )
}

#[cfg(unix)]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServeRequest {
    path: String,
    permissions: Option<u32>,
}

#[cfg(unix)]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectRequest {
    path: String,
    request_id: u64,
}

#[cfg(unix)]
fn handle_serve(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ServeRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("UnixBindError", format!("Invalid RPC payload: {error}"))
        })?;
    if request.path.is_empty() {
        return Err(InteropError::new(
            "TypeError",
            "Unix socket path must not be empty",
        ));
    }

    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let _runtime_guard = tokio_handle.enter();

    let listener = UnixListener::bind(&request.path).map_err(|error| {
        InteropError::new(
            "UnixBindError",
            format!("Failed to bind Unix socket at {}: {error}", request.path),
        )
    })?;

    if let Some(mode) = request.permissions {
        let permissions = std::fs::Permissions::from_mode(mode);
        if let Err(error) = std::fs::set_permissions(&request.path, permissions) {
            let _ = std::fs::remove_file(&request.path);
            return Err(InteropError::new(
                "UnixBindError",
                format!(
                    "Failed to set permissions on Unix socket at {}: {error}",
                    request.path
                ),
            ));
        }
    }

    let shutdown_signal = Arc::new(Notify::new());
    let server_path = request.path.clone();
    let server_id = servers_table().insert(StreamServer {
        metadata: request.path.clone(),
        shutdown_signal: Arc::clone(&shutdown_signal),
        _keep_alive_guard: keep_alive_guard,
    });

    tokio_handle.spawn(async move {
        run_accept_loop(
            shutdown_signal,
            || listener.accept(),
            |accept_outcome| match accept_outcome {
                Ok((stream, _peer_address)) => {
                    let (read_half, write_half) = stream.into_split();
                    let connection_id = connections_table().insert(StreamConnection::new(
                        Box::new(read_half),
                        Box::new(write_half),
                        None,
                    ));
                    EVENT_QUEUE.push_serialized(
                        wake_notifier.as_ref(),
                        json!({
                            "type": "accept",
                            "serverId": server_id,
                            "connectionId": connection_id,
                            "path": server_path
                        })
                        .to_string(),
                        server_id,
                    );
                }
                Err(error) => {
                    EVENT_QUEUE.push_serialized(
                        wake_notifier.as_ref(),
                        json!({
                            "type": "accept_error",
                            "serverId": server_id,
                            "error": error.to_string()
                        })
                        .to_string(),
                        server_id,
                    );
                }
            },
        )
        .await;
    });

    Ok(json!({
        "serverId": server_id,
        "path": request.path
    }))
}

#[cfg(not(unix))]
fn handle_serve(_request: &mut RpcRequest<'_>) -> RpcResult {
    Err(unsupported_platform_error())
}

#[cfg(unix)]
fn handle_connect(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ConnectRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("UnixConnectError", format!("Invalid RPC payload: {error}"))
        })?;
    if request.path.is_empty() {
        return Err(InteropError::new(
            "TypeError",
            "Unix socket path must not be empty",
        ));
    }

    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let socket_path = request.path;

    tokio_handle.spawn(async move {
        let stream = match UnixStream::connect(&socket_path).await {
            Ok(connected_stream) => connected_stream,
            Err(error) => {
                drop(keep_alive_guard);
                emit_error_event(
                    &EVENT_QUEUE,
                    wake_notifier.as_ref(),
                    "connect_result",
                    request_id,
                    "UnixConnectError",
                    &format!("Failed to connect Unix socket at {socket_path}: {error}"),
                    request_id,
                );
                return;
            }
        };

        let (read_half, write_half) = stream.into_split();
        let connection_id = connections_table().insert(StreamConnection::new(
            Box::new(read_half),
            Box::new(write_half),
            keep_alive_guard,
        ));

        EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            json!({
                "type": "connect_result",
                "requestId": request_id,
                "connectionId": connection_id,
                "path": socket_path
            })
            .to_string(),
            request_id,
        );
    });

    Ok(json!({}))
}

#[cfg(not(unix))]
fn handle_connect(_request: &mut RpcRequest<'_>) -> RpcResult {
    Err(unsupported_platform_error())
}

#[cfg(unix)]
fn handle_read(request: &mut RpcRequest<'_>) -> RpcResult {
    shared_read_chunk(request, transport_context(), json!({}))
}

#[cfg(not(unix))]
fn handle_read(_request: &mut RpcRequest<'_>) -> RpcResult {
    Err(unsupported_platform_error())
}

#[cfg(unix)]
fn handle_shutdown_write(request: &mut RpcRequest<'_>) -> RpcResult {
    shared_shutdown_write(request, transport_context(), json!({}))
}

#[cfg(not(unix))]
fn handle_shutdown_write(_request: &mut RpcRequest<'_>) -> RpcResult {
    Err(unsupported_platform_error())
}

#[cfg(unix)]
fn handle_close_connection(request: &mut RpcRequest<'_>) -> RpcResult {
    shared_close_connection(request, connections_table(), json!({}))
}

#[cfg(not(unix))]
fn handle_close_connection(request: &mut RpcRequest<'_>) -> RpcResult {
    let _request: StreamHandleIdRequest = request.into_deserialize()?;
    Ok(json!({}))
}

#[cfg(unix)]
fn handle_close_server(request: &mut RpcRequest<'_>) -> RpcResult {
    if let Some(path) = shared_close_server(request, servers_table())? {
        let _ = std::fs::remove_file(&path);
    }
    Ok(json!({}))
}

#[cfg(not(unix))]
fn handle_close_server(request: &mut RpcRequest<'_>) -> RpcResult {
    let _request: StreamHandleIdRequest = request.into_deserialize()?;
    Ok(json!({}))
}

fn handle_net_unix_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "serve" => handle_serve(request),
        "close_server" => handle_close_server(request),
        "connect" => handle_connect(request),
        "read" => handle_read(request),
        "shutdown_write" => handle_shutdown_write(request),
        "close_connection" => handle_close_connection(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_unix_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_unix_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_net_unix_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_net_unix_rpc)
}

#[cfg(unix)]
fn handle_net_unix_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    if request.operation != "write" {
        return Err(InteropError::new(
            "Error",
            format!(
                "Unknown net_unix_binary_call operation '{}'",
                request.operation
            ),
        ));
    }
    shared_write_binary(request, transport_context())
}

#[cfg(not(unix))]
fn handle_net_unix_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    if request.operation != "write" {
        return Err(InteropError::new(
            "Error",
            format!(
                "Unknown net_unix_binary_call operation '{}'",
                request.operation
            ),
        ));
    }
    Err(unsupported_platform_error())
}

/// Dispatches `"net_unix_binary_call"` zero-copy binary RPC operations (`write`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata, closed connection handles,
/// or unsupported platforms.
pub fn dispatch_net_unix_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(
        operation,
        meta_json,
        input_bytes,
        handle_net_unix_binary_rpc,
    )
}

define_host_channel!(
    register_fn = ttunlov_register_net_unix,
    binding_name = c"net_unix_call",
    handler = handle_net_unix_rpc,
    binary_binding_name = c"net_unix_binary_call",
    binary_handler = handle_net_unix_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

#[cfg(test)]
mod tests;
