//! Raw QUIC v1 (RFC 9000) and unreliable datagrams (RFC 9221) transport (`ttunlov:net/quic`).
//!
//! Uses `quinn` on top of `ttunlov_net_tls` pure-Rust TLS 1.3 configurations, exposing
//! multiplexed bidirectional streams, unidirectional streams, unreliable datagrams, ALPN
//! negotiation, and push-based JS wakeups with zero polling.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::{Arc, OnceLock};

use bytes::Bytes;
use quinn::crypto::rustls::{HandshakeData, QuicClientConfig, QuicServerConfig};
use quinn::{ClientConfig, Connection, Endpoint, RecvStream, SendStream, ServerConfig};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::{Mutex as AsyncMutex, Notify};
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, acquire_tokio_handle_and_guard};
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, current_js_wake_notifier, define_host_channel, dispatch_binary_channel,
    dispatch_json_channel, encode_hexadecimal,
};
use ttunlov_net_tls::{
    TlsClientConfiguration, TlsServerConfiguration, build_quic_client_config,
    build_quic_server_config, resolve_socket_address,
};

const DEFAULT_BIND_HOSTNAME: &str = "127.0.0.1";
const READ_BUFFER_CAPACITY_BYTES: usize = 65_536;
const WAKE_CALLBACK_NAME: &str = "__dispatch_net_quic_event";

struct QuicServerEntry {
    endpoint: Endpoint,
    shutdown_signal: Arc<Notify>,
    _keep_alive_guard: Option<ActiveHandleGuard>,
}

struct QuicConnectionEntry {
    connection: Connection,
    _keep_alive_guard: Option<ActiveHandleGuard>,
}

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static SERVERS: OnceLock<HandleTable<QuicServerEntry>> = OnceLock::new();
static CONNECTIONS: OnceLock<HandleTable<QuicConnectionEntry>> = OnceLock::new();
static SEND_STREAMS: OnceLock<HandleTable<Arc<AsyncMutex<SendStream>>>> = OnceLock::new();
static RECV_STREAMS: OnceLock<HandleTable<Arc<AsyncMutex<RecvStream>>>> = OnceLock::new();

fn servers_table() -> &'static HandleTable<QuicServerEntry> {
    SERVERS.get_or_init(HandleTable::new)
}

fn connections_table() -> &'static HandleTable<QuicConnectionEntry> {
    CONNECTIONS.get_or_init(HandleTable::new)
}

fn send_streams_table() -> &'static HandleTable<Arc<AsyncMutex<SendStream>>> {
    SEND_STREAMS.get_or_init(HandleTable::new)
}

fn recv_streams_table() -> &'static HandleTable<Arc<AsyncMutex<RecvStream>>> {
    RECV_STREAMS.get_or_init(HandleTable::new)
}

