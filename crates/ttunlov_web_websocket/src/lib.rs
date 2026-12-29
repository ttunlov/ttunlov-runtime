//! Client-side `WebSocket` and `WebSocketStream` over HTTP/1.1 (`Upgrade: websocket`) and
//! HTTP/2 (RFC 8441 Extended `CONNECT` with `:protocol = websocket`).
//!
//! Uses `fastwebsockets` for RFC 6455 framing, `ttunlov_net_tls` pure-Rust `rustls` verification
//! (plus optional `TTUNLOV_TEST_EXTRA_CA_CERTIFICATE_PATH` for loopback integration tests), and push-based
//! JS wake notifications with zero polling.

pub mod session;

use std::future::Future;
use std::io;
use std::pin::Pin;
use std::sync::{Arc, OnceLock};
use std::task::{Context, Poll};

use bytes::{Buf, Bytes};
use fastwebsockets::{Role, WebSocket};
use http::header::{CONNECTION, HOST, SEC_WEBSOCKET_EXTENSIONS, SEC_WEBSOCKET_PROTOCOL, UPGRADE};
use http::{HeaderValue, Method, Request, StatusCode};
use hyper::body::{Body, Frame as HyperFrame, Incoming};
use hyper_util::rt::{TokioExecutor, TokioIo};
use serde::Deserialize;
use serde_json::json;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio_rustls::TlsConnector;
use ttunlov_host_runtime::event_loop::acquire_tokio_handle_and_guard;
use ttunlov_host_runtime::handle_table::HandleTable;
use ttunlov_host_runtime::{JsEventQueue, JsWakeNotifier, current_js_wake_notifier};
use ttunlov_interop::{
    BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel,
    dispatch_binary_channel, dispatch_json_channel,
};
use ttunlov_net_tls::{
    TlsClientConfiguration, build_client_config, load_extra_ca_certs, parse_server_name,
    resolve_socket_address,
};

use session::{
    ABNORMAL_CLOSE_CODE, OUTBOUND_CHANNEL_CAPACITY, OutboundCommand, WebSocketSession,
    drive_websocket_io, handle_close as shared_handle_close,
    handle_send_binary as shared_handle_send_binary, handle_send_text as shared_handle_send_text,
};

const WAKE_CALLBACK_NAME: &str = "__dispatch_web_websocket_event";
const HTTP2_BODY_CHANNEL_CAPACITY: usize = 32;

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static SOCKETS: OnceLock<HandleTable<Arc<WebSocketSession>>> = OnceLock::new();

fn sockets_table() -> &'static HandleTable<Arc<WebSocketSession>> {
    SOCKETS.get_or_init(HandleTable::new)
}

struct ChannelRequestBody {
    receiver: mpsc::Receiver<Result<Bytes, io::Error>>,
}

impl Body for ChannelRequestBody {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<HyperFrame<Self::Data>, Self::Error>>> {
        match self.receiver.poll_recv(context) {
            Poll::Ready(Some(Ok(chunk))) => Poll::Ready(Some(Ok(HyperFrame::data(chunk)))),
            Poll::Ready(Some(Err(error))) => Poll::Ready(Some(Err(error))),
            Poll::Ready(None) => Poll::Ready(None),
            Poll::Pending => Poll::Pending,
        }
    }
}

type PendingPermitFuture = Pin<
    Box<
        dyn Future<
                Output = Result<
                    mpsc::OwnedPermit<Result<Bytes, io::Error>>,
                    mpsc::error::SendError<()>,
                >,
            > + Send,
    >,
>;

/// Adapts a `hyper` HTTP/2 Extended `CONNECT` response/request stream pair into `AsyncRead + AsyncWrite`
/// so `fastwebsockets` can frame RFC 6455 messages directly over RFC 8441.
struct Http2ConnectStream {
    response_body: Incoming,
    request_sender: mpsc::Sender<Result<Bytes, io::Error>>,
    read_buffer: Bytes,
    pending_permit: Option<PendingPermitFuture>,
}

