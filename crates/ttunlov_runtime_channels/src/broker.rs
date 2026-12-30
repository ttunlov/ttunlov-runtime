//! Thread-safe [`ChannelBroker`] managing entangled `MessagePort` queues, `BroadcastChannel`
//! pub/sub fan-out, and a pluggable broadcast relay hook for cross-process forwarding.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::InteropError;

const INITIAL_RESOURCE_IDENTIFIER: u64 = 1;

/// Callback invoked when a queued message becomes available on a local handle.
pub type PortWakeHook = Arc<dyn Fn() + Send + Sync>;

/// Callback invoked when a local broadcast message should be relayed across external processes.
///
/// Arguments are `(channel_name, payload_json)`.
pub type BroadcastRelayHook = Arc<dyn Fn(&str, &str) + Send + Sync>;

struct MessagePortState {
    peer_port_id: Option<u64>,
    inbound_queue: VecDeque<String>,
    is_started: bool,
    is_closed: bool,
    wake_hook: Option<PortWakeHook>,
}

impl MessagePortState {
    fn new(peer_port_id: Option<u64>) -> Self {
        Self {
            peer_port_id,
            inbound_queue: VecDeque::new(),
            is_started: false,
            is_closed: false,
            wake_hook: None,
        }
    }
}

struct BroadcastHandleState {
    channel_name: String,
    inbound_queue: VecDeque<String>,
    wake_hook: Option<PortWakeHook>,
}

/// Thread-safe broker coordinating `MessagePort` pairs and `BroadcastChannel` pub/sub handles
/// inside a single OS process.
///
/// External crates (such as `ttunlov_concurrency_processes`) can attach wake hooks and a
/// [`BroadcastRelayHook`] to extend broadcast messaging across `fork()` child processes without
/// circular dependencies.
pub struct ChannelBroker {
    next_identifier: AtomicU64,
    ports_by_id: Mutex<HashMap<u64, MessagePortState>>,
    broadcast_handles_by_id: Mutex<HashMap<u64, BroadcastHandleState>>,
    broadcast_subscribers_by_name: Mutex<HashMap<String, HashSet<u64>>>,
    broadcast_relay_hook: Mutex<Option<BroadcastRelayHook>>,
}

impl Default for ChannelBroker {
    fn default() -> Self {
        Self::new()
    }
}

