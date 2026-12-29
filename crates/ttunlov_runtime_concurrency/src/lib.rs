//! Static multi-entry AOT worker threads (`spawn`) and desktop child processes
//! (`fork`) for `ttunlov:runtime/concurrency`.

#[cfg(target_os = "linux")]
pub mod linux_ipc;

use std::collections::{HashMap, VecDeque};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;

use serde::Deserialize;
use serde_json::{Value, json};
use ttunlov_async_locks::{
    dispatch_web_locks_rpc_with_owner, global_lock_coordinator, set_current_lock_owner_id,
};
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, current_runtime_context};
use ttunlov_host_runtime::{
    FORK_ARGS_ENVIRONMENT_VARIABLE, FORK_ENTRY_ID_ENVIRONMENT_VARIABLE,
    FORK_IPC_FD_ENVIRONMENT_VARIABLE, JsWakeNotifier, current_js_wake_notifier, encode_fork_args,
    fork_ipc_fd, is_forked_process, is_worker_context, lock_unpoisoned, set_worker_parent_sender,
    spawn_worker_runtime,
};
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, define_host_channel};
use ttunlov_io_keyvalues::{
    StorageEventRecord, deliver_remote_storage_event, set_storage_event_relay_hook,
};
use ttunlov_runtime_channels::global_channel_broker;

#[cfg(target_os = "linux")]
use linux_ipc::{
    IpcFrameKind, LinuxUnixIpcTransport, clear_cloexec, close_raw_fd, create_unix_socketpair,
};

#[cfg(target_os = "linux")]
#[derive(Deserialize)]
struct BroadcastFramePayload {
    name: String,
    envelope: String,
}

#[cfg(target_os = "linux")]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LockResponseHeader {
    wake_request_id: Option<u64>,
    request_id: Option<u64>,
}

#[cfg(target_os = "linux")]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LockRequestFramePayload {
    request_id: u64,
    operation: String,
    payload: String,
}

#[cfg(target_os = "linux")]
fn default_operation_error() -> String {
    "OperationError".to_owned()
}

#[cfg(target_os = "linux")]
fn default_remote_lock_error() -> String {
    "Remote lock error".to_owned()
}

#[cfg(target_os = "linux")]
#[derive(Deserialize)]
struct RemoteLockErrorPayload {
    #[serde(default = "default_operation_error")]
    name: String,
    #[serde(default = "default_remote_lock_error")]
    message: String,
}

#[cfg(target_os = "linux")]
#[derive(Deserialize)]
struct RemoteLockResponsePayload {
    ok: Option<Value>,
    err: Option<RemoteLockErrorPayload>,
}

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

struct ManagedWorkerState {
    messages_from_child: Mutex<VecDeque<String>>,
    is_exited: AtomicBool,
    exit_code: AtomicI32,
    messages_to_child: Mutex<VecDeque<String>>,
    parent_notifier: Option<JsWakeNotifier>,
    child_notifier: Mutex<Option<JsWakeNotifier>>,
    keep_alive_guard: Mutex<Option<ActiveHandleGuard>>,
    #[cfg(target_os = "linux")]
    ipc_transport: Option<Arc<LinuxUnixIpcTransport>>,
    child_process: Mutex<Option<Child>>,
    thread_join_handle: Mutex<Option<thread::JoinHandle<()>>>,
}

impl ManagedWorkerState {
    fn new(
        #[cfg(target_os = "linux")] ipc_transport: Option<Arc<LinuxUnixIpcTransport>>,
        child_process: Option<Child>,
    ) -> Self {
        Self {
            messages_from_child: Mutex::new(VecDeque::new()),
            is_exited: AtomicBool::new(false),
            exit_code: AtomicI32::new(0),
            messages_to_child: Mutex::new(VecDeque::new()),
            parent_notifier: current_js_wake_notifier(),
            child_notifier: Mutex::new(None),
            keep_alive_guard: Mutex::new(
                current_runtime_context().map(|context| context.acquire_keep_alive_guard()),
            ),
            #[cfg(target_os = "linux")]
            ipc_transport,
            child_process: Mutex::new(child_process),
            thread_join_handle: Mutex::new(None),
        }
    }
}

