//! Single-port ICE-lite WebRTC server endpoint (`ttunlov:net/webrtc`) built on sans-I/O `str0m`.
//!
//! Each `serve()` call binds a single [`tokio::net::UdpSocket`] (failing fast with
//! `RTCBindError` when the port cannot be bound) and demultiplexes arbitrary concurrent peer
//! sessions across that socket via `rtc.accepts(&input)`.
//!
//! Uses `str0m` with the pure-Rust `rust-crypto` feature (`dimpl` + `RustCrypto`), avoiding OpenSSL,
//! `CMake`, and `aws-lc-rs`. Audio and video `MediaStreamTrack` pipelines are intentionally omitted.

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::mpsc as std_mpsc;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{Value, json};
use str0m::Input;
use tokio::net::UdpSocket;
use tokio::sync::mpsc as tokio_mpsc;
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, acquire_tokio_handle_and_guard};
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, current_js_wake_notifier, define_host_channel, dispatch_binary_channel,
    dispatch_json_channel, format_bind_address,
};
use ttunlov_web_webrtc::session::{
    FALLBACK_TIMEOUT_MILLISECONDS, SharedPeerSession, UDP_RECEIVE_BUFFER_BYTES,
    bind_nonblocking_udp_socket, build_rtc_with_host_candidate, build_udp_receive_input,
    parse_sdp_offer_and_accept, send_handle_command_and_wait, wrap_tokio_udp_socket,
};

const WAKE_CALLBACK_NAME: &str = "__dispatch_net_webrtc_event";
const DEFAULT_HOSTNAME: &str = "127.0.0.1";
const IDLE_TIMEOUT_SECONDS: u64 = 3600;

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static SERVERS: OnceLock<HandleTable<Arc<ServerHandle>>> = OnceLock::new();

fn servers_table() -> &'static HandleTable<Arc<ServerHandle>> {
    SERVERS.get_or_init(HandleTable::new)
}

type RpcReply = Result<Value, (String, String)>;

struct ServerHandle {
    command_sender: tokio_mpsc::UnboundedSender<ServerCommand>,
}

