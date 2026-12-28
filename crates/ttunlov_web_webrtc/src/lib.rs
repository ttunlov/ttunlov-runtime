//! Client-side pure-Rust sans-I/O WebRTC (`RTCPeerConnection` and `RTCDataChannel`) host module.
//!
//! Drives [`str0m::Rtc`] over a per-peer [`tokio::net::UdpSocket`] using explicit timer deadlines
//! (`Output::Timeout`), outbound UDP packet transmission (`Output::Transmit`), and event delivery
//! (`Output::Event`) backed by push-based JS wake notifications with zero polling.
//!
//! Uses `str0m` with the pure-Rust `rust-crypto` feature (`dimpl` + `RustCrypto`), avoiding OpenSSL,
//! `CMake`, and `aws-lc-rs`. Audio and video `MediaStreamTrack` pipelines are intentionally omitted.

pub mod session;

use std::net::SocketAddr;
use std::sync::mpsc as std_mpsc;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{Value, json};
use str0m::change::SdpPendingOffer;
use str0m::channel::{ChannelConfig, Reliability};
use str0m::{Candidate, Input, Rtc};
use tokio::net::UdpSocket;
use tokio::sync::mpsc as tokio_mpsc;
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, acquire_tokio_handle_and_guard};
use ttunlov_host_runtime::handle_table::HandleTable;
use ttunlov_host_runtime::{JsEventQueue, JsWakeNotifier, current_js_wake_notifier};
use ttunlov_interop::{
    BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel,
    dispatch_binary_channel, dispatch_json_channel,
};

#[cfg(test)]
use session::map_ice_connection_state;
use session::{
    SharedPeerSession, UDP_RECEIVE_BUFFER_BYTES, bind_nonblocking_udp_socket,
    build_rtc_with_host_candidate, build_udp_receive_input, parse_sdp_answer_and_accept,
    parse_sdp_offer_and_accept, send_handle_command_and_wait, wrap_tokio_udp_socket,
};
#[cfg(test)]
use str0m::IceConnectionState;

const WAKE_CALLBACK_NAME: &str = "__dispatch_web_webrtc_event";
const DEFAULT_BIND_ADDRESS: &str = "127.0.0.1:0";

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static PEERS: OnceLock<HandleTable<Arc<PeerHandle>>> = OnceLock::new();

fn peers_table() -> &'static HandleTable<Arc<PeerHandle>> {
    PEERS.get_or_init(HandleTable::new)
}

type RpcReply = Result<Value, (String, String)>;

struct PeerHandle {
    command_sender: tokio_mpsc::UnboundedSender<PeerCommand>,
}