impl AsyncRead for Http2ConnectStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        destination: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        loop {
            if self.read_buffer.has_remaining() {
                let bytes_to_copy = self.read_buffer.remaining().min(destination.remaining());
                destination.put_slice(&self.read_buffer[..bytes_to_copy]);
                self.read_buffer.advance(bytes_to_copy);
                return Poll::Ready(Ok(()));
            }
            match Pin::new(&mut self.response_body).poll_frame(context) {
                Poll::Ready(Some(Ok(frame))) => {
                    if let Ok(data) = frame.into_data()
                        && !data.is_empty()
                    {
                        self.read_buffer = data;
                    }
                }
                Poll::Ready(Some(Err(error))) => {
                    return Poll::Ready(Err(io::Error::other(error.to_string())));
                }
                Poll::Ready(None) => return Poll::Ready(Ok(())),
                Poll::Pending => return Poll::Pending,
            }
        }
    }
}

impl AsyncWrite for Http2ConnectStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &[u8],
    ) -> Poll<io::Result<usize>> {
        if buffer.is_empty() {
            return Poll::Ready(Ok(0));
        }
        if let Some(permit_future) = self.pending_permit.as_mut() {
            match permit_future.as_mut().poll(context) {
                Poll::Ready(Ok(permit)) => {
                    self.pending_permit = None;
                    permit.send(Ok(Bytes::copy_from_slice(buffer)));
                    return Poll::Ready(Ok(buffer.len()));
                }
                Poll::Ready(Err(_)) => {
                    self.pending_permit = None;
                    return Poll::Ready(Err(io::Error::new(
                        io::ErrorKind::BrokenPipe,
                        "HTTP/2 WebSocket outbound stream closed",
                    )));
                }
                Poll::Pending => return Poll::Pending,
            }
        }
        let chunk = Bytes::copy_from_slice(buffer);
        match self.request_sender.try_send(Ok(chunk)) {
            Ok(()) => Poll::Ready(Ok(buffer.len())),
            Err(mpsc::error::TrySendError::Full(unsent_chunk)) => {
                let mut reserve_future = Box::pin(self.request_sender.clone().reserve_owned());
                match reserve_future.as_mut().poll(context) {
                    Poll::Ready(Ok(permit)) => {
                        permit.send(unsent_chunk);
                        Poll::Ready(Ok(buffer.len()))
                    }
                    Poll::Ready(Err(_)) => Poll::Ready(Err(io::Error::new(
                        io::ErrorKind::BrokenPipe,
                        "HTTP/2 WebSocket outbound stream closed",
                    ))),
                    Poll::Pending => {
                        self.pending_permit = Some(reserve_future);
                        Poll::Pending
                    }
                }
            }
            Err(mpsc::error::TrySendError::Closed(_)) => Poll::Ready(Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "HTTP/2 WebSocket outbound stream closed",
            ))),
        }
    }

    fn poll_flush(self: Pin<&mut Self>, _context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }

    fn poll_shutdown(self: Pin<&mut Self>, _context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}