fn extract_alpn_protocol(connection: &Connection) -> Option<String> {
    connection
        .handshake_data()
        .and_then(|any| any.downcast::<HandshakeData>().ok())
        .and_then(|handshake| handshake.protocol)
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

fn format_socket_hostname(address: SocketAddr) -> String {
    address.ip().to_string()
}

fn lookup_connection(connection_id: u64) -> Result<Connection, InteropError> {
    connections_table()
        .with_entry(connection_id, |entry| entry.connection.clone())
        .ok_or_else(|| InteropError::new("QUICStreamError", "QUIC connection is closed"))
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

fn emit_eof_event(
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
            "done": true
        })
        .to_string(),
        wake_tag,
    );
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServeRequest {
    request_id: u64,
    hostname: Option<String>,
    port: Option<u16>,
    tls: TlsServerConfiguration,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectRequest {
    request_id: u64,
    hostname: String,
    port: u16,
    tls: Option<TlsClientConfiguration>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HandleOperationRequest {
    #[serde(alias = "connectionId", alias = "recvStreamId", alias = "sendStreamId")]
    handle_id: u64,
    request_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WritePayloadRequest {
    #[serde(alias = "connectionId", alias = "sendStreamId")]
    handle_id: u64,
    request_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HandleIdRequest {
    #[serde(alias = "connectionId", alias = "serverId")]
    id: u64,
}

async fn bind_quic_server_endpoint(
    hostname: &str,
    port: u16,
    server_config: ServerConfig,
) -> Result<(Endpoint, SocketAddr), String> {
    let bind_address = resolve_socket_address(hostname, port)
        .await
        .map_err(|error| format!("Failed to resolve QUIC bind address: {error}"))?;
    let endpoint = Endpoint::server(server_config, bind_address)
        .map_err(|error| format!("Failed to bind QUIC endpoint on {bind_address}: {error}"))?;
    let local_address = endpoint
        .local_addr()
        .map_err(|error| format!("Failed to read bound QUIC address: {error}"))?;
    Ok((endpoint, local_address))
}

fn handle_serve(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ServeRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("QUICBindError", format!("Invalid RPC payload: {error}"))
        })?;

    let tls_server_config = build_quic_server_config(&request.tls)
        .map_err(|error| InteropError::new(error.error_name(), error.to_string()))?;

    let quic_crypto = QuicServerConfig::try_from(tls_server_config)
        .map_err(|error| InteropError::new("TLSError", error.to_string()))?;
    let server_config = ServerConfig::with_crypto(Arc::new(quic_crypto));

    let hostname = request
        .hostname
        .unwrap_or_else(|| DEFAULT_BIND_HOSTNAME.to_owned());
    let port = request.port.unwrap_or(0);
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;

    tokio_handle.spawn(async move {
        let (endpoint, local_address) =
            match bind_quic_server_endpoint(&hostname, port, server_config).await {
                Ok(bound) => bound,
                Err(message) => {
                    drop(keep_alive_guard);
                    emit_error_event(
                        wake_notifier.as_ref(),
                        "serve_result",
                        request_id,
                        "QUICBindError",
                        &message,
                        request_id,
                    );
                    return;
                }
            };

        let shutdown_signal = Arc::new(Notify::new());
        let server_id = servers_table().insert(QuicServerEntry {
            endpoint: endpoint.clone(),
            shutdown_signal: Arc::clone(&shutdown_signal),
            _keep_alive_guard: keep_alive_guard,
        });

        EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            json!({
                "type": "serve_result",
                "requestId": request_id,
                "serverId": server_id,
                "hostname": format_socket_hostname(local_address),
                "port": local_address.port()
            })
            .to_string(),
            request_id,
        );

        run_quic_accept_loop(
            server_id,
            endpoint,
            local_address,
            shutdown_signal,
            wake_notifier,
        )
        .await;
    });

    Ok(json!({ "scheduled": true }))
}

async fn run_quic_accept_loop(
    server_id: u64,
    endpoint: Endpoint,
    local_address: SocketAddr,
    shutdown_signal: Arc<Notify>,
    wake_notifier: Option<JsWakeNotifier>,
) {
    loop {
        tokio::select! {
            () = shutdown_signal.notified() => break,
            maybe_incoming = endpoint.accept() => {
                let Some(incoming) = maybe_incoming else {
                    break;
                };
                let connection_wake = wake_notifier.clone();
                tokio::spawn(async move {
                    let Ok(connection) = incoming.await else {
                        return;
                    };
                    let remote_address = connection.remote_address();
                    let alpn_protocol = extract_alpn_protocol(&connection);
                    let connection_id = connections_table().insert(QuicConnectionEntry {
                        connection,
                        _keep_alive_guard: None,
                    });
                    EVENT_QUEUE.push_serialized(
                        connection_wake.as_ref(),
                        json!({
                            "type": "connection_accepted",
                            "serverId": server_id,
                            "connectionId": connection_id,
                            "alpnProtocol": alpn_protocol,
                            "localHostname": format_socket_hostname(local_address),
                            "localPort": local_address.port(),
                            "remoteHostname": format_socket_hostname(remote_address),
                            "remotePort": remote_address.port()
                        })
                        .to_string(),
                        server_id,
                    );
                });
            }
        }
    }
}

async fn establish_quic_client_connection(
    hostname: &str,
    port: u16,
    server_name: &str,
    client_config: ClientConfig,
) -> Result<(quinn::Connection, Option<SocketAddr>), String> {
    let remote_address = resolve_socket_address(hostname, port)
        .await
        .map_err(|error| format!("Failed to resolve QUIC target: {error}"))?;

    let local_bind_address = if remote_address.is_ipv6() {
        SocketAddr::new(IpAddr::V6(Ipv6Addr::UNSPECIFIED), 0)
    } else {
        SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 0)
    };
    let mut endpoint = Endpoint::client(local_bind_address)
        .map_err(|error| format!("Failed to create QUIC client endpoint: {error}"))?;
    endpoint.set_default_client_config(client_config);

    let connecting = endpoint
        .connect(remote_address, server_name)
        .map_err(|error| {
            format!("Failed to initiate QUIC connection to {remote_address}: {error}")
        })?;
    let connection = connecting
        .await
        .map_err(|error| format!("QUIC handshake failed with {remote_address}: {error}"))?;
    Ok((connection, endpoint.local_addr().ok()))
}

