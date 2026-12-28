//! Shared sans-I/O `str0m` peer session, event JSON translation, UDP socket, and SDP helpers.
//!
//! Used by both `ttunlov_web_webrtc` (client `RTCPeerConnection`) and `ttunlov_net_webrtc`
//! (single-port ICE-lite server) while letting each crate own its own [`JsEventQueue`] wake
//! callback and RPC error semantics.

use std::collections::HashMap;
use std::net::{SocketAddr, UdpSocket as StdUdpSocket};
use std::sync::Arc;
use std::sync::mpsc as std_mpsc;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use str0m::change::{SdpAnswer, SdpOffer, SdpPendingOffer};
use str0m::channel::ChannelId;
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, IceConnectionState, Input, Output, Rtc};
use tokio::net::UdpSocket;
use tokio::sync::mpsc as tokio_mpsc;
use ttunlov_interop::{
    HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcResult, encode_hexadecimal,
};

/// Maximum UDP datagram buffer size in bytes for WebRTC socket reads.
pub const UDP_RECEIVE_BUFFER_BYTES: usize = 65_535;
/// Retry delay when `str0m::Rtc::poll_output` returns an error.
pub const FALLBACK_TIMEOUT_MILLISECONDS: u64 = 100;

/// Maps a [`str0m::IceConnectionState`] to its WebRTC DOM string label.
#[must_use]
pub const fn map_ice_connection_state(state: IceConnectionState) -> &'static str {
    match state {
        IceConnectionState::New => "new",
        IceConnectionState::Checking => "checking",
        IceConnectionState::Completed => "completed",
        IceConnectionState::Connected => "connected",
        IceConnectionState::Disconnected => "disconnected",
    }
}

/// Maps a [`str0m::IceConnectionState`] to the corresponding peer `connectionState`, if any.
#[must_use]
pub const fn connection_state_for_ice_state(state: IceConnectionState) -> Option<&'static str> {
    match state {
        IceConnectionState::New => None,
        IceConnectionState::Checking => Some("connecting"),
        IceConnectionState::Completed | IceConnectionState::Connected => Some("connected"),
        IceConnectionState::Disconnected => Some("disconnected"),
    }
}

/// Binds a non-blocking standard UDP socket and returns it with its resolved local address.
///
/// # Errors
///
/// Returns an error message if binding, setting non-blocking mode, or reading `local_addr` fails.
pub fn bind_nonblocking_udp_socket(
    bind_address: &str,
) -> Result<(StdUdpSocket, SocketAddr), String> {
    let standard_socket = StdUdpSocket::bind(bind_address)
        .map_err(|error| format!("Failed to bind UDP socket '{bind_address}': {error}"))?;
    standard_socket
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    let local_address = standard_socket
        .local_addr()
        .map_err(|error| error.to_string())?;
    Ok((standard_socket, local_address))
}

/// Converts a non-blocking [`StdUdpSocket`] into a [`tokio::net::UdpSocket`] inside `handle`.
///
/// # Errors
///
/// Returns an error message if Tokio rejects the socket registration.
pub fn wrap_tokio_udp_socket(
    handle: &tokio::runtime::Handle,
    standard_socket: StdUdpSocket,
) -> Result<UdpSocket, String> {
    let _runtime_guard = handle.enter();
    UdpSocket::from_std(standard_socket).map_err(|error| error.to_string())
}

/// Builds a [`str0m::Rtc`] instance configured with a single UDP host candidate.
///
/// # Errors
///
/// Returns an error message if `str0m` rejects the candidate address.
pub fn build_rtc_with_host_candidate(
    candidate_address: SocketAddr,
    is_ice_lite: bool,
) -> Result<(Rtc, String), String> {
    let mut rtc_builder = Rtc::builder();
    if is_ice_lite {
        rtc_builder = rtc_builder.set_ice_lite(true);
    }
    let mut rtc = rtc_builder.build();
    let _ = rtc.handle_input(Input::Timeout(Instant::now()));
    let candidate = Candidate::host(candidate_address, "udp").map_err(|error| error.to_string())?;
    let candidate_sdp = candidate.to_sdp_string();
    let _ = rtc.add_local_candidate(candidate);
    Ok((rtc, candidate_sdp))
}

