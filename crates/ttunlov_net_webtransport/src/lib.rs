//! In-handler server-side HTTP/3 WebTransport upgrade (`ttunlov:net/webtransport`).
//!
//! Consumes `ttunlov_net_http::take_exchange_upgrade_slot(exchange_id)` to validate HTTP/3
//! Extended `CONNECT` (`:protocol = webtransport`) requests synchronously, returning
//! `WebTransportUpgradeError` on ineligible requests. Accepted sessions send `200 OK` directly
//! on the H3 CONNECT stream and expose bidirectional streams, unidirectional streams, and
//! RFC 9297 quarter-stream-ID datagrams over the underlying `quinn::Connection`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use http::{Response, StatusCode};
use quinn::{Connection, RecvStream, SendStream};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::{Mutex as AsyncMutex, Notify};
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, acquire_tokio_handle_and_guard};
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, current_js_wake_notifier, define_host_channel, dispatch_binary_channel,
    dispatch_json_channel,
};
use ttunlov_net_http::{IncomingUpgradeSlot, take_exchange_upgrade_slot};
use ttunlov_web_webtransport::session::{
    CloseRequest, WebTransportIoContext, drive_session_io,
    handle_create_bidi_stream as shared_create_bidi_stream,
    handle_create_uni_stream as shared_create_uni_stream,
    handle_send_datagram_binary as shared_send_datagram_binary,
    handle_stream_close_write as shared_stream_close_write,
    handle_stream_read as shared_stream_read, handle_stream_reset as shared_stream_reset,
    handle_stream_write_binary as shared_stream_write_binary,
};

const WAKE_CALLBACK_NAME: &str = "__dispatch_net_webtransport_event";

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static TRANSPORTS: OnceLock<HandleTable<Arc<ServerTransportSession>>> = OnceLock::new();
static SEND_STREAMS: OnceLock<HandleTable<Arc<AsyncMutex<SendStream>>>> = OnceLock::new();
static RECV_STREAMS: OnceLock<HandleTable<Arc<AsyncMutex<RecvStream>>>> = OnceLock::new();

fn transports_table() -> &'static HandleTable<Arc<ServerTransportSession>> {
    TRANSPORTS.get_or_init(HandleTable::new)
}

fn send_streams_table() -> &'static HandleTable<Arc<AsyncMutex<SendStream>>> {
    SEND_STREAMS.get_or_init(HandleTable::new)
}

fn recv_streams_table() -> &'static HandleTable<Arc<AsyncMutex<RecvStream>>> {
    RECV_STREAMS.get_or_init(HandleTable::new)
}

fn io_context() -> WebTransportIoContext {
    WebTransportIoContext {
        event_queue: &EVENT_QUEUE,
        send_streams: send_streams_table(),
        recv_streams: recv_streams_table(),
    }
}

struct ServerTransportSession {
    connection: Connection,
    session_id: u64,
    close_signal: Arc<Notify>,
    is_closed: AtomicBool,
}

impl ServerTransportSession {
    fn new(connection: Connection, session_id: u64) -> Self {
        Self {
            connection,
            session_id,
            close_signal: Arc::new(Notify::new()),
            is_closed: AtomicBool::new(false),
        }
    }

    fn mark_closed(&self) -> bool {
        self.close_signal.notify_waiters();
        !self.is_closed.swap(true, Ordering::SeqCst)
    }
}

fn active_connection_and_session(transport_id: u64) -> Result<(Connection, u64), InteropError> {
    let Some(session) = transports_table().get_cloned(transport_id) else {
        return Err(InteropError::new(
            "WebTransportError",
            "WebTransport session closed",
        ));
    };
    Ok((session.connection.clone(), session.session_id))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpgradeRequest {
    exchange_id: u64,
}

async fn run_webtransport_server_session(
    mut send_stream: Box<
        h3::server::RequestStream<h3_quinn::SendStream<bytes::Bytes>, bytes::Bytes>,
    >,
    session: Arc<ServerTransportSession>,
    transport_id: u64,
    max_datagram_size: usize,
    wake_notifier: Option<JsWakeNotifier>,
    keep_alive_guard: Option<ActiveHandleGuard>,
) {
    let _keep_alive = keep_alive_guard;
    let accept_response = Response::builder()
        .status(StatusCode::OK)
        .body(())
        .expect("build 200 OK WebTransport response");

    if let Err(error) = send_stream.send_response(accept_response).await {
        let _ = transports_table().remove(transport_id);
        session.mark_closed();
        EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            json!({
                "type": "error",
                "transportId": transport_id,
                "message": format!("Failed sending WebTransport 200 OK response: {error}"),
            })
            .to_string(),
            transport_id,
        );
        return;
    }

    // Keep the CONNECT stream open for the entire session lifetime.
    let _connect_stream = send_stream;

    EVENT_QUEUE.push_serialized(
        wake_notifier.as_ref(),
        json!({
            "type": "ready",
            "transportId": transport_id,
            "maxDatagramSize": max_datagram_size,
        })
        .to_string(),
        transport_id,
    );

    let close_reason = drive_session_io(
        session.connection.clone(),
        session.session_id,
        Arc::clone(&session.close_signal),
        transport_id,
        io_context(),
        wake_notifier.clone(),
    )
    .await;
    let _ = transports_table().remove(transport_id);
    if session.mark_closed() {
        EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            json!({
                "type": "closed",
                "transportId": transport_id,
                "closeCode": 0,
                "reason": close_reason.to_string(),
            })
            .to_string(),
            transport_id,
        );
    }
}

