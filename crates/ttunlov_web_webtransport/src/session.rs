//! Shared HTTP/3 WebTransport QUIC varint framing, stream lifecycle, and datagram I/O helpers
//! reused by both the client (`ttunlov_web_webtransport`) and server (`ttunlov_net_webtransport`).

use std::sync::Arc;

use bytes::Bytes;
use quinn::{Connection, ConnectionError, RecvStream, SendStream};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::{Mutex as AsyncMutex, Notify};
use ttunlov_host_runtime::event_loop::acquire_tokio_handle_and_guard;
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, current_js_wake_notifier, encode_hexadecimal,
};

/// HTTP/3 unidirectional stream type reserved for WebTransport (RFC 9297 / draft-ietf-webtrans-http3).
pub const WEBTRANSPORT_UNI_STREAM_TYPE: u64 = 0x54;
/// HTTP/3 bidirectional stream signal reserved for WebTransport.
pub const WEBTRANSPORT_BIDI_STREAM_SIGNAL: u64 = 0x41;
/// Maximum byte length read per asynchronous `stream_read` chunk.
pub const MAX_READ_CHUNK_BYTES: usize = 65_536;

/// Per-crate event queue and stream handle tables bound to a WebTransport session driver.
#[derive(Clone, Copy)]
pub struct WebTransportIoContext {
    pub event_queue: &'static JsEventQueue,
    pub send_streams: &'static HandleTable<Arc<AsyncMutex<SendStream>>>,
    pub recv_streams: &'static HandleTable<Arc<AsyncMutex<RecvStream>>>,
}

/// Encodes a QUIC variable-length integer (RFC 9000 Section 16).
#[allow(clippy::cast_possible_truncation)]
pub fn encode_quic_varint(value: u64, output: &mut Vec<u8>) {
    if value < (1 << 6) {
        output.push(value as u8);
    } else if value < (1 << 14) {
        let encoded = (value as u16) | (0b01 << 14);
        output.extend_from_slice(&encoded.to_be_bytes());
    } else if value < (1 << 30) {
        let encoded = (value as u32) | (0b10 << 30);
        output.extend_from_slice(&encoded.to_be_bytes());
    } else {
        let encoded = value | (0b11 << 62);
        output.extend_from_slice(&encoded.to_be_bytes());
    }
}

/// Decodes a QUIC variable-length integer from the start of `input`, returning `(value, bytes_read)`.
#[must_use]
pub fn decode_quic_varint(input: &[u8]) -> Option<(u64, usize)> {
    let first = *input.first()?;
    let prefix = first >> 6;
    let length = 1usize << prefix;
    if input.len() < length {
        return None;
    }
    let mut value = u64::from(first & 0x3f);
    for &byte in &input[1..length] {
        value = (value << 8) | u64::from(byte);
    }
    Some((value, length))
}

/// Reads a single QUIC variable-length integer from a `RecvStream`.
///
/// # Errors
///
/// Returns an error string if reading the varint prefix or remainder bytes fails.
pub async fn read_quic_varint(stream: &mut RecvStream) -> Result<u64, String> {
    let mut first = [0u8; 1];
    stream
        .read_exact(&mut first)
        .await
        .map_err(|error| format!("Failed reading QUIC varint prefix: {error}"))?;
    let prefix = first[0] >> 6;
    let length = 1usize << prefix;
    let mut value = u64::from(first[0] & 0x3f);
    if length > 1 {
        let mut remainder = [0u8; 7];
        stream
            .read_exact(&mut remainder[..length - 1])
            .await
            .map_err(|error| format!("Failed reading QUIC varint bytes: {error}"))?;
        for &byte in &remainder[..length - 1] {
            value = (value << 8) | u64::from(byte);
        }
    }
    Ok(value)
}

/// Opens an outbound WebTransport bidirectional stream and writes its RFC 9297 framing header.
///
/// # Errors
///
/// Returns an error string if opening the QUIC stream or writing its header fails.
pub async fn open_bidi_stream(
    connection: &Connection,
    session_id: u64,
) -> Result<(SendStream, RecvStream), String> {
    let (mut send_stream, recv_stream) = connection
        .open_bi()
        .await
        .map_err(|error| format!("Failed opening bidi stream: {error}"))?;
    let mut header = Vec::with_capacity(16);
    encode_quic_varint(WEBTRANSPORT_BIDI_STREAM_SIGNAL, &mut header);
    encode_quic_varint(session_id, &mut header);
    send_stream
        .write_all(&header)
        .await
        .map_err(|error| format!("Failed writing bidi stream header: {error}"))?;
    Ok((send_stream, recv_stream))
}