/// Parses an SDP offer string and accepts it into `rtc`, returning the generated answer SDP.
///
/// # Errors
///
/// Returns `("SyntaxError", message)` on invalid SDP or `("OperationError", message)` if `str0m`
/// rejects the offer.
pub fn parse_sdp_offer_and_accept(
    rtc: &mut Rtc,
    sdp: &str,
) -> Result<String, (&'static str, String)> {
    let offer =
        SdpOffer::from_sdp_string(sdp).map_err(|error| ("SyntaxError", error.to_string()))?;
    let answer = rtc
        .sdp_api()
        .accept_offer(offer)
        .map_err(|error| ("OperationError", error.to_string()))?;
    Ok(answer.to_sdp_string())
}

/// Parses an SDP answer string and applies it to `pending` inside `rtc`.
///
/// On syntax failure the `pending` offer is returned inside the error tuple so the caller can
/// restore it.
///
/// # Errors
///
/// Returns `(restored_pending, error_name, message)`.
pub fn parse_sdp_answer_and_accept(
    rtc: &mut Rtc,
    pending: SdpPendingOffer,
    sdp: &str,
) -> Result<(), (Option<SdpPendingOffer>, &'static str, String)> {
    let answer = match SdpAnswer::from_sdp_string(sdp) {
        Ok(parsed) => parsed,
        Err(error) => return Err((Some(pending), "SyntaxError", error.to_string())),
    };
    rtc.sdp_api()
        .accept_answer(pending, answer)
        .map_err(|error| (None, "OperationError", error.to_string()))
}

/// Wraps a received UDP datagram as a [`str0m::Input::Receive`].
#[must_use]
pub fn build_udp_receive_input(
    source_address: SocketAddr,
    local_address: SocketAddr,
    payload: &[u8],
) -> Option<Input<'_>> {
    Receive::new(Protocol::Udp, source_address, local_address, payload)
        .ok()
        .map(|receive| Input::Receive(Instant::now(), receive))
}

/// Sends a command to an actor handle stored in `table` and blocks for its [`RpcResult`] reply.
///
/// # Errors
///
/// Returns [`InteropError`] when the handle is unknown, closed, terminated before replying, or
/// when the actor replies with an error tuple.
pub fn send_handle_command_and_wait<Handle, Command>(
    table: &HandleTable<Arc<Handle>>,
    handle_id: u64,
    entity_name: &str,
    command_sender: impl FnOnce(&Handle) -> &tokio_mpsc::UnboundedSender<Command>,
    build_command: impl FnOnce(std_mpsc::SyncSender<Result<Value, (String, String)>>) -> Command,
) -> RpcResult {
    let Some(handle) = table.get_cloned(handle_id) else {
        return Err(InteropError::invalid_state(format!(
            "Unknown {entity_name} id {handle_id}"
        )));
    };
    let (reply_sender, reply_receiver) = std_mpsc::sync_channel(1);
    if command_sender(&handle)
        .send(build_command(reply_sender))
        .is_err()
    {
        return Err(InteropError::invalid_state(format!(
            "{entity_name} is already closed"
        )));
    }
    match reply_receiver.recv() {
        Ok(Ok(response_value)) => Ok(response_value),
        Ok(Err((error_name, message))) => Err(InteropError::new(error_name, message)),
        Err(_) => Err(InteropError::invalid_state(format!(
            "{entity_name} task terminated before replying"
        ))),
    }
}

/// Serializes an event JSON object, attaching `"serverId"` when `server_id` is `Some`.
#[must_use]
pub fn serialize_event_json(mut payload: Value, server_id: Option<u64>) -> String {
    if let Some(id) = server_id
        && let Some(object) = payload.as_object_mut()
    {
        object.insert("serverId".to_owned(), json!(id));
    }
    payload.to_string()
}

