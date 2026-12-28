//! Shared RFC 6455 WebSocket session state, close-frame parsing, and full-duplex I/O loop
//! reused by both the client (`ttunlov_web_websocket`) and server (`ttunlov_net_websocket`).

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use fastwebsockets::{FragmentCollectorRead, Frame, OpCode, Payload, WebSocket, WebSocketError};
use serde::Deserialize;
use serde_json::json;
use tokio::io::{AsyncRead, AsyncWrite, WriteHalf};
use tokio::sync::{Mutex as AsyncMutex, mpsc};
use tokio::task::JoinHandle;
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, encode_hexadecimal,
};

/// Bounded channel capacity for outbound WebSocket commands.
pub const OUTBOUND_CHANNEL_CAPACITY: usize = 64;
/// RFC 6455 normal closure status code.
pub const NORMAL_CLOSE_CODE: u16 = 1000;
/// RFC 6455 synthetic code used when a close frame carries no status code.
pub const NO_STATUS_CLOSE_CODE: u16 = 1005;
/// RFC 6455 synthetic code used for abnormal connection termination.
pub const ABNORMAL_CLOSE_CODE: u16 = 1006;

/// Outbound command queued from synchronous JS RPC calls onto a WebSocket writer task.
pub enum OutboundCommand {
    /// Send a UTF-8 text message frame.
    Text(String),
    /// Send a binary message frame.
    Binary(Vec<u8>),
    /// Send a close frame and stop draining subsequent commands.
    Close { code: u16, reason: String },
}

/// Active WebSocket session shared between the handle table and its background I/O task.
pub struct WebSocketSession {
    /// Bounded sender forwarding outbound text, binary, and close frames to the writer task.
    pub command_sender: mpsc::Sender<OutboundCommand>,
    is_closed: AtomicBool,
}

impl WebSocketSession {
    /// Creates an open session backed by `command_sender`.
    #[must_use]
    pub fn new(command_sender: mpsc::Sender<OutboundCommand>) -> Self {
        Self {
            command_sender,
            is_closed: AtomicBool::new(false),
        }
    }

    /// Transitions the session to closed, returning `true` only for the first caller.
    #[must_use]
    pub fn mark_closed(&self) -> bool {
        !self.is_closed.swap(true, Ordering::SeqCst)
    }
}

