//! Streaming `fetch()` client supporting HTTP/1.1, HTTP/2 (`h2` and `h2c`), and HTTP/3 (`h3`).
//!
//! Uses `ttunlov_net_tls` pure-Rust `rustls` verification (plus optional
//! `TTUNLOV_TEST_EXTRA_CA_CERTIFICATE_PATH` for loopback integration tests), incremental `flate2`
//! `gzip`/`deflate` decoding, process-local `Alt-Svc` HTTP/3 discovery, and push-based JS
//! wakeups with zero polling.

use std::future::poll_fn;
use std::io::{self, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::pin::Pin;
use std::str::FromStr;
use std::sync::{Arc, Mutex, OnceLock};
use std::task::{Context, Poll};

use bytes::{Buf, Bytes};
use flate2::write::{GzDecoder, ZlibDecoder};
use http::{HeaderMap, HeaderName, HeaderValue, Method, Request, StatusCode, Uri};
use http_body_util::BodyExt;
use hyper::body::{Body, Frame, Incoming};
use hyper_util::rt::TokioIo;
use quinn::crypto::rustls::QuicClientConfig;
use quinn::{ClientConfig as QuinnClientConfig, Endpoint};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::net::TcpStream;
use tokio::sync::{Mutex as AsyncMutex, Notify, mpsc};
use tokio_rustls::TlsConnector;
use ttunlov_host_runtime::event_loop::acquire_tokio_handle_and_guard;
use ttunlov_host_runtime::handle_table::HandleTable;
use ttunlov_host_runtime::hex::encode_hexadecimal;
use ttunlov_host_runtime::{JsEventQueue, current_js_wake_notifier, lock_unpoisoned};
use ttunlov_interop::{BinaryRpcResult, InteropError, RpcRequest, RpcResult};
use ttunlov_net_tls::{
    TlsClientConfiguration, build_client_config, build_quic_client_config, load_extra_ca_certs,
    parse_server_name, resolve_socket_address,
};

/// Case-preserving HTTP header name/value pair serialized across the JS/Rust boundary.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HttpHeaderPair {
    /// Header field name.
    pub name: String,
    /// Header field value.
    pub value: String,
}

/// Transport protocol version negotiated for an HTTP request or response.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum HttpProtocolVersion {
    /// HTTP/1.1 (plaintext or TLS).
    #[serde(rename = "http/1.1")]
    Http1_1,
    /// HTTP/2 (`h2` over TLS or `h2c` prior-knowledge over TCP).
    #[serde(rename = "h2")]
    Http2,
    /// HTTP/3 over QUIC (`h3`).
    #[serde(rename = "h3")]
    Http3,
}

impl HttpProtocolVersion {
    /// Returns the wire/ALPN identifier for this protocol version.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Http1_1 => "http/1.1",
            Self::Http2 => "h2",
            Self::Http3 => "h3",
        }
    }
}

const WAKE_CALLBACK_NAME: &str = "__dispatch_web_fetch_event";

pub(crate) static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static ACTIVE_FETCHES: OnceLock<HandleTable<Arc<ActiveFetchState>>> = OnceLock::new();

fn active_fetches_table() -> &'static HandleTable<Arc<ActiveFetchState>> {
    ACTIVE_FETCHES.get_or_init(HandleTable::new)
}

struct ActiveFetchState {
    abort_signal: Arc<Notify>,
    is_aborted: std::sync::atomic::AtomicBool,
    body_sender: Mutex<Option<mpsc::UnboundedSender<Result<Bytes, io::Error>>>>,
    response_body: Mutex<Option<Arc<AsyncMutex<ResponseBodyReader>>>>,
}

impl ActiveFetchState {
    fn new(body_sender: Option<mpsc::UnboundedSender<Result<Bytes, io::Error>>>) -> Self {
        Self {
            abort_signal: Arc::new(Notify::new()),
            is_aborted: std::sync::atomic::AtomicBool::new(false),
            body_sender: Mutex::new(body_sender),
            response_body: Mutex::new(None),
        }
    }