fn emit_open_event(
    wake_notifier: Option<&JsWakeNotifier>,
    socket_id: u64,
    protocol: &str,
    extensions: &str,
    http_version: &str,
) {
    EVENT_QUEUE.push_serialized(
        wake_notifier,
        json!({
            "type": "open",
            "socketId": socket_id,
            "protocol": protocol,
            "extensions": extensions,
            "httpVersion": http_version,
        })
        .to_string(),
        socket_id,
    );
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectRequest {
    host: String,
    port: u16,
    is_tls: bool,
    path_and_query: String,
    authority: String,
    http_uri: String,
    sec_web_socket_key: String,
    #[serde(default)]
    protocols: Vec<String>,
    /// Optional explicit protocol mode: `"auto"`, `"http/1.1"`, or `"h2"`.
    protocol_mode: Option<String>,
    #[serde(alias = "caCertsPEM")]
    ca_certs_pem: Option<Vec<String>>,
}

struct ParsedWebSocketUrl {
    host: String,
    port: u16,
    is_tls: bool,
    path_and_query: String,
    authority: String,
    http_uri: String,
}

fn combine_ca_certs(explicit: Option<Vec<String>>) -> Option<Vec<String>> {
    let mut certificates = explicit.unwrap_or_default();
    certificates.extend(load_extra_ca_certs());
    if certificates.is_empty() {
        None
    } else {
        Some(certificates)
    }
}

fn extract_header_string(headers: &http::HeaderMap, name: &http::header::HeaderName) -> String {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_owned()
}

enum ConnectedSocket {
    Http1 {
        socket: WebSocket<TokioIo<hyper::upgrade::Upgraded>>,
        protocol: String,
        extensions: String,
    },
    Http2 {
        socket: WebSocket<Http2ConnectStream>,
        protocol: String,
        extensions: String,
    },
}

async fn connect_http1_over_io<S>(
    stream: S,
    parsed: &ParsedWebSocketUrl,
    protocols: &[String],
    sec_web_socket_key: &str,
) -> Result<ConnectedSocket, String>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let mut builder = Request::builder()
        .method(Method::GET)
        .uri(&parsed.path_and_query)
        .header(HOST, &parsed.authority)
        .header(UPGRADE, "websocket")
        .header(CONNECTION, "Upgrade")
        .header("Sec-WebSocket-Key", sec_web_socket_key)
        .header("Sec-WebSocket-Version", "13");

    if !protocols.is_empty() {
        let joined = protocols.join(", ");
        let header_value = HeaderValue::from_str(&joined)
            .map_err(|error| format!("Invalid Sec-WebSocket-Protocol value: {error}"))?;
        builder = builder.header(SEC_WEBSOCKET_PROTOCOL, header_value);
    }

    let request = builder
        .body(http_body_util::Empty::<Bytes>::new())
        .map_err(|error| format!("Failed to build WebSocket upgrade request: {error}"))?;

    let (socket, response) =
        fastwebsockets::handshake::client(&TokioExecutor::new(), request, stream)
            .await
            .map_err(|error| format!("WebSocket HTTP/1.1 handshake failed: {error}"))?;

    let protocol = extract_header_string(response.headers(), &SEC_WEBSOCKET_PROTOCOL);
    let extensions = extract_header_string(response.headers(), &SEC_WEBSOCKET_EXTENSIONS);

    Ok(ConnectedSocket::Http1 {
        socket,
        protocol,
        extensions,
    })
}

async fn connect_http2_over_io<S>(
    stream: S,
    parsed: &ParsedWebSocketUrl,
    protocols: &[String],
) -> Result<ConnectedSocket, String>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (mut sender, connection) =
        hyper::client::conn::http2::handshake(TokioExecutor::new(), TokioIo::new(stream))
            .await
            .map_err(|error| format!("HTTP/2 handshake failed: {error}"))?;

    tokio::spawn(async move {
        let _ = connection.await;
    });

    let (request_body_sender, request_body_receiver) = mpsc::channel(HTTP2_BODY_CHANNEL_CAPACITY);
    let request_body = ChannelRequestBody {
        receiver: request_body_receiver,
    };

    let mut builder = Request::builder()
        .method(Method::CONNECT)
        .uri(&parsed.http_uri)
        .header("sec-websocket-version", "13");

    if !protocols.is_empty() {
        let joined = protocols.join(", ");
        let header_value = HeaderValue::from_str(&joined)
            .map_err(|error| format!("Invalid Sec-WebSocket-Protocol value: {error}"))?;
        builder = builder.header(SEC_WEBSOCKET_PROTOCOL, header_value);
    }

    let mut request = builder
        .body(request_body)
        .map_err(|error| format!("Failed to build HTTP/2 CONNECT request: {error}"))?;
    request
        .extensions_mut()
        .insert(hyper::ext::Protocol::from_static("websocket"));

    let response = sender
        .send_request(request)
        .await
        .map_err(|error| format!("HTTP/2 Extended CONNECT failed: {error}"))?;

    if response.status() != StatusCode::OK {
        return Err(format!(
            "HTTP/2 Extended CONNECT rejected with status {}",
            response.status().as_u16()
        ));
    }

    let protocol = extract_header_string(response.headers(), &SEC_WEBSOCKET_PROTOCOL);
    let extensions = extract_header_string(response.headers(), &SEC_WEBSOCKET_EXTENSIONS);

    let connect_io = Http2ConnectStream {
        response_body: response.into_body(),
        request_sender: request_body_sender,
        read_buffer: Bytes::new(),
        pending_permit: None,
    };
    let socket = WebSocket::after_handshake(connect_io, Role::Client);
    Ok(ConnectedSocket::Http2 {
        socket,
        protocol,
        extensions,
    })
}

