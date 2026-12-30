//! Static multi-entry AOT worker threads (`spawnModule`) for `ttunlov:concurrency/threads`.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use ttunlov_async_locks::{global_lock_coordinator, set_current_lock_owner_id};
use ttunlov_host_runtime::event_loop::{
    ActiveHandleGuard, HostRuntimeContext, current_runtime_context,
};
use ttunlov_host_runtime::{
    JsWakeNotifier, current_js_wake_notifier, is_forked_process, is_worker_context,
    lock_unpoisoned, set_worker_parent_sender, spawn_worker_runtime, worker_parent_sender,
};
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, define_host_channel};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerSpawnPayload {
    entry_id: u32,
    #[serde(default)]
    args: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerPostPayload {
    worker_id: u64,
    envelope: String,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerIdPayload {
    worker_id: u64,
}

#[derive(Deserialize)]
struct ChildPostPayload {
    envelope: String,
}

#[derive(Deserialize)]
struct KeepAlivePayload {
    #[serde(default)]
    active: bool,
}

struct ThreadWorkerState {
    messages_from_child: Mutex<VecDeque<String>>,
    is_exited: AtomicBool,
    is_termination_requested: AtomicBool,
    exit_code: AtomicI32,
    messages_to_child: Mutex<VecDeque<String>>,
    parent_notifier: Option<JsWakeNotifier>,
    child_notifier: Mutex<Option<JsWakeNotifier>>,
    child_runtime_context: Mutex<Option<Arc<HostRuntimeContext>>>,
    keep_alive_guard: Mutex<Option<ActiveHandleGuard>>,
    thread_join_handle: Mutex<Option<thread::JoinHandle<()>>>,
}

impl ThreadWorkerState {
    fn new() -> Self {
        Self {
            messages_from_child: Mutex::new(VecDeque::new()),
            is_exited: AtomicBool::new(false),
            is_termination_requested: AtomicBool::new(false),
            exit_code: AtomicI32::new(0),
            messages_to_child: Mutex::new(VecDeque::new()),
            parent_notifier: current_js_wake_notifier(),
            child_notifier: Mutex::new(None),
            child_runtime_context: Mutex::new(None),
            keep_alive_guard: Mutex::new(
                current_runtime_context().map(|context| context.acquire_keep_alive_guard()),
            ),
            thread_join_handle: Mutex::new(None),
        }
    }

    fn record_exit(&self, worker_id: u64, exit_code: i32) {
        self.exit_code.store(exit_code, Ordering::SeqCst);
        self.is_exited.store(true, Ordering::SeqCst);
        if let Some(notifier) = &self.parent_notifier {
            notifier("__ttunlov_concurrency_threads_worker_wake", worker_id);
        }
    }
}

struct LockOwnerGuard {
    owner_id: String,
}

impl Drop for LockOwnerGuard {
    fn drop(&mut self) {
        global_lock_coordinator().release_all_for_owner(&self.owner_id);
    }
}

struct ThreadWorkerRegistry {
    next_worker_id: AtomicU64,
    workers_by_id: Mutex<HashMap<u64, Arc<ThreadWorkerState>>>,
}

thread_local! {
    static THREAD_WORKER_INBOX: std::cell::RefCell<Option<Arc<ThreadWorkerState>>> =
        const { std::cell::RefCell::new(None) };
    static THREAD_CHILD_KEEP_ALIVE: std::cell::RefCell<Option<ActiveHandleGuard>> =
        const { std::cell::RefCell::new(None) };
}

fn thread_worker_registry() -> &'static ThreadWorkerRegistry {
    static REGISTRY: OnceLock<ThreadWorkerRegistry> = OnceLock::new();
    REGISTRY.get_or_init(|| ThreadWorkerRegistry {
        next_worker_id: AtomicU64::new(1),
        workers_by_id: Mutex::new(HashMap::new()),
    })
}

fn bind_thread_worker_runtime_context() {
    THREAD_WORKER_INBOX.with(|slot| {
        if let Some(state) = slot.borrow().as_ref() {
            if let Some(notifier) = current_js_wake_notifier() {
                *lock_unpoisoned(&state.child_notifier) = Some(notifier);
            }
            if let Some(context) = current_runtime_context() {
                *lock_unpoisoned(&state.child_runtime_context) = Some(Arc::clone(&context));
                if state.is_termination_requested.load(Ordering::SeqCst) {
                    context.request_exit(0);
                }
            }
        }
    });
}

fn deserialize_worker_payload<T: DeserializeOwned>(
    request: &mut RpcRequest<'_>,
) -> Result<T, InteropError> {
    serde_json::from_value(std::mem::take(&mut request.payload)).map_err(|error| {
        InteropError::new("WorkerSpawnError", format!("Invalid RPC payload: {error}"))
    })
}

fn find_worker(worker_id: u64) -> Option<Arc<ThreadWorkerState>> {
    lock_unpoisoned(&thread_worker_registry().workers_by_id)
        .get(&worker_id)
        .cloned()
}

fn dispatch_concurrency_threads_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "is_worker" => Ok(Value::Bool(is_worker_context() && !is_forked_process())),
        "worker_spawn" => handle_worker_spawn(deserialize_worker_payload(request)?),
        "worker_post_to_child" => {
            handle_worker_post_to_child(deserialize_worker_payload(request)?);
            Ok(Value::Null)
        }
        "worker_poll" => Ok(handle_worker_poll(deserialize_worker_payload(request)?)),
        "worker_terminate" => {
            handle_worker_terminate(deserialize_worker_payload(request)?);
            Ok(Value::Null)
        }
        "child_post_to_parent" => handle_child_post_to_parent(request),
        "child_poll_messages" => Ok(handle_child_poll_messages()),
        "child_set_keep_alive" => {
            bind_thread_worker_runtime_context();
            let payload: KeepAlivePayload = deserialize_worker_payload(request)?;
            THREAD_CHILD_KEEP_ALIVE.with(|slot| {
                let mut guard_slot = slot.borrow_mut();
                if payload.active {
                    if guard_slot.is_none() {
                        *guard_slot = current_runtime_context()
                            .map(|context| context.acquire_keep_alive_guard());
                    }
                } else {
                    *guard_slot = None;
                }
            });
            Ok(Value::Null)
        }
        unknown => Err(InteropError::new(
            "WorkerSpawnError",
            format!("Unknown thread concurrency operation '{unknown}'"),
        )),
    }
}