    fn abort(&self) {
        self.is_aborted
            .store(true, std::sync::atomic::Ordering::SeqCst);
        self.abort_signal.notify_waiters();
        let _ = lock_unpoisoned(&self.body_sender).take();
        let _ = lock_unpoisoned(&self.response_body).take();
    }

    fn aborted(&self) -> bool {
        self.is_aborted.load(std::sync::atomic::Ordering::SeqCst)
    }
}

/// Streaming HTTP body driven by an unbounded `mpsc` channel so chunks preserve FIFO order
/// without silently dropping data under backpressure.
pub struct ChannelBody {
    receiver: mpsc::UnboundedReceiver<Result<Bytes, io::Error>>,
}

impl ChannelBody {
    /// Creates a new [`ChannelBody`] draining chunks from `receiver`.
    #[must_use]
    pub const fn new(receiver: mpsc::UnboundedReceiver<Result<Bytes, io::Error>>) -> Self {
        Self { receiver }
    }
}

impl Body for ChannelBody {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Self::Data>, Self::Error>>> {
        match self.receiver.poll_recv(context) {
            Poll::Ready(Some(Ok(chunk))) => Poll::Ready(Some(Ok(Frame::data(chunk)))),
            Poll::Ready(Some(Err(error))) => Poll::Ready(Some(Err(error))),
            Poll::Ready(None) => Poll::Ready(None),
            Poll::Pending => Poll::Pending,
        }
    }
}

/// Boxed HTTP/3 response stream state keeping the connection and endpoint alive while reading.
struct Http3ResponseBody {
    stream: h3::client::RequestStream<h3_quinn::RecvStream, Bytes>,
    _send_request: h3::client::SendRequest<h3_quinn::OpenStreams, Bytes>,
    _endpoint: Endpoint,
}

/// Underlying transport stream for an in-flight response body.
enum RawResponseBody {
    Hyper(Incoming),
    Http3(Box<Http3ResponseBody>),
    Empty,
}

/// Incremental content-encoding decoder applied to streamed response chunks.
enum ContentDecoder {
    None,
    Gzip(Box<GzDecoder<Vec<u8>>>),
    Deflate(Box<ZlibDecoder<Vec<u8>>>),
}

impl ContentDecoder {
    fn from_headers(headers: &HeaderMap) -> Self {
        let encoding = headers
            .get(http::header::CONTENT_ENCODING)
            .and_then(|value| value.to_str().ok())
            .map(|value| value.trim().to_ascii_lowercase());
        match encoding.as_deref() {
            Some("gzip" | "x-gzip") => Self::Gzip(Box::new(GzDecoder::new(Vec::new()))),
            Some("deflate") => Self::Deflate(Box::new(ZlibDecoder::new(Vec::new()))),
            _ => Self::None,
        }
    }

    fn is_compressed(&self) -> bool {
        !matches!(self, Self::None)
    }

    fn decode_chunk(&mut self, input: &[u8]) -> io::Result<Vec<u8>> {
        fn push_and_flush<W: Write>(
            decoder: &mut W,
            buffer: impl FnOnce(&mut W) -> &mut Vec<u8>,
            input: &[u8],
        ) -> io::Result<Vec<u8>> {
            decoder.write_all(input)?;
            decoder.flush()?;
            Ok(std::mem::take(buffer(decoder)))
        }

        match self {
            Self::None => Ok(input.to_vec()),
            Self::Gzip(decoder) => push_and_flush(decoder.as_mut(), GzDecoder::get_mut, input),
            Self::Deflate(decoder) => push_and_flush(decoder.as_mut(), ZlibDecoder::get_mut, input),
        }
    }

    fn finish(self) -> io::Result<Vec<u8>> {
        match self {
            Self::None => Ok(Vec::new()),
            Self::Gzip(decoder) => decoder.finish(),
            Self::Deflate(decoder) => decoder.finish(),
        }
    }
}

struct ResponseBodyReader {
    raw: RawResponseBody,
    decoder: Option<ContentDecoder>,
    abort_state: Arc<ActiveFetchState>,
}