async fn establish_connection(
    parsed: &ParsedWebSocketUrl,
    protocols: &[String],
    sec_web_socket_key: &str,
    protocol_mode: &str,
    ca_certs_pem: Option<Vec<String>>,
) -> Result<ConnectedSocket, String> {
    let address = resolve_socket_address(&parsed.host, parsed.port).await?;

    if !parsed.is_tls {
        let tcp_stream = TcpStream::connect(address)
            .await
            .map_err(|error| format!("TCP connection failed: {error}"))?;
        if protocol_mode.eq_ignore_ascii_case("h2") {
            return connect_http2_over_io(tcp_stream, parsed, protocols).await;
        }
        return connect_http1_over_io(tcp_stream, parsed, protocols, sec_web_socket_key).await;
    }

    let extra_ca_certs = combine_ca_certs(ca_certs_pem);
    let alpn_protocols = match protocol_mode {
        "h2" => vec!["h2".to_owned()],
        "http/1.1" => vec!["http/1.1".to_owned()],
        _ => vec!["h2".to_owned(), "http/1.1".to_owned()],
    };

    let tls_configuration = TlsClientConfiguration {
        alpn_protocols: Some(alpn_protocols),
        ca_certs_pem: extra_ca_certs.clone(),
        server_name: None,
    };
    let client_config = build_client_config(&tls_configuration)
        .map_err(|error| format!("TLS configuration error: {error}"))?;
    let server_name =
        parse_server_name(&parsed.host).map_err(|error| format!("Invalid TLS host: {error}"))?;

    let tcp_stream = TcpStream::connect(address)
        .await
        .map_err(|error| format!("TCP connection failed: {error}"))?;
    let tls_stream = TlsConnector::from(client_config)
        .connect(server_name.clone(), tcp_stream)
        .await
        .map_err(|error| format!("TLS handshake failed: {error}"))?;

    let negotiated_h2 = tls_stream.get_ref().1.alpn_protocol() == Some(b"h2".as_slice());

    if negotiated_h2 {
        match connect_http2_over_io(tls_stream, parsed, protocols).await {
            Ok(connected) => return Ok(connected),
            Err(h2_error) if protocol_mode == "auto" => {
                // Fall back to HTTP/1.1 Upgrade if the peer speaks h2 without RFC 8441 support.
                let fallback_tls = TlsClientConfiguration {
                    alpn_protocols: Some(vec!["http/1.1".to_owned()]),
                    ca_certs_pem: extra_ca_certs,
                    server_name: None,
                };
                let fallback_config = build_client_config(&fallback_tls)
                    .map_err(|error| format!("TLS fallback configuration error: {error}"))?;
                let fallback_tcp = TcpStream::connect(address).await.map_err(|error| {
                    format!("TCP fallback connection failed: {error} ({h2_error})")
                })?;
                let fallback_stream = TlsConnector::from(fallback_config)
                    .connect(server_name, fallback_tcp)
                    .await
                    .map_err(|error| format!("TLS fallback handshake failed: {error}"))?;
                return connect_http1_over_io(
                    fallback_stream,
                    parsed,
                    protocols,
                    sec_web_socket_key,
                )
                .await;
            }
            Err(h2_error) => return Err(h2_error),
        }
    }

    connect_http1_over_io(tls_stream, parsed, protocols, sec_web_socket_key).await
}

struct HandshakeMetadata<'a> {
    protocol: &'a str,
    extensions: &'a str,
    http_version: &'a str,
}