fn handle_connect(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ConnectRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("QUICConnectError", format!("Invalid RPC payload: {error}"))
        })?;

    let tls_configuration = request.tls.unwrap_or_default();
    let server_name = tls_configuration
        .server_name
        .as_deref()
        .unwrap_or(&request.hostname)
        .to_owned();

    let tls_client_config = build_quic_client_config(&tls_configuration)
        .map_err(|error| InteropError::new(error.error_name(), error.to_string()))?;

    let quic_crypto = QuicClientConfig::try_from(tls_client_config)
        .map_err(|error| InteropError::new("TLSError", error.to_string()))?;
    let client_config = ClientConfig::new(Arc::new(quic_crypto));

    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let hostname = request.hostname;
    let port = request.port;

    tokio_handle.spawn(async move {
        let (connection, local_address) =
            match establish_quic_client_connection(&hostname, port, &server_name, client_config)
                .await
            {
                Ok(result) => result,
                Err(message) => {
                    drop(keep_alive_guard);
                    emit_error_event(
                        wake_notifier.as_ref(),
                        "connect_result",
                        request_id,
                        "QUICConnectError",
                        &message,
                        request_id,
                    );
                    return;
                }
            };

        let peer_address = connection.remote_address();
        let alpn_protocol = extract_alpn_protocol(&connection);
        let connection_id = connections_table().insert(QuicConnectionEntry {
            connection,
            _keep_alive_guard: keep_alive_guard,
        });

        EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            json!({
                "type": "connect_result",
                "requestId": request_id,
                "connectionId": connection_id,
                "alpnProtocol": alpn_protocol,
                "localHostname": local_address.map_or_else(String::new, format_socket_hostname),
                "localPort": local_address.as_ref().map_or(0, SocketAddr::port),
                "remoteHostname": format_socket_hostname(peer_address),
                "remotePort": peer_address.port()
            })
            .to_string(),
            request_id,
        );
    });

    Ok(json!({ "scheduled": true }))
}

fn handle_open_bi(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleOperationRequest =
        serde_json::from_value(std::mem::take(&mut request.payload)).map_err(|error| {
            InteropError::new("QUICStreamError", format!("Invalid RPC payload: {error}"))
        })?;
    let connection = lookup_connection(request.handle_id)?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let connection_id = request.handle_id;

    tokio_handle.spawn(async move {
        match connection.open_bi().await {
            Ok((send_stream, recv_stream)) => {
                let send_stream_id =
                    send_streams_table().insert(Arc::new(AsyncMutex::new(send_stream)));
                let recv_stream_id =
                    recv_streams_table().insert(Arc::new(AsyncMutex::new(recv_stream)));
                EVENT_QUEUE.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "open_bi_result",
                        "requestId": request_id,
                        "sendStreamId": send_stream_id,
                        "recvStreamId": recv_stream_id
                    })
                    .to_string(),
                    connection_id,
                );
            }
            Err(error) => emit_error_event(
                wake_notifier.as_ref(),
                "open_bi_result",
                request_id,
                "QUICStreamError",
                &error.to_string(),
                connection_id,
            ),
        }
    });
    Ok(json!({ "scheduled": true }))
}

fn handle_open_uni(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleOperationRequest =
        serde_json::from_value(std::mem::take(&mut request.payload)).map_err(|error| {
            InteropError::new("QUICStreamError", format!("Invalid RPC payload: {error}"))
        })?;
    let connection = lookup_connection(request.handle_id)?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let connection_id = request.handle_id;

    tokio_handle.spawn(async move {
        match connection.open_uni().await {
            Ok(send_stream) => {
                let send_stream_id =
                    send_streams_table().insert(Arc::new(AsyncMutex::new(send_stream)));
                EVENT_QUEUE.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "open_uni_result",
                        "requestId": request_id,
                        "sendStreamId": send_stream_id
                    })
                    .to_string(),
                    connection_id,
                );
            }
            Err(error) => emit_error_event(
                wake_notifier.as_ref(),
                "open_uni_result",
                request_id,
                "QUICStreamError",
                &error.to_string(),
                connection_id,
            ),
        }
    });
    Ok(json!({ "scheduled": true }))
}

