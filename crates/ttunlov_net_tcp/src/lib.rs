//! Raw TCP and TLS-over-TCP transport module (`ttunlov:net/tcp`).
//!
//! Provides fail-fast [`tokio::net::TcpListener`] servers (`serve`), outbound
//! [`tokio::net::TcpStream`] clients (`connect`), optional `rustls` TLS 1.2/1.3 wrapping via
//! `ttunlov_net_tls`, pull-driven chunk reads matching WHATWG `ReadableStream` backpressure,
//! write-side TCP `FIN` half-close, and push-based JS wakeups with zero polling.

use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};

use serde::Deserialize;
use serde_json::{Value, json};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Notify;
use tokio_rustls::{TlsAcceptor, TlsConnector, TlsStream};
use ttunlov_host_runtime::event_loop::acquire_tokio_handle_and_guard;
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, RpcRequest, RpcResult,
    current_js_wake_notifier, define_host_channel, dispatch_binary_channel, dispatch_json_channel,
    format_bind_address,
};
use ttunlov_net_tls::{
    TlsClientConfiguration, TlsServerConfiguration, build_client_config, build_server_config,
    parse_server_name,
};
use ttunlov_net_unix::stream_transport::{
    DynamicReader, DynamicWriter, StreamConnection, StreamServer, StreamTransportContext,
    emit_error_event, handle_close_connection as shared_close_connection,
    handle_close_server as shared_close_server, handle_read_chunk as shared_read_chunk,
    handle_shutdown_write as shared_shutdown_write, handle_write_binary as shared_write_binary,
    run_accept_loop,
};

const DEFAULT_BIND_HOSTNAME: &str = "127.0.0.1";
const WAKE_CALLBACK_NAME: &str = "__dispatch_net_tcp_event";

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static SERVERS: OnceLock<HandleTable<StreamServer<()>>> = OnceLock::new();
static CONNECTIONS: OnceLock<HandleTable<StreamConnection>> = OnceLock::new();

fn servers_table() -> &'static HandleTable<StreamServer<()>> {
    SERVERS.get_or_init(HandleTable::new)
}

fn connections_table() -> &'static HandleTable<StreamConnection> {
    CONNECTIONS.get_or_init(HandleTable::new)
}

fn transport_context() -> StreamTransportContext {
    StreamTransportContext {
        event_queue: &EVENT_QUEUE,
        connections: connections_table(),
        closed_message: "TCP connection is closed",
        shutdown_event_type: "shutdown_result",
    }
}

fn extract_alpn_protocol(stream: &TlsStream<TcpStream>) -> Option<String> {
    let (_, common_state) = stream.get_ref();
    common_state
        .alpn_protocol()
        .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
}

fn format_socket_hostname(address: SocketAddr) -> String {
    address.ip().to_string()
}

fn split_plain_stream(stream: TcpStream) -> (DynamicReader, DynamicWriter) {
    let (read_half, write_half) = stream.into_split();
    (Box::new(read_half), Box::new(write_half))
}

