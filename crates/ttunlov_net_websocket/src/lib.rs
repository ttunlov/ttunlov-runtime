//! In-handler server-side WebSocket upgrade (`ttunlov:net/websocket`).
//!
//! Consumes `ttunlov_net_http::take_exchange_upgrade_slot(exchange_id)` to validate HTTP/1.1
//! `Upgrade: websocket` and HTTP/2 RFC 8441 Extended `CONNECT` (`:protocol = websocket`) requests
//! synchronously, returning `WebSocketUpgradeError` when ineligible or already consumed.
//! Accepted streams are driven with `fastwebsockets` and push-based JS wake notifications.

use std::sync::{Arc, OnceLock};

use fastwebsockets::{Role, WebSocket};
use hyper_util::rt::TokioIo;
use serde::Deserialize;
use serde_json::json;
use tokio::sync::mpsc;
use ttunlov_host_runtime::event_loop::acquire_tokio_handle_and_guard;
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, current_js_wake_notifier, define_host_channel, dispatch_binary_channel,
    dispatch_json_channel,
};
use ttunlov_net_http::{IncomingUpgradeSlot, take_exchange_upgrade_slot};
use ttunlov_web_websocket::session::{
    ABNORMAL_CLOSE_CODE, OUTBOUND_CHANNEL_CAPACITY, OutboundCommand, WebSocketSession,
    drive_websocket_io, handle_close as shared_handle_close,
    handle_send_binary as shared_handle_send_binary, handle_send_text as shared_handle_send_text,
};

const WAKE_CALLBACK_NAME: &str = "__dispatch_net_websocket_event";

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static SOCKETS: OnceLock<HandleTable<Arc<WebSocketSession>>> = OnceLock::new();

fn sockets_table() -> &'static HandleTable<Arc<WebSocketSession>> {
    SOCKETS.get_or_init(HandleTable::new)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpgradeRequest {
    exchange_id: u64,
    protocol: Option<String>,
    accept_key: Option<String>,
}

fn require_websocket_accept_key(explicit_accept_key: Option<&str>) -> Result<String, InteropError> {
    explicit_accept_key
        .map(str::trim)
        .filter(|candidate| !candidate.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| {
            InteropError::new(
                "WebSocketUpgradeError",
                "Missing Sec-WebSocket-Accept key on HTTP/1.1 upgrade request",
            )
        })
}

fn spawn_upgrade_task(
    socket_id: u64,
    session: Arc<WebSocketSession>,
    command_receiver: mpsc::Receiver<OutboundCommand>,
    on_upgrade: impl std::future::Future<Output = Result<hyper::upgrade::Upgraded, hyper::Error>>
    + Send
    + 'static,
    selected_protocol: String,
    http_version: &'static str,
    wake_notifier: Option<JsWakeNotifier>,
) {
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    tokio_handle.spawn(async move {
        let _keep_alive = keep_alive_guard;
        match on_upgrade.await {
            Ok(upgraded) => {
                let socket = WebSocket::after_handshake(TokioIo::new(upgraded), Role::Server);
                EVENT_QUEUE.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "open",
                        "socketId": socket_id,
                        "protocol": selected_protocol,
                        "extensions": "",
                        "httpVersion": http_version,
                    })
                    .to_string(),
                    socket_id,
                );
                drive_websocket_io(
                    socket_id,
                    session,
                    command_receiver,
                    socket,
                    sockets_table(),
                    &EVENT_QUEUE,
                    wake_notifier,
                )
                .await;
            }
            Err(error) => {
                let _ = sockets_table().remove(socket_id);
                EVENT_QUEUE.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "error",
                        "socketId": socket_id,
                        "message": format!("WebSocket upgrade failed: {error}"),
                    })
                    .to_string(),
                    socket_id,
                );
                if session.mark_closed() {
                    EVENT_QUEUE.push_serialized(
                        wake_notifier.as_ref(),
                        json!({
                            "type": "close",
                            "socketId": socket_id,
                            "code": ABNORMAL_CLOSE_CODE,
                            "reason": error.to_string(),
                            "wasClean": false,
                        })
                        .to_string(),
                        socket_id,
                    );
                }
            }
        }
    });
}