/// Opens an outbound WebTransport unidirectional stream and writes its RFC 9297 framing header.
///
/// # Errors
///
/// Returns an error string if opening the QUIC stream or writing its header fails.
pub async fn open_uni_stream(
    connection: &Connection,
    session_id: u64,
) -> Result<SendStream, String> {
    let mut send_stream = connection
        .open_uni()
        .await
        .map_err(|error| format!("Failed opening uni stream: {error}"))?;
    let mut header = Vec::with_capacity(16);
    encode_quic_varint(WEBTRANSPORT_UNI_STREAM_TYPE, &mut header);
    encode_quic_varint(session_id, &mut header);
    send_stream
        .write_all(&header)
        .await
        .map_err(|error| format!("Failed writing uni stream header: {error}"))?;
    Ok(send_stream)
}

/// Sends an unreliable WebTransport datagram prefixed with the RFC 9297 quarter-stream ID.
///
/// # Errors
///
/// Returns an error string if the QUIC connection rejects the datagram.
pub fn send_datagram(
    connection: &Connection,
    session_id: u64,
    payload: &[u8],
) -> Result<(), String> {
    let mut frame = Vec::with_capacity(8 + payload.len());
    encode_quic_varint(session_id / 4, &mut frame);
    frame.extend_from_slice(payload);
    connection
        .send_datagram(Bytes::from(frame))
        .map_err(|error| error.to_string())
}

/// Spawns incoming bidirectional, unidirectional, and datagram reader tasks for an active
/// WebTransport session, waits for connection close, and aborts all three tasks.
pub async fn drive_session_io(
    connection: Connection,
    session_id: u64,
    close_signal: Arc<Notify>,
    transport_id: u64,
    io_context: WebTransportIoContext,
    wake_notifier: Option<JsWakeNotifier>,
) -> ConnectionError {
    let bidi_task = tokio::spawn(accept_incoming_bidi_loop(
        connection.clone(),
        session_id,
        Arc::clone(&close_signal),
        transport_id,
        io_context,
        wake_notifier.clone(),
    ));
    let uni_task = tokio::spawn(accept_incoming_uni_loop(
        connection.clone(),
        session_id,
        Arc::clone(&close_signal),
        transport_id,
        io_context,
        wake_notifier.clone(),
    ));
    let datagram_task = tokio::spawn(read_datagrams_loop(
        connection.clone(),
        session_id,
        close_signal,
        transport_id,
        io_context.event_queue,
        wake_notifier,
    ));

    let close_reason = connection.closed().await;
    bidi_task.abort();
    uni_task.abort();
    datagram_task.abort();
    close_reason
}

async fn accept_incoming_bidi_loop(
    connection: Connection,
    session_id: u64,
    close_signal: Arc<Notify>,
    transport_id: u64,
    io_context: WebTransportIoContext,
    wake_notifier: Option<JsWakeNotifier>,
) {
    loop {
        tokio::select! {
            () = close_signal.notified() => break,
            accepted = connection.accept_bi() => {
                let Ok((send_stream, mut recv_stream)) = accepted else {
                    break;
                };
                let Ok(signal) = read_quic_varint(&mut recv_stream).await else {
                    continue;
                };
                if signal != WEBTRANSPORT_BIDI_STREAM_SIGNAL {
                    continue;
                }
                let Ok(incoming_session_id) = read_quic_varint(&mut recv_stream).await else {
                    continue;
                };
                if incoming_session_id != session_id {
                    continue;
                }
                let send_id = io_context.send_streams.insert(Arc::new(AsyncMutex::new(send_stream)));
                let recv_id = io_context.recv_streams.insert(Arc::new(AsyncMutex::new(recv_stream)));
                io_context.event_queue.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "incoming_bidi",
                        "transportId": transport_id,
                        "sendStreamId": send_id,
                        "recvStreamId": recv_id,
                    })
                    .to_string(),
                    transport_id,
                );
            }
        }
    }
}

