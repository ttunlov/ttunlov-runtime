//! Shared Tokio `AsyncRead + AsyncWrite` byte-stream engine reused by `ttunlov_net_unix` and
//! `ttunlov_net_tcp` without introducing a `rustls` dependency into `ttunlov_net_unix`.

use std::future::Future;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::json;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::{Mutex as AsyncMutex, Notify};
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, acquire_tokio_handle_and_guard};
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, current_js_wake_notifier, encode_hexadecimal,
};

/// Pull-driven read chunk buffer size in bytes (64 KiB).
pub const READ_BUFFER_CAPACITY_BYTES: usize = 65_536;

/// Type-erased asynchronous byte-stream reader half.
pub type DynamicReader = Box<dyn AsyncRead + Send + Unpin>;
/// Type-erased asynchronous byte-stream writer half.
pub type DynamicWriter = Box<dyn AsyncWrite + Send + Unpin>;

/// Active byte-stream connection stored in a crate's [`HandleTable`].
pub struct StreamConnection {
    /// Reader half guarded by an async mutex for pull-driven reads.
    pub reader: Arc<AsyncMutex<DynamicReader>>,
    /// Writer half guarded by an async mutex for sequential writes and half-close.
    pub writer: Arc<AsyncMutex<DynamicWriter>>,
    /// Keeps the host event loop alive while this connection is open.
    pub _keep_alive_guard: Option<ActiveHandleGuard>,
}

impl StreamConnection {
    /// Constructs a new connection entry from split reader/writer halves.
    #[must_use]
    pub fn new(
        reader: DynamicReader,
        writer: DynamicWriter,
        keep_alive_guard: Option<ActiveHandleGuard>,
    ) -> Self {
        Self {
            reader: Arc::new(AsyncMutex::new(reader)),
            writer: Arc::new(AsyncMutex::new(writer)),
            _keep_alive_guard: keep_alive_guard,
        }
    }
}

/// Active byte-stream server entry stored in a crate's [`HandleTable`].
pub struct StreamServer<Metadata = ()> {
    /// Transport-specific metadata (for example, socket file path on Unix).
    pub metadata: Metadata,
    /// Signals the accept loop to terminate when the server is closed.
    pub shutdown_signal: Arc<Notify>,
    /// Keeps the host event loop alive while this server is listening.
    pub _keep_alive_guard: Option<ActiveHandleGuard>,
}

/// Shared JSON/binary metadata payload for `read`, `write`, and `shutdown_write` calls.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamConnectionRequest {
    /// Connection handle identifier.
    pub connection_id: u64,
    /// Per-call JS request correlation identifier.
    pub request_id: u64,
}

/// Shared handle-ID payload for closing a connection or server.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamHandleIdRequest {
    /// Connection or server handle identifier.
    #[serde(alias = "connectionId", alias = "serverId")]
    pub id: u64,
}

/// Per-crate event queue, handle tables, and diagnostic strings for shared stream operations.
#[derive(Clone, Copy)]
pub struct StreamTransportContext {
    /// Event queue belonging to the calling transport crate.
    pub event_queue: &'static JsEventQueue,
    /// Active connection handle table belonging to the calling transport crate.
    pub connections: &'static HandleTable<StreamConnection>,
    /// Error message returned when a connection handle is missing or closed.
    pub closed_message: &'static str,
    /// Event `type` emitted when `shutdown_write` finishes (`"write_result"` or `"shutdown_result"`).
    pub shutdown_event_type: &'static str,
}