/// Tracks metadata and lifecycle state for a single `str0m` data channel.
pub struct ChannelRecord {
    pub numeric_identifier: u64,
    pub is_ordered: bool,
    pub protocol: String,
    pub is_open: bool,
    pub is_closed: bool,
}

/// Shared `str0m` session state, channel registry, and event translation logic.
pub struct SharedPeerSession {
    pub server_id: Option<u64>,
    pub peer_id: u64,
    pub rtc: Rtc,
    pub ice_connection_state: &'static str,
    pub connection_state: &'static str,
    next_channel_identifier: u64,
    pub channels_by_str0m_id: HashMap<ChannelId, ChannelRecord>,
    str0m_id_by_numeric_id: HashMap<u64, ChannelId>,
    pub wake_notifier: Option<JsWakeNotifier>,
    pub is_closed: bool,
}

impl SharedPeerSession {
    /// Creates a new shared session state for a client peer (`server_id: None`) or server peer.
    #[must_use]
    pub fn new(
        server_id: Option<u64>,
        peer_id: u64,
        rtc: Rtc,
        wake_notifier: Option<JsWakeNotifier>,
    ) -> Self {
        Self {
            server_id,
            peer_id,
            rtc,
            ice_connection_state: "new",
            connection_state: "new",
            next_channel_identifier: 1,
            channels_by_str0m_id: HashMap::new(),
            str0m_id_by_numeric_id: HashMap::new(),
            wake_notifier,
            is_closed: false,
        }
    }

    /// Returns the event-queue routing key (`server_id` for servers, `peer_id` for clients).
    #[must_use]
    pub fn queue_key(&self) -> u64 {
        self.server_id.unwrap_or(self.peer_id)
    }

    /// Enqueues a JSON event onto `event_queue`, adding `"serverId"` when applicable.
    pub fn emit_event(&self, event_queue: &JsEventQueue, payload: Value) {
        event_queue.push_serialized(
            self.wake_notifier.as_ref(),
            serialize_event_json(payload, self.server_id),
            self.queue_key(),
        );
    }

    /// Emits a `"channel_error"` event for this session.
    pub fn emit_channel_error(
        &self,
        event_queue: &JsEventQueue,
        channel_identifier: Option<u64>,
        message: &str,
    ) {
        let channel_id_value = channel_identifier.map_or(Value::Null, |id| json!(id));
        self.emit_event(
            event_queue,
            json!({
                "type": "channel_error",
                "peerId": self.peer_id,
                "channelId": channel_id_value,
                "message": message,
            }),
        );
    }

    /// Allocates the next monotonically increasing numeric data-channel identifier.
    pub fn allocate_channel_id(&mut self) -> u64 {
        let numeric_identifier = self.next_channel_identifier;
        self.next_channel_identifier += 1;
        numeric_identifier
    }

    /// Registers an existing numeric identifier mapped to a `str0m` [`ChannelId`].
    pub fn insert_channel_record(
        &mut self,
        numeric_identifier: u64,
        str0m_channel_id: ChannelId,
        is_ordered: bool,
        protocol: String,
        is_open: bool,
    ) {
        self.str0m_id_by_numeric_id
            .insert(numeric_identifier, str0m_channel_id);
        self.channels_by_str0m_id.insert(
            str0m_channel_id,
            ChannelRecord {
                numeric_identifier,
                is_ordered,
                protocol,
                is_open,
                is_closed: false,
            },
        );
    }

    /// Updates `ice_connection_state` and emits an `"ice_connection_state"` event if changed.
    pub fn set_ice_connection_state(
        &mut self,
        event_queue: &JsEventQueue,
        next_state: &'static str,
    ) {
        if self.ice_connection_state == next_state {
            return;
        }
        self.ice_connection_state = next_state;
        self.emit_event(
            event_queue,
            json!({
                "type": "ice_connection_state",
                "peerId": self.peer_id,
                "state": next_state,
            }),
        );
    }