async fn accept_incoming_uni_loop(
    connection: Connection,
    session_id: u64,
    close_signal: Arc<Notify>,
    transport_id: u64,
    io_context: WebTransportIoContext,
    wake_notifier: Option<JsWakeNotifier>,
) {
    loop {
        tokio::select! {
            () = close_signal.notified() => break,
            accepted = connection.accept_uni() => {
                let Ok(mut recv_stream) = accepted else {
                    break;
                };
                let Ok(stream_type) = read_quic_varint(&mut recv_stream).await else {
                    continue;
                };
                if stream_type != WEBTRANSPORT_UNI_STREAM_TYPE {
                    continue;
                }
                let Ok(incoming_session_id) = read_quic_varint(&mut recv_stream).await else {
                    continue;
                };
                if incoming_session_id != session_id {
                    continue;
                }
                let recv_id = io_context.recv_streams.insert(Arc::new(AsyncMutex::new(recv_stream)));
                io_context.event_queue.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "incoming_uni",
                        "transportId": transport_id,
                        "recvStreamId": recv_id,
                    })
                    .to_string(),
                    transport_id,
                );
            }
        }
    }
}

async fn read_datagrams_loop(
    connection: Connection,
    session_id: u64,
    close_signal: Arc<Notify>,
    transport_id: u64,
    event_queue: &'static JsEventQueue,
    wake_notifier: Option<JsWakeNotifier>,
) {
    loop {
        tokio::select! {
            () = close_signal.notified() => break,
            received = connection.read_datagram() => {
                let Ok(datagram) = received else {
                    break;
                };
                let Some((quarter_stream_id, header_length)) = decode_quic_varint(&datagram) else {
                    continue;
                };
                if quarter_stream_id.saturating_mul(4) != session_id {
                    continue;
                }
                let payload_hex = encode_hexadecimal(&datagram[header_length..]);
                event_queue.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "datagram",
                        "transportId": transport_id,
                        "hex": payload_hex,
                    })
                    .to_string(),
                    transport_id,
                );
            }
        }
    }
}

/// Reads the next chunk from `stream` and pushes a `stream_chunk` or `stream_error` event.
pub async fn read_stream_chunk(
    transport_id: u64,
    stream_id: u64,
    request_id: u64,
    stream: Arc<AsyncMutex<RecvStream>>,
    io_context: WebTransportIoContext,
    wake_notifier: Option<JsWakeNotifier>,
) {
    let mut buffer = vec![0u8; MAX_READ_CHUNK_BYTES];
    let outcome = {
        let mut guard = stream.lock().await;
        guard.read(&mut buffer).await
    };
    match outcome {
        Ok(Some(bytes_read)) => {
            let hex = encode_hexadecimal(&buffer[..bytes_read]);
            io_context.event_queue.push_serialized(
                wake_notifier.as_ref(),
                json!({
                    "type": "stream_chunk",
                    "transportId": transport_id,
                    "streamId": stream_id,
                    "requestId": request_id,
                    "hex": hex,
                    "done": false,
                })
                .to_string(),
                transport_id,
            );
        }
        Ok(None) => {
            let _ = io_context.recv_streams.remove(stream_id);
            io_context.event_queue.push_serialized(
                wake_notifier.as_ref(),
                json!({
                    "type": "stream_chunk",
                    "transportId": transport_id,
                    "streamId": stream_id,
                    "requestId": request_id,
                    "hex": "",
                    "done": true,
                })
                .to_string(),
                transport_id,
            );
        }
        Err(error) => {
            let _ = io_context.recv_streams.remove(stream_id);
            emit_stream_error(
                io_context.event_queue,
                wake_notifier.as_ref(),
                transport_id,
                stream_id,
                Some(request_id),
                &error.to_string(),
            );
        }
    }
}

/// Emits a `"stream_error"` event for a failed read, write, finish, or reset operation.
pub fn emit_stream_error(
    event_queue: &JsEventQueue,
    wake_notifier: Option<&JsWakeNotifier>,
    transport_id: u64,
    stream_id: u64,
    request_id: Option<u64>,
    message: &str,
) {
    let mut payload = json!({
        "type": "stream_error",
        "transportId": transport_id,
        "streamId": stream_id,
        "message": message,
    });
    if let Some(id) = request_id
        && let Some(object) = payload.as_object_mut()
    {
        object.insert("requestId".to_owned(), json!(id));
    }
    event_queue.push_serialized(wake_notifier, payload.to_string(), transport_id);
}

fn emit_request_error(
    event_queue: &JsEventQueue,
    wake_notifier: Option<&JsWakeNotifier>,
    transport_id: u64,
    request_id: u64,
    message: &str,
) {
    event_queue.push_serialized(
        wake_notifier,
        json!({
            "type": "request_error",
            "transportId": transport_id,
            "requestId": request_id,
            "message": message,
        })
        .to_string(),
        transport_id,
    );
}

