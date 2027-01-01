//! Headless `tokio` background reactor, MPSC JS-thread completion channel, and
//! deterministic active-handle accounting.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::time::Duration;

use tokio::runtime::{Builder, Handle, Runtime};
use tokio::task::JoinHandle;

use crate::error::RuntimeError;
use crate::lock_unpoisoned;

/// Completion event delivered from background `tokio` workers onto the owning JS OS thread.
#[derive(Debug)]
pub enum CompletionEvent {
    /// Invoke a JS dispatcher function `__native.<fn_name>(arg0)` on the JS thread,
    /// then drain microtasks, and optionally release one active handle afterward.
    JsCallback {
        /// Property name on `__native` (for example `"__dispatch_timer"`).
        fn_name: String,
        /// `u64` argument passed to the JS dispatcher (for example timer handle ID).
        arg0: u64,
        /// When `true`, decrements the active-handle count immediately after the JS turn
        /// and microtask drain complete (used for one-shot `setTimeout` completions).
        release_handle_after: bool,
    },
    /// Signals that the top-level `await` `__boot(__native, entryId)` Promise has settled.
    BootSettled {
        /// `None` if `__boot` resolved; `Some(error_text)` if `__boot` rejected.
        error: Option<String>,
    },
    /// Wakes the main OS thread when active-handle accounting reaches `0`.
    CheckExit,
}

/// Shared headless host runtime context owning the multi-threaded `tokio` reactor,
/// the JS-thread MPSC completion sender, and deterministic active-handle accounting.
pub struct HostRuntimeContext {
    tokio_handle: Handle,
    tokio_runtime: Mutex<Option<Runtime>>,
    event_sender: mpsc::Sender<CompletionEvent>,
    event_receiver: Mutex<Option<mpsc::Receiver<CompletionEvent>>>,
    active_handles: AtomicUsize,
    active_handle_increment_epoch: AtomicU64,
    has_before_exit_hook: AtomicBool,
    has_exit_hook: AtomicBool,
    is_before_exit_in_flight: AtomicBool,
    is_exit_requested: AtomicBool,
    is_hot_reload_requested: AtomicBool,
    requested_exit_code: AtomicI32,
}

/// RAII keep-alive guard that holds one active handle on a [`HostRuntimeContext`]
/// until dropped (used by active `onSignal` subscriptions).
pub struct ActiveHandleGuard {
    runtime_context: Arc<HostRuntimeContext>,
}

impl Drop for ActiveHandleGuard {
    fn drop(&mut self) {
        let _ = self.runtime_context.dec_active_handles();
    }
}

impl HostRuntimeContext {
    /// Creates a new headless `HostRuntimeContext` with a multi-threaded background
    /// `tokio` runtime and a blocking MPSC JS-thread completion channel.
    ///
    /// # Errors
    ///
    /// Returns [`RuntimeError::TokioInitFailed`] if the background `tokio` runtime
    /// cannot be initialized.
    pub fn new() -> Result<Arc<Self>, RuntimeError> {
        let tokio_runtime = Builder::new_multi_thread()
            .enable_io()
            .enable_time()
            .thread_name("ttunlov-tokio")
            .build()
            .map_err(|error| RuntimeError::TokioInitFailed {
                detail: error.to_string(),
            })?;
        let tokio_handle = tokio_runtime.handle().clone();
        let (event_sender, event_receiver) = mpsc::channel();
        Ok(Arc::new(Self {
            tokio_handle,
            tokio_runtime: Mutex::new(Some(tokio_runtime)),
            event_sender,
            event_receiver: Mutex::new(Some(event_receiver)),
            active_handles: AtomicUsize::new(0),
            active_handle_increment_epoch: AtomicU64::new(0),
            has_before_exit_hook: AtomicBool::new(false),
            has_exit_hook: AtomicBool::new(false),
            is_before_exit_in_flight: AtomicBool::new(false),
            is_exit_requested: AtomicBool::new(false),
            is_hot_reload_requested: AtomicBool::new(false),
            requested_exit_code: AtomicI32::new(0),
        }))
    }

    /// Returns a cloneable `tokio::runtime::Handle` for spawning background tasks.
    #[must_use]
    pub fn tokio_handle(&self) -> Handle {
        self.tokio_handle.clone()
    }

    /// Shuts down the owned `tokio` runtime on the calling (non-tokio) thread so
    /// lingering background tasks holding `Arc<HostRuntimeContext>` never drop the
    /// `Runtime` from inside an async worker thread.
    pub fn shutdown_runtime(&self) {
        if let Some(runtime) = lock_unpoisoned(&self.tokio_runtime).take() {
            runtime.shutdown_background();
        }
    }