fn handle_upgrade(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: UpgradeRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new(
                "WebTransportUpgradeError",
                format!("Invalid RPC payload: {error}"),
            )
        })?;

    let Some(slot) = take_exchange_upgrade_slot(request.exchange_id) else {
        return Err(InteropError::new(
            "WebTransportUpgradeError",
            "Request is not an HTTP/3 Extended CONNECT WebTransport request",
        ));
    };

    let IncomingUpgradeSlot::Http3ExtendedConnect {
        protocol,
        session_id,
        quic_connection: Some(connection),
        send_stream: Some(send_stream),
    } = slot
    else {
        return Err(InteropError::new(
            "WebTransportUpgradeError",
            "Request did not arrive over an HTTP/3 Extended CONNECT WebTransport stream",
        ));
    };

    if !protocol.eq_ignore_ascii_case("webtransport") {
        return Err(InteropError::new(
            "WebTransportUpgradeError",
            format!("Expected HTTP/3 :protocol 'webtransport', got '{protocol}'"),
        ));
    }

    let max_datagram_size = connection.max_datagram_size().unwrap_or(1200);
    let session = Arc::new(ServerTransportSession::new(connection.clone(), session_id));
    let transport_id = transports_table().insert(Arc::clone(&session));
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();

    tokio_handle.spawn(run_webtransport_server_session(
        send_stream,
        session,
        transport_id,
        max_datagram_size,
        wake_notifier,
        keep_alive_guard,
    ));

    Ok(json!({
        "transportId": transport_id,
        "status": 200,
        "maxDatagramSize": max_datagram_size,
    }))
}

fn handle_close(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: CloseRequest = request.into_deserialize()?;
    if let Some(session) = transports_table().remove(request.transport_id) {
        let code = request.close_code.unwrap_or(0);
        let reason = request.reason.unwrap_or_default();
        session.connection.close(code.into(), reason.as_bytes());
        // Wake background tasks; let the connection teardown task emit the single `"closed"` event.
        session.close_signal.notify_waiters();
    }
    Ok(json!({ "closed": true }))
}

fn handle_net_webtransport_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "upgrade" => handle_upgrade(request),
        "create_bidi_stream" => {
            shared_create_bidi_stream(request, io_context(), active_connection_and_session)
        }
        "create_uni_stream" => {
            shared_create_uni_stream(request, io_context(), active_connection_and_session)
        }
        "stream_close_write" => shared_stream_close_write(request, io_context()),
        "stream_reset" => shared_stream_reset(request, io_context()),
        "stream_read" => shared_stream_read(request, io_context()),
        "close" => handle_close(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_webtransport_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_webtransport_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_net_webtransport_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_net_webtransport_rpc)
}

fn handle_net_webtransport_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    match request.operation {
        "stream_write" => shared_stream_write_binary(request, io_context()),
        "send_datagram" => shared_send_datagram_binary(request, active_connection_and_session),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_webtransport_binary_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_webtransport_binary_call"` zero-copy binary RPC operations
/// (`stream_write`, `send_datagram`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or closed streams/sessions.
pub fn dispatch_net_webtransport_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(
        operation,
        meta_json,
        input_bytes,
        handle_net_webtransport_binary_rpc,
    )
}

define_host_channel!(
    register_fn = ttunlov_register_net_webtransport,
    binding_name = c"net_webtransport_call",
    handler = handle_net_webtransport_rpc,
    binary_binding_name = c"net_webtransport_binary_call",
    binary_handler = handle_net_webtransport_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

#[cfg(test)]
mod tests;
