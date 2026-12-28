//! Client-side HTTP/3 `WebTransport` over QUIC (`quinn` + `h3` Extended `CONNECT` with
//! `:protocol = webtransport`).
//!
//! Supports `serverCertificateHashes` (SHA-256 fingerprint verification via a custom `rustls`
//! `ServerCertVerifier`), bidirectional and unidirectional streams, unreliable QUIC datagrams
//! (RFC 9297 quarter-stream-ID framing), and push-based JS wake notifications with zero polling.

pub mod session;

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use bytes::Bytes;
use http::{Method, Request, StatusCode, Uri};
use quinn::crypto::rustls::QuicClientConfig;
use quinn::{ClientConfig as QuinnClientConfig, Connection, Endpoint, RecvStream, SendStream};
use ring::digest::{SHA256, digest as ring_digest};
use rustls::ClientConfig;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, Error as RustlsError, SignatureScheme};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::{Mutex as AsyncMutex, Notify};
use ttunlov_host_runtime::event_loop::acquire_tokio_handle_and_guard;
use ttunlov_host_runtime::handle_table::HandleTable;
use ttunlov_host_runtime::hex::decode_hexadecimal;
use ttunlov_host_runtime::{JsEventQueue, current_js_wake_notifier, lock_unpoisoned};
use ttunlov_interop::{
    BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel,
    dispatch_binary_channel, dispatch_json_channel,
};
use ttunlov_net_tls::{
    TlsClientConfiguration, build_quic_client_config, install_crypto_provider, load_extra_ca_certs,
    parse_server_name, resolve_socket_address,
};

#[cfg(test)]
use session::decode_quic_varint;
#[cfg(test)]
use session::encode_quic_varint;
use session::{
    CloseRequest, WebTransportIoContext, drive_session_io,
    handle_create_bidi_stream as shared_create_bidi_stream,
    handle_create_uni_stream as shared_create_uni_stream,
    handle_send_datagram_binary as shared_send_datagram_binary,
    handle_stream_close_write as shared_stream_close_write,
    handle_stream_read as shared_stream_read, handle_stream_reset as shared_stream_reset,
    handle_stream_write_binary as shared_stream_write_binary,
};

const WAKE_CALLBACK_NAME: &str = "__dispatch_web_webtransport_event";

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static TRANSPORTS: OnceLock<HandleTable<Arc<TransportSession>>> = OnceLock::new();
static SEND_STREAMS: OnceLock<HandleTable<Arc<AsyncMutex<SendStream>>>> = OnceLock::new();
static RECV_STREAMS: OnceLock<HandleTable<Arc<AsyncMutex<RecvStream>>>> = OnceLock::new();

fn transports_table() -> &'static HandleTable<Arc<TransportSession>> {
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

#[derive(Debug)]
struct CertificateHashVerifier {
    allowed_sha256_hashes: Vec<[u8; 32]>,
    supported_schemes: Vec<SignatureScheme>,
}