fn handle_accept_bi(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleOperationRequest =
        serde_json::from_value(std::mem::take(&mut request.payload)).map_err(|error| {
            InteropError::new("QUICStreamError", format!("Invalid RPC payload: {error}"))
        })?;
    let connection = lookup_connection(request.handle_id)?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let connection_id = request.handle_id;

    tokio_handle.spawn(async move {
        match connection.accept_bi().await {
            Ok((send_stream, recv_stream)) => {
                let send_stream_id =
                    send_streams_table().insert(Arc::new(AsyncMutex::new(send_stream)));
                let recv_stream_id =
                    recv_streams_table().insert(Arc::new(AsyncMutex::new(recv_stream)));
                EVENT_QUEUE.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "accept_bi_result",
                        "requestId": request_id,
                        "done": false,
                        "sendStreamId": send_stream_id,
                        "recvStreamId": recv_stream_id
                    })
                    .to_string(),
                    connection_id,
                );
            }
            Err(_) => emit_eof_event(
                wake_notifier.as_ref(),
                "accept_bi_result",
                request_id,
                connection_id,
            ),
        }
    });
    Ok(json!({ "scheduled": true }))
}

fn handle_accept_uni(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleOperationRequest =
        serde_json::from_value(std::mem::take(&mut request.payload)).map_err(|error| {
            InteropError::new("QUICStreamError", format!("Invalid RPC payload: {error}"))
        })?;
    let connection = lookup_connection(request.handle_id)?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let connection_id = request.handle_id;

    tokio_handle.spawn(async move {
        match connection.accept_uni().await {
            Ok(recv_stream) => {
                let recv_stream_id =
                    recv_streams_table().insert(Arc::new(AsyncMutex::new(recv_stream)));
                EVENT_QUEUE.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "accept_uni_result",
                        "requestId": request_id,
                        "done": false,
                        "recvStreamId": recv_stream_id
                    })
                    .to_string(),
                    connection_id,
                );
            }
            Err(_) => emit_eof_event(
                wake_notifier.as_ref(),
                "accept_uni_result",
                request_id,
                connection_id,
            ),
        }
    });
    Ok(json!({ "scheduled": true }))
}

fn handle_read_stream(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleOperationRequest =
        serde_json::from_value(std::mem::take(&mut request.payload)).map_err(|error| {
            InteropError::new("QUICStreamError", format!("Invalid RPC payload: {error}"))
        })?;
    let Some(stream) = recv_streams_table().get_cloned(request.handle_id) else {
        return Err(InteropError::new(
            "QUICStreamError",
            "QUIC receive stream is closed",
        ));
    };
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let recv_stream_id = request.handle_id;

    tokio_handle.spawn(async move {
        let mut buffer = vec![0u8; READ_BUFFER_CAPACITY_BYTES];
        let mut guard = stream.lock().await;
        match guard.read(&mut buffer).await {
            Ok(Some(bytes_read)) => EVENT_QUEUE.push_serialized(
                wake_notifier.as_ref(),
                json!({
                    "type": "read_stream_result",
                    "requestId": request_id,
                    "done": false,
                    "hex": encode_hexadecimal(&buffer[..bytes_read])
                })
                .to_string(),
                recv_stream_id,
            ),
            Ok(None) => {
                drop(guard);
                let _ = recv_streams_table().remove(recv_stream_id);
                emit_eof_event(
                    wake_notifier.as_ref(),
                    "read_stream_result",
                    request_id,
                    recv_stream_id,
                );
            }
            Err(error) => {
                drop(guard);
                let _ = recv_streams_table().remove(recv_stream_id);
                emit_error_event(
                    wake_notifier.as_ref(),
                    "read_stream_result",
                    request_id,
                    "QUICStreamError",
                    &error.to_string(),
                    recv_stream_id,
                );
            }
        }
    });
    Ok(json!({ "scheduled": true }))
}

fn handle_write_stream_binary(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let bytes = request.bytes.to_vec();
    let request: WritePayloadRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("QUICStreamError", format!("Invalid RPC payload: {error}"))
        })?;
    let Some(stream) = send_streams_table().get_cloned(request.handle_id) else {
        return Err(InteropError::new(
            "QUICStreamError",
            "QUIC send stream is closed",
        ));
    };
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let send_stream_id = request.handle_id;

    tokio_handle.spawn(async move {
        let mut guard = stream.lock().await;
        match guard.write_all(&bytes).await {
            Ok(()) => emit_ok_event(
                wake_notifier.as_ref(),
                "write_stream_result",
                request_id,
                send_stream_id,
            ),
            Err(error) => emit_error_event(
                wake_notifier.as_ref(),
                "write_stream_result",
                request_id,
                "QUICStreamError",
                &error.to_string(),
                send_stream_id,
            ),
        }
    });
    Ok(Vec::new())
}