fn split_tls_stream(stream: TlsStream<TcpStream>) -> (DynamicReader, DynamicWriter) {
    let (read_half, write_half) = tokio::io::split(stream);
    (Box::new(read_half), Box::new(write_half))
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
struct ConnectRequest {
    request_id: u64,
    hostname: String,
    port: u16,
    tls: Option<Value>,
}

#[allow(clippy::too_many_lines)]
fn handle_serve(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ServeRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("TCPBindError", format!("Invalid RPC payload: {error}"))
        })?;

    let tls_acceptor = match request.tls {
        Some(tls_configuration) => {
            let server_config = build_server_config(&tls_configuration)
                .map_err(|error| InteropError::new(error.error_name(), error.to_string()))?;
            Some(TlsAcceptor::from(server_config))
        }
        None => None,
    };

    let hostname = request
        .hostname
        .unwrap_or_else(|| DEFAULT_BIND_HOSTNAME.to_owned());
    let port = request.port.unwrap_or(0);
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;

    tokio_handle.spawn(async move {
        let bind_address = format_bind_address(&hostname, port);
        let listener = match TcpListener::bind(&bind_address).await {
            Ok(bound_listener) => bound_listener,
            Err(error) => {
                emit_error_event(
                    &EVENT_QUEUE,
                    wake_notifier.as_ref(),
                    "serve_result",
                    request_id,
                    "TCPBindError",
                    &format!("Failed to bind TCP listener on {bind_address}: {error}"),
                    request_id,
                );
                return;
            }
        };

        let local_address = match listener.local_addr() {
            Ok(address) => address,
            Err(error) => {
                emit_error_event(
                    &EVENT_QUEUE,
                    wake_notifier.as_ref(),
                    "serve_result",
                    request_id,
                    "TCPBindError",
                    &format!("Failed to read bound TCP address: {error}"),
                    request_id,
                );
                return;
            }
        };

        let shutdown_signal = Arc::new(Notify::new());
        let server_id = servers_table().insert(StreamServer {
            metadata: (),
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

        run_accept_loop(
            shutdown_signal,
            || listener.accept(),
            |accept_outcome| {
                let Ok((stream, remote_address)) = accept_outcome else {
                    return;
                };
                let bound_local_address = stream.local_addr().unwrap_or(local_address);
                let accept_tls = tls_acceptor.clone();
                let connection_wake = wake_notifier.clone();
                tokio::spawn(async move {
                    let (reader, writer, alpn_protocol) = if let Some(acceptor) = accept_tls {
                        let Ok(tls_stream) = acceptor.accept(stream).await else {
                            return;
                        };
                        let tls_stream = TlsStream::Server(tls_stream);
                        let negotiated_alpn = extract_alpn_protocol(&tls_stream);
                        let (read_half, write_half) = split_tls_stream(tls_stream);
                        (read_half, write_half, negotiated_alpn)
                    } else {
                        let (read_half, write_half) = split_plain_stream(stream);
                        (read_half, write_half, None)
                    };

                    let connection_id =
                        connections_table().insert(StreamConnection::new(reader, writer, None));

                    EVENT_QUEUE.push_serialized(
                        connection_wake.as_ref(),
                        json!({
                            "type": "connection_accepted",
                            "serverId": server_id,
                            "connectionId": connection_id,
                            "alpnProtocol": alpn_protocol,
                            "localHostname": format_socket_hostname(bound_local_address),
                            "localPort": bound_local_address.port(),
                            "remoteHostname": format_socket_hostname(remote_address),
                            "remotePort": remote_address.port()
                        })
                        .to_string(),
                        server_id,
                    );
                });
            },
        )
        .await;
    });

    Ok(json!({ "scheduled": true }))
}

fn parse_client_tls_option(
    raw_tls: Option<Value>,
) -> Result<Option<TlsClientConfiguration>, String> {
    let Some(value) = raw_tls else {
        return Ok(None);
    };
    match value {
        Value::Null | Value::Bool(false) => Ok(None),
        Value::Bool(true) => Ok(Some(TlsClientConfiguration::default())),
        Value::Object(_) => serde_json::from_value(value)
            .map(Some)
            .map_err(|error| error.to_string()),
        _ => Err("Invalid TCP tls option: expected boolean or TLSClientOptions object".to_owned()),
    }
}

#[allow(clippy::too_many_lines)]
fn handle_connect(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ConnectRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("TCPConnectError", format!("Invalid RPC payload: {error}"))
        })?;

    let tls_configuration = parse_client_tls_option(request.tls)
        .map_err(|message| InteropError::new("TLSError", message))?;

    let prepared_tls = match tls_configuration {
        Some(configuration) => {
            let server_name_text = configuration
                .server_name
                .as_deref()
                .unwrap_or(&request.hostname)
                .to_owned();
            let server_name = parse_server_name(&server_name_text)
                .map_err(|error| InteropError::new(error.error_name(), error.to_string()))?;
            let client_config = build_client_config(&configuration)
                .map_err(|error| InteropError::new(error.error_name(), error.to_string()))?;
            Some((TlsConnector::from(client_config), server_name))
        }
        None => None,
    };

    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let request_id = request.request_id;
    let hostname = request.hostname;
    let port = request.port;

    tokio_handle.spawn(async move {
        let target_address = format_bind_address(&hostname, port);
        let stream = match TcpStream::connect(&target_address).await {
            Ok(connected_stream) => connected_stream,
            Err(error) => {
                drop(keep_alive_guard);
                emit_error_event(
                    &EVENT_QUEUE,
                    wake_notifier.as_ref(),
                    "connect_result",
                    request_id,
                    "TCPConnectError",
                    &format!("Failed to connect TCP socket to {target_address}: {error}"),
                    request_id,
                );
                return;
            }
        };

        let local_address = stream.local_addr().ok();
        let remote_address = stream.peer_addr().ok();

        let (reader, writer, alpn_protocol) =
            if let Some((connector, server_name)) = prepared_tls {
                let tls_stream = match connector.connect(server_name, stream).await {
                    Ok(established) => TlsStream::Client(established),
                    Err(error) => {
                        drop(keep_alive_guard);
                        emit_error_event(
                            &EVENT_QUEUE,
                            wake_notifier.as_ref(),
                            "connect_result",
                            request_id,
                            "TLSError",
                            &format!("TLS handshake failed with {target_address}: {error}"),
                            request_id,
                        );
                        return;
                    }
                };
                let negotiated_alpn = extract_alpn_protocol(&tls_stream);
                let (read_half, write_half) = split_tls_stream(tls_stream);
                (read_half, write_half, negotiated_alpn)
            } else {
                let (read_half, write_half) = split_plain_stream(stream);
                (read_half, write_half, None)
            };

        let connection_id =
            connections_table().insert(StreamConnection::new(reader, writer, keep_alive_guard));

        EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            json!({
                "type": "connect_result",
                "requestId": request_id,
                "connectionId": connection_id,
                "alpnProtocol": alpn_protocol,
                "localHostname": local_address.map_or_else(String::new, format_socket_hostname),
                "localPort": local_address.as_ref().map_or(0, SocketAddr::port),
                "remoteHostname": remote_address.map_or_else(|| hostname.clone(), format_socket_hostname),
                "remotePort": remote_address.as_ref().map_or(port, SocketAddr::port)
            })
            .to_string(),
            request_id,
        );
    });

    Ok(json!({ "scheduled": true }))
}