struct ConcurrencyRegistry {
    next_worker_id: AtomicU64,
    workers_by_id: Mutex<HashMap<u64, Arc<ManagedWorkerState>>>,
    forked_child_inbox: Mutex<VecDeque<String>>,
    #[cfg(target_os = "linux")]
    forked_child_notifier: Mutex<Option<JsWakeNotifier>>,
    #[cfg(target_os = "linux")]
    forked_child_transport: Mutex<Option<Arc<LinuxUnixIpcTransport>>>,
    #[cfg(target_os = "linux")]
    pending_lock_responses: Arc<(Mutex<HashMap<u64, String>>, Condvar)>,
    #[cfg(target_os = "linux")]
    next_lock_request_id: AtomicU64,
    is_router_installed: AtomicBool,
}

struct LockOwnerGuard {
    owner_id: String,
}

impl Drop for LockOwnerGuard {
    fn drop(&mut self) {
        global_lock_coordinator().release_all_for_owner(&self.owner_id);
    }
}

thread_local! {
    static THREAD_WORKER_INBOX: std::cell::RefCell<Option<Arc<ManagedWorkerState>>> =
        const { std::cell::RefCell::new(None) };
    static THREAD_CHILD_KEEP_ALIVE: std::cell::RefCell<Option<ActiveHandleGuard>> =
        const { std::cell::RefCell::new(None) };
}

fn concurrency_registry() -> &'static ConcurrencyRegistry {
    static REGISTRY: OnceLock<ConcurrencyRegistry> = OnceLock::new();
    REGISTRY.get_or_init(|| ConcurrencyRegistry {
        next_worker_id: AtomicU64::new(1),
        workers_by_id: Mutex::new(HashMap::new()),
        forked_child_inbox: Mutex::new(VecDeque::new()),
        #[cfg(target_os = "linux")]
        forked_child_notifier: Mutex::new(None),
        #[cfg(target_os = "linux")]
        forked_child_transport: Mutex::new(None),
        #[cfg(target_os = "linux")]
        pending_lock_responses: Arc::new((Mutex::new(HashMap::new()), Condvar::new())),
        #[cfg(target_os = "linux")]
        next_lock_request_id: AtomicU64::new(1),
        is_router_installed: AtomicBool::new(false),
    })
}

fn ensure_broadcast_router_installed() {
    let registry = concurrency_registry();
    if registry.is_router_installed.swap(true, Ordering::SeqCst) {
        return;
    }

    #[cfg(target_os = "linux")]
    if is_forked_process()
        && let Some(raw_fd) = fork_ipc_fd()
    {
        install_forked_child_router(registry, raw_fd);
        return;
    }

    #[cfg(target_os = "linux")]
    install_parent_router();
}

#[cfg(target_os = "linux")]
fn install_forked_child_router(registry: &'static ConcurrencyRegistry, raw_fd: i32) {
    let transport = Arc::new(LinuxUnixIpcTransport::from_raw_fd(raw_fd));
    *lock_unpoisoned(&registry.forked_child_transport) = Some(Arc::clone(&transport));
    *lock_unpoisoned(&registry.forked_child_notifier) = current_js_wake_notifier();

    let relay_transport = Arc::clone(&transport);
    global_channel_broker().set_broadcast_relay_hook(Some(Arc::new(
        move |channel_name: &str, payload_json: &str| {
            let frame_json = json!({
                "name": channel_name,
                "envelope": payload_json,
            })
            .to_string();
            let _ = relay_transport.send_frame(IpcFrameKind::Broadcast, frame_json.as_bytes(), &[]);
        },
    )));

    install_forked_child_lock_hook(&transport, Arc::clone(&registry.pending_lock_responses));

    let storage_relay_transport = Arc::clone(&transport);
    set_storage_event_relay_hook(Some(Arc::new(move |event| {
        let frame_json = event.to_json_string();
        let _ = storage_relay_transport.send_frame(
            IpcFrameKind::StorageEvent,
            frame_json.as_bytes(),
            &[],
        );
    })));

    spawn_forked_child_reader_thread(transport, Arc::clone(&registry.pending_lock_responses));
}

