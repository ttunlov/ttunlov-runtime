//! Coordinated locks backing `ttunlov:async/mutex`, `ttunlov:async/rwlock`, and `navigator.locks` for `ttunlov` runtimes.
//!
//! [`LockCoordinator`] implements the W3C Web Locks queuing model (`"exclusive"` and
//! `"shared"` modes, FIFO starvation avoidance, `ifAvailable`, `steal`, `AbortSignal`
//! cancellation, and `query()`). Every held and pending lock is tagged with an `owner_id`
//! so [`LockCoordinator::release_all_for_owner`] automatically frees resources when a
//! `spawn()` thread or `fork()` child process exits or crashes.

use std::cell::RefCell;
use std::collections::{BTreeMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ttunlov_host_runtime::{JsWakeNotifier, current_js_wake_notifier, lock_unpoisoned};
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, define_host_channel};

/// Lock exclusivity mode matching the Web Locks API.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LockMode {
    /// Only one holder may hold the lock name at a time.
    #[default]
    Exclusive,
    /// Multiple holders may hold the lock name concurrently.
    Shared,
}

/// Metadata snapshot describing a held or pending lock entry.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockInfo {
    /// Lock resource name.
    pub name: String,
    /// Requested or held exclusivity mode.
    pub mode: LockMode,
    /// Identifier of the owning runtime/worker client.
    pub client_id: String,
}

/// Snapshot returned by `navigator.locks.query()`.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub struct LockSnapshot {
    /// Currently granted locks.
    pub held: Vec<LockInfo>,
    /// Queued lock requests waiting to be granted.
    pub pending: Vec<LockInfo>,
}

/// Options accepted by [`LockCoordinator::request`].
#[derive(Clone, Debug)]
pub struct LockRequestOptions {
    /// Requested lock mode.
    pub mode: LockMode,
    /// When `true`, return [`LockRequestOutcome::Unavailable`] instead of queuing if busy.
    pub if_available: bool,
    /// When `true`, forcibly evict existing holders of this lock name and grant immediately.
    pub steal: bool,
    /// Owning thread/process identifier used for automatic dead-holder cleanup.
    pub owner_id: String,
    /// Client identifier surfaced in `LockManager.query()`.
    pub client_id: String,
}

/// Immediate outcome of submitting a lock request.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LockRequestOutcome {
    /// Lock was granted immediately.
    Granted {
        /// Unique identifier used to release this lock.
        lock_id: u64,
        /// Lock name.
        name: String,
        /// Granted mode.
        mode: LockMode,
    },
    /// Lock could not be granted immediately and `ifAvailable` was `true`.
    Unavailable,
    /// Request was queued in FIFO order.
    Pending {
        /// Unique identifier used to poll or cancel this request.
        request_id: u64,
    },
}

/// Status returned when polling a previously queued lock request.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LockPollStatus {
    /// Still waiting in the FIFO queue.
    Pending,
    /// Request has now been granted.
    Granted {
        /// Unique identifier used to release this lock.
        lock_id: u64,
        /// Lock name.
        name: String,
        /// Granted mode.
        mode: LockMode,
    },
    /// Request was cancelled or invalidated (for example, by owner cleanup).
    Aborted,
}

/// Hook used by `fork()` child processes to proxy lock RPCs to the parent process coordinator.
pub type RemoteLockRpcHook = Arc<dyn Fn(&str, &str) -> Result<Value, InteropError> + Send + Sync>;

#[derive(Clone, Debug)]
struct HeldLock {
    lock_id: u64,
    mode: LockMode,
    owner_id: String,
    client_id: String,
}

#[derive(Clone, Debug)]
struct PendingRequest {
    request_id: u64,
    mode: LockMode,
    owner_id: String,
    client_id: String,
}

#[derive(Default)]
struct ResourceQueue {
    held: Vec<HeldLock>,
    wait_queue: VecDeque<PendingRequest>,
}

#[derive(Default)]
struct CoordinatorState {
    resources: BTreeMap<String, ResourceQueue>,
    granted_requests: BTreeMap<u64, (u64, String, LockMode)>,
    lock_names_by_id: BTreeMap<u64, String>,
    waiter_notifiers: BTreeMap<u64, JsWakeNotifier>,
}