/// Request payload for creating an outbound bidirectional or unidirectional stream.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateStreamRequest {
    /// Transport session identifier.
    pub transport_id: u64,
    /// Per-call JS request correlation identifier.
    pub request_id: u64,
}

/// Binary metadata payload for `stream_write`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamWriteRequest {
    /// Send stream identifier.
    pub stream_id: u64,
    /// Optional transport session ID for `stream_error` attribution.
    #[serde(default)]
    pub transport_id: u64,
}

/// Binary metadata payload for `send_datagram`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendDatagramRequest {
    /// Transport session identifier.
    pub transport_id: u64,
}

/// Request payload for closing the write half of a send stream.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamCloseRequest {
    /// Send stream identifier.
    pub stream_id: u64,
    /// Optional transport session ID for `stream_error` attribution.
    #[serde(default)]
    pub transport_id: u64,
}

/// Request payload for resetting a send stream with an error code.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamResetRequest {
    /// Send stream identifier.
    pub stream_id: u64,
    /// Optional HTTP/3 error code (`0` when omitted).
    pub error_code: Option<u32>,
    /// Optional transport session ID for `stream_error` attribution.
    #[serde(default)]
    pub transport_id: u64,
}

/// Request payload for reading the next chunk from a receive stream.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_field_names)]
pub struct StreamReadRequest {
    /// Transport session identifier.
    pub transport_id: u64,
    /// Receive stream identifier.
    pub stream_id: u64,
    /// Per-call JS request correlation identifier.
    pub request_id: u64,
}

/// Request payload for closing a WebTransport session.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseRequest {
    /// Transport session identifier.
    pub transport_id: u64,
    /// Optional application close code (`0` when omitted).
    pub close_code: Option<u32>,
    /// Optional UTF-8 close reason.
    pub reason: Option<String>,
}

/// Opens an outbound bidirectional WebTransport stream and schedules the result event.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid payload or when the session is closed/not ready.
pub fn handle_create_bidi_stream(
    request: &mut RpcRequest<'_>,
    io_context: WebTransportIoContext,
    resolve_session: impl FnOnce(u64) -> Result<(Connection, u64), InteropError>,
) -> RpcResult {
    let parsed: CreateStreamRequest = request.into_deserialize()?;
    let (connection, session_id) = resolve_session(parsed.transport_id)?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    tokio_handle.spawn(async move {
        let _keep_alive = keep_alive_guard;
        match open_bidi_stream(&connection, session_id).await {
            Ok((send_stream, recv_stream)) => {
                let send_id = io_context
                    .send_streams
                    .insert(Arc::new(AsyncMutex::new(send_stream)));
                let recv_id = io_context
                    .recv_streams
                    .insert(Arc::new(AsyncMutex::new(recv_stream)));
                io_context.event_queue.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "bidi_created",
                        "transportId": parsed.transport_id,
                        "requestId": parsed.request_id,
                        "sendStreamId": send_id,
                        "recvStreamId": recv_id,
                    })
                    .to_string(),
                    parsed.transport_id,
                );
            }
            Err(error) => emit_request_error(
                io_context.event_queue,
                wake_notifier.as_ref(),
                parsed.transport_id,
                parsed.request_id,
                &error,
            ),
        }
    });
    Ok(json!({ "scheduled": true }))
}

/// Opens an outbound unidirectional WebTransport stream and schedules the result event.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid payload or when the session is closed/not ready.
pub fn handle_create_uni_stream(
    request: &mut RpcRequest<'_>,
    io_context: WebTransportIoContext,
    resolve_session: impl FnOnce(u64) -> Result<(Connection, u64), InteropError>,
) -> RpcResult {
    let parsed: CreateStreamRequest = request.into_deserialize()?;
    let (connection, session_id) = resolve_session(parsed.transport_id)?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    tokio_handle.spawn(async move {
        let _keep_alive = keep_alive_guard;
        match open_uni_stream(&connection, session_id).await {
            Ok(send_stream) => {
                let send_id = io_context
                    .send_streams
                    .insert(Arc::new(AsyncMutex::new(send_stream)));
                io_context.event_queue.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "uni_created",
                        "transportId": parsed.transport_id,
                        "requestId": parsed.request_id,
                        "sendStreamId": send_id,
                    })
                    .to_string(),
                    parsed.transport_id,
                );
            }
            Err(error) => emit_request_error(
                io_context.event_queue,
                wake_notifier.as_ref(),
                parsed.transport_id,
                parsed.request_id,
                &error,
            ),
        }
    });
    Ok(json!({ "scheduled": true }))
}

