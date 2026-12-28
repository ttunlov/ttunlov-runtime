//! Unconnected and peer-filtered connected UDP datagram sockets (`ttunlov:net/udp`).
//!
//! Provides fail-fast `serve()` and `connect()` over [`tokio::net::UdpSocket`] with
//! boundary-preserving push `onDatagram` delivery, per-packet `remoteAddress` metadata,
//! explicit `UDPSendError` rejection on oversized payloads (`> 65507` bytes), and zero polling.

use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};

use serde::Deserialize;
use serde_json::json;
use tokio::net::{UdpSocket, lookup_host};
use tokio::runtime::Handle as TokioHandle;
use tokio::sync::Notify;
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, acquire_tokio_handle_and_guard};
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, current_js_wake_notifier, define_host_channel, dispatch_binary_channel,
    dispatch_json_channel, encode_hexadecimal, format_bind_address,
};

const DEFAULT_BIND_HOSTNAME: &str = "127.0.0.1";
const RECEIVE_BUFFER_CAPACITY_BYTES: usize = 65_535;
const MAXIMUM_UDP_PAYLOAD_BYTES: usize = 65_507;
const WAKE_CALLBACK_NAME: &str = "__dispatch_net_udp_event";

struct UdpSocketEntry {
    socket: Arc<UdpSocket>,
    is_connected: bool,
    shutdown_signal: Arc<Notify>,
    _keep_alive_guard: Option<ActiveHandleGuard>,
}

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static SOCKETS: OnceLock<HandleTable<UdpSocketEntry>> = OnceLock::new();

fn sockets_table() -> &'static HandleTable<UdpSocketEntry> {
    SOCKETS.get_or_init(HandleTable::new)
}

fn format_socket_hostname(address: SocketAddr) -> String {
    address.ip().to_string()
}