#[cfg(target_os = "linux")]
fn install_forked_child_lock_hook(
    transport: &Arc<LinuxUnixIpcTransport>,
    pending_lock_map: Arc<(Mutex<HashMap<u64, String>>, Condvar)>,
) {
    let lock_transport = Arc::clone(transport);
    global_lock_coordinator().set_remote_rpc_hook(Some(Arc::new(
        move |operation, payload_json| {
            let request_id = concurrency_registry()
                .next_lock_request_id
                .fetch_add(1, Ordering::Relaxed);
            let frame_json = json!({
                "requestId": request_id,
                "operation": operation,
                "payload": payload_json,
            })
            .to_string();
            lock_transport
                .send_frame(IpcFrameKind::LockRequest, frame_json.as_bytes(), &[])
                .map_err(|error| InteropError::new("AbortError", error.to_string()))?;

            let (mutex, condvar) = &*pending_lock_map;
            let mut guard = lock_unpoisoned(mutex);
            let raw_response = loop {
                if let Some(response) = guard.remove(&request_id) {
                    break response;
                }
                guard = condvar
                    .wait(guard)
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
            };
            let parsed: RemoteLockResponsePayload = serde_json::from_str(&raw_response)
                .map_err(|error| InteropError::type_error(error.to_string()))?;
            if let Some(error_payload) = parsed.err {
                return Err(InteropError::new(error_payload.name, error_payload.message));
            }
            Ok(parsed.ok.unwrap_or(Value::Null))
        },
    )));
}

#[cfg(target_os = "linux")]
fn spawn_forked_child_reader_thread(
    reader_transport: Arc<LinuxUnixIpcTransport>,
    reader_pending_locks: Arc<(Mutex<HashMap<u64, String>>, Condvar)>,
) {
    thread::spawn(move || {
        while let Ok(frame) = reader_transport.recv_frame() {
            match frame.kind {
                IpcFrameKind::WorkerMessage => {
                    if let Ok(text) = String::from_utf8(frame.payload) {
                        lock_unpoisoned(&concurrency_registry().forked_child_inbox).push_back(text);
                        if let Some(notifier) =
                            lock_unpoisoned(&concurrency_registry().forked_child_notifier).clone()
                        {
                            notifier("__ttunlov_concurrency_child_wake", 0);
                        }
                    }
                }
                IpcFrameKind::Broadcast => {
                    if let Ok(text) = String::from_utf8(frame.payload)
                        && let Ok(parsed) = serde_json::from_str::<BroadcastFramePayload>(&text)
                    {
                        global_channel_broker()
                            .deliver_remote_broadcast(&parsed.name, &parsed.envelope);
                    }
                }
                IpcFrameKind::LockResponse => {
                    if let Ok(text) = String::from_utf8(frame.payload)
                        && let Ok(parsed) = serde_json::from_str::<LockResponseHeader>(&text)
                    {
                        if let Some(wake_request_id) = parsed.wake_request_id {
                            if let Some(notifier) =
                                lock_unpoisoned(&concurrency_registry().forked_child_notifier)
                                    .clone()
                            {
                                notifier("__ttunlov_web_locks_wake", wake_request_id);
                            }
                            continue;
                        }
                        if let Some(request_id) = parsed.request_id {
                            let (mutex, condvar) = &*reader_pending_locks;
                            lock_unpoisoned(mutex).insert(request_id, text);
                            condvar.notify_all();
                        }
                    }
                }
                IpcFrameKind::StorageEvent => {
                    if let Ok(text) = String::from_utf8(frame.payload)
                        && let Some(event) = StorageEventRecord::from_json_str(&text)
                    {
                        deliver_remote_storage_event(&event);
                    }
                }
                IpcFrameKind::LockRequest => {}
                IpcFrameKind::Terminate => {
                    std::process::exit(0);
                }
            }
        }
    });
}

#[cfg(target_os = "linux")]
fn install_parent_router() {
    global_channel_broker().set_broadcast_relay_hook(Some(Arc::new(
        |channel_name: &str, payload_json: &str| {
            let frame_json = json!({
                "name": channel_name,
                "envelope": payload_json,
            })
            .to_string();
            relay_frame_to_workers(None, IpcFrameKind::Broadcast, &frame_json);
        },
    )));

    set_storage_event_relay_hook(Some(Arc::new(|event| {
        let frame_json = event.to_json_string();
        relay_frame_to_workers(None, IpcFrameKind::StorageEvent, &frame_json);
    })));
}

#[cfg(target_os = "linux")]
fn relay_frame_to_workers(exclude_worker_id: Option<u64>, kind: IpcFrameKind, text: &str) {
    let workers: Vec<Arc<ManagedWorkerState>> =
        lock_unpoisoned(&concurrency_registry().workers_by_id)
            .iter()
            .filter(|&(id, _)| Some(*id) != exclude_worker_id)
            .map(|(_, entry)| Arc::clone(entry))
            .collect();
    for worker in workers {
        if let Some(transport) = &worker.ipc_transport {
            let _ = transport.send_frame(kind, text.as_bytes(), &[]);
        }
    }
}