fn handle_finish_stream(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleOperationRequest =
        serde_json::from_value(std::mem::take(&mut request.payload)).map_err(|error| {
            InteropError::new("QUICStreamError", format!("Invalid RPC payload: {error}"))
        })?;
    let Some(stream) = send_streams_table().remove(request.handle_id) else {
        return Err(InteropError::new(
            "QUICStreamError",
            "QUIC send stream is closed",
        ));
    };
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let send_stream_id = request.handle_id;

    tokio_handle.spawn(async move {
        let mut guard = stream.lock().await;
        match guard.finish() {
            Ok(()) => emit_ok_event(
                wake_notifier.as_ref(),
                "finish_stream_result",
                request_id,
                send_stream_id,
            ),
            Err(error) => emit_error_event(
                wake_notifier.as_ref(),
                "finish_stream_result",
                request_id,
                "QUICStreamError",
                &error.to_string(),
                send_stream_id,
            ),
        }
    });
    Ok(json!({ "scheduled": true }))
}

fn handle_send_datagram_binary(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let bytes = request.bytes.to_vec();
    let request: WritePayloadRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("QUICStreamError", format!("Invalid RPC payload: {error}"))
        })?;
    let connection = lookup_connection(request.handle_id)?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let connection_id = request.handle_id;

    tokio_handle.spawn(async move {
        match connection.send_datagram(Bytes::from(bytes)) {
            Ok(()) => emit_ok_event(
                wake_notifier.as_ref(),
                "send_datagram_result",
                request_id,
                connection_id,
            ),
            Err(error) => emit_error_event(
                wake_notifier.as_ref(),
                "send_datagram_result",
                request_id,
                "QUICStreamError",
                &error.to_string(),
                connection_id,
            ),
        }
    });
    Ok(Vec::new())
}

fn handle_read_datagram(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleOperationRequest =
        serde_json::from_value(std::mem::take(&mut request.payload)).map_err(|error| {
            InteropError::new("QUICStreamError", format!("Invalid RPC payload: {error}"))
        })?;
    let connection = lookup_connection(request.handle_id)?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let connection_id = request.handle_id;

    tokio_handle.spawn(async move {
        match connection.read_datagram().await {
            Ok(datagram) => EVENT_QUEUE.push_serialized(
                wake_notifier.as_ref(),
                json!({
                    "type": "read_datagram_result",
                    "requestId": request_id,
                    "done": false,
                    "hex": encode_hexadecimal(&datagram)
                })
                .to_string(),
                connection_id,
            ),
            Err(_) => emit_eof_event(
                wake_notifier.as_ref(),
                "read_datagram_result",
                request_id,
                connection_id,
            ),
        }
    });
    Ok(json!({ "scheduled": true }))
}

fn handle_close_connection(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleIdRequest = request.into_deserialize()?;
    if let Some(entry) = connections_table().remove(request.id) {
        entry.connection.close(0u32.into(), b"closed");
    }
    Ok(json!({ "closed": true }))
}

fn handle_close_server(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: HandleIdRequest = request.into_deserialize()?;
    if let Some(entry) = servers_table().remove(request.id) {
        entry.endpoint.close(0u32.into(), b"closed");
        entry.shutdown_signal.notify_waiters();
    }
    Ok(json!({ "closed": true }))
}

fn handle_net_quic_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "serve" => handle_serve(request),
        "connect" => handle_connect(request),
        "open_bi" => handle_open_bi(request),
        "open_uni" => handle_open_uni(request),
        "accept_bi" => handle_accept_bi(request),
        "accept_uni" => handle_accept_uni(request),
        "read_stream" => handle_read_stream(request),
        "finish_stream" => handle_finish_stream(request),
        "read_datagram" => handle_read_datagram(request),
        "close_connection" => handle_close_connection(request),
        "close_server" => handle_close_server(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_quic_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_quic_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_net_quic_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_net_quic_rpc)
}

fn handle_net_quic_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    match request.operation {
        "write_stream" => handle_write_stream_binary(request),
        "send_datagram" => handle_send_datagram_binary(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_quic_binary_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_quic_binary_call"` zero-copy binary RPC operations (`write_stream`, `send_datagram`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or closed handles.
pub fn dispatch_net_quic_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(
        operation,
        meta_json,
        input_bytes,
        handle_net_quic_binary_rpc,
    )
}

define_host_channel!(
    register_fn = ttunlov_register_net_quic,
    binding_name = c"net_quic_call",
    handler = handle_net_quic_rpc,
    binary_binding_name = c"net_quic_binary_call",
    binary_handler = handle_net_quic_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

#[cfg(test)]
mod tests;