impl ResponseBodyReader {
    async fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, String> {
        loop {
            if self.abort_state.aborted() {
                return Err("Fetch aborted".to_owned());
            }
            let next_raw = tokio::select! {
                () = self.abort_state.abort_signal.notified() => {
                    return Err("Fetch aborted".to_owned());
                }
                chunk = read_next_raw_chunk(&mut self.raw) => chunk?,
            };

            if let Some(bytes) = next_raw {
                if let Some(decoder) = self.decoder.as_mut() {
                    let decoded = decoder
                        .decode_chunk(&bytes)
                        .map_err(|error| format!("Content decoding error: {error}"))?;
                    if decoded.is_empty() {
                        continue;
                    }
                    return Ok(Some(decoded));
                }
                return Ok(Some(bytes.to_vec()));
            }
            if let Some(decoder) = self.decoder.take() {
                let trailing = decoder
                    .finish()
                    .map_err(|error| format!("Content decoding finish error: {error}"))?;
                if !trailing.is_empty() {
                    return Ok(Some(trailing));
                }
            }
            return Ok(None);
        }
    }
}

async fn read_next_raw_chunk(raw: &mut RawResponseBody) -> Result<Option<Bytes>, String> {
    match raw {
        RawResponseBody::Empty => Ok(None),
        RawResponseBody::Hyper(incoming) => {
            while let Some(frame_result) = incoming.frame().await {
                let frame =
                    frame_result.map_err(|error| format!("HTTP response body error: {error}"))?;
                if let Ok(data) = frame.into_data()
                    && !data.is_empty()
                {
                    return Ok(Some(data));
                }
            }
            Ok(None)
        }
        RawResponseBody::Http3(body) => match body.stream.recv_data().await {
            Ok(Some(mut chunk)) => {
                let bytes = chunk.copy_to_bytes(chunk.remaining());
                if bytes.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(bytes))
                }
            }
            Ok(None) => Ok(None),
            Err(error) => Err(format!("HTTP/3 response body error: {error}")),
        },
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartFetchRequest {
    request_id: u64,
    url: String,
    host: String,
    port: u16,
    is_tls: bool,
    host_header: String,
    method: Option<String>,
    headers: Option<Vec<HttpHeaderPair>>,
    #[serde(default)]
    stream_body: bool,
    /// Optional explicit protocol hint: `"auto"`, `"http/1.1"`, `"h2"`, `"h2c"`, or `"h3"`.
    protocol: Option<String>,
    alt_svc_host: Option<String>,
    alt_svc_port: Option<u16>,
    /// Optional extra PEM CA certificate strings.
    #[serde(alias = "caCertsPEM")]
    ca_certs_pem: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FetchIdRequest {
    fetch_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadChunkRequest {
    fetch_id: u64,
    request_id: u64,
}

fn merge_extra_ca_certs(explicit: Option<Vec<String>>) -> Option<Vec<String>> {
    let mut certificates = explicit.unwrap_or_default();
    certificates.extend(load_extra_ca_certs());
    if certificates.is_empty() {
        None
    } else {
        Some(certificates)
    }
}

fn headers_to_pairs(headers: &HeaderMap, strip_encoding: bool) -> Vec<HttpHeaderPair> {
    let mut pairs = Vec::with_capacity(headers.len());
    for (name, value) in headers {
        if strip_encoding
            && (*name == http::header::CONTENT_ENCODING || *name == http::header::CONTENT_LENGTH)
        {
            continue;
        }
        pairs.push(HttpHeaderPair {
            name: name.as_str().to_owned(),
            value: value.to_str().unwrap_or("").to_owned(),
        });
    }
    pairs
}

struct ExecutedResponse {
    status: StatusCode,
    headers: HeaderMap,
    protocol: HttpProtocolVersion,
    body: RawResponseBody,
}

struct OutgoingHttpRequest<'a> {
    uri: &'a Uri,
    host: &'a str,
    port: u16,
    host_header: &'a str,
    method: Method,
    headers: &'a [HttpHeaderPair],
    body_bytes: Option<Bytes>,
    body_receiver: Option<mpsc::UnboundedReceiver<Result<Bytes, io::Error>>>,
    ca_certs_pem: Option<Vec<String>>,
}

fn create_http3_client_endpoint(
    server_address: SocketAddr,
    host: &str,
    ca_certs_pem: Option<Vec<String>>,
) -> Result<Endpoint, String> {
    let bind_address = match server_address {
        SocketAddr::V4(_) => SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 0),
        SocketAddr::V6(_) => SocketAddr::new(IpAddr::V6(Ipv6Addr::UNSPECIFIED), 0),
    };
    let tls_config = build_quic_client_config(&TlsClientConfiguration {
        alpn_protocols: Some(vec!["h3".to_owned()]),
        ca_certs_pem,
        server_name: Some(host.to_owned()),
    })
    .map_err(|error| error.to_string())?;
    let quic_crypto = QuicClientConfig::try_from(tls_config)
        .map_err(|error| format!("Invalid QUIC client TLS config: {error}"))?;
    let mut endpoint = Endpoint::client(bind_address)
        .map_err(|error| format!("Failed to bind UDP socket for HTTP/3: {error}"))?;
    endpoint.set_default_client_config(QuinnClientConfig::new(Arc::new(quic_crypto)));
    Ok(endpoint)
}