fn deserialize_worker_payload<T: serde::de::DeserializeOwned>(
    request: &mut RpcRequest<'_>,
) -> Result<T, InteropError> {
    serde_json::from_value(std::mem::take(&mut request.payload)).map_err(|error| {
        InteropError::new("WorkerSpawnError", format!("Invalid RPC payload: {error}"))
    })
}

fn dispatch_concurrency_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    ensure_broadcast_router_installed();
    match request.operation {
        "worker_spawn" => handle_worker_spawn(deserialize_worker_payload(request)?),
        "worker_fork" => handle_worker_fork(&deserialize_worker_payload(request)?),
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
            format!("Unknown concurrency operation '{unknown}'"),
        )),
    }
}

fn handle_worker_spawn(payload: WorkerSpawnPayload) -> RpcResult {
    let entry_id = payload.entry_id;
    let worker_args = payload.args;

    let worker_id = concurrency_registry()
        .next_worker_id
        .fetch_add(1, Ordering::Relaxed);
    let state = Arc::new(ManagedWorkerState::new(
        #[cfg(target_os = "linux")]
        None,
        None,
    ));

    let thread_state = Arc::clone(&state);
    let join_handle = thread::Builder::new()
        .name(format!("ttunlov-worker-{worker_id}"))
        .spawn(move || {
            let owner_id = format!("worker-{worker_id}");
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
                    notifier("__ttunlov_concurrency_worker_wake", worker_id);
                }
            })));
            let exit_code = match spawn_worker_runtime(entry_id, worker_args) {
                Ok(code) => code,
                Err(error) => {
                    eprintln!("ttunlov worker error: {error}");
                    1
                }
            };
            thread_state.exit_code.store(exit_code, Ordering::SeqCst);
            thread_state.is_exited.store(true, Ordering::SeqCst);
            if let Some(notifier) = &thread_state.parent_notifier {
                notifier("__ttunlov_concurrency_worker_wake", worker_id);
            }
            let _ = lock_unpoisoned(&thread_state.keep_alive_guard).take();
        })
        .map_err(|error| {
            InteropError::new(
                "WorkerSpawnError",
                format!("Failed to spawn thread: {error}"),
            )
        })?;

    *lock_unpoisoned(&state.thread_join_handle) = Some(join_handle);
    lock_unpoisoned(&concurrency_registry().workers_by_id).insert(worker_id, state);
    Ok(json!({ "workerId": worker_id }))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn handle_worker_fork(_payload: &WorkerSpawnPayload) -> RpcResult {
    Err(InteropError::unsupported_platform(
        "fork() is not supported on mobile platforms",
    ))
}

#[cfg(target_os = "linux")]
fn handle_worker_fork(payload: &WorkerSpawnPayload) -> RpcResult {
    let entry_id = payload.entry_id;
    let encoded_args = encode_fork_args(&payload.args);

    let current_exe = std::env::current_exe().map_err(|error| {
        InteropError::new(
            "WorkerSpawnError",
            format!("Failed to locate current executable: {error}"),
        )
    })?;
    let (parent_fd, child_fd) = create_unix_socketpair().map_err(|error| {
        InteropError::new(
            "WorkerSpawnError",
            format!("Failed to create AF_UNIX socketpair: {error}"),
        )
    })?;
    if let Err(error) = clear_cloexec(child_fd) {
        close_raw_fd(parent_fd);
        close_raw_fd(child_fd);
        return Err(InteropError::new(
            "WorkerSpawnError",
            format!("Failed to prepare IPC fd: {error}"),
        ));
    }

    let child = Command::new(current_exe)
        .env(FORK_ENTRY_ID_ENVIRONMENT_VARIABLE, entry_id.to_string())
        .env(FORK_IPC_FD_ENVIRONMENT_VARIABLE, child_fd.to_string())
        .env(FORK_ARGS_ENVIRONMENT_VARIABLE, encoded_args)
        .spawn()
        .map_err(|error| {
            close_raw_fd(parent_fd);
            close_raw_fd(child_fd);
            InteropError::new(
                "WorkerSpawnError",
                format!("Failed to fork child process: {error}"),
            )
        })?;
    close_raw_fd(child_fd);

    let transport = Arc::new(LinuxUnixIpcTransport::from_raw_fd(parent_fd));
    let worker_id = concurrency_registry()
        .next_worker_id
        .fetch_add(1, Ordering::Relaxed);
    let state = Arc::new(ManagedWorkerState::new(
        Some(Arc::clone(&transport)),
        Some(child),
    ));

    spawn_fork_reader_thread(worker_id, Arc::clone(&state), transport);

    lock_unpoisoned(&concurrency_registry().workers_by_id).insert(worker_id, state);
    Ok(json!({ "workerId": worker_id }))
}