fn handle_read_chunk(request: &mut RpcRequest<'_>) -> RpcResult {
    shared_read_chunk(request, transport_context(), json!({ "scheduled": true }))
}

fn handle_shutdown_write(request: &mut RpcRequest<'_>) -> RpcResult {
    shared_shutdown_write(request, transport_context(), json!({ "scheduled": true }))
}

fn handle_close_connection(request: &mut RpcRequest<'_>) -> RpcResult {
    shared_close_connection(request, connections_table(), json!({ "closed": true }))
}

fn handle_close_server(request: &mut RpcRequest<'_>) -> RpcResult {
    let _ = shared_close_server(request, servers_table())?;
    Ok(json!({ "closed": true }))
}

fn handle_net_tcp_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "serve" => handle_serve(request),
        "connect" => handle_connect(request),
        "read_chunk" => handle_read_chunk(request),
        "shutdown_write" => handle_shutdown_write(request),
        "close_connection" => handle_close_connection(request),
        "close_server" => handle_close_server(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_tcp_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_tcp_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_net_tcp_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_net_tcp_rpc)
}

fn handle_net_tcp_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    if request.operation != "write_chunk" {
        return Err(InteropError::new(
            "Error",
            format!(
                "Unknown net_tcp_binary_call operation '{}'",
                request.operation
            ),
        ));
    }
    shared_write_binary(request, transport_context())
}

/// Dispatches `"net_tcp_binary_call"` zero-copy binary RPC operations (`write_chunk`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or closed connection handles.
pub fn dispatch_net_tcp_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(operation, meta_json, input_bytes, handle_net_tcp_binary_rpc)
}

define_host_channel!(
    register_fn = ttunlov_register_net_tcp,
    binding_name = c"net_tcp_call",
    handler = handle_net_tcp_rpc,
    binary_binding_name = c"net_tcp_binary_call",
    binary_handler = handle_net_tcp_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

#[cfg(test)]
mod tests;