/// Emits a structured error event onto `event_queue`.
pub fn emit_error_event(
    event_queue: &JsEventQueue,
    wake_notifier: Option<&JsWakeNotifier>,
    event_type: &str,
    request_id: u64,
    error_name: &str,
    message: &str,
    wake_tag: u64,
) {
    event_queue.push_serialized(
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

/// Emits a structured success event onto `event_queue`.
pub fn emit_ok_event(
    event_queue: &JsEventQueue,
    wake_notifier: Option<&JsWakeNotifier>,
    event_type: &str,
    request_id: u64,
    wake_tag: u64,
) {
    event_queue.push_serialized(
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

/// Looks up the async writer half for `connection_id`.
///
/// # Errors
///
/// Returns [`InteropError`] if the connection handle is closed or unknown.
pub fn lookup_connection_writer(
    context: StreamTransportContext,
    connection_id: u64,
) -> Result<Arc<AsyncMutex<DynamicWriter>>, InteropError> {
    context
        .connections
        .with_entry(connection_id, |entry| Arc::clone(&entry.writer))
        .ok_or_else(|| InteropError::new("Error", context.closed_message))
}

/// Runs a `tokio::select!` accept loop until `shutdown_signal` fires, invoking `on_accept` for
/// each accept outcome.
pub async fn run_accept_loop<Item, AcceptFn, AcceptFuture, HandlerFn>(
    shutdown_signal: Arc<Notify>,
    mut accept_next: AcceptFn,
    mut on_accept: HandlerFn,
) where
    AcceptFn: FnMut() -> AcceptFuture,
    AcceptFuture: Future<Output = Item>,
    HandlerFn: FnMut(Item),
{
    loop {
        tokio::select! {
            () = shutdown_signal.notified() => break,
            accept_outcome = accept_next() => {
                on_accept(accept_outcome);
            }
        }
    }
}

/// Schedules a single 64 KiB pull-driven read on the connection referenced by `request`.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid JSON payload or closed connection handle.
pub fn handle_read_chunk(
    request: &mut RpcRequest<'_>,
    context: StreamTransportContext,
    response_json: serde_json::Value,
) -> RpcResult {
    let parsed: StreamConnectionRequest = request.into_deserialize()?;
    let Some(reader) = context
        .connections
        .with_entry(parsed.connection_id, |entry| Arc::clone(&entry.reader))
    else {
        return Err(InteropError::new("Error", context.closed_message));
    };

    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = parsed.request_id;
    let connection_id = parsed.connection_id;

    tokio_handle.spawn(async move {
        let mut buffer = vec![0u8; READ_BUFFER_CAPACITY_BYTES];
        let mut reader_guard = reader.lock().await;
        match reader_guard.read(&mut buffer).await {
            Ok(0) => context.event_queue.push_serialized(
                wake_notifier.as_ref(),
                json!({
                    "type": "read_result",
                    "requestId": request_id,
                    "done": true
                })
                .to_string(),
                connection_id,
            ),
            Ok(bytes_read) => context.event_queue.push_serialized(
                wake_notifier.as_ref(),
                json!({
                    "type": "read_result",
                    "requestId": request_id,
                    "done": false,
                    "hex": encode_hexadecimal(&buffer[..bytes_read])
                })
                .to_string(),
                connection_id,
            ),
            Err(error) => emit_error_event(
                context.event_queue,
                wake_notifier.as_ref(),
                "read_result",
                request_id,
                "Error",
                &error.to_string(),
                connection_id,
            ),
        }
    });

    Ok(response_json)
}

/// Schedules a write-side half-close (`shutdown()`) on the connection referenced by `request`.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid JSON payload or closed connection handle.
pub fn handle_shutdown_write(
    request: &mut RpcRequest<'_>,
    context: StreamTransportContext,
    response_json: serde_json::Value,
) -> RpcResult {
    let parsed: StreamConnectionRequest = request.into_deserialize()?;
    let writer = lookup_connection_writer(context, parsed.connection_id)?;

    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = parsed.request_id;
    let connection_id = parsed.connection_id;

    tokio_handle.spawn(async move {
        let mut writer_guard = writer.lock().await;
        match writer_guard.shutdown().await {
            Ok(()) => emit_ok_event(
                context.event_queue,
                wake_notifier.as_ref(),
                context.shutdown_event_type,
                request_id,
                connection_id,
            ),
            Err(error) => emit_error_event(
                context.event_queue,
                wake_notifier.as_ref(),
                context.shutdown_event_type,
                request_id,
                "Error",
                &error.to_string(),
                connection_id,
            ),
        }
    });

    Ok(response_json)
}

/// Schedules a zero-copy binary `write_all` + `flush` on the connection referenced by `request`.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid JSON metadata or closed connection handle.
pub fn handle_write_binary(
    request: &mut RpcRequest<'_>,
    context: StreamTransportContext,
) -> BinaryRpcResult {
    let bytes = request.bytes.to_vec();
    let parsed: StreamConnectionRequest = request.into_deserialize()?;
    let writer = lookup_connection_writer(context, parsed.connection_id)?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = parsed.request_id;
    let connection_id = parsed.connection_id;

    tokio_handle.spawn(async move {
        let mut writer_guard = writer.lock().await;
        let write_outcome = async {
            writer_guard.write_all(&bytes).await?;
            writer_guard.flush().await
        }
        .await;

        match write_outcome {
            Ok(()) => emit_ok_event(
                context.event_queue,
                wake_notifier.as_ref(),
                "write_result",
                request_id,
                connection_id,
            ),
            Err(error) => emit_error_event(
                context.event_queue,
                wake_notifier.as_ref(),
                "write_result",
                request_id,
                "Error",
                &error.to_string(),
                connection_id,
            ),
        }
    });

    Ok(Vec::new())
}

/// Removes a connection handle from `connections`.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid JSON payload.
pub fn handle_close_connection(
    request: &mut RpcRequest<'_>,
    connections: &HandleTable<StreamConnection>,
    response_json: serde_json::Value,
) -> RpcResult {
    let parsed: StreamHandleIdRequest = request.into_deserialize()?;
    let _ = connections.remove(parsed.id);
    Ok(response_json)
}

/// Removes a server handle from `servers`, signals shutdown, and returns its metadata if present.
///
/// # Errors
///
/// Returns [`InteropError`] on invalid JSON payload.
pub fn handle_close_server<Metadata>(
    request: &mut RpcRequest<'_>,
    servers: &HandleTable<StreamServer<Metadata>>,
) -> Result<Option<Metadata>, InteropError> {
    let parsed: StreamHandleIdRequest = request.into_deserialize()?;
    Ok(servers.remove(parsed.id).map(|entry| {
        entry.shutdown_signal.notify_waiters();
        entry.metadata
    }))
}