async fn finish_connected_socket<Stream>(
    socket_id: u64,
    session: Arc<WebSocketSession>,
    command_receiver: mpsc::Receiver<OutboundCommand>,
    socket: WebSocket<Stream>,
    metadata: HandshakeMetadata<'_>,
    wake_notifier: Option<JsWakeNotifier>,
) where
    Stream: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    emit_open_event(
        wake_notifier.as_ref(),
        socket_id,
        metadata.protocol,
        metadata.extensions,
        metadata.http_version,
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

async fn drive_connected_socket(
    socket_id: u64,
    session: Arc<WebSocketSession>,
    command_receiver: mpsc::Receiver<OutboundCommand>,
    connected: ConnectedSocket,
    wake_notifier: Option<JsWakeNotifier>,
) {
    match connected {
        ConnectedSocket::Http1 {
            socket,
            protocol,
            extensions,
        } => {
            finish_connected_socket(
                socket_id,
                session,
                command_receiver,
                socket,
                HandshakeMetadata {
                    protocol: &protocol,
                    extensions: &extensions,
                    http_version: "http/1.1",
                },
                wake_notifier,
            )
            .await;
        }
        ConnectedSocket::Http2 {
            socket,
            protocol,
            extensions,
        } => {
            finish_connected_socket(
                socket_id,
                session,
                command_receiver,
                socket,
                HandshakeMetadata {
                    protocol: &protocol,
                    extensions: &extensions,
                    http_version: "h2",
                },
                wake_notifier,
            )
            .await;
        }
    }
}

fn emit_connect_error(
    socket_id: u64,
    session: &WebSocketSession,
    error: &str,
    wake_notifier: Option<&JsWakeNotifier>,
) {
    let _ = sockets_table().remove(socket_id);
    EVENT_QUEUE.push_serialized(
        wake_notifier,
        json!({
            "type": "error",
            "socketId": socket_id,
            "message": error,
        })
        .to_string(),
        socket_id,
    );
    if session.mark_closed() {
        EVENT_QUEUE.push_serialized(
            wake_notifier,
            json!({
                "type": "close",
                "socketId": socket_id,
                "code": ABNORMAL_CLOSE_CODE,
                "reason": error,
                "wasClean": false,
            })
            .to_string(),
            socket_id,
        );
    }
}

fn handle_connect(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: ConnectRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("SyntaxError", format!("Invalid RPC payload: {error}"))
        })?;
    let parsed_url = ParsedWebSocketUrl {
        host: parsed.host,
        port: parsed.port,
        is_tls: parsed.is_tls,
        path_and_query: parsed.path_and_query,
        authority: parsed.authority,
        http_uri: parsed.http_uri,
    };

    let (command_sender, command_receiver) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
    let session = Arc::new(WebSocketSession::new(command_sender));
    let socket_id = sockets_table().insert(Arc::clone(&session));
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let protocol_mode = parsed
        .protocol_mode
        .unwrap_or_else(|| "auto".to_owned())
        .to_ascii_lowercase();

    tokio_handle.spawn(async move {
        let _keep_alive = keep_alive_guard;
        let connected = establish_connection(
            &parsed_url,
            &parsed.protocols,
            &parsed.sec_web_socket_key,
            &protocol_mode,
            parsed.ca_certs_pem,
        )
        .await;

        match connected {
            Ok(connected_socket) => {
                drive_connected_socket(
                    socket_id,
                    session,
                    command_receiver,
                    connected_socket,
                    wake_notifier,
                )
                .await;
            }
            Err(error) => {
                emit_connect_error(socket_id, &session, &error, wake_notifier.as_ref());
            }
        }
    });

    Ok(json!({ "socketId": socket_id }))
}

/// Dispatches `"web_websocket_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_web_websocket_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_web_websocket_rpc)
}

fn handle_web_websocket_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    if request.operation != "send_binary" {
        return Err(InteropError::new(
            "Error",
            format!(
                "Unknown web_websocket_binary_call operation '{}'",
                request.operation
            ),
        ));
    }
    shared_handle_send_binary(request, sockets_table())
}

/// Dispatches `"web_websocket_binary_call"` zero-copy binary RPC operations (`send_binary`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or closed sockets.
pub fn dispatch_web_websocket_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(
        operation,
        meta_json,
        input_bytes,
        handle_web_websocket_binary_rpc,
    )
}

define_host_channel!(
    register_fn = ttunlov_register_web_websocket,
    binding_name = c"web_websocket_call",
    handler = handle_web_websocket_rpc,
    binary_binding_name = c"web_websocket_binary_call",
    binary_handler = handle_web_websocket_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

fn handle_web_websocket_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "connect" => handle_connect(request),
        "send_text" => shared_handle_send_text(request, sockets_table()),
        "close" => shared_handle_close(request, sockets_table()),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown web_websocket_call operation '{other}'"),
        )),
    }
}

#[cfg(test)]
mod tests;