impl ServerCertVerifier for CertificateHashVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, RustlsError> {
        let digest = ring_digest(&SHA256, end_entity.as_ref());
        if self
            .allowed_sha256_hashes
            .iter()
            .any(|expected| expected.as_slice() == digest.as_ref())
        {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(RustlsError::General(
                "Server certificate SHA-256 hash did not match serverCertificateHashes".to_owned(),
            ))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        let provider = install_crypto_provider();
        rustls::crypto::verify_tls12_signature(
            message,
            cert,
            dss,
            &provider.signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        let provider = install_crypto_provider();
        rustls::crypto::verify_tls13_signature(
            message,
            cert,
            dss,
            &provider.signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.supported_schemes.clone()
    }
}

fn build_webtransport_quic_client_config(
    certificate_hashes: &[CertificateHashEntry],
    extra_ca_certs_pem: Option<Vec<String>>,
) -> Result<Arc<ClientConfig>, String> {
    if !certificate_hashes.is_empty() {
        let mut allowed_sha256_hashes = Vec::new();
        for entry in certificate_hashes {
            let algorithm = entry
                .algorithm
                .as_deref()
                .unwrap_or("sha-256")
                .to_ascii_lowercase();
            if algorithm != "sha-256" {
                return Err(format!(
                    "Unsupported serverCertificateHashes algorithm '{algorithm}' (only sha-256 is supported)"
                ));
            }
            let raw_bytes = decode_hexadecimal(&entry.value_hex)
                .map_err(|error| format!("Invalid serverCertificateHashes hex value: {error}"))?;
            let digest: [u8; 32] = raw_bytes.try_into().map_err(|_| {
                "serverCertificateHashes sha-256 entry must be exactly 32 bytes".to_owned()
            })?;
            allowed_sha256_hashes.push(digest);
        }

        let crypto_provider = install_crypto_provider();
        let supported_schemes = crypto_provider
            .signature_verification_algorithms
            .supported_schemes();
        let verifier = Arc::new(CertificateHashVerifier {
            allowed_sha256_hashes,
            supported_schemes,
        });
        let mut client_config = ClientConfig::builder_with_provider(crypto_provider)
            .with_protocol_versions(&[&rustls::version::TLS13])
            .map_err(|error| format!("Failed to build TLS 1.3 WebTransport config: {error}"))?
            .dangerous()
            .with_custom_certificate_verifier(verifier)
            .with_no_client_auth();
        client_config.alpn_protocols = vec![b"h3".to_vec()];
        return Ok(Arc::new(client_config));
    }

    let tls_configuration = TlsClientConfiguration {
        alpn_protocols: Some(vec!["h3".to_owned()]),
        ca_certs_pem: extra_ca_certs_pem,
        server_name: None,
    };
    build_quic_client_config(&tls_configuration)
        .map_err(|error| format!("Failed to build QUIC TLS config: {error}"))
}

struct TransportSession {
    connection: Mutex<Option<Connection>>,
    session_id: Mutex<Option<u64>>,
    close_signal: Arc<Notify>,
    is_closed: AtomicBool,
}

impl TransportSession {
    fn new() -> Self {
        Self {
            connection: Mutex::new(None),
            session_id: Mutex::new(None),
            close_signal: Arc::new(Notify::new()),
            is_closed: AtomicBool::new(false),
        }
    }

    fn set_connected(&self, connection: Connection, session_id: u64) {
        *lock_unpoisoned(&self.connection) = Some(connection);
        *lock_unpoisoned(&self.session_id) = Some(session_id);
    }

    fn connection_and_session_id(&self) -> Option<(Connection, u64)> {
        let connection = lock_unpoisoned(&self.connection).clone()?;
        let session_id = (*lock_unpoisoned(&self.session_id))?;
        Some((connection, session_id))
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
    session
        .connection_and_session_id()
        .ok_or_else(|| InteropError::new("WebTransportError", "WebTransport session not ready"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CertificateHashEntry {
    algorithm: Option<String>,
    value_hex: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectRequest {
    host: String,
    port: u16,
    path_and_query: String,
    #[serde(default)]
    server_certificate_hashes: Vec<CertificateHashEntry>,
    #[serde(alias = "caCertsPEM")]
    ca_certs_pem: Option<Vec<String>>,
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

#[allow(clippy::too_many_lines)]
fn handle_connect(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: ConnectRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("SyntaxError", format!("Invalid RPC payload: {error}"))
        })?;
    let formatted_host = if parsed.host.contains(':') {
        format!("[{}]", parsed.host)
    } else {
        parsed.host.clone()
    };
    let uri: Uri = format!(
        "https://{formatted_host}:{}{}",
        parsed.port, parsed.path_and_query
    )
    .parse()
    .map_err(|error| {
        InteropError::new("SyntaxError", format!("Invalid WebTransport URI: {error}"))
    })?;
    let host = parsed.host;
    let port = parsed.port;

    let session = Arc::new(TransportSession::new());
    let transport_id = transports_table().insert(Arc::clone(&session));
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();

    tokio_handle.spawn(async move {
        let _keep_alive = keep_alive_guard;
        let setup_result = async {
            let extra_ca_certs = combine_ca_certs(parsed.ca_certs_pem);
            let tls_config = build_webtransport_quic_client_config(
                &parsed.server_certificate_hashes,
                extra_ca_certs,
            )?;
            let quic_crypto = QuicClientConfig::try_from(tls_config)
                .map_err(|error| format!("QUIC client crypto conversion failed: {error}"))?;
            let client_config = QuinnClientConfig::new(Arc::new(quic_crypto));

            let address = resolve_socket_address(&host, port).await?;
            let bind_ip = if address.is_ipv6() {
                IpAddr::V6(Ipv6Addr::UNSPECIFIED)
            } else {
                IpAddr::V4(Ipv4Addr::UNSPECIFIED)
            };
            let mut endpoint = Endpoint::client(SocketAddr::new(bind_ip, 0)).map_err(|error| {
                format!("Failed creating UDP endpoint for WebTransport: {error}")
            })?;
            endpoint.set_default_client_config(client_config);

            let _ = parse_server_name(&host)
                .map_err(|error| format!("Invalid WebTransport host '{host}': {error}"))?;
            let connection = endpoint
                .connect(address, &host)
                .map_err(|error| format!("QUIC connect initiation failed: {error}"))?
                .await
                .map_err(|error| format!("QUIC handshake failed: {error}"))?;

            let (mut driver, mut send_request) = h3::client::builder()
                .enable_datagram(true)
                .enable_extended_connect(true)
                .build::<_, _, Bytes>(h3_quinn::Connection::new(connection.clone()))
                .await
                .map_err(|error| format!("HTTP/3 WebTransport setup failed: {error}"))?;

            let mut connect_request = Request::builder()
                .method(Method::CONNECT)
                .uri(uri)
                .body(())
                .map_err(|error| {
                    format!("Failed building WebTransport CONNECT request: {error}")
                })?;
            connect_request
                .extensions_mut()
                .insert(h3::ext::Protocol::WEB_TRANSPORT);

            let (connect_stream, response) = {
                let handshake_future = async {
                    let mut stream = send_request
                        .send_request(connect_request)
                        .await
                        .map_err(|error| format!("WebTransport CONNECT failed: {error}"))?;
                    let resp = stream.recv_response().await.map_err(|error| {
                        format!("WebTransport CONNECT response failed: {error}")
                    })?;
                    Ok::<_, String>((stream, resp))
                };
                tokio::pin!(handshake_future);
                loop {
                    tokio::select! {
                        result = &mut handshake_future => break result?,
                        _ = driver.wait_idle() => {}
                    }
                }
            };

            if response.status() != StatusCode::OK {
                return Err(format!(
                    "WebTransport CONNECT rejected with status {}",
                    response.status().as_u16()
                ));
            }

            let session_id = connect_stream.id().into_inner();
            let max_datagram_size = connection.max_datagram_size().unwrap_or(1200);
            Ok::<_, String>((
                endpoint,
                connection,
                driver,
                connect_stream,
                send_request,
                session_id,
                max_datagram_size,
            ))
        }
        .await;

        let (
            _endpoint,
            connection,
            _driver,
            _connect_stream,
            _send_request,
            session_id,
            max_datagram_size,
        ) = match setup_result {
            Ok(connected) => connected,
            Err(error) => {
                let _ = transports_table().remove(transport_id);
                session.mark_closed();
                EVENT_QUEUE.push_serialized(
                    wake_notifier.as_ref(),
                    json!({
                        "type": "error",
                        "transportId": transport_id,
                        "message": error,
                    })
                    .to_string(),
                    transport_id,
                );
                return;
            }
        };

        session.set_connected(connection.clone(), session_id);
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
            connection,
            session_id,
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
    });

    Ok(json!({ "transportId": transport_id }))
}

fn handle_close(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: CloseRequest = request.into_deserialize()?;
    if let Some(session) = transports_table().remove(parsed.transport_id) {
        if let Some((connection, _)) = session.connection_and_session_id() {
            let code = parsed.close_code.unwrap_or(0);
            let reason = parsed.reason.unwrap_or_default();
            connection.close(code.into(), reason.as_bytes());
        }
        // Wake background tasks; let the connection teardown task emit the single `"closed"` event
        // (unless the session was never connected and has no teardown loop watching `closed()`).
        session.close_signal.notify_waiters();
    }
    Ok(json!({ "closed": true }))
}

/// Dispatches `"web_webtransport_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_web_webtransport_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_web_webtransport_rpc)
}

fn handle_web_webtransport_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    match request.operation {
        "stream_write" => shared_stream_write_binary(request, io_context()),
        "send_datagram" => shared_send_datagram_binary(request, active_connection_and_session),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown web_webtransport_binary_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"web_webtransport_binary_call"` zero-copy binary RPC operations
/// (`stream_write`, `send_datagram`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or closed streams/sessions.
pub fn dispatch_web_webtransport_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(
        operation,
        meta_json,
        input_bytes,
        handle_web_webtransport_binary_rpc,
    )
}

define_host_channel!(
    register_fn = ttunlov_register_web_webtransport,
    binding_name = c"web_webtransport_call",
    handler = handle_web_webtransport_rpc,
    binary_binding_name = c"web_webtransport_binary_call",
    binary_handler = handle_web_webtransport_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

fn handle_web_webtransport_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "connect" => handle_connect(request),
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
            format!("Unknown web_webtransport_call operation '{other}'"),
        )),
    }
}

#[cfg(test)]
mod tests;