async fn execute_http3_request(
    request: OutgoingHttpRequest<'_>,
) -> Result<ExecutedResponse, String> {
    let OutgoingHttpRequest {
        uri,
        host,
        port: target_port,
        host_header: _,
        method,
        headers,
        body_bytes,
        body_receiver,
        ca_certs_pem,
    } = request;
    let server_address = resolve_socket_address(host, target_port).await?;
    let endpoint = create_http3_client_endpoint(server_address, host, ca_certs_pem)?;

    let connection = endpoint
        .connect(server_address, host)
        .map_err(|error| format!("HTTP/3 connect error: {error}"))?
        .await
        .map_err(|error| format!("HTTP/3 handshake error: {error}"))?;

    let h3_quinn_connection = h3_quinn::Connection::new(connection);
    let (mut driver, mut send_request) = h3::client::new(h3_quinn_connection)
        .await
        .map_err(|error| format!("HTTP/3 session init error: {error}"))?;

    tokio::spawn(async move {
        let _ = poll_fn(|context| driver.poll_close(context)).await;
    });

    let mut builder = Request::builder().method(method).uri(uri.clone());
    for pair in headers {
        if let (Ok(name), Ok(value)) = (
            HeaderName::from_str(&pair.name),
            HeaderValue::from_str(&pair.value),
        ) {
            if name == http::header::HOST || name == http::header::CONNECTION {
                continue;
            }
            builder = builder.header(name, value);
        }
    }
    let http_request = builder
        .body(())
        .map_err(|error| format!("Failed to build HTTP/3 request: {error}"))?;

    let request_stream = send_request
        .send_request(http_request)
        .await
        .map_err(|error| format!("HTTP/3 send_request error: {error}"))?;

    let (mut send_stream, mut recv_stream) = request_stream.split();
    if let Some(bytes) = body_bytes {
        if !bytes.is_empty() {
            send_stream
                .send_data(bytes)
                .await
                .map_err(|error| format!("HTTP/3 request body write error: {error}"))?;
        }
        send_stream
            .finish()
            .await
            .map_err(|error| format!("HTTP/3 request finish error: {error}"))?;
    } else if let Some(mut receiver) = body_receiver {
        tokio::spawn(async move {
            while let Some(chunk_result) = receiver.recv().await {
                let Ok(chunk) = chunk_result else {
                    return;
                };
                if !chunk.is_empty() && send_stream.send_data(chunk).await.is_err() {
                    return;
                }
            }
            let _ = send_stream.finish().await;
        });
    } else {
        send_stream
            .finish()
            .await
            .map_err(|error| format!("HTTP/3 request finish error: {error}"))?;
    }

    let response = recv_stream
        .recv_response()
        .await
        .map_err(|error| format!("HTTP/3 recv_response error: {error}"))?;
    let status = response.status();
    let response_headers = response.headers().clone();

    Ok(ExecutedResponse {
        status,
        headers: response_headers,
        protocol: HttpProtocolVersion::Http3,
        body: RawResponseBody::Http3(Box::new(Http3ResponseBody {
            stream: recv_stream,
            _send_request: send_request,
            _endpoint: endpoint,
        })),
    })
}