enum PeerCommand {
    CreateDataChannel {
        request: CreateDataChannelRequest,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    CreateOffer {
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    CreateAnswer {
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    SetLocalDescription {
        sdp_type: String,
        sdp: String,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    SetRemoteDescription {
        sdp_type: String,
        sdp: String,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    AddIceCandidate {
        candidate: Option<String>,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    ChannelSendText {
        channel_identifier: u64,
        text: String,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    ChannelSendBinary {
        channel_identifier: u64,
        bytes: Vec<u8>,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    ChannelClose {
        channel_identifier: u64,
        reply_sender: std_mpsc::SyncSender<RpcReply>,
    },
    Close,
}

struct PeerState {
    session: SharedPeerSession,
    local_candidate_sdp: String,
    pending_offer: Option<SdpPendingOffer>,
    last_created_offer: Option<String>,
    last_created_answer: Option<String>,
    pending_channels: Vec<(u64, ChannelConfig)>,
    has_remote_description: bool,
}

impl PeerState {
    fn new(
        peer_id: u64,
        rtc: Rtc,
        local_candidate_sdp: String,
        wake_notifier: Option<JsWakeNotifier>,
    ) -> Self {
        Self {
            session: SharedPeerSession::new(None, peer_id, rtc, wake_notifier),
            local_candidate_sdp,
            pending_offer: None,
            last_created_offer: None,
            last_created_answer: None,
            pending_channels: Vec::new(),
            has_remote_description: false,
        }
    }
}

async fn drain_peer_outputs(state: &mut PeerState, socket: &UdpSocket) -> Instant {
    if !state.has_remote_description {
        return Instant::now() + Duration::from_secs(60);
    }
    state
        .session
        .drain_outputs(socket, &EVENT_QUEUE, false)
        .await
}

fn build_channel_config(request: &CreateDataChannelRequest) -> ChannelConfig {
    let reliability = if let Some(maximum_retransmits) = request.max_retransmits {
        Reliability::MaxRetransmits {
            retransmits: maximum_retransmits,
        }
    } else if let Some(maximum_packet_lifetime_milliseconds) = request.max_packet_life_time {
        Reliability::MaxPacketLifetime {
            lifetime: u16::try_from(maximum_packet_lifetime_milliseconds).unwrap_or(u16::MAX),
        }
    } else {
        Reliability::Reliable
    };

    ChannelConfig {
        label: request.label.clone(),
        ordered: request.ordered.unwrap_or(true),
        reliability,
        negotiated: request.id,
        protocol: request.protocol.clone().unwrap_or_default(),
    }
}

fn write_peer_channel(
    state: &mut PeerState,
    channel_identifier: u64,
    is_binary: bool,
    payload_bytes: &[u8],
) -> RpcReply {
    state
        .session
        .write_channel_bytes(&EVENT_QUEUE, channel_identifier, is_binary, payload_bytes)
}

#[allow(clippy::too_many_lines)]
fn execute_peer_command(state: &mut PeerState, command: PeerCommand) -> bool {
    match command {
        PeerCommand::CreateDataChannel {
            request,
            reply_sender,
        } => {
            let channel_config = build_channel_config(&request);
            let is_ordered = channel_config.ordered;
            let protocol = channel_config.protocol.clone();
            let numeric_identifier = state.session.allocate_channel_id();
            state
                .pending_channels
                .push((numeric_identifier, channel_config));
            let _ = reply_sender.send(Ok(json!({
                "channelId": numeric_identifier,
                "label": request.label,
                "ordered": is_ordered,
                "maxRetransmits": request.max_retransmits,
                "maxPacketLifeTime": request.max_packet_life_time,
                "protocol": protocol,
                "negotiated": request.id.is_some(),
            })));
            true
        }
        PeerCommand::CreateOffer { reply_sender } => {
            let pending_channels = std::mem::take(&mut state.pending_channels);
            let mut added_records = Vec::with_capacity(pending_channels.len());
            let mut change = state.session.rtc.sdp_api();
            for (numeric_identifier, channel_config) in pending_channels {
                let is_ordered = channel_config.ordered;
                let protocol = channel_config.protocol.clone();
                let str0m_channel_id = change.add_channel_with_config(channel_config);
                added_records.push((numeric_identifier, str0m_channel_id, is_ordered, protocol));
            }
            let applied = change.apply();
            for (numeric_identifier, str0m_channel_id, is_ordered, protocol) in added_records {
                state.session.insert_channel_record(
                    numeric_identifier,
                    str0m_channel_id,
                    is_ordered,
                    protocol,
                    false,
                );
            }
            let reply = if let Some((offer, pending)) = applied {
                let sdp_text = offer.to_sdp_string();
                state.pending_offer = Some(pending);
                state.last_created_offer = Some(sdp_text.clone());
                Ok(json!({ "type": "offer", "sdp": sdp_text }))
            } else if let Some(existing_sdp) = state.last_created_offer.clone() {
                Ok(json!({ "type": "offer", "sdp": existing_sdp }))
            } else {
                Err((
                    "InvalidStateError".to_owned(),
                    "No pending SDP changes to create an offer".to_owned(),
                ))
            };
            let _ = reply_sender.send(reply);
            true
        }
        PeerCommand::CreateAnswer { reply_sender } => {
            let reply = if let Some(answer_sdp) = state.last_created_answer.clone() {
                Ok(json!({ "type": "answer", "sdp": answer_sdp }))
            } else {
                Err((
                    "InvalidStateError".to_owned(),
                    "No remote offer has been applied to create an answer".to_owned(),
                ))
            };
            let _ = reply_sender.send(reply);
            true
        }
        PeerCommand::SetLocalDescription {
            sdp_type,
            sdp,
            reply_sender,
        } => {
            if sdp_type != "offer" && sdp_type != "answer" && sdp_type != "pranswer" {
                let _ = reply_sender.send(Err((
                    "TypeError".to_owned(),
                    format!("Unsupported local SDP description type '{sdp_type}'"),
                )));
                return true;
            }
            if sdp.trim().is_empty() {
                let _ = reply_sender.send(Err((
                    "OperationError".to_owned(),
                    "Local SDP description must not be empty".to_owned(),
                )));
                return true;
            }
            if !state.local_candidate_sdp.is_empty() {
                state.session.emit_event(
                    &EVENT_QUEUE,
                    json!({
                        "type": "ice_candidate",
                        "peerId": state.session.peer_id,
                        "candidate": state.local_candidate_sdp,
                        "sdpMid": "0",
                        "sdpMLineIndex": 0,
                    }),
                );
            }
            state.session.emit_event(
                &EVENT_QUEUE,
                json!({
                    "type": "ice_candidate",
                    "peerId": state.session.peer_id,
                    "candidate": Value::Null,
                    "sdpMid": Value::Null,
                    "sdpMLineIndex": Value::Null,
                }),
            );
            let _ = reply_sender.send(Ok(json!({ "applied": true })));
            true
        }
        PeerCommand::SetRemoteDescription {
            sdp_type,
            sdp,
            reply_sender,
        } => {
            let reply = match sdp_type.as_str() {
                "offer" => match parse_sdp_offer_and_accept(&mut state.session.rtc, &sdp) {
                    Ok(answer_sdp) => {
                        state.has_remote_description = true;
                        state.last_created_answer = Some(answer_sdp);
                        state
                            .session
                            .set_ice_connection_state(&EVENT_QUEUE, "checking");
                        state
                            .session
                            .set_connection_state(&EVENT_QUEUE, "connecting");
                        Ok(json!({ "applied": true }))
                    }
                    Err((error_name, message)) => Err((error_name.to_owned(), message)),
                },
                "answer" => {
                    let Some(pending) = state.pending_offer.take() else {
                        let _ = reply_sender.send(Err((
                            "InvalidStateError".to_owned(),
                            "Cannot apply remote answer without a pending local offer".to_owned(),
                        )));
                        return true;
                    };
                    match parse_sdp_answer_and_accept(&mut state.session.rtc, pending, &sdp) {
                        Ok(()) => {
                            state.has_remote_description = true;
                            state
                                .session
                                .set_ice_connection_state(&EVENT_QUEUE, "checking");
                            state
                                .session
                                .set_connection_state(&EVENT_QUEUE, "connecting");
                            Ok(json!({ "applied": true }))
                        }
                        Err((restored_pending, error_name, message)) => {
                            state.pending_offer = restored_pending;
                            Err((error_name.to_owned(), message))
                        }
                    }
                }
                other => Err((
                    "TypeError".to_owned(),
                    format!("Unsupported remote SDP description type '{other}'"),
                )),
            };
            let _ = reply_sender.send(reply);
            true
        }
        PeerCommand::AddIceCandidate {
            candidate,
            reply_sender,
        } => {
            let reply = match candidate
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                None => Ok(json!({ "added": true })),
                Some(trimmed) => match Candidate::from_sdp_string(trimmed) {
                    Ok(parsed_candidate) => {
                        state.session.rtc.add_remote_candidate(parsed_candidate);
                        Ok(json!({ "added": true }))
                    }
                    Err(error) => Err(("OperationError".to_owned(), error.to_string())),
                },
            };
            let _ = reply_sender.send(reply);
            true
        }
        PeerCommand::ChannelSendText {
            channel_identifier,
            text,
            reply_sender,
        } => {
            let _ = reply_sender.send(write_peer_channel(
                state,
                channel_identifier,
                false,
                text.as_bytes(),
            ));
            true
        }
        PeerCommand::ChannelSendBinary {
            channel_identifier,
            bytes,
            reply_sender,
        } => {
            let _ = reply_sender.send(write_peer_channel(state, channel_identifier, true, &bytes));
            true
        }
        PeerCommand::ChannelClose {
            channel_identifier,
            reply_sender,
        } => {
            state
                .session
                .close_channel(&EVENT_QUEUE, channel_identifier);
            let _ = reply_sender.send(Ok(json!({ "closed": true })));
            true
        }
        PeerCommand::Close => {
            state.session.mark_closed(&EVENT_QUEUE);
            false
        }
    }
}

async fn drive_peer_session(
    mut state: PeerState,
    local_address: SocketAddr,
    socket: UdpSocket,
    mut command_receiver: tokio_mpsc::UnboundedReceiver<PeerCommand>,
    keep_alive_guard: Option<ActiveHandleGuard>,
) {
    let _keep_alive = keep_alive_guard;
    let mut receive_buffer = vec![0u8; UDP_RECEIVE_BUFFER_BYTES];
    let mut next_timeout = drain_peer_outputs(&mut state, &socket).await;

    loop {
        let sleep_deadline = tokio::time::Instant::from_std(next_timeout);
        tokio::select! {
            received_packet = socket.recv_from(&mut receive_buffer) => {
                match received_packet {
                    Ok((bytes_read, source_address)) => {
                        if let Some(input) = build_udp_receive_input(
                            source_address,
                            local_address,
                            &receive_buffer[..bytes_read],
                        ) {
                            let _ = state.session.rtc.handle_input(input);
                        }
                    }
                    Err(error) => {
                        state
                            .session
                            .emit_channel_error(&EVENT_QUEUE, None, &error.to_string());
                    }
                }
            }
            maybe_command = command_receiver.recv() => {
                let Some(command) = maybe_command else {
                    state.session.mark_closed(&EVENT_QUEUE);
                    break;
                };
                if !execute_peer_command(&mut state, command) {
                    break;
                }
            }
            () = tokio::time::sleep_until(sleep_deadline) => {
                let _ = state.session.rtc.handle_input(Input::Timeout(Instant::now()));
            }
        }
        next_timeout = drain_peer_outputs(&mut state, &socket).await;
    }

    let _ = peers_table().remove(state.session.peer_id);
}

fn send_peer_command_and_wait_result(
    peer_id: u64,
    build_command: impl FnOnce(std_mpsc::SyncSender<RpcReply>) -> PeerCommand,
) -> RpcResult {
    send_handle_command_and_wait(
        peers_table(),
        peer_id,
        "RTCPeerConnection",
        |handle| &handle.command_sender,
        build_command,
    )
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreatePeerRequest {
    bind_address: Option<String>,
    ice_lite: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateDataChannelRequest {
    peer_id: u64,
    label: String,
    ordered: Option<bool>,
    max_retransmits: Option<u16>,
    max_packet_life_time: Option<u32>,
    protocol: Option<String>,
    id: Option<u16>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PeerIdRequest {
    peer_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionDescriptionRequest {
    peer_id: u64,
    #[serde(rename = "type")]
    sdp_type: String,
    sdp: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddIceCandidateRequest {
    peer_id: u64,
    candidate: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChannelSendTextRequest {
    peer_id: u64,
    channel_id: u64,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChannelSendBinaryRequest {
    peer_id: u64,
    channel_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChannelCloseRequest {
    peer_id: u64,
    channel_id: u64,
}

fn handle_create_peer(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: CreatePeerRequest = serde_json::from_value(std::mem::take(&mut request.payload))
        .map_err(|error| {
            InteropError::new("SyntaxError", format!("Invalid RPC payload: {error}"))
        })?;

    let bind_address = parsed
        .bind_address
        .as_deref()
        .unwrap_or(DEFAULT_BIND_ADDRESS);
    let (standard_socket, local_address) =
        bind_nonblocking_udp_socket(bind_address).map_err(InteropError::operation)?;
    let (rtc, local_candidate_sdp) =
        build_rtc_with_host_candidate(local_address, parsed.ice_lite.unwrap_or(false))
            .map_err(InteropError::operation)?;
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let async_socket =
        wrap_tokio_udp_socket(&tokio_handle, standard_socket).map_err(InteropError::operation)?;

    let (command_sender, command_receiver) = tokio_mpsc::unbounded_channel();
    let peer_id = peers_table().insert(Arc::new(PeerHandle { command_sender }));
    let peer_state = PeerState::new(
        peer_id,
        rtc,
        local_candidate_sdp,
        current_js_wake_notifier(),
    );

    tokio_handle.spawn(drive_peer_session(
        peer_state,
        local_address,
        async_socket,
        command_receiver,
        keep_alive_guard,
    ));

    Ok(json!({
        "peerId": peer_id,
        "localAddress": local_address.ip().to_string(),
        "localPort": local_address.port(),
    }))
}

fn handle_create_data_channel(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: CreateDataChannelRequest = request.into_deserialize()?;
    let peer_id = parsed.peer_id;
    send_peer_command_and_wait_result(peer_id, |reply_sender| PeerCommand::CreateDataChannel {
        request: parsed,
        reply_sender,
    })
}

fn handle_create_offer(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: PeerIdRequest = request.into_deserialize()?;
    send_peer_command_and_wait_result(parsed.peer_id, |reply_sender| PeerCommand::CreateOffer {
        reply_sender,
    })
}

fn handle_create_answer(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: PeerIdRequest = request.into_deserialize()?;
    send_peer_command_and_wait_result(parsed.peer_id, |reply_sender| PeerCommand::CreateAnswer {
        reply_sender,
    })
}

fn handle_set_local_description(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: SessionDescriptionRequest = request.into_deserialize()?;
    send_peer_command_and_wait_result(parsed.peer_id, |reply_sender| {
        PeerCommand::SetLocalDescription {
            sdp_type: parsed.sdp_type,
            sdp: parsed.sdp,
            reply_sender,
        }
    })
}

fn handle_set_remote_description(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: SessionDescriptionRequest = request.into_deserialize()?;
    send_peer_command_and_wait_result(parsed.peer_id, |reply_sender| {
        PeerCommand::SetRemoteDescription {
            sdp_type: parsed.sdp_type,
            sdp: parsed.sdp,
            reply_sender,
        }
    })
}

fn handle_add_ice_candidate(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: AddIceCandidateRequest = request.into_deserialize()?;
    send_peer_command_and_wait_result(parsed.peer_id, |reply_sender| {
        PeerCommand::AddIceCandidate {
            candidate: parsed.candidate,
            reply_sender,
        }
    })
}

fn handle_channel_send_text(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: ChannelSendTextRequest = request.into_deserialize()?;
    send_peer_command_and_wait_result(parsed.peer_id, |reply_sender| {
        PeerCommand::ChannelSendText {
            channel_identifier: parsed.channel_id,
            text: parsed.text,
            reply_sender,
        }
    })
}

fn handle_channel_send_binary(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let bytes = request.bytes.to_vec();
    let parsed: ChannelSendBinaryRequest = request.into_deserialize()?;
    let _ = send_peer_command_and_wait_result(parsed.peer_id, |reply_sender| {
        PeerCommand::ChannelSendBinary {
            channel_identifier: parsed.channel_id,
            bytes,
            reply_sender,
        }
    })?;
    Ok(Vec::new())
}

fn handle_channel_close(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: ChannelCloseRequest = request.into_deserialize()?;
    send_peer_command_and_wait_result(parsed.peer_id, |reply_sender| PeerCommand::ChannelClose {
        channel_identifier: parsed.channel_id,
        reply_sender,
    })
}

fn handle_close_peer(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: PeerIdRequest = request.into_deserialize()?;
    if let Some(peer_handle) = peers_table().remove(parsed.peer_id) {
        let _ = peer_handle.command_sender.send(PeerCommand::Close);
    }
    Ok(json!({ "closed": true }))
}

/// Dispatches `"web_webrtc_call"` JSON RPC operations.
#[must_use]
pub fn dispatch_web_webrtc_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_web_webrtc_rpc)
}

fn handle_web_webrtc_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    if request.operation != "channel_send_binary" {
        return Err(InteropError::new(
            "Error",
            format!(
                "Unknown web_webrtc_binary_call operation '{}'",
                request.operation
            ),
        ));
    }
    handle_channel_send_binary(request)
}

/// Dispatches `"web_webrtc_binary_call"` zero-copy binary RPC operations (`channel_send_binary`).
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, json_envelope)` on invalid metadata or closed channels.
pub fn dispatch_web_webrtc_binary_rpc(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, (ttunlov_host_runtime::registry::RpcStatus, String)> {
    dispatch_binary_channel(
        operation,
        meta_json,
        input_bytes,
        handle_web_webrtc_binary_rpc,
    )
}

define_host_channel!(
    register_fn = ttunlov_register_web_webrtc,
    binding_name = c"web_webrtc_call",
    handler = handle_web_webrtc_rpc,
    binary_binding_name = c"web_webrtc_binary_call",
    binary_handler = handle_web_webrtc_binary_rpc,
    event_queue = &EVENT_QUEUE,
);

fn handle_web_webrtc_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "create_peer" => handle_create_peer(request),
        "create_data_channel" => handle_create_data_channel(request),
        "create_offer" => handle_create_offer(request),
        "create_answer" => handle_create_answer(request),
        "set_local_description" => handle_set_local_description(request),
        "set_remote_description" => handle_set_remote_description(request),
        "add_ice_candidate" => handle_add_ice_candidate(request),
        "channel_send_text" => handle_channel_send_text(request),
        "channel_close" => handle_channel_close(request),
        "close_peer" => handle_close_peer(request),
        other => Err(InteropError::new(
            "Error",
            format!("Unknown web_webrtc_call operation '{other}'"),
        )),
    }
}

#[cfg(test)]
mod tests;