#[cfg(target_os = "linux")]
fn spawn_fork_reader_thread(
    worker_id: u64,
    reader_state: Arc<ManagedWorkerState>,
    reader_transport: Arc<LinuxUnixIpcTransport>,
) {
    thread::spawn(move || {
        let owner_id = format!("worker-{worker_id}");
        let _lock_cleanup_guard = LockOwnerGuard {
            owner_id: owner_id.clone(),
        };
        while let Ok(frame) = reader_transport.recv_frame() {
            match frame.kind {
                IpcFrameKind::WorkerMessage => {
                    if let Ok(text) = String::from_utf8(frame.payload) {
                        lock_unpoisoned(&reader_state.messages_from_child).push_back(text);
                        if let Some(notifier) = &reader_state.parent_notifier {
                            notifier("__ttunlov_concurrency_worker_wake", worker_id);
                        }
                    }
                }
                IpcFrameKind::Broadcast => {
                    if let Ok(text) = String::from_utf8(frame.payload)
                        && let Ok(parsed) = serde_json::from_str::<BroadcastFramePayload>(&text)
                    {
                        global_channel_broker()
                            .deliver_remote_broadcast(&parsed.name, &parsed.envelope);
                        relay_frame_to_workers(Some(worker_id), IpcFrameKind::Broadcast, &text);
                    }
                }
                IpcFrameKind::LockRequest => {
                    handle_fork_lock_request(&frame.payload, &owner_id, &reader_transport);
                }
                IpcFrameKind::StorageEvent => {
                    if let Ok(text) = String::from_utf8(frame.payload)
                        && let Some(event) = StorageEventRecord::from_json_str(&text)
                    {
                        deliver_remote_storage_event(&event);
                        relay_frame_to_workers(Some(worker_id), IpcFrameKind::StorageEvent, &text);
                    }
                }
                IpcFrameKind::LockResponse => {}
                IpcFrameKind::Terminate => break,
            }
        }
        if let Some(mut child) = lock_unpoisoned(&reader_state.child_process).take() {
            if let Ok(status) = child.wait() {
                reader_state
                    .exit_code
                    .store(status.code().unwrap_or(0), Ordering::SeqCst);
            }
            reader_state.is_exited.store(true, Ordering::SeqCst);
        }
        if let Some(notifier) = &reader_state.parent_notifier {
            notifier("__ttunlov_concurrency_worker_wake", worker_id);
        }
        let _ = lock_unpoisoned(&reader_state.keep_alive_guard).take();
    });
}

#[cfg(target_os = "linux")]
fn handle_fork_lock_request(
    payload: &[u8],
    owner_id: &str,
    reader_transport: &Arc<LinuxUnixIpcTransport>,
) {
    let Ok(text) = std::str::from_utf8(payload) else {
        return;
    };
    let Ok(parsed) = serde_json::from_str::<LockRequestFramePayload>(text) else {
        return;
    };
    let response_json = match dispatch_web_locks_rpc_with_owner(
        global_lock_coordinator(),
        owner_id,
        &parsed.operation,
        &parsed.payload,
    ) {
        Ok(value) => {
            if value.get("status").and_then(Value::as_str) == Some("pending")
                && let Some(lock_request_id) = value.get("requestId").and_then(Value::as_u64)
            {
                let wake_transport = Arc::clone(reader_transport);
                global_lock_coordinator().register_waiter_notifier(
                    lock_request_id,
                    Arc::new(move |_, woken_id| {
                        let wake_json = json!({ "wakeRequestId": woken_id }).to_string();
                        let _ = wake_transport.send_frame(
                            IpcFrameKind::LockResponse,
                            wake_json.as_bytes(),
                            &[],
                        );
                    }),
                );
            }
            json!({ "requestId": parsed.request_id, "ok": value })
        }
        Err(error) => json!({
            "requestId": parsed.request_id,
            "err": { "name": error.name, "message": error.message },
        }),
    }
    .to_string();
    let _ = reader_transport.send_frame(IpcFrameKind::LockResponse, response_json.as_bytes(), &[]);
}

#[cfg(not(any(target_os = "linux", target_os = "android", target_os = "ios")))]
fn handle_worker_fork(_payload: &WorkerSpawnPayload) -> RpcResult {
    Err(InteropError::unsupported_platform(
        "fork() backend is not yet implemented on this desktop target",
    ))
}