type BoxedRequestBody = http_body_util::combinators::BoxBody<Bytes, io::Error>;

async fn send_hyper_request<S>(
    stream: S,
    builder: http::request::Builder,
    uri: &Uri,
    body: BoxedRequestBody,
    protocol: HttpProtocolVersion,
    label: &str,
) -> Result<ExecutedResponse, String>
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let request = match protocol {
        HttpProtocolVersion::Http1_1 => {
            let path_and_query = uri
                .path_and_query()
                .map_or("/", http::uri::PathAndQuery::as_str);
            builder.uri(path_and_query).body(body)
        }
        HttpProtocolVersion::Http2 => builder.uri(uri.clone()).body(body),
        HttpProtocolVersion::Http3 => unreachable!("HTTP/3 uses execute_http3_request"),
    }
    .map_err(|error| format!("Failed to build {label} request: {error}"))?;

    let response = match protocol {
        HttpProtocolVersion::Http1_1 => {
            let (mut sender, connection) =
                hyper::client::conn::http1::handshake(TokioIo::new(stream))
                    .await
                    .map_err(|error| format!("{label} handshake failed: {error}"))?;
            tokio::spawn(async move {
                let _ = connection.await;
            });
            sender
                .send_request(request)
                .await
                .map_err(|error| format!("{label} request failed: {error}"))?
        }
        HttpProtocolVersion::Http2 => {
            let (mut sender, connection) = hyper::client::conn::http2::handshake(
                hyper_util::rt::TokioExecutor::new(),
                TokioIo::new(stream),
            )
            .await
            .map_err(|error| format!("{label} handshake failed: {error}"))?;
            tokio::spawn(async move {
                let _ = connection.await;
            });
            sender
                .send_request(request)
                .await
                .map_err(|error| format!("{label} request failed: {error}"))?
        }
        HttpProtocolVersion::Http3 => unreachable!("HTTP/3 uses execute_http3_request"),
    };

    let (parts, response_body) = response.into_parts();
    Ok(ExecutedResponse {
        status: parts.status,
        headers: parts.headers,
        protocol,
        body: RawResponseBody::Hyper(response_body),
    })
}