    /// Increments the deterministic active-handle count by `1` and advances the
    /// handle-increment epoch used to detect newly scheduled work during `onBeforeExit`.
    pub fn inc_active_handles(&self) -> usize {
        self.active_handle_increment_epoch
            .fetch_add(1, Ordering::SeqCst);
        self.active_handles.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Acquires an RAII [`ActiveHandleGuard`] keeping the host event loop alive until dropped.
    #[must_use]
    pub fn acquire_keep_alive_guard(self: &Arc<Self>) -> ActiveHandleGuard {
        let _ = self.inc_active_handles();
        ActiveHandleGuard {
            runtime_context: Arc::clone(self),
        }
    }

    /// Marks whether at least one `onBeforeExit` hook is currently registered in JS.
    pub fn set_has_before_exit_hook(&self, is_enabled: bool) {
        self.has_before_exit_hook
            .store(is_enabled, Ordering::SeqCst);
    }

    /// Returns `true` when at least one `onBeforeExit` hook is registered in JS.
    #[must_use]
    pub fn has_before_exit_hook(&self) -> bool {
        self.has_before_exit_hook.load(Ordering::SeqCst)
    }

    /// Marks whether at least one `onExit` hook is currently registered in JS.
    pub fn set_has_exit_hook(&self, is_enabled: bool) {
        self.has_exit_hook.store(is_enabled, Ordering::SeqCst);
    }

    /// Returns `true` when at least one `onExit` hook is registered in JS.
    #[must_use]
    pub fn has_exit_hook(&self) -> bool {
        self.has_exit_hook.load(Ordering::SeqCst)
    }

    /// Returns `true` while an asynchronous `onBeforeExit` dispatch is still awaiting settlement.
    #[must_use]
    pub fn is_before_exit_in_flight(&self) -> bool {
        self.is_before_exit_in_flight.load(Ordering::SeqCst)
    }

    /// Returns the monotonic epoch incremented whenever user work acquires an active handle.
    #[must_use]
    pub fn active_handle_increment_epoch(&self) -> u64 {
        self.active_handle_increment_epoch.load(Ordering::SeqCst)
    }

    /// Acquires the internal `onBeforeExit` guard handle without advancing the work epoch.
    ///
    /// Returns the work epoch captured at dispatch time so the event loop only re-runs
    /// `onBeforeExit` if the handler itself scheduled new active work.
    pub fn begin_before_exit_guard(&self) -> u64 {
        self.is_before_exit_in_flight.store(true, Ordering::SeqCst);
        let _ = self.active_handles.fetch_add(1, Ordering::SeqCst);
        self.active_handle_increment_epoch.load(Ordering::SeqCst)
    }

    /// Releases the internal `onBeforeExit` guard handle and wakes the event loop if drained.
    pub fn finish_before_exit_guard(&self) {
        if self.is_before_exit_in_flight.swap(false, Ordering::SeqCst) {
            let _ = self.dec_active_handles();
        }
    }

    /// Requests cooperative termination of the current runtime loop with `exit_code`.
    ///
    /// Used by `exit(code)` inside `spawn()` worker threads so only the worker thread
    /// unwinds without terminating the parent OS process.
    pub fn request_exit(&self, exit_code: i32) {
        self.requested_exit_code.store(exit_code, Ordering::SeqCst);
        self.is_exit_requested.store(true, Ordering::SeqCst);
        self.post_event(CompletionEvent::CheckExit);
    }

    /// Returns `true` if cooperative worker exit has been requested on this runtime.
    #[must_use]
    pub fn is_exit_requested(&self) -> bool {
        self.is_exit_requested.load(Ordering::SeqCst)
    }

    /// Requests an immediate in-process hot-reload teardown and wakes the main loop.
    pub fn request_hot_reload(&self) {
        self.is_hot_reload_requested.store(true, Ordering::SeqCst);
        self.post_event(CompletionEvent::CheckExit);
    }

    /// Returns `true` if an in-process hot reload has been requested on this runtime.
    #[must_use]
    pub fn is_hot_reload_requested(&self) -> bool {
        self.is_hot_reload_requested.load(Ordering::SeqCst)
    }

    /// Returns the exit code stored by [`Self::request_exit`] (defaults to `0`).
    #[must_use]
    pub fn requested_exit_code(&self) -> i32 {
        self.requested_exit_code.load(Ordering::SeqCst)
    }

    /// Decrements the deterministic active-handle count by `1`.
    ///
    /// When the count transitions to `0`, immediately posts [`CompletionEvent::CheckExit`]
    /// so the blocked main OS thread wakes with zero busy-polling.
    pub fn dec_active_handles(&self) -> usize {
        let previous_count = self.active_handles.fetch_sub(1, Ordering::SeqCst);
        let remaining_count = previous_count.saturating_sub(1);
        if remaining_count == 0 {
            self.post_event(CompletionEvent::CheckExit);
        }
        remaining_count
    }

    /// Returns the current active-handle count.
    #[must_use]
    pub fn active_handle_count(&self) -> usize {
        self.active_handles.load(Ordering::SeqCst)
    }

    /// Posts a [`CompletionEvent`] to the owning JS OS thread's MPSC completion queue
    /// and notifies any registered native UI wake hook immediately.
    pub fn post_event(&self, event: CompletionEvent) {
        let _ = self.event_sender.send(event);
        crate::wake_ui_loop_hook();
    }

    /// Takes ownership of the MPSC completion receiver for the main JS OS thread loop.
    #[must_use]
    pub fn take_receiver(&self) -> Option<mpsc::Receiver<CompletionEvent>> {
        lock_unpoisoned(&self.event_receiver).take()
    }
}

thread_local! {
    static ACTIVE_CONTEXT: RefCell<Option<Arc<HostRuntimeContext>>> = const { RefCell::new(None) };
}

/// RAII guard installing a [`HostRuntimeContext`] as the active JS-thread context.
pub struct ActiveContextGuard {
    previous_context: Option<Arc<HostRuntimeContext>>,
}

impl Drop for ActiveContextGuard {
    fn drop(&mut self) {
        ACTIVE_CONTEXT.with(|slot| {
            *slot.borrow_mut() = self.previous_context.take();
        });
    }
}

/// Installs `context` as the active [`HostRuntimeContext`] for the current JS OS thread.
#[must_use]
pub fn enter_runtime_context(context: Arc<HostRuntimeContext>) -> ActiveContextGuard {
    let previous_context = ACTIVE_CONTEXT.with(|slot| slot.borrow_mut().replace(context));
    ActiveContextGuard { previous_context }
}

/// Returns the active [`HostRuntimeContext`] on the current JS OS thread, if any.
#[must_use]
pub fn current_runtime_context() -> Option<Arc<HostRuntimeContext>> {
    ACTIVE_CONTEXT.with(|slot| slot.borrow().clone())
}

static FALLBACK_TOKIO_RUNTIME: OnceLock<Runtime> = OnceLock::new();

/// Returns a `tokio` runtime [`Handle`] along with an optional [`ActiveHandleGuard`] when a
/// [`HostRuntimeContext`] is active on the calling JS thread.
///
/// Resolution order:
/// 1. The active thread-local [`HostRuntimeContext`] (also acquires a keep-alive guard).
/// 2. An already-entered ambient `tokio` runtime via [`Handle::try_current`].
/// 3. A single process-wide fallback multi-threaded `tokio` runtime initialized on demand.
///
/// # Panics
///
/// Panics if the fallback multi-threaded `tokio` runtime cannot be initialized.
#[must_use]
pub fn acquire_tokio_handle_and_guard() -> (Handle, Option<ActiveHandleGuard>) {
    if let Some(runtime_context) = current_runtime_context() {
        let handle = runtime_context.tokio_handle();
        let guard = runtime_context.acquire_keep_alive_guard();
        return (handle, Some(guard));
    }
    if let Ok(existing_handle) = Handle::try_current() {
        return (existing_handle, None);
    }
    let fallback_runtime = FALLBACK_TOKIO_RUNTIME.get_or_init(|| {
        Builder::new_multi_thread()
            .enable_io()
            .enable_time()
            .thread_name("ttunlov-fallback-tokio")
            .build()
            .unwrap_or_else(|error| panic!("failed to initialize fallback tokio runtime: {error}"))
    });
    (fallback_runtime.handle().clone(), None)
}

struct WakeEntry {
    join_handle: JoinHandle<()>,
    is_released: Arc<AtomicBool>,
    runtime_context: Arc<HostRuntimeContext>,
}

/// Manages `tokio`-backed one-shot and repeating macrotask wakeups with deterministic
/// active-handle accounting and automatic entry cleanup when one-shot tasks fire.
pub struct WakeHandleMap {
    next_handle_id: AtomicU64,
    entries: Arc<Mutex<HashMap<u64, WakeEntry>>>,
}

impl Default for WakeHandleMap {
    fn default() -> Self {
        Self::new()
    }
}

impl WakeHandleMap {
    /// Creates an empty [`WakeHandleMap`] with handle IDs starting at `1`.
    #[must_use]
    pub fn new() -> Self {
        Self {
            next_handle_id: AtomicU64::new(1),
            entries: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Returns the number of currently tracked wake handles.
    #[must_use]
    pub fn len(&self) -> usize {
        lock_unpoisoned(&self.entries).len()
    }

    /// Returns `true` when no wake handles are currently tracked.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Schedules a one-shot macrotask wakeup after `delay` (or `yield_now()` when
    /// `should_yield_if_zero` is `true` and `delay.is_zero()`), removing the entry from the map
    /// upon firing so completed one-shot handles never leak memory.
    pub fn schedule_oneshot(
        &self,
        runtime_context: &Arc<HostRuntimeContext>,
        delay: Duration,
        callback_name: &'static str,
        should_yield_if_zero: bool,
    ) -> u64 {
        let handle_id = self.next_handle_id.fetch_add(1, Ordering::Relaxed);
        let is_released = Arc::new(AtomicBool::new(false));
        let _ = runtime_context.inc_active_handles();

        let task_context = Arc::clone(runtime_context);
        let task_is_released = Arc::clone(&is_released);
        let task_entries = Arc::clone(&self.entries);

        // Hold the entries lock across spawn + insert so the spawned task cannot attempt
        // `remove(&handle_id)` before `insert(handle_id, ...)` completes.
        let mut entries_guard = lock_unpoisoned(&self.entries);
        let join_handle = runtime_context.tokio_handle().spawn(async move {
            if should_yield_if_zero && delay.is_zero() {
                tokio::task::yield_now().await;
            } else {
                tokio::time::sleep(delay).await;
            }
            let _ = lock_unpoisoned(&task_entries).remove(&handle_id);
            if !task_is_released.swap(true, Ordering::SeqCst) {
                task_context.post_event(CompletionEvent::JsCallback {
                    fn_name: callback_name.to_owned(),
                    arg0: handle_id,
                    release_handle_after: true,
                });
            }
        });
        entries_guard.insert(
            handle_id,
            WakeEntry {
                join_handle,
                is_released,
                runtime_context: Arc::clone(runtime_context),
            },
        );
        handle_id
    }

    /// Schedules a repeating macrotask wakeup every `interval` until cancelled via [`Self::cancel`].
    pub fn schedule_repeating(
        &self,
        runtime_context: &Arc<HostRuntimeContext>,
        interval: Duration,
        callback_name: &'static str,
    ) -> u64 {
        let handle_id = self.next_handle_id.fetch_add(1, Ordering::Relaxed);
        let is_released = Arc::new(AtomicBool::new(false));
        let _ = runtime_context.inc_active_handles();

        let task_context = Arc::clone(runtime_context);
        let task_is_released = Arc::clone(&is_released);

        let mut entries_guard = lock_unpoisoned(&self.entries);
        let join_handle = runtime_context.tokio_handle().spawn(async move {
            loop {
                tokio::time::sleep(interval).await;
                if task_is_released.load(Ordering::SeqCst) {
                    break;
                }
                task_context.post_event(CompletionEvent::JsCallback {
                    fn_name: callback_name.to_owned(),
                    arg0: handle_id,
                    release_handle_after: false,
                });
            }
        });
        entries_guard.insert(
            handle_id,
            WakeEntry {
                join_handle,
                is_released,
                runtime_context: Arc::clone(runtime_context),
            },
        );
        handle_id
    }

    /// Cancels a pending or repeating handle by `handle_id`, aborting its `tokio` task and
    /// immediately releasing its active handle if not already released.
    pub fn cancel(&self, handle_id: u64) -> bool {
        let removed_entry = {
            let mut entries_guard = lock_unpoisoned(&self.entries);
            entries_guard.remove(&handle_id)
        };
        let Some(entry) = removed_entry else {
            return false;
        };
        entry.join_handle.abort();
        if !entry.is_released.swap(true, Ordering::SeqCst) {
            let _ = entry.runtime_context.dec_active_handles();
        }
        true
    }

    /// Cancels and clears all currently tracked handles (used during in-process hot reload).
    pub fn cancel_all(&self) {
        let entries: Vec<WakeEntry> = {
            let mut entries_guard = lock_unpoisoned(&self.entries);
            entries_guard.drain().map(|(_, entry)| entry).collect()
        };
        for entry in entries {
            entry.join_handle.abort();
            if !entry.is_released.swap(true, Ordering::SeqCst) {
                let _ = entry.runtime_context.dec_active_handles();
            }
        }
    }
}

#[cfg(test)]
#[path = "event_loop_tests.rs"]
mod tests;