fn spawn_receive_loop(
    tokio_handle: &TokioHandle,
    socket_id: u64,
    socket: Arc<UdpSocket>,
    shutdown_signal: Arc<Notify>,
    wake_notifier: Option<JsWakeNotifier>,
) {
    tokio_handle.spawn(async move {
        let mut buffer = vec![0u8; RECEIVE_BUFFER_CAPACITY_BYTES];
        loop {
            tokio::select! {
                () = shutdown_signal.notified() => break,
                receive_outcome = socket.recv_from(&mut buffer) => {
                    match receive_outcome {
                        Ok((bytes_received, remote_address)) => {
                            EVENT_QUEUE.push_serialized(
                                wake_notifier.as_ref(),
                                json!({
                                    "type": "datagram",
                                    "socketId": socket_id,
                                    "hex": encode_hexadecimal(&buffer[..bytes_received]),
                                    "remoteHostname": format_socket_hostname(remote_address),
                                    "remotePort": remote_address.port()
                                })
                                .to_string(),
                                socket_id,
                            );
                        }
                        Err(_) => break,
                    }
                }
            }
        }
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServeRequest {
    request_id: u64,
    hostname: Option<String>,
    port: Option<u16>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectRequest {
    request_id: u64,
    hostname: String,
    port: u16,
    has_datagram_handler: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendRequest {
    socket_id: u64,
    request_id: u64,
    target_hostname: Option<String>,
    target_port: Option<u16>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloseSocketRequest {
    socket_id: u64,
}

fn emit_error_event(
    wake_notifier: Option<&JsWakeNotifier>,
    event_type: &str,
    request_id: u64,
    error_name: &str,
    message: &str,
    wake_tag: u64,
) {
    EVENT_QUEUE.push_serialized(
        wake_notifier,
        json!({
            "type": event_type,
            "requestId": request_id,
            "error": {
                "name": error_name,
                "message": message
            }
        })
        .to_string(),
        wake_tag,
    );
}

fn emit_ok_event(
    wake_notifier: Option<&JsWakeNotifier>,
    event_type: &str,
    request_id: u64,
    wake_tag: u64,
) {
    EVENT_QUEUE.push_serialized(
        wake_notifier,
        json!({
            "type": event_type,
            "requestId": request_id,
            "ok": true
        })
        .to_string(),
        wake_tag,
    );
}

fn handle_serve(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ServeRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("UDPBindError", format!("Invalid RPC payload: {error}"))
        })?;

    let hostname = request
        .hostname
        .unwrap_or_else(|| DEFAULT_BIND_HOSTNAME.to_owned());
    let port = request.port.unwrap_or(0);
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let spawn_handle = tokio_handle.clone();
    let request_id = request.request_id;

    tokio_handle.spawn(async move {
        let bind_address = format_bind_address(&hostname, port);
        let socket = match UdpSocket::bind(&bind_address).await {
            Ok(bound_socket) => Arc::new(bound_socket),
            Err(error) => {
                drop(keep_alive_guard);
                emit_error_event(
                    wake_notifier.as_ref(),
                    "serve_result",
                    request_id,
                    "UDPBindError",
                    &format!("Failed to bind UDP socket on {bind_address}: {error}"),
                    request_id,
                );
                return;
            }
        };

        let local_address = match socket.local_addr() {
            Ok(address) => address,
            Err(error) => {
                drop(keep_alive_guard);
                emit_error_event(
                    wake_notifier.as_ref(),
                    "serve_result",
                    request_id,
                    "UDPBindError",
                    &format!("Failed to read bound UDP address: {error}"),
                    request_id,
                );
                return;
            }
        };

        let shutdown_signal = Arc::new(Notify::new());
        let socket_id = sockets_table().insert(UdpSocketEntry {
            socket: Arc::clone(&socket),
            is_connected: false,
            shutdown_signal: Arc::clone(&shutdown_signal),
            _keep_alive_guard: keep_alive_guard,
        });

        EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            json!({
                "type": "serve_result",
                "requestId": request_id,
                "socketId": socket_id,
                "hostname": format_socket_hostname(local_address),
                "port": local_address.port()
            })
            .to_string(),
            request_id,
        );

        spawn_receive_loop(
            &spawn_handle,
            socket_id,
            socket,
            shutdown_signal,
            wake_notifier,
        );
    });

    Ok(json!({ "scheduled": true }))
}

#[allow(clippy::too_many_lines)]
fn handle_connect(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ConnectRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("UDPBindError", format!("Invalid RPC payload: {error}"))
        })?;

    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let spawn_handle = tokio_handle.clone();
    let request_id = request.request_id;
    let hostname = request.hostname;
    let port = request.port;
    let should_listen = request.has_datagram_handler.unwrap_or(false);

    tokio_handle.spawn(async move {
        let target_lookup = format_bind_address(&hostname, port);
        let resolved_remote = match lookup_host(&target_lookup).await {
            Ok(mut addresses) => {
                if let Some(address) = addresses.next() {
                    address
                } else {
                    drop(keep_alive_guard);
                    emit_error_event(
                        wake_notifier.as_ref(),
                        "connect_result",
                        request_id,
                        "UDPBindError",
                        &format!("No addresses resolved for UDP peer {target_lookup}"),
                        request_id,
                    );
                    return;
                }
            }
            Err(error) => {
                drop(keep_alive_guard);
                emit_error_event(
                    wake_notifier.as_ref(),
                    "connect_result",
                    request_id,
                    "UDPBindError",
                    &format!("Failed to resolve UDP peer {target_lookup}: {error}"),
                    request_id,
                );
                return;
            }
        };

        let local_bind_address = if resolved_remote.is_ipv6() {
            "[::]:0"
        } else {
            "0.0.0.0:0"
        };

        let socket = match UdpSocket::bind(local_bind_address).await {
            Ok(bound_socket) => Arc::new(bound_socket),
            Err(error) => {
                drop(keep_alive_guard);
                emit_error_event(
                    wake_notifier.as_ref(),
                    "connect_result",
                    request_id,
                    "UDPBindError",
                    &format!("Failed to bind local UDP socket: {error}"),
                    request_id,
                );
                return;
            }
        };

        if let Err(error) = socket.connect(resolved_remote).await {
            drop(keep_alive_guard);
            emit_error_event(
                wake_notifier.as_ref(),
                "connect_result",
                request_id,
                "UDPBindError",
                &format!("Failed to connect UDP socket to {resolved_remote}: {error}"),
                request_id,
            );
            return;
        }

        let local_address = socket.local_addr().ok();
        let shutdown_signal = Arc::new(Notify::new());
        let socket_id = sockets_table().insert(UdpSocketEntry {
            socket: Arc::clone(&socket),
            is_connected: true,
            shutdown_signal: Arc::clone(&shutdown_signal),
            _keep_alive_guard: keep_alive_guard,
        });

        EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            json!({
                "type": "connect_result",
                "requestId": request_id,
                "socketId": socket_id,
                "localHostname": local_address.map_or_else(String::new, format_socket_hostname),
                "localPort": local_address.as_ref().map_or(0, SocketAddr::port),
                "remoteHostname": format_socket_hostname(resolved_remote),
                "remotePort": resolved_remote.port()
            })
            .to_string(),
            request_id,
        );

        if should_listen {
            spawn_receive_loop(
                &spawn_handle,
                socket_id,
                socket,
                shutdown_signal,
                wake_notifier,
            );
        }
    });

    Ok(json!({ "scheduled": true }))
}