#[allow(clippy::too_many_lines)]
async fn execute_tcp_request(
    request: OutgoingHttpRequest<'_>,
    is_tls: bool,
    force_h2: bool,
) -> Result<ExecutedResponse, String> {
    let OutgoingHttpRequest {
        uri,
        host,
        port,
        host_header,
        method,
        headers,
        body_bytes,
        body_receiver,
        ca_certs_pem,
    } = request;
    let address = resolve_socket_address(host, port).await?;
    let tcp_stream = TcpStream::connect(address)
        .await
        .map_err(|error| format!("TCP connect failed for {address}: {error}"))?;

    let mut has_host_header = false;
    let mut builder = Request::builder().method(method);
    for pair in headers {
        if pair.name.eq_ignore_ascii_case("host") {
            has_host_header = true;
        }
        if let (Ok(name), Ok(value)) = (
            HeaderName::from_str(&pair.name),
            HeaderValue::from_str(&pair.value),
        ) {
            builder = builder.header(name, value);
        }
    }
    if !has_host_header {
        builder = builder.header(http::header::HOST, host_header);
    }

    let boxed_body = if let Some(receiver) = body_receiver {
        ChannelBody::new(receiver).boxed()
    } else if let Some(bytes) = body_bytes {
        http_body_util::Full::new(bytes)
            .map_err(|never| match never {})
            .boxed()
    } else {
        http_body_util::Empty::new()
            .map_err(|never| match never {})
            .boxed()
    };

    if is_tls {
        let alpn = if force_h2 {
            vec!["h2".to_owned()]
        } else {
            vec!["h2".to_owned(), "http/1.1".to_owned()]
        };
        let client_config = build_client_config(&TlsClientConfiguration {
            alpn_protocols: Some(alpn),
            ca_certs_pem,
            server_name: Some(host.to_owned()),
        })
        .map_err(|error| error.to_string())?;
        let server_name = parse_server_name(host).map_err(|error| error.to_string())?;
        let connector = TlsConnector::from(client_config);
        let tls_stream = connector
            .connect(server_name, tcp_stream)
            .await
            .map_err(|error| format!("TLS handshake failed: {error}"))?;
        let negotiated_h2 = tls_stream
            .get_ref()
            .1
            .alpn_protocol()
            .is_some_and(|proto| proto == b"h2");

        return if negotiated_h2 {
            send_hyper_request(
                tls_stream,
                builder,
                uri,
                boxed_body,
                HttpProtocolVersion::Http2,
                "HTTP/2",
            )
            .await
        } else {
            send_hyper_request(
                tls_stream,
                builder,
                uri,
                boxed_body,
                HttpProtocolVersion::Http1_1,
                "HTTP/1.1",
            )
            .await
        };
    }

    if force_h2 {
        return send_hyper_request(
            tcp_stream,
            builder,
            uri,
            boxed_body,
            HttpProtocolVersion::Http2,
            "h2c",
        )
        .await;
    }

    send_hyper_request(
        tcp_stream,
        builder,
        uri,
        boxed_body,
        HttpProtocolVersion::Http1_1,
        "HTTP/1.1",
    )
    .await
}

struct FetchTaskContext {
    request_id: u64,
    fetch_id: u64,
    uri: Uri,
    host: String,
    port: u16,
    is_tls: bool,
    host_header: String,
    method: Method,
    headers: Vec<HttpHeaderPair>,
    body_bytes: Option<Bytes>,
    body_receiver: Option<mpsc::UnboundedReceiver<Result<Bytes, io::Error>>>,
    protocol_hint: String,
    alt_svc_host: Option<String>,
    alt_svc_port: Option<u16>,
    extra_ca_certs: Option<Vec<String>>,
    abort_state: Arc<ActiveFetchState>,
    wake_notifier: Option<ttunlov_host_runtime::JsWakeNotifier>,
    keep_alive_guard: Option<ttunlov_host_runtime::event_loop::ActiveHandleGuard>,
}

pub(crate) fn handle_start_fetch_binary(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let input_bytes = request.bytes;
    let request: StartFetchRequest = request.into_deserialize()?;

    let uri: Uri = request
        .url
        .parse()
        .map_err(|error: http::uri::InvalidUri| InteropError::type_error(error.to_string()))?;
    let method_str = request.method.unwrap_or_else(|| "GET".to_owned());
    let method: Method =
        method_str
            .to_ascii_uppercase()
            .parse()
            .map_err(|error: http::method::InvalidMethod| {
                InteropError::type_error(error.to_string())
            })?;

    let body_bytes = if input_bytes.is_empty() {
        None
    } else {
        Some(Bytes::copy_from_slice(input_bytes))
    };

    let extra_ca_certs = merge_extra_ca_certs(request.ca_certs_pem);

    let (body_sender, body_receiver) = if request.stream_body {
        let (sender, receiver) = mpsc::unbounded_channel();
        (Some(sender), Some(receiver))
    } else {
        (None, None)
    };

    let abort_state = Arc::new(ActiveFetchState::new(body_sender));
    let fetch_id = active_fetches_table().insert(Arc::clone(&abort_state));
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let context = FetchTaskContext {
        request_id: request.request_id,
        fetch_id,
        uri,
        host: request.host,
        port: request.port,
        is_tls: request.is_tls,
        host_header: request.host_header,
        method,
        headers: request.headers.unwrap_or_default(),
        body_bytes,
        body_receiver,
        protocol_hint: request
            .protocol
            .unwrap_or_else(|| "auto".to_owned())
            .to_ascii_lowercase(),
        alt_svc_host: request.alt_svc_host,
        alt_svc_port: request.alt_svc_port,
        extra_ca_certs,
        abort_state,
        wake_notifier,
        keep_alive_guard,
    };

    tokio_handle.spawn(run_fetch_task(context));

    Ok(fetch_id.to_le_bytes().to_vec())
}