fn handle_http1_upgrade(
    on_upgrade: hyper::upgrade::OnUpgrade,
    has_sec_websocket_key: bool,
    accept_key: Option<&str>,
    selected_protocol: &str,
    wake_notifier: Option<JsWakeNotifier>,
) -> RpcResult {
    if !has_sec_websocket_key {
        return Err(InteropError::new(
            "WebSocketUpgradeError",
            "Missing Sec-WebSocket-Key header on HTTP/1.1 upgrade request",
        ));
    }
    let accept_key = require_websocket_accept_key(accept_key)?;
    let mut headers = vec![
        json!({ "name": "upgrade", "value": "websocket" }),
        json!({ "name": "connection", "value": "Upgrade" }),
        json!({ "name": "sec-websocket-accept", "value": accept_key }),
    ];
    if !selected_protocol.is_empty() {
        headers.push(json!({
            "name": "sec-websocket-protocol",
            "value": selected_protocol,
        }));
    }

    let (command_sender, command_receiver) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
    let session = Arc::new(WebSocketSession::new(command_sender));
    let socket_id = sockets_table().insert(Arc::clone(&session));
    spawn_upgrade_task(
        socket_id,
        session,
        command_receiver,
        on_upgrade,
        selected_protocol.to_owned(),
        "http/1.1",
        wake_notifier,
    );

    Ok(json!({
        "socketId": socket_id,
        "status": 101,
        "headers": headers,
        "protocol": selected_protocol,
        "httpVersion": "http/1.1",
    }))
}

fn handle_http2_upgrade(
    protocol: &str,
    upgrade: Option<hyper::upgrade::OnUpgrade>,
    selected_protocol: &str,
    wake_notifier: Option<JsWakeNotifier>,
) -> RpcResult {
    if !protocol.eq_ignore_ascii_case("websocket") {
        return Err(InteropError::new(
            "WebSocketUpgradeError",
            format!("Expected HTTP/2 :protocol 'websocket', got '{protocol}'"),
        ));
    }
    let Some(on_upgrade) = upgrade else {
        return Err(InteropError::new(
            "WebSocketUpgradeError",
            "HTTP/2 Extended CONNECT request is missing an upgrade handle",
        ));
    };
    let mut headers = Vec::new();
    if !selected_protocol.is_empty() {
        headers.push(json!({
            "name": "sec-websocket-protocol",
            "value": selected_protocol,
        }));
    }

    let (command_sender, command_receiver) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
    let session = Arc::new(WebSocketSession::new(command_sender));
    let socket_id = sockets_table().insert(Arc::clone(&session));
    spawn_upgrade_task(
        socket_id,
        session,
        command_receiver,
        on_upgrade,
        selected_protocol.to_owned(),
        "h2",
        wake_notifier,
    );

    Ok(json!({
        "socketId": socket_id,
        "status": 200,
        "headers": headers,
        "protocol": selected_protocol,
        "httpVersion": "h2",
    }))
}

fn handle_upgrade(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: UpgradeRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new(
                "WebSocketUpgradeError",
                format!("Invalid RPC payload: {error}"),
            )
        })?;

    let Some(slot) = take_exchange_upgrade_slot(request.exchange_id) else {
        return Err(InteropError::new(
            "WebSocketUpgradeError",
            "Request is not a valid WebSocket upgrade or its body has already been consumed",
        ));
    };

    let wake_notifier = current_js_wake_notifier();
    let selected_protocol = request.protocol.unwrap_or_default();

    match slot {
        IncomingUpgradeSlot::Http1Upgrade {
            on_upgrade,
            sec_websocket_key,
            sec_websocket_protocol: _offered,
        } => handle_http1_upgrade(
            on_upgrade,
            sec_websocket_key.is_some(),
            request.accept_key.as_deref(),
            &selected_protocol,
            wake_notifier,
        ),
        IncomingUpgradeSlot::Http2ExtendedConnect {
            protocol,
            upgrade,
            sec_websocket_protocol: _offered,
        } => handle_http2_upgrade(&protocol, upgrade, &selected_protocol, wake_notifier),
        IncomingUpgradeSlot::Http3ExtendedConnect { .. } => Err(InteropError::new(
            "WebSocketUpgradeError",
            "WebSocket upgrade is not supported over HTTP/3",
        )),
        IncomingUpgradeSlot::None => Err(InteropError::new(
            "WebSocketUpgradeError",
            "Request is not eligible for WebSocket upgrade",
        )),
    }
}

fn handle_net_websocket_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "upgrade" => handle_upgrade(request),
        "send_text" => shared_handle_send_text(request, sockets_table()),
        "close" => shared_handle_close(request, sockets_table()),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_websocket_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_websocket_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_net_websocket_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_net_websocket_rpc)
}

fn handle_net_websocket_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    if request.operation != "send_binary" {
        return Err(InteropError::new(
            "Error",
            format!(
                "Unknown net_websocket_binary_call operation '{}'",
                request.operation
            ),
        ));
    }
    shared_handle_send_binary(request, sockets_table())
}

/// Dispatches `"net_websocket_binary_call"` zero-copy binary RPC operations (`send_binary`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or closed sockets.
pub fn dispatch_net_websocket_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(
        operation,
        meta_json,
        input_bytes,
        handle_net_websocket_binary_rpc,
    )
}

define_host_channel!(
    register_fn = ttunlov_register_net_websocket,
    binding_name = c"net_websocket_call",
    handler = handle_net_websocket_rpc,
    binary_binding_name = c"net_websocket_binary_call",
    binary_handler = handle_net_websocket_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

#[cfg(test)]
mod tests;