impl ChannelBroker {
    /// Creates an empty, isolated [`ChannelBroker`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            next_identifier: AtomicU64::new(INITIAL_RESOURCE_IDENTIFIER),
            ports_by_id: Mutex::new(HashMap::new()),
            broadcast_handles_by_id: Mutex::new(HashMap::new()),
            broadcast_subscribers_by_name: Mutex::new(HashMap::new()),
            broadcast_relay_hook: Mutex::new(None),
        }
    }

    fn allocate_identifier(&self) -> u64 {
        self.next_identifier.fetch_add(1, Ordering::Relaxed)
    }

    /// Allocates a pair of entangled `MessagePort` identifiers `(port_one, port_two)`.
    #[must_use]
    pub fn create_channel(&self) -> (u64, u64) {
        let port_one_id = self.allocate_identifier();
        let port_two_id = self.allocate_identifier();
        let mut ports = lock_unpoisoned(&self.ports_by_id);
        ports.insert(port_one_id, MessagePortState::new(Some(port_two_id)));
        ports.insert(port_two_id, MessagePortState::new(Some(port_one_id)));
        (port_one_id, port_two_id)
    }

    /// Installs a wake hook invoked when a message becomes deliverable on `port_id`.
    pub fn set_port_wake_hook(&self, port_id: u64, wake_hook: PortWakeHook) {
        let mut ports = lock_unpoisoned(&self.ports_by_id);
        let port_state = ports
            .entry(port_id)
            .or_insert_with(|| MessagePortState::new(None));
        port_state.wake_hook = Some(wake_hook);
    }

    /// Posts `payload_json` from `source_port_id` to its entangled peer port.
    ///
    /// Posting on a closed port is a silent no-op per the HTML Channel Messaging specification.
    ///
    /// # Errors
    ///
    /// Returns an [`InteropError`] (`"InvalidStateError"`) if `source_port_id` is unknown.
    pub fn post_port_message(
        &self,
        source_port_id: u64,
        payload_json: String,
    ) -> Result<(), InteropError> {
        let target_port_id = {
            let ports = lock_unpoisoned(&self.ports_by_id);
            let source_state = ports.get(&source_port_id).ok_or_else(|| {
                InteropError::invalid_state(format!(
                    "Unknown MessagePort identifier {source_port_id}"
                ))
            })?;
            if source_state.is_closed {
                return Ok(());
            }
            source_state.peer_port_id
        };

        let Some(peer_port_id) = target_port_id else {
            return Ok(());
        };

        let wake_hook = {
            let mut ports = lock_unpoisoned(&self.ports_by_id);
            let Some(peer_state) = ports.get_mut(&peer_port_id) else {
                return Ok(());
            };
            if peer_state.is_closed {
                return Ok(());
            }
            peer_state.inbound_queue.push_back(payload_json);
            if peer_state.is_started {
                peer_state.wake_hook.clone()
            } else {
                None
            }
        };

        if let Some(hook) = wake_hook {
            hook();
        }
        Ok(())
    }

    /// Marks `port_id` as started so queued and future messages are delivered on poll.
    pub fn start_port(&self, port_id: u64) {
        let wake_hook = {
            let mut ports = lock_unpoisoned(&self.ports_by_id);
            let Some(port_state) = ports.get_mut(&port_id) else {
                return;
            };
            port_state.is_started = true;
            if port_state.inbound_queue.is_empty() {
                None
            } else {
                port_state.wake_hook.clone()
            }
        };

        if let Some(hook) = wake_hook {
            hook();
        }
    }

    /// Drains all queued JSON payloads for `port_id` if the port has been started.
    ///
    /// Returns an empty vector if the port is unknown, closed, or has not been started yet.
    #[must_use]
    pub fn poll_port_messages(&self, port_id: u64) -> Vec<String> {
        let mut ports = lock_unpoisoned(&self.ports_by_id);
        let Some(port_state) = ports.get_mut(&port_id) else {
            return Vec::new();
        };
        if !port_state.is_started || port_state.is_closed {
            return Vec::new();
        }
        port_state.inbound_queue.drain(..).collect()
    }

    /// Closes `port_id` and detaches its wake hook.
    pub fn close_port(&self, port_id: u64) {
        let mut ports = lock_unpoisoned(&self.ports_by_id);
        if let Some(port_state) = ports.get_mut(&port_id) {
            port_state.is_closed = true;
            port_state.inbound_queue.clear();
            port_state.wake_hook = None;
        }
    }

    /// Opens a `BroadcastChannel` subscription for `channel_name` and returns its handle ID.
    #[must_use]
    pub fn broadcast_open(&self, channel_name: &str) -> u64 {
        let handle_id = self.allocate_identifier();
        let mut handles = lock_unpoisoned(&self.broadcast_handles_by_id);
        handles.insert(
            handle_id,
            BroadcastHandleState {
                channel_name: channel_name.to_owned(),
                inbound_queue: VecDeque::new(),
                wake_hook: None,
            },
        );
        drop(handles);

        let mut subscribers = lock_unpoisoned(&self.broadcast_subscribers_by_name);
        subscribers
            .entry(channel_name.to_owned())
            .or_default()
            .insert(handle_id);
        handle_id
    }

    /// Installs a wake hook invoked when a broadcast message arrives on `handle_id`.
    pub fn set_broadcast_wake_hook(&self, handle_id: u64, wake_hook: PortWakeHook) {
        let mut handles = lock_unpoisoned(&self.broadcast_handles_by_id);
        if let Some(handle_state) = handles.get_mut(&handle_id) {
            handle_state.wake_hook = Some(wake_hook);
        }
    }

    /// Installs or clears the global [`BroadcastRelayHook`] invoked whenever a local handle posts
    /// a broadcast message.
    pub fn set_broadcast_relay_hook(&self, relay_hook: Option<BroadcastRelayHook>) {
        let mut current_hook = lock_unpoisoned(&self.broadcast_relay_hook);
        *current_hook = relay_hook;
    }

    /// Posts `payload_json` from `handle_id` to every other open local subscriber on the same
    /// channel name, then invokes the registered [`BroadcastRelayHook`] if present.
    ///
    /// # Errors
    ///
    /// Returns an [`InteropError`] (`"InvalidStateError"`) if `handle_id` is closed or unknown.
    pub fn broadcast_post(&self, handle_id: u64, payload_json: &str) -> Result<(), InteropError> {
        let channel_name = {
            let handles = lock_unpoisoned(&self.broadcast_handles_by_id);
            let handle_state = handles.get(&handle_id).ok_or_else(|| {
                InteropError::invalid_state(format!(
                    "BroadcastChannel handle {handle_id} is closed"
                ))
            })?;
            handle_state.channel_name.clone()
        };

        self.fan_out_local_broadcast(&channel_name, Some(handle_id), payload_json);

        let relay_hook = lock_unpoisoned(&self.broadcast_relay_hook).clone();
        if let Some(hook) = relay_hook {
            hook(&channel_name, payload_json);
        }
        Ok(())
    }

    /// Delivers a broadcast message originating from a remote OS process to all local subscribers
    /// of `channel_name` without re-invoking the [`BroadcastRelayHook`].
    pub fn deliver_remote_broadcast(&self, channel_name: &str, payload_json: &str) {
        self.fan_out_local_broadcast(channel_name, None, payload_json);
    }

    /// Drains all queued broadcast JSON payloads for `handle_id`.
    #[must_use]
    pub fn broadcast_poll(&self, handle_id: u64) -> Vec<String> {
        let mut handles = lock_unpoisoned(&self.broadcast_handles_by_id);
        let Some(handle_state) = handles.get_mut(&handle_id) else {
            return Vec::new();
        };
        handle_state.inbound_queue.drain(..).collect()
    }

    /// Closes a `BroadcastChannel` handle and removes it from its channel subscriber set.
    pub fn broadcast_close(&self, handle_id: u64) {
        let removed_handle = lock_unpoisoned(&self.broadcast_handles_by_id).remove(&handle_id);
        let Some(handle_state) = removed_handle else {
            return;
        };

        let mut subscribers = lock_unpoisoned(&self.broadcast_subscribers_by_name);
        if let Some(channel_subscribers) = subscribers.get_mut(&handle_state.channel_name) {
            channel_subscribers.remove(&handle_id);
            if channel_subscribers.is_empty() {
                subscribers.remove(&handle_state.channel_name);
            }
        }
    }

    fn fan_out_local_broadcast(
        &self,
        channel_name: &str,
        excluded_handle_id: Option<u64>,
        payload_json: &str,
    ) {
        let recipient_ids: Vec<u64> = {
            let subscribers = lock_unpoisoned(&self.broadcast_subscribers_by_name);
            let Some(channel_subscribers) = subscribers.get(channel_name) else {
                return;
            };
            channel_subscribers
                .iter()
                .copied()
                .filter(|candidate_id| Some(*candidate_id) != excluded_handle_id)
                .collect()
        };

        let wake_hooks: Vec<PortWakeHook> = {
            let mut handles = lock_unpoisoned(&self.broadcast_handles_by_id);
            let mut hooks_to_invoke = Vec::new();
            for recipient_id in recipient_ids {
                if let Some(handle_state) = handles.get_mut(&recipient_id) {
                    handle_state
                        .inbound_queue
                        .push_back(payload_json.to_owned());
                    if let Some(wake_hook) = handle_state.wake_hook.clone() {
                        hooks_to_invoke.push(wake_hook);
                    }
                }
            }
            hooks_to_invoke
        };

        for wake_hook in wake_hooks {
            wake_hook();
        }
    }
}

/// Returns the process-global [`ChannelBroker`] shared by the runtime and IPC bridge.
#[must_use]
pub fn global_channel_broker() -> &'static ChannelBroker {
    static GLOBAL_BROKER: OnceLock<ChannelBroker> = OnceLock::new();
    GLOBAL_BROKER.get_or_init(ChannelBroker::new)
}