enum ServerCommand {
    AcceptOffer {
        sdp: String,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    ChannelSendText {
        peer_id: u64,
        channel_identifier: u64,
        text: String,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    ChannelSendBinary {
        peer_id: u64,
        channel_identifier: u64,
        bytes: Vec<u8>,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    ChannelClose {
        peer_id: u64,
        channel_identifier: u64,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    ClosePeer {
        peer_id: u64,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    CloseServer,
}

struct ServerPeerSession {
    session: SharedPeerSession,
    next_timeout: Instant,
}

struct ServerState {
    server_id: u64,
    local_address: SocketAddr,
    advertised_candidate_address: SocketAddr,
    peers: HashMap<u64, ServerPeerSession>,
    next_peer_id: u64,
    wake_notifier: Option<JsWakeNotifier>,
}

impl ServerState {
    fn earliest_timeout(&self) -> Instant {
        self.peers
            .values()
            .map(|peer| peer.next_timeout)
            .min()
            .unwrap_or_else(|| Instant::now() + Duration::from_secs(IDLE_TIMEOUT_SECONDS))
    }

    fn write_channel_bytes(
        &mut self,
        peer_id: u64,
        channel_identifier: u64,
        is_binary: bool,
        payload_bytes: &[u8],
    ) -> RpcReply {
        let Some(peer) = self.peers.get_mut(&peer_id) else {
            return Err((
                "InvalidStateError".to_owned(),
                format!("Unknown server peer id {peer_id}"),
            ));
        };
        peer.session
            .write_channel_bytes(&EVENT_QUEUE, channel_identifier, is_binary, payload_bytes)
    }
}

async fn drain_peer_outputs(peer: &mut ServerPeerSession, socket: &UdpSocket) {
    peer.next_timeout = peer.session.drain_outputs(socket, &EVENT_QUEUE, true).await;
}

async fn drain_all_peers(state: &mut ServerState, socket: &UdpSocket) {
    for peer in state.peers.values_mut() {
        drain_peer_outputs(peer, socket).await;
    }
}

fn validate_and_accept_offer(
    state: &mut ServerState,
    sdp: &str,
) -> Result<(u64, String), (String, String)> {
    let trimmed_sdp = sdp.trim();
    let (mut rtc, _candidate_sdp) =
        build_rtc_with_host_candidate(state.advertised_candidate_address, true)
            .map_err(|message| ("RTCSignalingError".to_owned(), message))?;
    let answer_sdp = parse_sdp_offer_and_accept(&mut rtc, trimmed_sdp)
        .map_err(|(_kind, message)| ("RTCSignalingError".to_owned(), message))?;

    let peer_id = state.next_peer_id;
    state.next_peer_id += 1;
    let session = SharedPeerSession::new(
        Some(state.server_id),
        peer_id,
        rtc,
        state.wake_notifier.clone(),
    );
    session.emit_event(
        &EVENT_QUEUE,
        json!({
            "type": "peer",
            "peerId": peer_id,
            "localAddress": state.local_address.ip().to_string(),
            "localPort": state.local_address.port(),
        }),
    );
    state.peers.insert(
        peer_id,
        ServerPeerSession {
            session,
            next_timeout: Instant::now() + Duration::from_millis(FALLBACK_TIMEOUT_MILLISECONDS),
        },
    );
    Ok((peer_id, answer_sdp))
}

async fn execute_server_command(
    state: &mut ServerState,
    socket: &UdpSocket,
    command: ServerCommand,
) -> bool {
    match command {
        ServerCommand::AcceptOffer { sdp, reply_sender } => {
            let reply = match validate_and_accept_offer(state, &sdp) {
                Ok((peer_id, answer_sdp)) => {
                    if let Some(peer) = state.peers.get_mut(&peer_id) {
                        drain_peer_outputs(peer, socket).await;
                    }
                    Ok(json!({
                        "peerId": peer_id,
                        "answer": {
                            "type": "answer",
                            "sdp": answer_sdp,
                        },
                    }))
                }
                Err(error) => Err(error),
            };
            let _ = reply_sender.send(reply);
            true
        }
        ServerCommand::ChannelSendText {
            peer_id,
            channel_identifier,
            text,
            reply_sender,
        } => {
            let reply =
                state.write_channel_bytes(peer_id, channel_identifier, false, text.as_bytes());
            if let Some(peer) = state.peers.get_mut(&peer_id) {
                drain_peer_outputs(peer, socket).await;
            }
            let _ = reply_sender.send(reply);
            true
        }
        ServerCommand::ChannelSendBinary {
            peer_id,
            channel_identifier,
            bytes,
            reply_sender,
        } => {
            let reply = state.write_channel_bytes(peer_id, channel_identifier, true, &bytes);
            if let Some(peer) = state.peers.get_mut(&peer_id) {
                drain_peer_outputs(peer, socket).await;
            }
            let _ = reply_sender.send(reply);
            true
        }
        ServerCommand::ChannelClose {
            peer_id,
            channel_identifier,
            reply_sender,
        } => {
            if let Some(peer) = state.peers.get_mut(&peer_id) {
                peer.session.close_channel(&EVENT_QUEUE, channel_identifier);
            }
            let _ = reply_sender.send(Ok(json!({ "closed": true })));
            true
        }
        ServerCommand::ClosePeer {
            peer_id,
            reply_sender,
        } => {
            if let Some(mut peer) = state.peers.remove(&peer_id) {
                peer.session.mark_closed(&EVENT_QUEUE);
            }
            let _ = reply_sender.send(Ok(json!({ "closed": true })));
            true
        }
        ServerCommand::CloseServer => {
            let peers = std::mem::take(&mut state.peers);
            for mut peer in peers.into_values() {
                peer.session.mark_closed(&EVENT_QUEUE);
            }
            false
        }
    }
}

async fn drive_multiplexed_server(
    mut state: ServerState,
    socket: UdpSocket,
    mut command_receiver: tokio_mpsc::UnboundedReceiver<ServerCommand>,
    keep_alive_guard: Option<ActiveHandleGuard>,
) {
    let _keep_alive = keep_alive_guard;
    let mut receive_buffer = vec![0u8; UDP_RECEIVE_BUFFER_BYTES];

    loop {
        let sleep_deadline = tokio::time::Instant::from_std(state.earliest_timeout());
        tokio::select! {
            received_packet = socket.recv_from(&mut receive_buffer) => {
                if let Ok((bytes_read, source_address)) = received_packet
                    && let Some(input) = build_udp_receive_input(
                        source_address,
                        state.local_address,
                        &receive_buffer[..bytes_read],
                    )
                {
                    let matched_peer_id = state
                        .peers
                        .iter()
                        .find_map(|(&peer_id, peer)| peer.session.rtc.accepts(&input).then_some(peer_id));
                    if let Some(peer_id) = matched_peer_id
                        && let Some(peer) = state.peers.get_mut(&peer_id)
                    {
                        let _ = peer.session.rtc.handle_input(input);
                        drain_peer_outputs(peer, &socket).await;
                    }
                }
            }
            maybe_command = command_receiver.recv() => {
                let Some(command) = maybe_command else {
                    break;
                };
                if !execute_server_command(&mut state, &socket, command).await {
                    break;
                }
            }
            () = tokio::time::sleep_until(sleep_deadline) => {
                let now = Instant::now();
                for peer in state.peers.values_mut() {
                    if peer.next_timeout <= now {
                        let _ = peer.session.rtc.handle_input(Input::Timeout(now));
                    }
                }
                drain_all_peers(&mut state, &socket).await;
            }
        }
    }

    let _ = servers_table().remove(state.server_id);
}

fn send_server_command_and_wait(
    server_id: u64,
    build_command: impl FnOnce(std_mpsc::SyncSender<RpcReply>) -> ServerCommand,
) -> RpcResult {
    send_handle_command_and_wait(
        servers_table(),
        server_id,
        "RTCServer",
        |handle| &handle.command_sender,
        build_command,
    )
}

fn resolve_advertised_candidate_address(
    local_address: SocketAddr,
    public_ip: Option<&str>,
) -> Result<SocketAddr, String> {
    let Some(raw_public_ip) = public_ip.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(local_address);
    };
    let parsed_ip: IpAddr = raw_public_ip
        .parse()
        .map_err(|error| format!("Invalid publicIP '{raw_public_ip}': {error}"))?;
    Ok(SocketAddr::new(parsed_ip, local_address.port()))
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServeRequest {
    hostname: Option<String>,
    port: Option<u16>,
    #[serde(alias = "publicIP")]
    public_ip: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AcceptOfferRequest {
    server_id: u64,
    sdp: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChannelSendTextRequest {
    server_id: u64,
    peer_id: u64,
    channel_id: u64,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_field_names)]
struct ChannelSendBinaryRequest {
    server_id: u64,
    peer_id: u64,
    channel_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_field_names)]
struct ChannelCloseRequest {
    server_id: u64,
    peer_id: u64,
    channel_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClosePeerRequest {
    server_id: u64,
    peer_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloseServerRequest {
    server_id: u64,
}

fn handle_serve(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ServeRequest = request.into_deserialize()?;

    let hostname = request.hostname.as_deref().unwrap_or(DEFAULT_HOSTNAME);
    let bind_target = format_bind_address(hostname, request.port.unwrap_or(0));
    let (standard_socket, local_address) = bind_nonblocking_udp_socket(&bind_target)
        .map_err(|message| InteropError::new("RTCBindError", message))?;
    let advertised_candidate_address =
        resolve_advertised_candidate_address(local_address, request.public_ip.as_deref())
            .map_err(|message| InteropError::new("RTCBindError", message))?;

    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let async_socket = wrap_tokio_udp_socket(&tokio_handle, standard_socket)
        .map_err(|message| InteropError::new("RTCBindError", message))?;

    let (command_sender, command_receiver) = tokio_mpsc::unbounded_channel();
    let server_id = servers_table().insert(Arc::new(ServerHandle { command_sender }));
    let server_state = ServerState {
        server_id,
        local_address,
        advertised_candidate_address,
        peers: HashMap::new(),
        next_peer_id: 1,
        wake_notifier: current_js_wake_notifier(),
    };

    tokio_handle.spawn(drive_multiplexed_server(
        server_state,
        async_socket,
        command_receiver,
        keep_alive_guard,
    ));

    Ok(json!({
        "serverId": server_id,
        "hostname": local_address.ip().to_string(),
        "port": local_address.port(),
        "publicIP": request.public_ip,
    }))
}

fn handle_accept_offer(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: AcceptOfferRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("RTCSignalingError", format!("Invalid RPC payload: {error}"))
        })?;
    send_server_command_and_wait(request.server_id, |reply_sender| {
        ServerCommand::AcceptOffer {
            sdp: request.sdp,
            reply_sender,
        }
    })
}

fn handle_channel_send_text(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ChannelSendTextRequest = request.into_deserialize()?;
    send_server_command_and_wait(request.server_id, |reply_sender| {
        ServerCommand::ChannelSendText {
            peer_id: request.peer_id,
            channel_identifier: request.channel_id,
            text: request.text,
            reply_sender,
        }
    })
}

fn handle_channel_send_binary(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let bytes = request.bytes.to_vec();
    let request: ChannelSendBinaryRequest = request.into_deserialize()?;
    let _ = send_server_command_and_wait(request.server_id, |reply_sender| {
        ServerCommand::ChannelSendBinary {
            peer_id: request.peer_id,
            channel_identifier: request.channel_id,
            bytes,
            reply_sender,
        }
    })?;
    Ok(Vec::new())
}

fn handle_channel_close(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ChannelCloseRequest = request.into_deserialize()?;
    send_server_command_and_wait(request.server_id, |reply_sender| {
        ServerCommand::ChannelClose {
            peer_id: request.peer_id,
            channel_identifier: request.channel_id,
            reply_sender,
        }
    })
}

fn handle_close_peer(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: ClosePeerRequest = request.into_deserialize()?;
    send_server_command_and_wait(request.server_id, |reply_sender| ServerCommand::ClosePeer {
        peer_id: request.peer_id,
        reply_sender,
    })
}

fn handle_close_server(request: &mut RpcRequest<'_>) -> RpcResult {
    let request: CloseServerRequest = request.into_deserialize()?;
    if let Some(server_handle) = servers_table().remove(request.server_id) {
        let _ = server_handle
            .command_sender
            .send(ServerCommand::CloseServer);
    }
    Ok(json!({ "closed": true }))
}

fn handle_net_webrtc_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "serve" => handle_serve(request),
        "accept_offer" => handle_accept_offer(request),
        "channel_send_text" => handle_channel_send_text(request),
        "channel_close" => handle_channel_close(request),
        "close_peer" => handle_close_peer(request),
        "close_server" => handle_close_server(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown net_webrtc_call operation '{other}'"),
        )),
    }
}

/// Dispatches `"net_webrtc_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_net_webrtc_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_net_webrtc_rpc)
}

fn handle_net_webrtc_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    if request.operation != "channel_send_binary" {
        return Err(InteropError::new(
            "Error",
            format!(
                "Unknown net_webrtc_binary_call operation '{}'",
                request.operation
            ),
        ));
    }
    handle_channel_send_binary(request)
}

/// Dispatches `"net_webrtc_binary_call"` zero-copy binary RPC operations (`channel_send_binary`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or closed channels.
pub fn dispatch_net_webrtc_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(
        operation,
        meta_json,
        input_bytes,
        handle_net_webrtc_binary_rpc,
    )
}

define_host_channel!(
    register_fn = ttunlov_register_net_webrtc,
    binding_name = c"net_webrtc_call",
    handler = handle_net_webrtc_rpc,
    binary_binding_name = c"net_webrtc_binary_call",
    binary_handler = handle_net_webrtc_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

#[cfg(test)]
mod tests;