async fn execute_single_fetch_hop(
    context: &mut FetchTaskContext,
) -> Result<ExecutedResponse, String> {
    let explicit_h3 = context.is_tls && context.protocol_hint == "h3";
    let force_h2 = context.protocol_hint == "h2" || context.protocol_hint == "h2c";
    let request_receiver = context.body_receiver.take();

    if explicit_h3 {
        return execute_http3_request(OutgoingHttpRequest {
            uri: &context.uri,
            host: &context.host,
            port: context.port,
            host_header: &context.host_header,
            method: context.method.clone(),
            headers: &context.headers,
            body_bytes: context.body_bytes.clone(),
            body_receiver: request_receiver,
            ca_certs_pem: context.extra_ca_certs.clone(),
        })
        .await;
    }
    if context.is_tls
        && context.protocol_hint == "auto"
        && let Some(alt_port) = context.alt_svc_port
    {
        let target_host = context.alt_svc_host.as_deref().unwrap_or(&context.host);
        if let Ok(h3_response) = execute_http3_request(OutgoingHttpRequest {
            uri: &context.uri,
            host: target_host,
            port: alt_port,
            host_header: &context.host_header,
            method: context.method.clone(),
            headers: &context.headers,
            body_bytes: context.body_bytes.clone(),
            body_receiver: None,
            ca_certs_pem: context.extra_ca_certs.clone(),
        })
        .await
        {
            return Ok(h3_response);
        }
    }
    execute_tcp_request(
        OutgoingHttpRequest {
            uri: &context.uri,
            host: &context.host,
            port: context.port,
            host_header: &context.host_header,
            method: context.method.clone(),
            headers: &context.headers,
            body_bytes: context.body_bytes.clone(),
            body_receiver: request_receiver,
            ca_certs_pem: context.extra_ca_certs.clone(),
        },
        context.is_tls,
        force_h2,
    )
    .await
}

async fn run_fetch_task(mut context: FetchTaskContext) {
    let outcome = if context.abort_state.aborted() {
        Err(("AbortError", "The operation was aborted.".to_owned()))
    } else {
        let abort_signal = Arc::clone(&context.abort_state);
        tokio::select! {
            () = abort_signal.abort_signal.notified() => Err("Fetch aborted".to_owned()),
            result = execute_single_fetch_hop(&mut context) => result,
        }
        .map_err(|message| {
            let error_name = if context.abort_state.aborted() {
                "AbortError"
            } else {
                "TypeError"
            };
            (error_name, message)
        })
    };

    match outcome {
        Ok(response) => {
            let decoder = ContentDecoder::from_headers(&response.headers);
            let is_compressed = decoder.is_compressed();
            let header_pairs = headers_to_pairs(&response.headers, is_compressed);
            let status_text = response.status.canonical_reason().unwrap_or("").to_owned();
            let response_url = context.uri.to_string();
            let is_empty_body = context.method == Method::HEAD
                || matches!(
                    response.status,
                    StatusCode::NO_CONTENT | StatusCode::NOT_MODIFIED
                );
            let raw_body = if is_empty_body {
                RawResponseBody::Empty
            } else {
                response.body
            };
            let body_reader = ResponseBodyReader {
                raw: raw_body,
                decoder: if is_compressed { Some(decoder) } else { None },
                abort_state: Arc::clone(&context.abort_state),
            };
            *lock_unpoisoned(&context.abort_state.response_body) =
                Some(Arc::new(AsyncMutex::new(body_reader)));

            EVENT_QUEUE.push_serialized(
                context.wake_notifier.as_ref(),
                json!({
                    "type": "fetch_response",
                    "requestId": context.request_id,
                    "fetchId": context.fetch_id,
                    "status": response.status.as_u16(),
                    "statusText": status_text,
                    "url": response_url,
                    "protocol": response.protocol.as_str(),
                    "headers": header_pairs,
                })
                .to_string(),
                context.request_id,
            );
            // Release the header-phase keep-alive guard so unconsumed Response objects
            // never pin the event loop open after top-level execution finishes.
            drop(context.keep_alive_guard);
        }
        Err((error_name, message)) => {
            let _ = active_fetches_table().remove(context.fetch_id);
            drop(context.keep_alive_guard);
            EVENT_QUEUE.push_serialized(
                context.wake_notifier.as_ref(),
                json!({
                    "type": "fetch_error",
                    "requestId": context.request_id,
                    "fetchId": context.fetch_id,
                    "error": {
                        "name": error_name,
                        "message": message,
                    }
                })
                .to_string(),
                context.request_id,
            );
        }
    }
}

