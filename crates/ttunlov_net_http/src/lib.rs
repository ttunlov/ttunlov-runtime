//! Unified HTTP/1.1, HTTP/2 (`h2`/`h2c`), and dual-bind HTTP/3 (QUIC) server (`ttunlov:net/http`).
//!
//! Plaintext mode binds TCP via `hyper_util::server::conn::auto::Builder` serving HTTP/1.1 and
//! `h2c` prior-knowledge. TLS mode binds TCP first (resolving `port: 0` to a concrete port), then
//! immediately co-binds a UDP `quinn::Endpoint` to that exact `(ip, port)` with ALPN `["h3"]`.
//! If UDP binding fails, the TCP listener is dropped immediately and `serve()` rejects with
//! `HTTPBindError`. TLS HTTP/1.1 and HTTP/2 responses automatically include
//! `Alt-Svc: h3=":<bound_port>"; ma=86400` unless the handler already supplied `Alt-Svc`.

pub mod upgrade;

use std::convert::Infallible;
use std::io;
use std::net::SocketAddr;
use std::str::FromStr;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::Duration;

use bytes::{Buf, Bytes};
use http::{HeaderMap, HeaderName, HeaderValue, Method, Request, Response, StatusCode, Version};
use http_body_util::BodyExt;
use hyper::body::Incoming;
use hyper::service::service_fn;
use hyper_util::rt::{TokioExecutor, TokioIo};
use hyper_util::server::conn::auto::Builder as AutoHttpBuilder;
use quinn::crypto::rustls::QuicServerConfig;
use quinn::{Endpoint, ServerConfig as QuinnServerConfig};
use serde::Deserialize;
use serde_json::json;
use tokio::net::TcpListener;
use tokio::sync::{Mutex as AsyncMutex, Notify, mpsc, oneshot};
use tokio_rustls::TlsAcceptor;
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, acquire_tokio_handle_and_guard};
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, current_js_wake_notifier, define_host_channel, dispatch_binary_channel,
    dispatch_json_channel, encode_hexadecimal, format_bind_address, lock_unpoisoned,
};
use ttunlov_net_tls::{
    TlsServerConfiguration, build_quic_server_config, build_server_config, resolve_socket_address,
};
pub use upgrade::{ChannelBody, HttpHeaderPair, HttpProtocolVersion, IncomingUpgradeSlot};

const DEFAULT_BIND_HOSTNAME: &str = "127.0.0.1";
const WAKE_CALLBACK_NAME: &str = "__dispatch_net_http_event";
const RESPONSE_BODY_CHANNEL_CAPACITY: usize = 16;

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static SERVERS: OnceLock<HandleTable<HttpServerEntry>> = OnceLock::new();
static EXCHANGES: OnceLock<HandleTable<Arc<ServerExchange>>> = OnceLock::new();

fn servers_table() -> &'static HandleTable<HttpServerEntry> {
    SERVERS.get_or_init(HandleTable::new)
}

fn exchanges_table() -> &'static HandleTable<Arc<ServerExchange>> {
    EXCHANGES.get_or_init(HandleTable::new)
}

struct PortReleaseSignal {
    released: Mutex<bool>,
    condvar: Condvar,
}

impl PortReleaseSignal {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            released: Mutex::new(false),
            condvar: Condvar::new(),
        })
    }

    fn mark_released(&self) {
        *lock_unpoisoned(&self.released) = true;
        self.condvar.notify_all();
    }

    fn wait_timeout(&self, timeout: Duration) {
        let guard = lock_unpoisoned(&self.released);
        if *guard {
            return;
        }
        let _ = self
            .condvar
            .wait_timeout_while(guard, timeout, |done| !*done);
    }
}

struct PortReleaseGuard(Arc<PortReleaseSignal>);

impl Drop for PortReleaseGuard {
    fn drop(&mut self) {
        self.0.mark_released();
    }
}

struct HttpServerEntry {
    shutdown_signal: Arc<Notify>,
    quic_endpoint: Option<Endpoint>,
    accept_handles: Mutex<Vec<tokio::task::JoinHandle<()>>>,
    tcp_released: Arc<PortReleaseSignal>,
    _keep_alive_guard: Option<ActiveHandleGuard>,
}