    /// Updates `connection_state` and emits a `"connection_state"` event if changed.
    pub fn set_connection_state(&mut self, event_queue: &JsEventQueue, next_state: &'static str) {
        if self.connection_state == next_state {
            return;
        }
        self.connection_state = next_state;
        self.emit_event(
            event_queue,
            json!({
                "type": "connection_state",
                "peerId": self.peer_id,
                "state": next_state,
            }),
        );
    }

    fn handle_channel_open(
        &mut self,
        event_queue: &JsEventQueue,
        str0m_channel_id: ChannelId,
        label: &str,
        always_emit_data_channel: bool,
    ) {
        let (numeric_identifier, is_remote_channel, is_ordered, protocol) =
            if let Some(existing) = self.channels_by_str0m_id.get_mut(&str0m_channel_id) {
                existing.is_open = true;
                (
                    existing.numeric_identifier,
                    false,
                    existing.is_ordered,
                    existing.protocol.clone(),
                )
            } else {
                let numeric_identifier = self.allocate_channel_id();
                self.insert_channel_record(
                    numeric_identifier,
                    str0m_channel_id,
                    true,
                    String::new(),
                    true,
                );
                (numeric_identifier, true, true, String::new())
            };
        if always_emit_data_channel || is_remote_channel {
            self.emit_event(
                event_queue,
                json!({
                    "type": "data_channel",
                    "peerId": self.peer_id,
                    "channelId": numeric_identifier,
                    "label": label,
                    "ordered": is_ordered,
                    "protocol": protocol,
                }),
            );
        }
        self.emit_event(
            event_queue,
            json!({
                "type": "channel_open",
                "peerId": self.peer_id,
                "channelId": numeric_identifier,
                "label": label,
            }),
        );
    }

    fn close_channel_record(&mut self, event_queue: &JsEventQueue, str0m_channel_id: ChannelId) {
        if let Some(record) = self.channels_by_str0m_id.get_mut(&str0m_channel_id)
            && !record.is_closed
        {
            record.is_open = false;
            record.is_closed = true;
            let numeric_identifier = record.numeric_identifier;
            self.emit_event(
                event_queue,
                json!({
                    "type": "channel_close",
                    "peerId": self.peer_id,
                    "channelId": numeric_identifier,
                }),
            );
        }
    }

    /// Translates a [`str0m::Event`] into JS events.
    pub fn handle_str0m_event(
        &mut self,
        event: Event,
        event_queue: &JsEventQueue,
        always_emit_data_channel: bool,
    ) {
        match event {
            Event::Connected => {
                self.set_connection_state(event_queue, "connected");
            }
            Event::IceConnectionStateChange(state) => {
                self.set_ice_connection_state(event_queue, map_ice_connection_state(state));
                if let Some(next_connection_state) = connection_state_for_ice_state(state) {
                    self.set_connection_state(event_queue, next_connection_state);
                }
            }
            Event::ChannelOpen(str0m_channel_id, label) => {
                self.handle_channel_open(
                    event_queue,
                    str0m_channel_id,
                    &label,
                    always_emit_data_channel,
                );
            }
            Event::ChannelData(channel_data) => {
                let Some(record) = self.channels_by_str0m_id.get(&channel_data.id) else {
                    return;
                };
                if record.is_closed {
                    return;
                }
                let numeric_identifier = record.numeric_identifier;
                let payload = if channel_data.binary {
                    json!({
                        "type": "channel_message",
                        "peerId": self.peer_id,
                        "channelId": numeric_identifier,
                        "messageType": "binary",
                        "hex": encode_hexadecimal(&channel_data.data),
                    })
                } else {
                    json!({
                        "type": "channel_message",
                        "peerId": self.peer_id,
                        "channelId": numeric_identifier,
                        "messageType": "text",
                        "text": String::from_utf8_lossy(&channel_data.data).into_owned(),
                    })
                };
                self.emit_event(event_queue, payload);
            }
            Event::ChannelClose(str0m_channel_id) => {
                self.close_channel_record(event_queue, str0m_channel_id);
            }
            _ => {}
        }
    }