pub(crate) fn handle_body_chunk_binary(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let input_bytes = request.bytes;
    let request: FetchIdRequest = request.into_deserialize()?;
    let Some(state) = active_fetches_table().get_cloned(request.fetch_id) else {
        return Err(InteropError::type_error("Unknown fetch handle"));
    };
    let sender = lock_unpoisoned(&state.body_sender).clone();
    if let Some(tx) = sender
        && tx.send(Ok(Bytes::copy_from_slice(input_bytes))).is_err()
    {
        return Err(InteropError::type_error("Request body stream is closed"));
    }
    Ok(Vec::new())
}

pub(crate) fn handle_body_end(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: FetchIdRequest = request.into_deserialize()?;
    if let Some(state) = active_fetches_table().get_cloned(request.fetch_id) {
        let _ = lock_unpoisoned(&state.body_sender).take();
    }
    Ok(json!({ "ended": true }))
}

pub(crate) fn handle_read_chunk(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ReadChunkRequest = request.into_deserialize()?;
    let Some(state) = active_fetches_table().get_cloned(request.fetch_id) else {
        return Ok(json!({ "scheduled": false, "done": true }));
    };
    let Some(reader) = lock_unpoisoned(&state.response_body).clone() else {
        return Ok(json!({ "scheduled": false, "done": true }));
    };
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let fetch_id = request.fetch_id;
    let request_id = request.request_id;

    tokio_handle.spawn(async move {
        let _guard = keep_alive_guard;
        let chunk_result = {
            let mut locked = reader.lock().await;
            locked.next_chunk().await
        };
        match chunk_result {
            Ok(Some(bytes)) => EVENT_QUEUE.push_serialized(
                wake_notifier.as_ref(),
                json!({
                    "type": "fetch_chunk_result",
                    "requestId": request_id,
                    "fetchId": fetch_id,
                    "done": false,
                    "hex": encode_hexadecimal(&bytes),
                })
                .to_string(),
                request_id,
            ),
            Ok(None) => {
                let _ = active_fetches_table().remove(fetch_id);
                EVENT_QUEUE.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "fetch_chunk_result",
                        "requestId": request_id,
                        "fetchId": fetch_id,
                        "done": true,
                    })
                    .to_string(),
                    request_id,
                );
            }
            Err(message) => {
                let _ = active_fetches_table().remove(fetch_id);
                EVENT_QUEUE.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "fetch_chunk_result",
                        "requestId": request_id,
                        "fetchId": fetch_id,
                        "error": {
                            "name": "AbortError",
                            "message": message,
                        }
                    })
                    .to_string(),
                    request_id,
                );
            }
        }
    });

    Ok(json!({ "scheduled": true }))
}

pub(crate) fn handle_abort_fetch(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: FetchIdRequest = request.into_deserialize()?;
    if let Some(state) = active_fetches_table().remove(request.fetch_id) {
        state.abort();
    }
    Ok(json!({ "aborted": true }))
}