fn find_worker(worker_id: u64) -> Option<Arc<ManagedWorkerState>> {
    lock_unpoisoned(&concurrency_registry().workers_by_id)
        .get(&worker_id)
        .cloned()
}

fn handle_worker_post_to_child(payload: WorkerPostPayload) {
    let Some(worker) = find_worker(payload.worker_id) else {
        return;
    };
    #[cfg(target_os = "linux")]
    if let Some(transport) = &worker.ipc_transport {
        let _ = transport.send_frame(
            IpcFrameKind::WorkerMessage,
            payload.envelope.as_bytes(),
            &[],
        );
        return;
    }
    lock_unpoisoned(&worker.messages_to_child).push_back(payload.envelope);
    if let Some(notifier) = lock_unpoisoned(&worker.child_notifier).clone() {
        notifier("__ttunlov_concurrency_child_wake", 0);
    }
}

fn handle_worker_poll(payload: WorkerIdPayload) -> Value {
    let Some(worker) = find_worker(payload.worker_id) else {
        return json!({ "messages": [], "exited": true, "exitCode": 0 });
    };

    if let Some(child) = lock_unpoisoned(&worker.child_process).as_mut()
        && let Ok(Some(status)) = child.try_wait()
    {
        worker
            .exit_code
            .store(status.code().unwrap_or(1), Ordering::SeqCst);
        worker.is_exited.store(true, Ordering::SeqCst);
    }

    let messages: Vec<String> = lock_unpoisoned(&worker.messages_from_child)
        .drain(..)
        .collect();
    json!({
        "messages": messages,
        "exited": worker.is_exited.load(Ordering::SeqCst),
        "exitCode": worker.exit_code.load(Ordering::SeqCst),
    })
}

fn handle_worker_terminate(payload: WorkerIdPayload) {
    let Some(worker) = find_worker(payload.worker_id) else {
        return;
    };

    #[cfg(target_os = "linux")]
    if let Some(transport) = &worker.ipc_transport {
        let _ = transport.send_frame(IpcFrameKind::Terminate, &[], &[]);
        transport.close();
    }
    if let Some(mut child) = lock_unpoisoned(&worker.child_process).take() {
        let _ = child.kill();
        if let Ok(status) = child.wait() {
            worker
                .exit_code
                .store(status.code().unwrap_or(0), Ordering::SeqCst);
        }
        worker.is_exited.store(true, Ordering::SeqCst);
    }
    if let Some(join_handle) = lock_unpoisoned(&worker.thread_join_handle).take() {
        let _ = join_handle.join();
    }
}

fn handle_child_post_to_parent(request: &mut RpcRequest<'_>) -> RpcResult {
    if !is_worker_context() {
        return Err(InteropError::new(
            "NotInWorkerError",
            "postMessage() can only be called inside a worker",
        ));
    }
    let payload: ChildPostPayload = deserialize_worker_payload(request)?;

    #[cfg(target_os = "linux")]
    if is_forked_process() {
        let transport = lock_unpoisoned(&concurrency_registry().forked_child_transport).clone();
        if let Some(active_transport) = transport {
            let _ = active_transport.send_frame(
                IpcFrameKind::WorkerMessage,
                payload.envelope.as_bytes(),
                &[],
            );
        }
        return Ok(Value::Null);
    }

    if let Some(sender) = ttunlov_host_runtime::worker_parent_sender() {
        sender(&payload.envelope);
    }
    Ok(Value::Null)
}

fn handle_child_poll_messages() -> Value {
    if is_forked_process() {
        let messages: Vec<String> = lock_unpoisoned(&concurrency_registry().forked_child_inbox)
            .drain(..)
            .collect();
        return json!({ "messages": messages });
    }
    let messages = THREAD_WORKER_INBOX.with(|slot| {
        slot.borrow().as_ref().map_or_default(|state| {
            if let Some(notifier) = current_js_wake_notifier() {
                *lock_unpoisoned(&state.child_notifier) = Some(notifier);
            }
            lock_unpoisoned(&state.messages_to_child)
                .drain(..)
                .collect::<Vec<String>>()
        })
    });
    json!({ "messages": messages })
}

define_host_channel! {
    register_fn = ttunlov_register_runtime_concurrency,
    binding_name = c"runtime_concurrency_call",
    handler = dispatch_concurrency_rpc,
    on_register = || {
        ensure_broadcast_router_installed();
    },
}

#[cfg(test)]
mod tests;