/// Thread-safe FIFO Web Locks coordinator with automatic owner cleanup.
pub struct LockCoordinator {
    next_id: AtomicU64,
    state: Mutex<CoordinatorState>,
    remote_rpc_hook: Mutex<Option<RemoteLockRpcHook>>,
}

impl Default for LockCoordinator {
    fn default() -> Self {
        Self::new()
    }
}

impl LockCoordinator {
    /// Creates an empty [`LockCoordinator`].
    #[must_use]
    pub const fn new() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            state: Mutex::new(CoordinatorState {
                resources: BTreeMap::new(),
                granted_requests: BTreeMap::new(),
                lock_names_by_id: BTreeMap::new(),
                waiter_notifiers: BTreeMap::new(),
            }),
            remote_rpc_hook: Mutex::new(None),
        }
    }

    /// Installs or clears the hook used by `fork()` child processes to forward lock RPCs
    /// to the parent process coordinator.
    pub fn set_remote_rpc_hook(&self, hook: Option<RemoteLockRpcHook>) {
        *lock_unpoisoned(&self.remote_rpc_hook) = hook;
    }

    fn remote_hook(&self) -> Option<RemoteLockRpcHook> {
        lock_unpoisoned(&self.remote_rpc_hook).clone()
    }

    fn allocate_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    fn grant_lock(
        &self,
        state: &mut CoordinatorState,
        name: &str,
        mode: LockMode,
        owner_id: String,
        client_id: String,
    ) -> u64 {
        let lock_id = self.allocate_id();
        state
            .resources
            .entry(name.to_owned())
            .or_default()
            .held
            .push(HeldLock {
                lock_id,
                mode,
                owner_id,
                client_id,
            });
        state.lock_names_by_id.insert(lock_id, name.to_owned());
        lock_id
    }

    fn release_and_promote(
        &self,
        state: &mut CoordinatorState,
        lock_id: u64,
        pending_notifiers: &mut Vec<(JsWakeNotifier, u64)>,
    ) {
        let Some(lock_name) = state.lock_names_by_id.remove(&lock_id) else {
            return;
        };
        if let Some(queue) = state.resources.get_mut(&lock_name) {
            queue.held.retain(|entry| entry.lock_id != lock_id);
        }
        self.promote_waiters(state, &lock_name, pending_notifiers);
        cleanup_empty_resource(state, &lock_name);
    }

    /// Attempts to acquire or enqueue a lock on `name` according to `options`.
    #[must_use]
    pub fn request(&self, name: &str, options: LockRequestOptions) -> LockRequestOutcome {
        let mut state = lock_unpoisoned(&self.state);
        if options.steal {
            let evicted_ids: Vec<u64> = state
                .resources
                .entry(name.to_owned())
                .or_default()
                .held
                .drain(..)
                .map(|entry| entry.lock_id)
                .collect();
            for evicted_id in evicted_ids {
                state.lock_names_by_id.remove(&evicted_id);
            }
            let lock_id = self.grant_lock(
                &mut state,
                name,
                options.mode,
                options.owner_id,
                options.client_id,
            );
            return LockRequestOutcome::Granted {
                lock_id,
                name: name.to_owned(),
                mode: options.mode,
            };
        }

        let should_grant = can_grant_immediately(
            state.resources.entry(name.to_owned()).or_default(),
            options.mode,
        );
        if should_grant {
            let lock_id = self.grant_lock(
                &mut state,
                name,
                options.mode,
                options.owner_id,
                options.client_id,
            );
            return LockRequestOutcome::Granted {
                lock_id,
                name: name.to_owned(),
                mode: options.mode,
            };
        }

        if options.if_available {
            return LockRequestOutcome::Unavailable;
        }

        let request_id = self.allocate_id();
        state
            .resources
            .entry(name.to_owned())
            .or_default()
            .wait_queue
            .push_back(PendingRequest {
                request_id,
                mode: options.mode,
                owner_id: options.owner_id,
                client_id: options.client_id,
            });
        if let Some(notifier) = current_js_wake_notifier() {
            state.waiter_notifiers.insert(request_id, notifier);
        }
        LockRequestOutcome::Pending { request_id }
    }

    /// Registers a push wake callback for a pending `request_id` (used by parent IPC coordinators
    /// forwarding grants to `fork()` child processes). Fires immediately if already promoted.
    pub fn register_waiter_notifier(&self, request_id: u64, notifier: JsWakeNotifier) {
        let pending_notifier = {
            let mut state = lock_unpoisoned(&self.state);
            if state.granted_requests.contains_key(&request_id) {
                Some(notifier)
            } else {
                state.waiter_notifiers.insert(request_id, notifier);
                None
            }
        };
        if let Some(notifier) = pending_notifier {
            notifier("__ttunlov_async_locks_wake", request_id);
        }
    }

    /// Checks whether a previously queued `request_id` has been granted, is still pending, or has
    /// been cancelled / evicted by owner cleanup.
    #[must_use]
    pub fn poll_request(&self, request_id: u64) -> LockPollStatus {
        let mut state = lock_unpoisoned(&self.state);
        if let Some((lock_id, name, mode)) = state.granted_requests.remove(&request_id) {
            state.waiter_notifiers.remove(&request_id);
            return LockPollStatus::Granted {
                lock_id,
                name,
                mode,
            };
        }
        let is_still_queued = state.resources.values().any(|queue| {
            queue
                .wait_queue
                .iter()
                .any(|pending| pending.request_id == request_id)
        });
        if is_still_queued {
            LockPollStatus::Pending
        } else {
            state.waiter_notifiers.remove(&request_id);
            LockPollStatus::Aborted
        }
    }

    /// Releases a held lock and promotes eligible FIFO waiters for that lock name.
    pub fn release(&self, lock_id: u64) {
        let mut pending_notifiers = Vec::new();
        {
            let mut state = lock_unpoisoned(&self.state);
            self.release_and_promote(&mut state, lock_id, &mut pending_notifiers);
        }
        flush_notifiers(pending_notifiers);
    }

    /// Cancels a pending lock request (used by `AbortSignal`) and promotes newly eligible waiters.
    pub fn cancel_request(&self, request_id: u64) {
        let mut pending_notifiers = Vec::new();
        {
            let mut state = lock_unpoisoned(&self.state);
            state.waiter_notifiers.remove(&request_id);
            if let Some((lock_id, _, _)) = state.granted_requests.remove(&request_id) {
                // If it was just promoted before cancellation arrived, release it immediately.
                self.release_and_promote(&mut state, lock_id, &mut pending_notifiers);
            } else {
                let mut affected_name: Option<String> = None;
                for (name, queue) in &mut state.resources {
                    if let Some(position) = queue
                        .wait_queue
                        .iter()
                        .position(|pending| pending.request_id == request_id)
                    {
                        queue.wait_queue.remove(position);
                        affected_name = Some(name.clone());
                        break;
                    }
                }
                if let Some(lock_name) = affected_name {
                    self.promote_waiters(&mut state, &lock_name, &mut pending_notifiers);
                    cleanup_empty_resource(&mut state, &lock_name);
                }
            }
        }
        flush_notifiers(pending_notifiers);
    }

    /// Automatically releases every held lock and removes every pending request belonging to
    /// `owner_id`, promoting eligible waiters so queues never deadlock after a crash or exit.
    pub fn release_all_for_owner(&self, owner_id: &str) {
        let mut pending_notifiers = Vec::new();
        {
            let mut state = lock_unpoisoned(&self.state);
            let resource_names: Vec<String> = state.resources.keys().cloned().collect();
            let mut affected_names = Vec::new();
            let mut removed_lock_ids = Vec::new();

            for name in resource_names {
                let Some(queue) = state.resources.get_mut(&name) else {
                    continue;
                };
                let before_held = queue.held.len();
                let before_wait = queue.wait_queue.len();
                queue.held.retain(|entry| {
                    let keep = entry.owner_id != owner_id;
                    if !keep {
                        removed_lock_ids.push(entry.lock_id);
                    }
                    keep
                });
                queue
                    .wait_queue
                    .retain(|pending| pending.owner_id != owner_id);
                if queue.held.len() != before_held || queue.wait_queue.len() != before_wait {
                    affected_names.push(name);
                }
            }

            for lock_id in removed_lock_ids {
                state.lock_names_by_id.remove(&lock_id);
            }
            for name in affected_names {
                self.promote_waiters(&mut state, &name, &mut pending_notifiers);
                cleanup_empty_resource(&mut state, &name);
            }
        }
        flush_notifiers(pending_notifiers);
    }

    /// Returns a point-in-time snapshot of all held and pending locks.
    #[must_use]
    pub fn query(&self) -> LockSnapshot {
        let state = lock_unpoisoned(&self.state);
        let mut held = Vec::new();
        let mut pending = Vec::new();

        for (name, queue) in &state.resources {
            for entry in &queue.held {
                held.push(LockInfo {
                    name: name.clone(),
                    mode: entry.mode,
                    client_id: entry.client_id.clone(),
                });
            }
            for request in &queue.wait_queue {
                pending.push(LockInfo {
                    name: name.clone(),
                    mode: request.mode,
                    client_id: request.client_id.clone(),
                });
            }
        }

        LockSnapshot { held, pending }
    }

    fn promote_waiters(
        &self,
        state: &mut CoordinatorState,
        lock_name: &str,
        pending_notifiers: &mut Vec<(JsWakeNotifier, u64)>,
    ) {
        while let Some(front_mode) = state
            .resources
            .get(lock_name)
            .and_then(|queue| queue.wait_queue.front().map(|pending| pending.mode))
        {
            let can_promote =
                state
                    .resources
                    .get(lock_name)
                    .is_some_and(|queue| match front_mode {
                        LockMode::Exclusive => queue.held.is_empty(),
                        LockMode::Shared => queue
                            .held
                            .iter()
                            .all(|entry| entry.mode == LockMode::Shared),
                    });
            if !can_promote {
                break;
            }
            let Some(next_request) = state
                .resources
                .get_mut(lock_name)
                .and_then(|queue| queue.wait_queue.pop_front())
            else {
                break;
            };
            let lock_id = self.grant_lock(
                state,
                lock_name,
                next_request.mode,
                next_request.owner_id,
                next_request.client_id,
            );
            state.granted_requests.insert(
                next_request.request_id,
                (lock_id, lock_name.to_owned(), next_request.mode),
            );
            if let Some(notifier) = state.waiter_notifiers.remove(&next_request.request_id) {
                pending_notifiers.push((notifier, next_request.request_id));
            }
        }
    }
}