/// Schedules a binary write to a WebTransport send stream, emitting `stream_error` on failure.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid metadata or when the send stream is closed.
pub fn handle_stream_write_binary(
    request: &mut RpcRequest<'_>,
    io_context: WebTransportIoContext,
) -> BinaryRpcResult {
    let bytes = request.bytes.to_vec();
    let parsed: StreamWriteRequest = request.into_deserialize()?;
    let Some(stream) = io_context.send_streams.get_cloned(parsed.stream_id) else {
        return Err(InteropError::new("WebTransportError", "Send stream closed"));
    };
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    tokio_handle.spawn(async move {
        let _keep_alive = keep_alive_guard;
        let mut guard = stream.lock().await;
        if let Err(error) = guard.write_all(&bytes).await {
            emit_stream_error(
                io_context.event_queue,
                wake_notifier.as_ref(),
                parsed.transport_id,
                parsed.stream_id,
                None,
                &format!("Failed writing WebTransport stream: {error}"),
            );
        }
    });
    Ok(Vec::new())
}

/// Finishes a WebTransport send stream, emitting `stream_error` if `finish()` fails.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid payload.
pub fn handle_stream_close_write(
    request: &mut RpcRequest<'_>,
    io_context: WebTransportIoContext,
) -> RpcResult {
    let parsed: StreamCloseRequest = request.into_deserialize()?;
    if let Some(stream) = io_context.send_streams.remove(parsed.stream_id) {
        let wake_notifier = current_js_wake_notifier();
        let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
        tokio_handle.spawn(async move {
            let _keep_alive = keep_alive_guard;
            let mut guard = stream.lock().await;
            if let Err(error) = guard.finish() {
                emit_stream_error(
                    io_context.event_queue,
                    wake_notifier.as_ref(),
                    parsed.transport_id,
                    parsed.stream_id,
                    None,
                    &format!("Failed finishing WebTransport stream: {error}"),
                );
            }
        });
    }
    Ok(json!({ "closed": true }))
}

/// Resets a WebTransport send stream, emitting `stream_error` if `reset()` fails.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid payload.
pub fn handle_stream_reset(
    request: &mut RpcRequest<'_>,
    io_context: WebTransportIoContext,
) -> RpcResult {
    let parsed: StreamResetRequest = request.into_deserialize()?;
    if let Some(stream) = io_context.send_streams.remove(parsed.stream_id) {
        let error_code = parsed.error_code.unwrap_or(0);
        let wake_notifier = current_js_wake_notifier();
        let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
        tokio_handle.spawn(async move {
            let _keep_alive = keep_alive_guard;
            let mut guard = stream.lock().await;
            if let Err(error) = guard.reset(error_code.into()) {
                emit_stream_error(
                    io_context.event_queue,
                    wake_notifier.as_ref(),
                    parsed.transport_id,
                    parsed.stream_id,
                    None,
                    &format!("Failed resetting WebTransport stream: {error}"),
                );
            }
        });
    }
    Ok(json!({ "reset": true }))
}

/// Schedules reading the next chunk from a WebTransport receive stream.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid payload or when the receive stream is closed.
pub fn handle_stream_read(
    request: &mut RpcRequest<'_>,
    io_context: WebTransportIoContext,
) -> RpcResult {
    let parsed: StreamReadRequest = request.into_deserialize()?;
    let Some(stream) = io_context.recv_streams.get_cloned(parsed.stream_id) else {
        return Err(InteropError::new(
            "WebTransportError",
            "Receive stream closed",
        ));
    };
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    tokio_handle.spawn(async move {
        let _keep_alive = keep_alive_guard;
        read_stream_chunk(
            parsed.transport_id,
            parsed.stream_id,
            parsed.request_id,
            stream,
            io_context,
            wake_notifier,
        )
        .await;
    });
    Ok(json!({ "scheduled": true }))
}

/// Sends a binary WebTransport datagram on the session resolved from `request`.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid metadata, closed session, or datagram send failure.
pub fn handle_send_datagram_binary(
    request: &mut RpcRequest<'_>,
    resolve_session: impl FnOnce(u64) -> Result<(Connection, u64), InteropError>,
) -> BinaryRpcResult {
    let bytes = request.bytes;
    let parsed: SendDatagramRequest = request.into_deserialize()?;
    let (connection, session_id) = resolve_session(parsed.transport_id)?;
    send_datagram(&connection, session_id, bytes)
        .map_err(|error| InteropError::new("WebTransportError", error))?;
    Ok(Vec::new())
}