fn handle_worker_spawn(payload: WorkerSpawnPayload) -> RpcResult {
    let entry_id = payload.entry_id;
    let worker_args = payload.args;

    let worker_id = thread_worker_registry()
        .next_worker_id
        .fetch_add(1, Ordering::Relaxed);
    let state = Arc::new(ThreadWorkerState::new());

    let thread_state = Arc::clone(&state);
    let join_handle = thread::Builder::new()
        .name(format!("ttunlov-worker-{worker_id}"))
        .spawn(move || {
            // Prefix owner IDs by backend so thread worker 1 and process worker 1
            // never collide inside the shared lock coordinator.
            let owner_id = format!("thread-worker-{worker_id}");
            set_current_lock_owner_id(owner_id.clone());
            let _lock_cleanup_guard = LockOwnerGuard { owner_id };
            THREAD_WORKER_INBOX.with(|slot| {
                *slot.borrow_mut() = Some(Arc::clone(&thread_state));
            });
            let sender_state = Arc::clone(&thread_state);
            set_worker_parent_sender(Some(Arc::new(move |envelope_json: &str| {
                lock_unpoisoned(&sender_state.messages_from_child)
                    .push_back(envelope_json.to_owned());
                if let Some(notifier) = &sender_state.parent_notifier {
                    notifier("__ttunlov_concurrency_threads_worker_wake", worker_id);
                }
            })));
            let exit_code = match spawn_worker_runtime(entry_id, worker_args) {
                Ok(code) => code,
                Err(error) => {
                    eprintln!("ttunlov worker error: {error}");
                    1
                }
            };
            thread_state.record_exit(worker_id, exit_code);
            let _ = lock_unpoisoned(&thread_state.keep_alive_guard).take();
        })
        .map_err(|error| {
            InteropError::new(
                "WorkerSpawnError",
                format!("Failed to spawn thread: {error}"),
            )
        })?;

    *lock_unpoisoned(&state.thread_join_handle) = Some(join_handle);
    lock_unpoisoned(&thread_worker_registry().workers_by_id).insert(worker_id, state);
    Ok(json!({ "workerId": worker_id }))
}

fn handle_worker_post_to_child(payload: WorkerPostPayload) {
    let Some(worker) = find_worker(payload.worker_id) else {
        return;
    };
    lock_unpoisoned(&worker.messages_to_child).push_back(payload.envelope);
    if let Some(notifier) = lock_unpoisoned(&worker.child_notifier).clone() {
        notifier("__ttunlov_concurrency_threads_child_wake", 0);
    }
}

fn handle_worker_poll(payload: WorkerIdPayload) -> Value {
    let Some(worker) = find_worker(payload.worker_id) else {
        return json!({ "messages": [], "exited": true, "exitCode": 0 });
    };
    let messages: Vec<String> = lock_unpoisoned(&worker.messages_from_child)
        .drain(..)
        .collect();
    let exited = worker.is_exited.load(Ordering::SeqCst);
    if exited {
        lock_unpoisoned(&thread_worker_registry().workers_by_id).remove(&payload.worker_id);
    }
    json!({
        "messages": messages,
        "exited": exited,
        "exitCode": worker.exit_code.load(Ordering::SeqCst),
    })
}

fn handle_worker_terminate(payload: WorkerIdPayload) {
    let Some(worker) = find_worker(payload.worker_id) else {
        return;
    };
    worker
        .is_termination_requested
        .store(true, Ordering::SeqCst);
    if let Some(child_context) = lock_unpoisoned(&worker.child_runtime_context).clone() {
        child_context.request_exit(0);
    }
    if let Some(join_handle) = lock_unpoisoned(&worker.thread_join_handle).take() {
        let _ = join_handle.join();
    }
}

fn handle_child_post_to_parent(request: &mut RpcRequest<'_>) -> RpcResult {
    if !is_worker_context() || is_forked_process() {
        return Err(InteropError::new(
            "NotInWorkerError",
            "postMessage() can only be called inside a worker thread",
        ));
    }
    let payload: ChildPostPayload = deserialize_worker_payload(request)?;
    if let Some(sender) = worker_parent_sender() {
        sender(&payload.envelope);
    }
    Ok(Value::Null)
}

fn handle_child_poll_messages() -> Value {
    bind_thread_worker_runtime_context();
    let messages = THREAD_WORKER_INBOX.with(|slot| {
        slot.borrow().as_ref().map_or_default(|state| {
            lock_unpoisoned(&state.messages_to_child)
                .drain(..)
                .collect::<Vec<String>>()
        })
    });
    json!({ "messages": messages })
}

define_host_channel! {
    register_fn = ttunlov_register_concurrency_threads,
    binding_name = c"concurrency_threads_call",
    handler = dispatch_concurrency_threads_rpc,
    on_register = bind_thread_worker_runtime_context,
}

#[cfg(test)]
mod tests;