fn push_send_error(
    wake_notifier: Option<&JsWakeNotifier>,
    socket_id: u64,
    request_id: u64,
    message: impl Into<String>,
) {
    EVENT_QUEUE.push_serialized(
        wake_notifier,
        json!({
            "type": "send_result",
            "requestId": request_id,
            "error": {
                "name": "UDPSendError",
                "message": message.into()
            }
        })
        .to_string(),
        socket_id,
    );
}

fn handle_send_binary(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let bytes = request.bytes.to_vec();
    let request: SendRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("UDPSendError", format!("Invalid RPC payload: {error}"))
        })?;

    let Some((socket, is_connected)) = sockets_table().with_entry(request.socket_id, |entry| {
        (Arc::clone(&entry.socket), entry.is_connected)
    }) else {
        return Err(InteropError::new("UDPSendError", "UDP socket is closed"));
    };

    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let socket_id = request.socket_id;

    tokio_handle.spawn(async move {
        if bytes.len() > MAXIMUM_UDP_PAYLOAD_BYTES {
            push_send_error(
                wake_notifier.as_ref(),
                socket_id,
                request_id,
                format!(
                    "UDP payload size ({} bytes) exceeds maximum ({MAXIMUM_UDP_PAYLOAD_BYTES} bytes)",
                    bytes.len()
                ),
            );
            return;
        }

        let send_outcome = if is_connected {
            socket.send(&bytes).await
        } else {
            let Some(target_hostname) = request.target_hostname else {
                push_send_error(
                    wake_notifier.as_ref(),
                    socket_id,
                    request_id,
                    "Unconnected UDP server send() requires a target address",
                );
                return;
            };
            let Some(target_port) = request.target_port else {
                push_send_error(
                    wake_notifier.as_ref(),
                    socket_id,
                    request_id,
                    "Unconnected UDP server send() requires a target port",
                );
                return;
            };
            let target_address = format_bind_address(&target_hostname, target_port);
            socket.send_to(&bytes, &target_address).await
        };

        match send_outcome {
            Ok(_) => emit_ok_event(
                wake_notifier.as_ref(),
                "send_result",
                request_id,
                socket_id,
            ),
            Err(error) => push_send_error(
                wake_notifier.as_ref(),
                socket_id,
                request_id,
                format!("Failed to send UDP datagram: {error}"),
            ),
        }
    });

    Ok(Vec::new())
}

fn handle_close_socket(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: CloseSocketRequest = request.into_deserialize()?;
    if let Some(entry) = sockets_table().remove(request.socket_id) {
        entry.shutdown_signal.notify_waiters();
    }
    Ok(json!({ "closed": true }))
}

fn handle_net_udp_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "serve" => handle_serve(request),
        "connect" => handle_connect(request),
        "close_socket" => handle_close_socket(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_udp_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_udp_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_net_udp_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_net_udp_rpc)
}

fn handle_net_udp_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    if request.operation != "send" {
        return Err(InteropError::new(
            "Error",
            format!(
                "Unknown net_udp_binary_call operation '{}'",
                request.operation
            ),
        ));
    }
    handle_send_binary(request)
}

/// Dispatches `"net_udp_binary_call"` zero-copy binary RPC operations (`send`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or closed socket handles.
pub fn dispatch_net_udp_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(operation, meta_json, input_bytes, handle_net_udp_binary_rpc)
}

define_host_channel!(
    register_fn = ttunlov_register_net_udp,
    binding_name = c"net_udp_call",
    handler = handle_net_udp_rpc,
    binary_binding_name = c"net_udp_binary_call",
    binary_handler = handle_net_udp_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

#[cfg(test)]
mod tests;