enum IncomingRequestBody {
    Hyper(Incoming),
    Http3(h3::server::RequestStream<h3_quinn::RecvStream, Bytes>),
}

struct ResponseStartPayload {
    status: u16,
    headers: Vec<HttpHeaderPair>,
}

/// Active server-side HTTP request/response exchange tracked by `exchangeId`.
pub struct ServerExchange {
    request_body: AsyncMutex<IncomingRequestBody>,
    response_header_sender: Mutex<Option<oneshot::Sender<ResponseStartPayload>>>,
    response_body_sender: Mutex<Option<mpsc::Sender<Result<Bytes, io::Error>>>>,
    upgrade_slot: Mutex<IncomingUpgradeSlot>,
}

impl ServerExchange {
    /// Takes ownership of the request's [`IncomingUpgradeSlot`] for protocol upgrades.
    #[must_use]
    pub fn take_upgrade_slot(&self) -> IncomingUpgradeSlot {
        lock_unpoisoned(&self.upgrade_slot).take()
    }
}

/// Takes ownership of an active exchange's [`IncomingUpgradeSlot`] by handle ID.
#[must_use]
pub fn take_exchange_upgrade_slot(exchange_id: u64) -> Option<IncomingUpgradeSlot> {
    let exchange = exchanges_table().get_cloned(exchange_id)?;
    let slot = exchange.take_upgrade_slot();
    if slot.is_available() {
        Some(slot)
    } else {
        None
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServeRequest {
    request_id: u64,
    hostname: Option<String>,
    port: Option<u16>,
    tls: Option<TlsServerConfiguration>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HandleIdRequest {
    #[serde(alias = "serverId", alias = "exchangeId")]
    id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadRequestChunkRequest {
    exchange_id: u64,
    request_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RespondStartRequest {
    exchange_id: u64,
    status: u16,
    #[serde(default)]
    headers: Vec<HttpHeaderPair>,
    #[serde(default)]
    end_body: bool,
}

fn headers_to_pairs(headers: &HeaderMap) -> Vec<HttpHeaderPair> {
    headers
        .iter()
        .map(|(name, value)| HttpHeaderPair {
            name: name.as_str().to_owned(),
            value: value.to_str().unwrap_or("").to_owned(),
        })
        .collect()
}

fn build_request_url(
    scheme: &str,
    default_host: &str,
    bound_port: u16,
    headers: &HeaderMap,
    uri: &http::Uri,
) -> String {
    if uri.scheme().is_some() && uri.authority().is_some() {
        return uri.to_string();
    }
    let host = headers
        .get(http::header::HOST)
        .and_then(|value| value.to_str().ok())
        .map_or_else(
            || format_bind_address(default_host, bound_port),
            str::to_owned,
        );
    let path_and_query = uri
        .path_and_query()
        .map_or("/", http::uri::PathAndQuery::as_str);
    format!("{scheme}://{host}{path_and_query}")
}

fn build_response_headers(pairs: &[HttpHeaderPair], inject_alt_svc_port: Option<u16>) -> HeaderMap {
    let mut header_map = HeaderMap::new();
    let mut has_alt_svc = false;
    for pair in pairs {
        if pair.name.eq_ignore_ascii_case("alt-svc") {
            has_alt_svc = true;
        }
        if let (Ok(name), Ok(value)) = (
            HeaderName::from_str(&pair.name),
            HeaderValue::from_str(&pair.value),
        ) {
            header_map.append(name, value);
        }
    }
    if !has_alt_svc
        && let Some(port) = inject_alt_svc_port
        && let Ok(value) = HeaderValue::from_str(&format!("h3=\":{port}\"; ma=86400"))
    {
        header_map.insert(http::header::ALT_SVC, value);
    }
    header_map
}

fn extract_header_string(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|header_value| header_value.to_str().ok())
        .map(str::to_owned)
}

fn extract_hyper_upgrade_slot<B>(request: &mut Request<B>) -> IncomingUpgradeSlot {
    if request.version() == Version::HTTP_2 && request.method() == Method::CONNECT {
        let protocol = request
            .extensions()
            .get::<hyper::ext::Protocol>()
            .map_or_else(
                || "extended-connect".to_owned(),
                |ext_protocol| ext_protocol.as_str().to_owned(),
            );
        let sec_websocket_protocol =
            extract_header_string(request.headers(), "sec-websocket-protocol");
        return IncomingUpgradeSlot::Http2ExtendedConnect {
            protocol,
            upgrade: Some(hyper::upgrade::on(request)),
            sec_websocket_protocol,
        };
    }
    if request.headers().contains_key(http::header::UPGRADE) {
        let sec_websocket_key = extract_header_string(request.headers(), "sec-websocket-key");
        let sec_websocket_protocol =
            extract_header_string(request.headers(), "sec-websocket-protocol");
        return IncomingUpgradeSlot::Http1Upgrade {
            on_upgrade: hyper::upgrade::on(request),
            sec_websocket_key,
            sec_websocket_protocol,
        };
    }
    IncomingUpgradeSlot::None
}

async fn handle_hyper_request(
    server_id: u64,
    is_tls: bool,
    bound_host: String,
    bound_port: u16,
    wake_notifier: Option<JsWakeNotifier>,
    mut request: Request<Incoming>,
) -> Result<Response<http_body_util::combinators::BoxBody<Bytes, io::Error>>, Infallible> {
    let protocol = if request.version() == Version::HTTP_2 {
        HttpProtocolVersion::Http2
    } else {
        HttpProtocolVersion::Http1_1
    };
    let scheme = if is_tls { "https" } else { "http" };
    let url = build_request_url(
        scheme,
        &bound_host,
        bound_port,
        request.headers(),
        request.uri(),
    );
    let method = request.method().as_str().to_owned();
    let headers = headers_to_pairs(request.headers());
    let upgrade_slot = extract_hyper_upgrade_slot(&mut request);
    let has_upgrade = upgrade_slot.is_available();
    let body = request.into_body();

    let (header_tx, header_rx) = oneshot::channel::<ResponseStartPayload>();
    let (body_tx, body_rx) =
        mpsc::channel::<Result<Bytes, io::Error>>(RESPONSE_BODY_CHANNEL_CAPACITY);

    let exchange = Arc::new(ServerExchange {
        request_body: AsyncMutex::new(IncomingRequestBody::Hyper(body)),
        response_header_sender: Mutex::new(Some(header_tx)),
        response_body_sender: Mutex::new(Some(body_tx)),
        upgrade_slot: Mutex::new(upgrade_slot),
    });
    let exchange_id = exchanges_table().insert(exchange);

    EVENT_QUEUE.push_serialized(
        wake_notifier.as_ref(),
        json!({
            "type": "incoming_request",
            "serverId": server_id,
            "exchangeId": exchange_id,
            "method": method,
            "url": url,
            "protocol": protocol.as_str(),
            "headers": headers,
            "hasUpgrade": has_upgrade,
        })
        .to_string(),
        server_id,
    );

    let Ok(response_head) = header_rx.await else {
        let _ = exchanges_table().remove(exchange_id);
        let fallback = Response::builder()
            .status(StatusCode::INTERNAL_SERVER_ERROR)
            .body(
                http_body_util::Full::new(Bytes::from_static(b"Internal Server Error"))
                    .map_err(|never| match never {})
                    .boxed(),
            )
            .expect("build 500 fallback response");
        return Ok(fallback);
    };

    let status = StatusCode::from_u16(response_head.status).unwrap_or(StatusCode::OK);
    let inject_alt_svc = if is_tls { Some(bound_port) } else { None };
    let response_headers = build_response_headers(&response_head.headers, inject_alt_svc);
    let mut builder = Response::builder().status(status);
    if let Some(headers_mut) = builder.headers_mut() {
        *headers_mut = response_headers;
    }
    let response_body = ChannelBody::new(body_rx).boxed();
    Ok(builder
        .body(response_body)
        .expect("build streaming HTTP response"))
}

async fn run_h3_connection(
    server_id: u64,
    bound_host: String,
    bound_port: u16,
    wake_notifier: Option<JsWakeNotifier>,
    incoming: quinn::Incoming,
) {
    let Ok(connection) = incoming.await else {
        return;
    };
    let h3_quinn_connection = h3_quinn::Connection::new(connection.clone());
    let Ok(mut h3_connection) = h3::server::builder()
        .enable_extended_connect(true)
        .enable_webtransport(true)
        .enable_datagram(true)
        .build(h3_quinn_connection)
        .await
    else {
        return;
    };

    while let Ok(Some(request_resolver)) = h3_connection.accept().await {
        let host_clone = bound_host.clone();
        let notifier_clone = wake_notifier.clone();
        let quic_connection_clone = connection.clone();
        let (wt_handoff_tx, wt_handoff_rx) = oneshot::channel::<bool>();
        tokio::spawn(async move {
            handle_h3_request(
                server_id,
                host_clone,
                bound_port,
                notifier_clone,
                quic_connection_clone,
                request_resolver,
                wt_handoff_tx,
            )
            .await;
        });
        if matches!(wt_handoff_rx.await, Ok(true)) {
            // Keep the HTTP/3 connection state alive without polling `accept()` so it does not
            // compete with `ttunlov_net_webtransport` for `accept_bi()` / `accept_uni()`.
            let _ = connection.closed().await;
            break;
        }
    }
}

async fn handle_h3_request(
    server_id: u64,
    bound_host: String,
    bound_port: u16,
    wake_notifier: Option<JsWakeNotifier>,
    quic_connection: quinn::Connection,
    request_resolver: h3::server::RequestResolver<h3_quinn::Connection, Bytes>,
    wt_handoff_tx: oneshot::Sender<bool>,
) {
    let Ok((request, request_stream)) = request_resolver.resolve_request().await else {
        let _ = wt_handoff_tx.send(false);
        return;
    };
    let url = build_request_url(
        "https",
        &bound_host,
        bound_port,
        request.headers(),
        request.uri(),
    );
    let method = request.method().as_str().to_owned();
    let headers = headers_to_pairs(request.headers());

    let session_id = request_stream.id().into_inner();
    let (send_stream, recv_stream) = request_stream.split();
    let is_webtransport_connect = request.method() == Method::CONNECT
        && request
            .extensions()
            .get::<h3::ext::Protocol>()
            .is_some_and(|ext_protocol| ext_protocol.as_str().eq_ignore_ascii_case("webtransport"));
    let _ = wt_handoff_tx.send(is_webtransport_connect);
    let (upgrade_slot, maybe_send_stream) = if request.method() == Method::CONNECT {
        let protocol = request.extensions().get::<h3::ext::Protocol>().map_or_else(
            || "webtransport".to_owned(),
            |ext_protocol| ext_protocol.as_str().to_owned(),
        );
        (
            IncomingUpgradeSlot::Http3ExtendedConnect {
                protocol,
                session_id,
                quic_connection: Some(quic_connection),
                send_stream: Some(Box::new(send_stream)),
            },
            None,
        )
    } else {
        (IncomingUpgradeSlot::None, Some(send_stream))
    };
    let has_upgrade = upgrade_slot.is_available();

    let (header_tx, header_rx) = oneshot::channel::<ResponseStartPayload>();
    let (body_tx, mut body_rx) =
        mpsc::channel::<Result<Bytes, io::Error>>(RESPONSE_BODY_CHANNEL_CAPACITY);

    let exchange = Arc::new(ServerExchange {
        request_body: AsyncMutex::new(IncomingRequestBody::Http3(recv_stream)),
        response_header_sender: Mutex::new(Some(header_tx)),
        response_body_sender: Mutex::new(Some(body_tx)),
        upgrade_slot: Mutex::new(upgrade_slot),
    });
    let exchange_id = exchanges_table().insert(exchange);

    EVENT_QUEUE.push_serialized(
        wake_notifier.as_ref(),
        json!({
            "type": "incoming_request",
            "serverId": server_id,
            "exchangeId": exchange_id,
            "method": method,
            "url": url,
            "protocol": HttpProtocolVersion::Http3.as_str(),
            "headers": headers,
            "hasUpgrade": has_upgrade,
        })
        .to_string(),
        server_id,
    );

    if let Ok(response_head) = header_rx.await {
        if let Some(send_stream) = maybe_send_stream {
            write_h3_response(send_stream, response_head, &mut body_rx).await;
        }
    } else if let Some(mut send_stream) = maybe_send_stream
        && let Ok(fallback) = Response::builder()
            .status(StatusCode::INTERNAL_SERVER_ERROR)
            .body(())
    {
        let _ = send_stream.send_response(fallback).await;
        let _ = send_stream.finish().await;
    }
    let _ = exchanges_table().remove(exchange_id);
}

async fn write_h3_response(
    mut send_stream: h3::server::RequestStream<h3_quinn::SendStream<Bytes>, Bytes>,
    response_head: ResponseStartPayload,
    body_rx: &mut mpsc::Receiver<Result<Bytes, io::Error>>,
) {
    let status = StatusCode::from_u16(response_head.status).unwrap_or(StatusCode::OK);
    let response_headers = build_response_headers(&response_head.headers, None);
    let mut builder = Response::builder().status(status);
    if let Some(headers_mut) = builder.headers_mut() {
        *headers_mut = response_headers;
    }
    if let Ok(h3_response) = builder.body(())
        && send_stream.send_response(h3_response).await.is_ok()
    {
        while let Some(chunk_result) = body_rx.recv().await {
            let Ok(chunk) = chunk_result else {
                break;
            };
            if !chunk.is_empty() && send_stream.send_data(chunk).await.is_err() {
                break;
            }
        }
        let _ = send_stream.finish().await;
    }
}

fn format_bound_hostname(address: SocketAddr) -> String {
    address.ip().to_string()
}

fn build_tls_tcp_config(tls: &TlsServerConfiguration) -> Result<Arc<rustls::ServerConfig>, String> {
    let mut tcp_tls = tls.clone();
    if tcp_tls.alpn_protocols.is_none() {
        tcp_tls.alpn_protocols = Some(vec!["h2".to_owned(), "http/1.1".to_owned()]);
    }
    build_server_config(&tcp_tls).map_err(|error| error.to_string())
}

fn build_tls_quic_config(tls: &TlsServerConfiguration) -> Result<QuinnServerConfig, String> {
    let mut quic_tls = tls.clone();
    quic_tls.alpn_protocols = Some(vec!["h3".to_owned()]);
    let rustls_config = build_quic_server_config(&quic_tls).map_err(|error| error.to_string())?;
    let quic_crypto = QuicServerConfig::try_from(rustls_config)
        .map_err(|error| format!("Invalid QUIC TLS server config: {error}"))?;
    Ok(QuinnServerConfig::with_crypto(Arc::new(quic_crypto)))
}

fn emit_error_event(
    wake_notifier: Option<&JsWakeNotifier>,
    event_type: &str,
    request_id: u64,
    exchange_id: Option<u64>,
    error_name: &str,
    message: &str,
) {
    let mut payload = json!({
        "type": event_type,
        "requestId": request_id,
        "error": {
            "name": error_name,
            "message": message,
        }
    });
    if let Some(id) = exchange_id
        && let Some(object) = payload.as_object_mut()
    {
        object.insert("exchangeId".to_owned(), json!(id));
    }
    EVENT_QUEUE.push_serialized(wake_notifier, payload.to_string(), request_id);
}

fn emit_ok_event(
    wake_notifier: Option<&JsWakeNotifier>,
    event_type: &str,
    request_id: u64,
    extra: &serde_json::Value,
) {
    let mut payload = json!({
        "type": event_type,
        "requestId": request_id,
    });
    if let (Some(target), Some(fields)) = (payload.as_object_mut(), extra.as_object()) {
        for (key, value) in fields {
            target.insert(key.clone(), value.clone());
        }
    }
    EVENT_QUEUE.push_serialized(wake_notifier, payload.to_string(), request_id);
}

async fn bind_http_sockets(
    hostname: &str,
    port: u16,
    tls_configs: Option<(Arc<rustls::ServerConfig>, QuinnServerConfig)>,
) -> Result<
    (
        TcpListener,
        SocketAddr,
        Option<TlsAcceptor>,
        Option<Endpoint>,
    ),
    String,
> {
    let bind_address = resolve_socket_address(hostname, port)
        .await
        .map_err(|error| format!("Failed to resolve HTTP bind address: {error}"))?;

    // Bind TCP first so ephemeral `port: 0` resolves to a concrete port for UDP co-bind.
    let tcp_listener = TcpListener::bind(bind_address)
        .await
        .map_err(|error| format!("Failed to bind HTTP TCP socket on {bind_address}: {error}"))?;
    let bound_address = tcp_listener
        .local_addr()
        .map_err(|error| format!("Failed to read bound HTTP TCP address: {error}"))?;

    let (tls_acceptor, quic_endpoint) = if let Some((tcp_tls, quic_config)) = tls_configs {
        // Co-bind UDP QUIC to the exact same `(ip, port)`. On failure, drop TCP immediately.
        let endpoint = Endpoint::server(quic_config, bound_address).map_err(|error| {
            format!("Failed to co-bind HTTP/3 UDP socket on {bound_address}: {error}")
        })?;
        (Some(TlsAcceptor::from(tcp_tls)), Some(endpoint))
    } else {
        (None, None)
    };

    Ok((tcp_listener, bound_address, tls_acceptor, quic_endpoint))
}

struct HttpTcpAcceptContext {
    server_id: u64,
    is_tls: bool,
    bound_host: String,
    bound_port: u16,
    tls_acceptor: Option<TlsAcceptor>,
    shutdown_signal: Arc<Notify>,
    wake_notifier: Option<JsWakeNotifier>,
}

async fn run_http_tcp_accept_loop(
    _release_guard: PortReleaseGuard,
    tcp_listener: TcpListener,
    context: HttpTcpAcceptContext,
) {
    loop {
        tokio::select! {
            () = context.shutdown_signal.notified() => break,
            accept_result = tcp_listener.accept() => {
                let Ok((tcp_stream, _peer_address)) = accept_result else {
                    break;
                };
                let acceptor = context.tls_acceptor.clone();
                let host_for_conn = context.bound_host.clone();
                let notifier_for_conn = context.wake_notifier.clone();
                let server_id = context.server_id;
                let is_tls = context.is_tls;
                let bound_port = context.bound_port;
                tokio::spawn(async move {
                    let service = service_fn(move |request: Request<Incoming>| {
                        handle_hyper_request(
                            server_id,
                            is_tls,
                            host_for_conn.clone(),
                            bound_port,
                            notifier_for_conn.clone(),
                            request,
                        )
                    });
                    let mut builder = AutoHttpBuilder::new(TokioExecutor::new());
                    builder.http2().enable_connect_protocol();
                    if let Some(tls_acceptor) = acceptor {
                        if let Ok(tls_stream) = tls_acceptor.accept(tcp_stream).await {
                            let _ = builder
                                .serve_connection_with_upgrades(
                                    TokioIo::new(tls_stream),
                                    service,
                                )
                                .await;
                        }
                    } else {
                        let _ = builder
                            .serve_connection_with_upgrades(
                                TokioIo::new(tcp_stream),
                                service,
                            )
                            .await;
                    }
                });
            }
        }
    }
}

fn handle_serve(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ServeRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("HTTPBindError", format!("Invalid RPC payload: {error}"))
        })?;

    let tls_configs = if let Some(tls) = &request.tls {
        let tcp_config =
            build_tls_tcp_config(tls).map_err(|message| InteropError::new("TLSError", message))?;
        let quic_config =
            build_tls_quic_config(tls).map_err(|message| InteropError::new("TLSError", message))?;
        Some((tcp_config, quic_config))
    } else {
        None
    };

    let hostname = request
        .hostname
        .unwrap_or_else(|| DEFAULT_BIND_HOSTNAME.to_owned());
    let port = request.port.unwrap_or(0);
    let request_id = request.request_id;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();

    tokio_handle.spawn(async move {
        let is_tls = tls_configs.is_some();
        let (tcp_listener, bound_address, tls_acceptor, quic_endpoint) =
            match bind_http_sockets(&hostname, port, tls_configs).await {
                Ok(bound) => bound,
                Err(message) => {
                    drop(keep_alive_guard);
                    emit_error_event(
                        wake_notifier.as_ref(),
                        "serve_result",
                        request_id,
                        None,
                        "HTTPBindError",
                        &message,
                    );
                    return;
                }
            };

        let bound_host = format_bound_hostname(bound_address);
        let bound_port = bound_address.port();
        let shutdown_signal = Arc::new(Notify::new());
        let tcp_released = PortReleaseSignal::new();
        let mut accept_handles = Vec::new();
        let server_id = servers_table().insert(HttpServerEntry {
            shutdown_signal: Arc::clone(&shutdown_signal),
            quic_endpoint: quic_endpoint.clone(),
            accept_handles: Mutex::new(Vec::new()),
            tcp_released: Arc::clone(&tcp_released),
            _keep_alive_guard: keep_alive_guard,
        });

        emit_ok_event(
            wake_notifier.as_ref(),
            "serve_result",
            request_id,
            &json!({
                "serverId": server_id,
                "hostname": bound_host,
                "port": bound_port,
                "tls": is_tls,
            }),
        );

        accept_handles.push(tokio::spawn(run_http_tcp_accept_loop(
            PortReleaseGuard(tcp_released),
            tcp_listener,
            HttpTcpAcceptContext {
                server_id,
                is_tls,
                bound_host: bound_host.clone(),
                bound_port,
                tls_acceptor,
                shutdown_signal: Arc::clone(&shutdown_signal),
                wake_notifier: wake_notifier.clone(),
            },
        )));

        if let Some(endpoint) = quic_endpoint {
            let udp_shutdown = Arc::clone(&shutdown_signal);
            accept_handles.push(tokio::spawn(async move {
                loop {
                    tokio::select! {
                        () = udp_shutdown.notified() => break,
                        maybe_incoming = endpoint.accept() => {
                            let Some(incoming) = maybe_incoming else {
                                break;
                            };
                            let host_for_conn = bound_host.clone();
                            let notifier_for_conn = wake_notifier.clone();
                            tokio::spawn(run_h3_connection(
                                server_id,
                                host_for_conn,
                                bound_port,
                                notifier_for_conn,
                                incoming,
                            ));
                        }
                    }
                }
            }));
        }

        servers_table().with_entry(server_id, |entry| {
            *lock_unpoisoned(&entry.accept_handles) = accept_handles;
        });
    });

    Ok(json!({ "scheduled": true }))
}

fn handle_read_request_chunk(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ReadRequestChunkRequest = request.into_deserialize()?;
    let Some(exchange) = exchanges_table().get_cloned(request.exchange_id) else {
        let wake_notifier = current_js_wake_notifier();
        emit_ok_event(
            wake_notifier.as_ref(),
            "request_chunk_result",
            request.request_id,
            &json!({
                "exchangeId": request.exchange_id,
                "done": true,
            }),
        );
        return Ok(json!({ "scheduled": false, "done": true }));
    };
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let exchange_id = request.exchange_id;
    let request_id = request.request_id;

    tokio_handle.spawn(async move {
        let read_result = {
            let mut body = exchange.request_body.lock().await;
            match &mut *body {
                IncomingRequestBody::Hyper(incoming) => loop {
                    match incoming.frame().await {
                        Some(Ok(frame)) => {
                            if let Ok(data) = frame.into_data()
                                && !data.is_empty()
                            {
                                break Ok(Some(data.to_vec()));
                            }
                        }
                        Some(Err(error)) => break Err(error.to_string()),
                        None => break Ok(None),
                    }
                },
                IncomingRequestBody::Http3(stream) => match stream.recv_data().await {
                    Ok(Some(mut chunk)) => {
                        let bytes = chunk.copy_to_bytes(chunk.remaining());
                        if bytes.is_empty() {
                            Ok(None)
                        } else {
                            Ok(Some(bytes.to_vec()))
                        }
                    }
                    Ok(None) => Ok(None),
                    Err(error) => Err(error.to_string()),
                },
            }
        };

        match read_result {
            Ok(Some(bytes)) => emit_ok_event(
                wake_notifier.as_ref(),
                "request_chunk_result",
                request_id,
                &json!({
                    "exchangeId": exchange_id,
                    "done": false,
                    "hex": encode_hexadecimal(&bytes),
                }),
            ),
            Ok(None) => emit_ok_event(
                wake_notifier.as_ref(),
                "request_chunk_result",
                request_id,
                &json!({
                    "exchangeId": exchange_id,
                    "done": true,
                }),
            ),
            Err(message) => emit_error_event(
                wake_notifier.as_ref(),
                "request_chunk_result",
                request_id,
                Some(exchange_id),
                "Error",
                &message,
            ),
        }
    });

    Ok(json!({ "scheduled": true }))
}

fn handle_respond_start(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: RespondStartRequest = request.into_deserialize()?;
    let Some(exchange) = exchanges_table().get_cloned(request.exchange_id) else {
        return Err(InteropError::new("Error", "Unknown HTTP exchange handle"));
    };
    if let Some(sender) = lock_unpoisoned(&exchange.response_header_sender).take() {
        let _ = sender.send(ResponseStartPayload {
            status: request.status,
            headers: request.headers,
        });
    }
    if request.end_body {
        let _ = lock_unpoisoned(&exchange.response_body_sender).take();
        let _ = exchanges_table().remove(request.exchange_id);
    }
    Ok(json!({ "started": true }))
}

fn handle_respond_end(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleIdRequest = request.into_deserialize()?;
    if let Some(exchange) = exchanges_table().remove(request.id) {
        let _ = lock_unpoisoned(&exchange.response_body_sender).take();
    }
    Ok(json!({ "ended": true }))
}

fn handle_close_server(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleIdRequest = request.into_deserialize()?;
    if let Some(entry) = servers_table().remove(request.id) {
        if let Some(endpoint) = entry.quic_endpoint {
            endpoint.close(0u32.into(), b"closed");
        }
        entry.shutdown_signal.notify_waiters();
    }
    Ok(json!({ "closed": true }))
}

fn handle_net_http_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "serve" => handle_serve(request),
        "read_request_chunk" => handle_read_request_chunk(request),
        "respond_start" => handle_respond_start(request),
        "respond_end" => handle_respond_end(request),
        "close_server" => handle_close_server(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_http_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_http_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_net_http_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_net_http_rpc)
}

fn handle_net_http_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    if request.operation != "respond_chunk" {
        return Err(InteropError::new(
            "Error",
            format!(
                "Unknown net_http_binary_call operation '{}'",
                request.operation
            ),
        ));
    }
    let bytes = request.bytes;
    let parsed: HandleIdRequest = request.into_deserialize()?;
    let Some(exchange) = exchanges_table().get_cloned(parsed.id) else {
        return Err(InteropError::new("Error", "Unknown HTTP exchange handle"));
    };
    let sender = lock_unpoisoned(&exchange.response_body_sender).clone();
    if let Some(tx) = sender {
        let _ = tx.try_send(Ok(Bytes::copy_from_slice(bytes)));
    }
    Ok(Vec::new())
}