fn flush_notifiers(pending_notifiers: Vec<(JsWakeNotifier, u64)>) {
    for (notifier, request_id) in pending_notifiers {
        notifier("__ttunlov_async_locks_wake", request_id);
    }
}

fn can_grant_immediately(queue: &ResourceQueue, requested_mode: LockMode) -> bool {
    match requested_mode {
        LockMode::Exclusive => queue.held.is_empty() && queue.wait_queue.is_empty(),
        LockMode::Shared => {
            let all_held_are_shared = queue
                .held
                .iter()
                .all(|entry| entry.mode == LockMode::Shared);
            let has_waiting_exclusive = queue
                .wait_queue
                .iter()
                .any(|pending| pending.mode == LockMode::Exclusive);
            all_held_are_shared && !has_waiting_exclusive
        }
    }
}

fn cleanup_empty_resource(state: &mut CoordinatorState, lock_name: &str) {
    let should_remove = state
        .resources
        .get(lock_name)
        .is_some_and(|queue| queue.held.is_empty() && queue.wait_queue.is_empty());
    if should_remove {
        state.resources.remove(lock_name);
    }
}

thread_local! {
    static CURRENT_LOCK_OWNER_ID: RefCell<String> = const { RefCell::new(String::new()) };
}

/// Sets the thread-local lock owner identifier for the current runtime thread.
pub fn set_current_lock_owner_id(owner_id: String) {
    CURRENT_LOCK_OWNER_ID.with(|slot| {
        *slot.borrow_mut() = owner_id;
    });
}