/// Decodes an RFC 6455 close frame payload into `(code, reason)`.
#[must_use]
pub fn parse_close_payload(payload: &[u8]) -> (u16, String) {
    if payload.len() >= 2 {
        let code = u16::from_be_bytes([payload[0], payload[1]]);
        let reason = String::from_utf8_lossy(&payload[2..]).into_owned();
        (code, reason)
    } else {
        (NO_STATUS_CLOSE_CODE, String::new())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendTextRequest {
    socket_id: u64,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendBinaryRequest {
    socket_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloseRequest {
    socket_id: u64,
    code: Option<u16>,
    reason: Option<String>,
}

/// Queues a UTF-8 text message frame for `socket_id`.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid payload or when the socket is not open.
pub fn handle_send_text(
    request: &mut RpcRequest<'_>,
    sockets: &HandleTable<Arc<WebSocketSession>>,
) -> RpcResult {
    let parsed: SendTextRequest = request.into_deserialize()?;
    let Some(session) = sockets.get_cloned(parsed.socket_id) else {
        return Err(InteropError::dom_exception(
            "InvalidStateError",
            "WebSocket is not open",
        ));
    };
    let _ = session
        .command_sender
        .try_send(OutboundCommand::Text(parsed.text));
    Ok(json!({ "queued": true }))
}

/// Queues a binary message frame for `socket_id`.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid metadata or when the socket is not open.
pub fn handle_send_binary(
    request: &mut RpcRequest<'_>,
    sockets: &HandleTable<Arc<WebSocketSession>>,
) -> BinaryRpcResult {
    let bytes = request.bytes.to_vec();
    let parsed: SendBinaryRequest = request.into_deserialize()?;
    let Some(session) = sockets.get_cloned(parsed.socket_id) else {
        return Err(InteropError::dom_exception(
            "InvalidStateError",
            "WebSocket is not open",
        ));
    };
    let _ = session
        .command_sender
        .try_send(OutboundCommand::Binary(bytes));
    Ok(Vec::new())
}

/// Queues an RFC 6455 close frame for `socket_id` if still open.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid payload.
pub fn handle_close(
    request: &mut RpcRequest<'_>,
    sockets: &HandleTable<Arc<WebSocketSession>>,
) -> RpcResult {
    let parsed: CloseRequest = request.into_deserialize()?;
    if let Some(session) = sockets.get_cloned(parsed.socket_id) {
        let code = parsed.code.unwrap_or(NORMAL_CLOSE_CODE);
        let reason = parsed.reason.unwrap_or_default();
        let _ = session
            .command_sender
            .try_send(OutboundCommand::Close { code, reason });
    }
    Ok(json!({ "closing": true }))
}

fn spawn_writer_task<Stream>(
    writer: Arc<AsyncMutex<fastwebsockets::WebSocketWrite<WriteHalf<Stream>>>>,
    _session: Arc<WebSocketSession>,
    mut command_receiver: mpsc::Receiver<OutboundCommand>,
) -> JoinHandle<()>
where
    Stream: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    tokio::spawn(async move {
        while let Some(command) = command_receiver.recv().await {
            let frame = match command {
                OutboundCommand::Text(text) => Frame::text(Payload::Owned(text.into_bytes())),
                OutboundCommand::Binary(bytes) => Frame::binary(Payload::Owned(bytes)),
                OutboundCommand::Close { code, reason } => {
                    let close_frame = Frame::close(code, reason.as_bytes());
                    let mut guard = writer.lock().await;
                    let _ = guard.write_frame(close_frame).await;
                    break;
                }
            };
            let mut guard = writer.lock().await;
            if guard.write_frame(frame).await.is_err() {
                break;
            }
        }
    })
}

/// Drives full-duplex RFC 6455 frame I/O for `socket`, emitting events into `event_queue`
/// and removing `socket_id` from `sockets` when the connection terminates.
pub async fn drive_websocket_io<Stream>(
    socket_id: u64,
    session: Arc<WebSocketSession>,
    command_receiver: mpsc::Receiver<OutboundCommand>,
    socket: WebSocket<Stream>,
    sockets: &'static HandleTable<Arc<WebSocketSession>>,
    event_queue: &'static JsEventQueue,
    wake_notifier: Option<JsWakeNotifier>,
) where
    Stream: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (read_half, write_half) = socket.split(tokio::io::split);
    let mut reader = FragmentCollectorRead::new(read_half);
    let writer = Arc::new(AsyncMutex::new(write_half));
    let writer_task =
        spawn_writer_task(Arc::clone(&writer), Arc::clone(&session), command_receiver);

    let writer_for_control = Arc::clone(&writer);
    let mut control_sender = move |frame: Frame<'_>| {
        let writer_clone = Arc::clone(&writer_for_control);
        let owned_opcode = frame.opcode;
        let owned_payload = frame.payload.to_vec();
        async move {
            let owned_frame = Frame::new(true, owned_opcode, None, Payload::Owned(owned_payload));
            let mut guard = writer_clone.lock().await;
            guard.write_frame(owned_frame).await
        }
    };

    let close_info = read_frames_loop(
        &mut reader,
        &mut control_sender,
        socket_id,
        event_queue,
        wake_notifier.as_ref(),
    )
    .await;

    writer_task.abort();
    let _ = sockets.remove(socket_id);
    if session.mark_closed() {
        let (code, reason, was_clean) = close_info;
        event_queue.push_serialized(
            wake_notifier.as_ref(),
            json!({
                "type": "close",
                "socketId": socket_id,
                "code": code,
                "reason": reason,
                "wasClean": was_clean,
            })
            .to_string(),
            socket_id,
        );
    }
}

async fn read_frames_loop<Stream, ControlFn, ControlFuture>(
    reader: &mut FragmentCollectorRead<tokio::io::ReadHalf<Stream>>,
    control_sender: &mut ControlFn,
    socket_id: u64,
    event_queue: &'static JsEventQueue,
    wake_notifier: Option<&JsWakeNotifier>,
) -> (u16, String, bool)
where
    Stream: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    ControlFn: FnMut(Frame<'_>) -> ControlFuture,
    ControlFuture: std::future::Future<Output = Result<(), WebSocketError>>,
{
    loop {
        match reader.read_frame(control_sender).await {
            Ok(frame) => match frame.opcode {
                OpCode::Text => {
                    let text = String::from_utf8_lossy(&frame.payload).into_owned();
                    event_queue.push_serialized(
                        wake_notifier,
                        json!({
                            "type": "message",
                            "socketId": socket_id,
                            "messageType": "text",
                            "text": text,
                        })
                        .to_string(),
                        socket_id,
                    );
                }
                OpCode::Binary => {
                    let hex = encode_hexadecimal(&frame.payload);
                    event_queue.push_serialized(
                        wake_notifier,
                        json!({
                            "type": "message",
                            "socketId": socket_id,
                            "messageType": "binary",
                            "hex": hex,
                        })
                        .to_string(),
                        socket_id,
                    );
                }
                OpCode::Close => {
                    let (code, reason) = parse_close_payload(&frame.payload);
                    return (code, reason, true);
                }
                OpCode::Ping | OpCode::Pong | OpCode::Continuation => {}
            },
            Err(WebSocketError::ConnectionClosed) => {
                return (NORMAL_CLOSE_CODE, String::new(), true);
            }
            Err(error) => {
                event_queue.push_serialized(
                    wake_notifier,
                    json!({
                        "type": "error",
                        "socketId": socket_id,
                        "message": error.to_string(),
                    })
                    .to_string(),
                    socket_id,
                );
                return (ABNORMAL_CLOSE_CODE, error.to_string(), false);
            }
        }
    }
}