    /// Writes a text or binary message to an open data channel on this session.
    ///
    /// # Errors
    ///
    /// Returns `("InvalidStateError", message)` if the channel is unknown or closed, or
    /// `("OperationError", message)` if `str0m` rejects the write.
    pub fn write_channel_bytes(
        &mut self,
        event_queue: &JsEventQueue,
        channel_identifier: u64,
        is_binary: bool,
        payload_bytes: &[u8],
    ) -> Result<Value, (String, String)> {
        let Some(&str0m_channel_id) = self.str0m_id_by_numeric_id.get(&channel_identifier) else {
            return Err((
                "InvalidStateError".to_owned(),
                format!("Unknown RTCDataChannel id {channel_identifier}"),
            ));
        };
        let Some(record) = self.channels_by_str0m_id.get(&str0m_channel_id) else {
            return Err((
                "InvalidStateError".to_owned(),
                format!("Unknown RTCDataChannel id {channel_identifier}"),
            ));
        };
        if record.is_closed || !record.is_open {
            return Err((
                "InvalidStateError".to_owned(),
                "RTCDataChannel is not open".to_owned(),
            ));
        }
        let Some(mut channel) = self.rtc.channel(str0m_channel_id) else {
            return Err((
                "InvalidStateError".to_owned(),
                "RTCDataChannel is no longer active".to_owned(),
            ));
        };
        match channel.write(is_binary, payload_bytes) {
            Ok(written_bytes) if written_bytes > 0 || payload_bytes.is_empty() => {
                Ok(json!({ "sent": true, "bytes": payload_bytes.len() }))
            }
            Ok(_) => Err((
                "OperationError".to_owned(),
                "RTCDataChannel send buffer rejected the message".to_owned(),
            )),
            Err(error) => {
                let message = error.to_string();
                self.emit_channel_error(event_queue, Some(channel_identifier), &message);
                Err(("OperationError".to_owned(), message))
            }
        }
    }

    /// Marks a single data channel closed and emits `"channel_close"` if it was still open.
    pub fn close_channel(&mut self, event_queue: &JsEventQueue, channel_identifier: u64) {
        if let Some(&str0m_channel_id) = self.str0m_id_by_numeric_id.get(&channel_identifier) {
            self.close_channel_record(event_queue, str0m_channel_id);
        }
    }

    /// Disconnects the `str0m` session, closes all open channels, and emits closed states.
    pub fn mark_closed(&mut self, event_queue: &JsEventQueue) {
        if self.is_closed {
            return;
        }
        self.is_closed = true;
        self.rtc.disconnect();
        let closed_channel_ids: Vec<u64> = self
            .channels_by_str0m_id
            .values_mut()
            .filter_map(|record| {
                if record.is_closed {
                    return None;
                }
                record.is_open = false;
                record.is_closed = true;
                Some(record.numeric_identifier)
            })
            .collect();
        for channel_identifier in closed_channel_ids {
            self.emit_event(
                event_queue,
                json!({
                    "type": "channel_close",
                    "peerId": self.peer_id,
                    "channelId": channel_identifier,
                }),
            );
        }
        self.set_ice_connection_state(event_queue, "closed");
        self.set_connection_state(event_queue, "closed");
    }

    /// Drives `str0m::Rtc::poll_output` until the next timeout deadline.
    pub async fn drain_outputs(
        &mut self,
        socket: &UdpSocket,
        event_queue: &JsEventQueue,
        always_emit_data_channel: bool,
    ) -> Instant {
        loop {
            let _ = self.rtc.handle_input(Input::Timeout(Instant::now()));
            match self.rtc.poll_output() {
                Ok(Output::Timeout(deadline)) => return deadline,
                Ok(Output::Transmit(transmit)) => {
                    let _ = socket
                        .send_to(&transmit.contents, transmit.destination)
                        .await;
                }
                Ok(Output::Event(event)) => {
                    self.handle_str0m_event(event, event_queue, always_emit_data_channel);
                }
                Err(error) => {
                    self.emit_channel_error(event_queue, None, &error.to_string());
                    return Instant::now() + Duration::from_millis(FALLBACK_TIMEOUT_MILLISECONDS);
                }
            }
        }
    }
}