/// Returns the thread-local lock owner identifier (defaulting to `"main"`).
#[must_use]
pub fn current_lock_owner_id() -> String {
    CURRENT_LOCK_OWNER_ID.with(|slot| {
        let current = slot.borrow();
        if current.is_empty() {
            "main".to_owned()
        } else {
            current.clone()
        }
    })
}

/// Returns the process-global [`LockCoordinator`] singleton.
#[must_use]
pub fn global_lock_coordinator() -> &'static LockCoordinator {
    static COORDINATOR: OnceLock<LockCoordinator> = OnceLock::new();
    COORDINATOR.get_or_init(LockCoordinator::new)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LockRequestPayload {
    name: String,
    #[serde(default)]
    mode: LockMode,
    #[serde(default)]
    if_available: bool,
    #[serde(default)]
    steal: bool,
    client_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestIdPayload {
    request_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LockIdPayload {
    lock_id: u64,
}

/// Dispatches an `"async_locks_call"` RPC against `coordinator` using an explicit `owner_id`.
///
/// # Errors
///
/// Returns [`InteropError`] for malformed JSON or unknown operations.
pub fn dispatch_async_locks_rpc_with_owner(
    coordinator: &LockCoordinator,
    owner_id: &str,
    operation: &str,
    payload_json: &str,
) -> Result<Value, InteropError> {
    let raw = if payload_json.is_empty() {
        "{}"
    } else {
        payload_json
    };
    let payload: Value = serde_json::from_str(raw)
        .map_err(|error| InteropError::type_error(format!("Invalid JSON: {error}")))?;
    dispatch_async_locks_value(coordinator, owner_id, operation, payload)
}

fn decode_rpc_payload<T: for<'de> Deserialize<'de>>(payload: Value) -> Result<T, InteropError> {
    serde_json::from_value(payload)
        .map_err(|error| InteropError::type_error(format!("Invalid JSON: {error}")))
}

fn dispatch_async_locks_value(
    coordinator: &LockCoordinator,
    owner_id: &str,
    operation: &str,
    payload: Value,
) -> Result<Value, InteropError> {
    match operation {
        "request" => {
            let parsed: LockRequestPayload = decode_rpc_payload(payload)?;
            Ok(dispatch_lock_request(coordinator, owner_id, parsed))
        }
        "poll" => {
            let parsed: RequestIdPayload = decode_rpc_payload(payload)?;
            Ok(match coordinator.poll_request(parsed.request_id) {
                LockPollStatus::Pending => json!({ "status": "pending" }),
                LockPollStatus::Granted {
                    lock_id,
                    name,
                    mode,
                } => json!({
                    "status": "granted",
                    "lockId": lock_id,
                    "name": name,
                    "mode": mode,
                }),
                LockPollStatus::Aborted => json!({ "status": "aborted" }),
            })
        }
        "release" => {
            let parsed: LockIdPayload = decode_rpc_payload(payload)?;
            coordinator.release(parsed.lock_id);
            Ok(Value::Null)
        }
        "cancel" => {
            let parsed: RequestIdPayload = decode_rpc_payload(payload)?;
            coordinator.cancel_request(parsed.request_id);
            Ok(Value::Null)
        }
        "query" => {
            let snapshot = coordinator.query();
            serde_json::to_value(snapshot)
                .map_err(|error| InteropError::operation(error.to_string()))
        }
        unknown => Err(InteropError::type_error(format!(
            "Unknown async_locks operation '{unknown}'"
        ))),
    }
}

fn dispatch_lock_request(
    coordinator: &LockCoordinator,
    owner_id: &str,
    payload: LockRequestPayload,
) -> Value {
    let client_id = payload.client_id.unwrap_or_else(|| owner_id.to_owned());
    let outcome = coordinator.request(
        &payload.name,
        LockRequestOptions {
            mode: payload.mode,
            if_available: payload.if_available,
            steal: payload.steal,
            owner_id: owner_id.to_owned(),
            client_id,
        },
    );
    match outcome {
        LockRequestOutcome::Granted {
            lock_id,
            name,
            mode,
        } => json!({
            "status": "granted",
            "lockId": lock_id,
            "name": name,
            "mode": mode,
        }),
        LockRequestOutcome::Unavailable => json!({ "status": "unavailable" }),
        LockRequestOutcome::Pending { request_id } => json!({
            "status": "pending",
            "requestId": request_id,
        }),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_async_locks,
    binding_name = c"async_locks_call",
    handler = handle_async_locks_rpc,
);

fn handle_async_locks_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    let coordinator = global_lock_coordinator();
    if let Some(remote_hook) = coordinator.remote_hook() {
        let payload_json = request.payload.to_string();
        return remote_hook(request.operation, &payload_json);
    }
    let owner_id = current_lock_owner_id();
    let payload = std::mem::take(&mut request.payload);
    dispatch_async_locks_value(coordinator, &owner_id, request.operation, payload)
}

#[cfg(test)]
mod tests;