/// Dispatches `"net_http_binary_call"` zero-copy binary RPC operations (`respond_chunk`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or unknown exchange handles.
pub fn dispatch_net_http_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(
        operation,
        meta_json,
        input_bytes,
        handle_net_http_binary_rpc,
    )
}

fn reset_http_servers_for_hot_reload() {
    for exchange in exchanges_table().drain_values() {
        let _ = lock_unpoisoned(&exchange.response_header_sender).take();
        let _ = lock_unpoisoned(&exchange.response_body_sender).take();
    }
    let servers = servers_table().drain_values();
    for entry in &servers {
        if let Some(endpoint) = &entry.quic_endpoint {
            endpoint.close(0u32.into(), b"hot_reload");
        }
        entry.shutdown_signal.notify_waiters();
        for handle in lock_unpoisoned(&entry.accept_handles).drain(..) {
            handle.abort();
        }
    }
    for entry in &servers {
        entry.tcp_released.wait_timeout(Duration::from_millis(250));
    }
    let _ = EVENT_QUEUE.drain_json_array();
}

define_host_channel!(
    register_fn = ttunlov_register_net_http,
    binding_name = c"net_http_call",
    handler = handle_net_http_rpc,
    binary_binding_name = c"net_http_binary_call",
    binary_handler = handle_net_http_binary_rpc,
    event_queue = &EVENT_QUEUE,
    on_register = || ttunlov_host_runtime::register_reload_reset_hook(
        reset_http_servers_for_hot_reload,
    ),
);

#[cfg(test)]
mod tests;
