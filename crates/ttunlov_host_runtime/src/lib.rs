//! Host runtime C ABI contract and capability module initializer dispatch for `ttunlov`.
//!
//! `ttunlov_host_runtime` defines [`AppConfig`] (C ABI alias [`ttunlov_app_config_t`]),
//! [`dispatch_module_initializers`], and [`bridge::run_with_bridge`] so `libhost_runtime.a`
//! can initialize only the capability crates emitted into `app_config.c` while allowing
//! `lld` to dead-strip unused crates.
//!
//! # Examples
//!
//! ```
//! use ttunlov_host_runtime::{AppConfig, NativeRegistry, dispatch_module_initializers};
//!
//! # fn main() -> Result<(), Box<dyn std::error::Error>> {
//! let application_configuration = AppConfig::empty();
//! let mut registry = NativeRegistry::new();
//! // SAFETY: `application_configuration` has zero initializers and `registry` is a valid `NativeRegistry`.
//! let count = unsafe { dispatch_module_initializers(&application_configuration, registry.as_raw_ptr())? };
//! assert_eq!(count, 0);
//! # Ok(())
//! # }
//! ```

pub mod abi;
pub mod bridge;
pub mod clock;
pub mod error;
#[cfg(feature = "event-loop")]
pub mod event_loop;
pub mod event_queue;
pub mod handle_table;
pub mod hex;
pub mod hot_reload;
#[cfg(all(target_os = "linux", feature = "dbus"))]
pub mod linux_dbus;
pub mod registry;
pub use registry::{decode_u64_arguments, escape_json_string, format_json_rpc_ok};
#[cfg(feature = "sourcemap")]
pub mod stack_rewrite;

use std::cell::RefCell;
use std::ffi::{CStr, c_char, c_int};
use std::path::PathBuf;
use std::slice;
use std::sync::atomic::{AtomicBool, AtomicPtr, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};

/// Acquires `mutex`, recovering the inner value if a previous holder panicked.
#[inline]
pub fn lock_unpoisoned<Value>(mutex: &Mutex<Value>) -> MutexGuard<'_, Value> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

const FALLBACK_PROJECT_IDENTIFIER: &str = "ttunlov-default";

/// Returns the trimmed `<PROJECT-ID>`, defaulting to `"ttunlov-default"` when unset or blank.
#[must_use]
pub fn effective_project_identifier() -> String {
    let raw_identifier = project_identifier();
    let trimmed = raw_identifier.trim();
    if trimmed.is_empty() {
        FALLBACK_PROJECT_IDENTIFIER.to_owned()
    } else {
        trimmed.to_owned()
    }
}

/// Resolves a per-application base directory scoped to [`effective_project_identifier`].
///
/// Supported `kind` values are `"data"`, `"config"`, `"state"`, and `"cache"`.
///
/// # Errors
///
/// Returns a diagnostic message when `kind` is unsupported or the platform base directory cannot
/// be determined.
pub fn resolve_application_directory(kind: &str) -> Result<PathBuf, String> {
    let base_directories = directories::BaseDirs::new()
        .ok_or_else(|| "Unable to determine platform base directories".to_owned())?;
    let base_path = match kind {
        "data" => base_directories.data_dir().to_path_buf(),
        "config" => base_directories.config_dir().to_path_buf(),
        "state" => base_directories
            .state_dir()
            .unwrap_or_else(|| base_directories.data_local_dir())
            .to_path_buf(),
        "cache" => base_directories.cache_dir().to_path_buf(),
        other => {
            return Err(format!(
                "Unsupported application directory kind `{other}`; expected data, config, state, or cache"
            ));
        }
    };
    Ok(base_path.join(effective_project_identifier()))
}

/// Environment variable forcing headless mode (disables native display probing).
pub const RUNTIME_HEADLESS_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_RUNTIME_HEADLESS";

/// Environment variable identifying the worker entry point for a forked child process.
pub const FORK_ENTRY_ID_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_FORK_ENTRY_ID";

/// Environment variable passing the inherited Unix IPC file descriptor to a forked child process.
pub const FORK_IPC_FD_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_FORK_IPC_FD";

/// Environment variable passing encoded startup arguments to a forked child process.
pub const FORK_ARGS_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_FORK_ARGS";

static DEV_FEATURES_ENABLED: AtomicBool = AtomicBool::new(cfg!(test));

/// Returns `true` when development/test features are active (either under `cfg(test)` or when
/// started via the dev host entrypoint `ttunlov_host_run_with_config`).
#[must_use]
pub fn are_dev_features_enabled() -> bool {
    cfg!(test) || DEV_FEATURES_ENABLED.load(Ordering::Relaxed)
}

/// Returns `true` when the process has access to a desktop display server and headless mode
/// has not been forced via `TTUNLOV_RUNTIME_HEADLESS=1`.
#[must_use]
pub fn has_display_server() -> bool {
    if std::env::var(RUNTIME_HEADLESS_ENVIRONMENT_VARIABLE)
        .ok()
        .as_deref()
        == Some("1")
    {
        return false;
    }
    #[cfg(unix)]
    {
        std::env::var_os("WAYLAND_DISPLAY").is_some_and(|value| !value.is_empty())
            || std::env::var_os("DISPLAY").is_some_and(|value| !value.is_empty())
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Resolves the Linux XDG data root (`$XDG_DATA_HOME` when absolute, else `$HOME/.local/share`).
///
/// # Errors
///
/// Returns a diagnostic message when neither a valid `$XDG_DATA_HOME` nor `$HOME` is set.
pub fn linux_xdg_data_root() -> Result<PathBuf, String> {
    directories::BaseDirs::new()
        .map(|base_directories| base_directories.data_dir().to_path_buf())
        .ok_or_else(|| "Neither absolute XDG_DATA_HOME nor HOME is set".to_owned())
}

static ACTIVE_DISPLAYS_JSON: LazyLock<Mutex<Option<String>>> = LazyLock::new(|| Mutex::new(None));

/// Stores the latest live display descriptor JSON snapshot published by `ttunlov_ui_window`.
pub fn set_active_displays_json(displays_json: Option<String>) {
    *lock_unpoisoned(&ACTIVE_DISPLAYS_JSON) = displays_json;
}

/// Returns the latest live display descriptor JSON snapshot published by `ttunlov_ui_window`.
#[must_use]
pub fn active_displays_json() -> Option<String> {
    lock_unpoisoned(&ACTIVE_DISPLAYS_JSON).clone()
}

/// Callback registered by `ttunlov_ui_window` to report whether a native window identifier
/// is still alive.
pub type WindowExistsHook = fn(u64) -> bool;

static WINDOW_EXISTS_HOOK: LazyLock<Mutex<Option<WindowExistsHook>>> =
    LazyLock::new(|| Mutex::new(None));

/// Registers or clears the callback used to check whether a native window exists.
pub fn set_window_exists_hook(hook: Option<WindowExistsHook>) {
    *lock_unpoisoned(&WINDOW_EXISTS_HOOK) = hook;
}

/// Returns `true` when a registered window-existence hook confirms `window_id` is live.
#[must_use]
pub fn window_exists(window_id: u64) -> bool {
    let hook = *lock_unpoisoned(&WINDOW_EXISTS_HOOK);
    hook.is_some_and(|check_window| check_window(window_id))
}

/// Callback invoked by pure domain crates (without `tokio` / `event-loop` features) to wake the
/// owning JS OS thread and invoke `__native.<fn_name>(arg0)`.
pub type JsWakeNotifier = Arc<dyn Fn(&'static str, u64) + Send + Sync>;

/// Callback invoked by the host event loop to pump native UI window events and redraws.
///
/// Receives an optional poll timeout and returns `true` when the loop should continue running.
pub type UiLoopPumpFn = fn(timeout: Option<std::time::Duration>) -> bool;

/// Callback invoked whenever a completion event is posted so a native UI event loop wakes
/// immediately with zero polling latency.
pub type UiLoopWakeFn = fn();

#[derive(Default)]
struct UiLoopHooks {
    pump_function: Option<UiLoopPumpFn>,
    wake_function: Option<UiLoopWakeFn>,
}

static UI_LOOP_HOOKS: LazyLock<Mutex<UiLoopHooks>> =
    LazyLock::new(|| Mutex::new(UiLoopHooks::default()));

/// Registers or clears the native UI event loop pump and wake hooks.
pub fn set_ui_loop_hooks(pump_fn: Option<UiLoopPumpFn>, wake_fn: Option<UiLoopWakeFn>) {
    let mut hooks = lock_unpoisoned(&UI_LOOP_HOOKS);
    hooks.pump_function = pump_fn;
    hooks.wake_function = wake_fn;
}

/// Returns the currently registered native UI event loop pump hook, if any.
#[must_use]
pub fn current_ui_loop_pump_fn() -> Option<UiLoopPumpFn> {
    lock_unpoisoned(&UI_LOOP_HOOKS).pump_function
}

/// Invokes the currently registered native UI event loop wake hook, if any.
pub fn wake_ui_loop_hook() {
    let wake_function = lock_unpoisoned(&UI_LOOP_HOOKS).wake_function;
    if let Some(wake) = wake_function {
        wake();
    }
}

/// Callback registered by stateful capability crates to reset process-global state between
/// in-process hot-reload generations.
pub type ReloadResetHook = fn();

static RELOAD_RESET_HOOKS: LazyLock<Mutex<Vec<ReloadResetHook>>> =
    LazyLock::new(|| Mutex::new(Vec::new()));

/// Registers a deduplicated callback invoked before booting a replacement hot-reload unit.
pub fn register_reload_reset_hook(hook: ReloadResetHook) {
    let mut hooks = lock_unpoisoned(&RELOAD_RESET_HOOKS);
    let hook_address = hook as usize;
    if !hooks
        .iter()
        .any(|existing| (*existing as usize) == hook_address)
    {
        hooks.push(hook);
    }
}

/// Runs all registered in-process hot-reload reset hooks in registration order.
pub fn run_reload_reset_hooks() {
    let hooks: Vec<ReloadResetHook> = lock_unpoisoned(&RELOAD_RESET_HOOKS).clone();
    for hook in hooks {
        hook();
    }
}

/// Callback registered by `ttunlov_ui_window` to replace component CSS in-place without
/// restarting the JS runtime.
pub type CssHotUpdateHook = fn(&[String]);

static CSS_HOT_UPDATE_HOOK: LazyLock<Mutex<Option<CssHotUpdateHook>>> =
    LazyLock::new(|| Mutex::new(None));

/// Installs the live CSS hot-update callback for `ttunlov_ui_window`.
pub fn set_css_hot_update_hook(hook: CssHotUpdateHook) {
    *lock_unpoisoned(&CSS_HOT_UPDATE_HOOK) = Some(hook);
}

/// Forwards an updated set of component CSS stylesheets to the registered UI hook, if any.
pub fn dispatch_css_hot_update(css_texts: &[String]) {
    let active_hook = *lock_unpoisoned(&CSS_HOT_UPDATE_HOOK);
    if let Some(hook) = active_hook {
        hook(css_texts);
    }
}

#[cfg(feature = "event-loop")]
static ACTIVE_HOT_CONTROLLER: LazyLock<Mutex<Option<Arc<hot_reload::HotReloadController>>>> =
    LazyLock::new(|| Mutex::new(None));

#[cfg(feature = "event-loop")]
pub(crate) fn set_active_hot_reload_runtime(
    runtime_context: Option<&Arc<event_loop::HostRuntimeContext>>,
) {
    let controller = lock_unpoisoned(&ACTIVE_HOT_CONTROLLER).clone();
    if let Some(controller) = controller {
        controller.set_active_runtime(runtime_context);
    }
}

/// Callback registered by `ttunlov_ui_window` to receive live system media updates
/// `(is_dark, prefers_reduced_motion)` without coupling `ttunlov_ui_theme` to `ttunlov_ui_window`.
pub type SystemMediaStateHook = fn(bool, bool);

#[derive(Default)]
struct SystemMediaStateBridge {
    hook: Option<SystemMediaStateHook>,
    last_state: Option<(bool, bool)>,
}

static SYSTEM_MEDIA_STATE_BRIDGE: LazyLock<Mutex<SystemMediaStateBridge>> =
    LazyLock::new(|| Mutex::new(SystemMediaStateBridge::default()));

/// Registers the callback invoked whenever system color-scheme or reduced-motion state changes.
///
/// If a state was already pushed before the hook was registered, the hook is immediately invoked
/// with that most recent `(is_dark, prefers_reduced_motion)` tuple after releasing the lock.
pub fn set_system_media_state_hook(hook: SystemMediaStateHook) {
    let pending_state = {
        let mut bridge = lock_unpoisoned(&SYSTEM_MEDIA_STATE_BRIDGE);
        bridge.hook = Some(hook);
        bridge.last_state
    };
    if let Some((is_dark, prefers_reduced_motion)) = pending_state {
        hook(is_dark, prefers_reduced_motion);
    }
}

/// Records the latest system media state `(is_dark, prefers_reduced_motion)` and forwards it
/// to the registered hook, if one is installed.
pub fn notify_system_media_state(is_dark: bool, prefers_reduced_motion: bool) {
    let active_hook = {
        let mut bridge = lock_unpoisoned(&SYSTEM_MEDIA_STATE_BRIDGE);
        bridge.last_state = Some((is_dark, prefers_reduced_motion));
        bridge.hook
    };
    if let Some(hook) = active_hook {
        hook(is_dark, prefers_reduced_motion);
    }
}

static STARTUP_ARGUMENTS: LazyLock<Mutex<Vec<String>>> = LazyLock::new(|| Mutex::new(Vec::new()));
static PROJECT_IDENTIFIER: LazyLock<Mutex<String>> = LazyLock::new(|| Mutex::new(String::new()));
static EMBEDDED_VFS_POINTER: AtomicPtr<u8> = AtomicPtr::new(std::ptr::null_mut());
static EMBEDDED_VFS_LENGTH: AtomicUsize = AtomicUsize::new(0);
#[cfg(feature = "event-loop")]
type WorkerRuntimeRunner = fn(u32, Vec<String>) -> Result<i32, RuntimeError>;

static STATIC_APP_CONFIG_POINTER: AtomicPtr<AppConfig> = AtomicPtr::new(std::ptr::null_mut());
#[cfg(feature = "event-loop")]
static STATIC_WORKER_RUNNER: LazyLock<Mutex<Option<WorkerRuntimeRunner>>> =
    LazyLock::new(|| Mutex::new(None));

/// Callback invoked by a `spawn()` worker thread to forward encoded messages to its parent.
pub type WorkerParentSender = std::sync::Arc<dyn Fn(&str) + Send + Sync>;

/// Thread-local hook for synchronous re-entrant JS string callbacks (`__native.<name>(payload)`).
pub type SyncJsCallbackHook = std::sync::Arc<dyn Fn(&str, &str) -> Result<String, String>>;

thread_local! {
    static WORKER_STARTUP_ARGUMENTS: RefCell<Option<Vec<String>>> = const { RefCell::new(None) };
    static IS_WORKER_CONTEXT: RefCell<bool> = const { RefCell::new(false) };
    static IS_FORKED_PROCESS: RefCell<bool> = const { RefCell::new(false) };
    static FORK_IPC_FD: RefCell<Option<i32>> = const { RefCell::new(None) };
    static WORKER_PARENT_SENDER: RefCell<Option<WorkerParentSender>> =
        const { RefCell::new(None) };
    static JS_WAKE_NOTIFIER: RefCell<Option<JsWakeNotifier>> = const { RefCell::new(None) };
    static SYNC_JS_CALLBACK_HOOK: RefCell<Option<SyncJsCallbackHook>> =
        const { RefCell::new(None) };
}

/// Installs or clears the thread-local [`SyncJsCallbackHook`] used by [`invoke_sync_js_callback`].
pub fn set_sync_js_callback_hook(hook: Option<SyncJsCallbackHook>) {
    SYNC_JS_CALLBACK_HOOK.with(|slot| {
        *slot.borrow_mut() = hook;
    });
}

/// Synchronously invokes `__native.<function_name>(payload)` on the currently executing
/// JavaScript OS thread and returns the UTF-8 string result.
///
/// Uses the thread-local [`SyncJsCallbackHook`] when installed (for unit tests without Hermes),
/// and otherwise invokes `ttunlov_hermes_invoke_current_native_string_callback` when built
/// with the `hermes-bridge` feature.
///
/// # Errors
///
/// Returns an error diagnostic string if no active JS runtime/hook exists or the JS callback
/// throws an exception.
pub fn invoke_sync_js_callback(function_name: &str, payload: &str) -> Result<String, String> {
    let hook = SYNC_JS_CALLBACK_HOOK.with(|slot| slot.borrow().clone());
    if let Some(callback) = hook {
        return callback(function_name, payload);
    }

    #[cfg(all(feature = "hermes-bridge", not(test)))]
    {
        invoke_hermes_sync_js_callback(function_name, payload)
    }

    #[cfg(not(all(feature = "hermes-bridge", not(test))))]
    {
        Err(format!(
            "Synchronous JS callback `{function_name}` is unavailable without an active Hermes runtime"
        ))
    }
}

#[cfg(all(feature = "hermes-bridge", not(test)))]
fn invoke_hermes_sync_js_callback(function_name: &str, payload: &str) -> Result<String, String> {
    let c_name = std::ffi::CString::new(function_name)
        .map_err(|_| format!("Callback name `{function_name}` contains an interior NUL byte"))?;
    let mut output_pointer: *mut std::ffi::c_char = std::ptr::null_mut();
    let mut output_byte_length: usize = 0;
    let mut output_deallocator: Option<crate::registry::RpcFreeFn> = None;
    let mut output_deallocator_context: *mut std::ffi::c_void = std::ptr::null_mut();

    // SAFETY: `c_name` is NUL-terminated, `payload` is valid for `payload.len()` bytes, and
    // output pointers are valid stack locals. The C++ bridge checks active-runtime thread affinity.
    let status = unsafe {
        bridge::ttunlov_hermes_invoke_current_native_string_callback(
            c_name.as_ptr(),
            payload.as_ptr().cast::<std::ffi::c_char>(),
            payload.len(),
            &raw mut output_pointer,
            &raw mut output_byte_length,
            &raw mut output_deallocator,
            &raw mut output_deallocator_context,
        )
    };

    let output_text = if !output_pointer.is_null() && output_byte_length > 0 {
        // SAFETY: `output_pointer` points to `output_byte_length` readable bytes allocated by the bridge.
        let slice =
            unsafe { std::slice::from_raw_parts(output_pointer.cast::<u8>(), output_byte_length) };
        String::from_utf8_lossy(slice).into_owned()
    } else {
        String::new()
    };

    if let Some(deallocator) = output_deallocator
        && !output_pointer.is_null()
    {
        // SAFETY: `output_deallocator` and `output_pointer` were returned together by the bridge.
        unsafe {
            deallocator(
                output_deallocator_context,
                output_pointer,
                output_byte_length,
            );
        }
    }

    if status == bridge::BridgeStatus::Ok {
        Ok(output_text)
    } else if output_text.is_empty() {
        Err(format!(
            "Synchronous JS callback `{function_name}` failed with status {status:?}"
        ))
    } else {
        Err(output_text)
    }
}

/// Installs or clears the thread-local [`JsWakeNotifier`] for the current JS OS thread.
pub fn set_js_wake_notifier(notifier: Option<JsWakeNotifier>) {
    JS_WAKE_NOTIFIER.with(|slot| {
        *slot.borrow_mut() = notifier;
    });
}

/// Returns a cloned [`JsWakeNotifier`] for the current JS OS thread, if one is installed.
#[must_use]
pub fn current_js_wake_notifier() -> Option<JsWakeNotifier> {
    JS_WAKE_NOTIFIER.with(|slot| slot.borrow().clone())
}

/// Stores the process startup arguments (excluding `argv[0]`) for `ttunlov:io/terminal`.
pub fn set_startup_arguments(arguments: Vec<String>) {
    *lock_unpoisoned(&STARTUP_ARGUMENTS) = arguments;
}

/// Overrides startup arguments strictly for the current worker OS thread.
pub fn set_worker_startup_arguments(arguments: Vec<String>) {
    WORKER_STARTUP_ARGUMENTS.with(|slot| {
        *slot.borrow_mut() = Some(arguments);
    });
}

/// Returns a cloned snapshot of the active startup arguments (thread-local worker args
/// when set, otherwise process `argv[1..]`).
#[must_use]
pub fn startup_arguments() -> Vec<String> {
    if let Some(worker_arguments) = WORKER_STARTUP_ARGUMENTS.with(|slot| slot.borrow().clone()) {
        return worker_arguments;
    }
    lock_unpoisoned(&STARTUP_ARGUMENTS).clone()
}

/// Marks whether the current thread is executing inside a `spawn()` or `fork()` worker.
pub fn set_is_worker_context(is_worker: bool) {
    IS_WORKER_CONTEXT.with(|slot| {
        *slot.borrow_mut() = is_worker;
    });
}

/// Returns `true` when executing inside a `spawn()` worker thread or `fork()` child process.
#[must_use]
pub fn is_worker_context() -> bool {
    IS_WORKER_CONTEXT.with(|slot| *slot.borrow())
}

/// Marks whether the current process was launched via `fork()` child mode.
pub fn set_is_forked_process(is_forked: bool) {
    IS_FORKED_PROCESS.with(|slot| {
        *slot.borrow_mut() = is_forked;
    });
}

/// Returns `true` when executing inside a `fork()` child OS process.
#[must_use]
pub fn is_forked_process() -> bool {
    IS_FORKED_PROCESS.with(|slot| *slot.borrow())
}

/// Stores the inherited `AF_UNIX` IPC file descriptor for a `fork()` child process.
pub fn set_fork_ipc_fd(file_descriptor: Option<i32>) {
    FORK_IPC_FD.with(|slot| {
        *slot.borrow_mut() = file_descriptor;
    });
}

/// Returns the inherited `AF_UNIX` IPC file descriptor when running in `fork()` child mode.
#[must_use]
pub fn fork_ipc_fd() -> Option<i32> {
    FORK_IPC_FD.with(|slot| *slot.borrow())
}

/// Installs the thread-local callback used by a `spawn()` worker to send messages to its parent.
pub fn set_worker_parent_sender(sender: Option<WorkerParentSender>) {
    WORKER_PARENT_SENDER.with(|slot| {
        *slot.borrow_mut() = sender;
    });
}

/// Returns the thread-local callback used by a `spawn()` worker to send messages to its parent.
#[must_use]
pub fn worker_parent_sender() -> Option<WorkerParentSender> {
    WORKER_PARENT_SENDER.with(|slot| slot.borrow().clone())
}

/// Spawns an isolated `HermesRuntime` for static worker `entry_id` on the calling OS thread.
///
/// # Errors
///
/// Returns [`RuntimeError`] if no [`AppConfig`] is registered or the worker runtime fails.
#[cfg(feature = "event-loop")]
pub fn spawn_worker_runtime(
    entry_id: u32,
    worker_arguments: Vec<String>,
) -> Result<i32, RuntimeError> {
    let config_pointer = STATIC_APP_CONFIG_POINTER.load(Ordering::SeqCst);
    if config_pointer.is_null() {
        return Err(RuntimeError::MissingExportUnit);
    }
    set_is_worker_context(true);
    set_is_forked_process(false);
    set_worker_startup_arguments(worker_arguments.clone());

    let runner = *lock_unpoisoned(&STATIC_WORKER_RUNNER);
    if let Some(worker_runner) = runner {
        return worker_runner(entry_id, worker_arguments);
    }
    Ok(0)
}

#[cfg(all(feature = "hermes-bridge", not(test)))]
fn run_worker_with_ffi_bridge_impl<const ENABLE_DEBUG_FEATURES: bool>(
    entry_id: u32,
    _worker_arguments: Vec<String>,
) -> Result<i32, RuntimeError> {
    let config_pointer = STATIC_APP_CONFIG_POINTER.load(Ordering::SeqCst);
    if config_pointer.is_null() {
        return Err(RuntimeError::MissingExportUnit);
    }
    // SAFETY: `STATIC_APP_CONFIG_POINTER` is set from the static `AppConfig` in `app_config.c`.
    let configuration_ref = unsafe { &*config_pointer };
    if ENABLE_DEBUG_FEATURES {
        // SAFETY: Caller guarantees `configuration_ref` holds valid static callbacks.
        unsafe { bridge::run_with_bridge_entry(configuration_ref, entry_id) }
    } else {
        // SAFETY: Caller guarantees `configuration_ref` holds valid static callbacks.
        unsafe { bridge::run_with_bridge_entry_release(configuration_ref, entry_id) }
    }
}

/// Stores the reverse-DNS project identifier from [`AppConfig`] for base-directory
/// and persistent-storage crates.
pub fn set_project_identifier(identifier: String) {
    *lock_unpoisoned(&PROJECT_IDENTIFIER) = identifier;
}

/// Returns the active reverse-DNS project identifier (empty string if unset).
#[must_use]
pub fn project_identifier() -> String {
    lock_unpoisoned(&PROJECT_IDENTIFIER).clone()
}

/// Registers the static embedded VFSAR archive slice linked into the binary.
///
/// # Safety
///
/// `bytes` must remain valid and immutable for `'static` (for example a static
/// array emitted in `app_config.c`).
pub unsafe fn set_embedded_vfs_bytes(bytes: &'static [u8]) {
    EMBEDDED_VFS_LENGTH.store(bytes.len(), Ordering::SeqCst);
    EMBEDDED_VFS_POINTER.store(bytes.as_ptr().cast_mut(), Ordering::SeqCst);
}

/// Returns the zero-copy embedded VFSAR archive slice, or `&[]` when no directory
/// was embedded at build time.
#[must_use]
pub fn embedded_vfs_bytes() -> &'static [u8] {
    let pointer = EMBEDDED_VFS_POINTER.load(Ordering::SeqCst);
    let length = EMBEDDED_VFS_LENGTH.load(Ordering::SeqCst);
    if pointer.is_null() || length == 0 {
        return &[];
    }
    // SAFETY: `set_embedded_vfs_bytes` requires `'static` immutable storage.
    unsafe { slice::from_raw_parts(pointer.cast_const(), length) }
}

pub use abi::{
    AppConfig, ExportUnitFn, ModuleRegisterFn, ShUnit, UiMainLoopFn, dispatch_module_initializers,
    ttunlov_app_config_t,
};
pub use bridge::{BridgeStatus, HermesNativeRegistry, HermesRuntime};
#[cfg(feature = "event-loop")]
pub use bridge::{
    run_sync_with_bridge, run_with_bridge, run_with_bridge_entry, run_with_bridge_entry_release,
};
pub use error::RuntimeError;
pub use event_queue::JsEventQueue;
pub use registry::{
    HostStringRpcFn, HostStringsFn, HostU64Fn, NativeRegistry, RpcFreeFn, RpcStatus,
    decode_c_string_args, ttunlov_registry_register_string_rpc, ttunlov_registry_register_strings,
    ttunlov_registry_register_u64, write_rpc_string,
};

/// Executes the host runtime startup sequence using an explicit [`AppConfig`] pointer.
///
/// When built with the `hermes-bridge` feature, creates a Static Hermes runtime via
/// `libhermes_bridge.a`, evaluates `export_unit_fn`, registers all `NativeRegistry` string
/// bindings via `ttunlov_native_register_strings_fn`, calls `ttunlov_hermes_call_boot(rt, 0)`,
/// and destroys the runtime cleanly.
///
/// Returns `0` on success, or a non-zero exit code on configuration or runtime failure.
///
/// # Safety
///
/// - `config` must be non-null and point to a valid [`AppConfig`] satisfying
///   [`AppConfig::initializers`] and [`AppConfig::project_id_str`].
/// - If `config.ui_main_loop_hook` is `Some`, `argc` and `argv` must be valid for the OS
///   process entry contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ttunlov_host_run_with_config(
    configuration: *const AppConfig,
    argument_count: c_int,
    argument_values: *mut *mut c_char,
) -> c_int {
    // SAFETY: Caller upholds `ttunlov_host_run_with_config` pointer and argv invariants.
    unsafe { run_with_config_impl::<true>(configuration, argument_count, argument_values) }
}

unsafe fn run_with_config_impl<const ENABLE_DEV_FEATURES: bool>(
    configuration: *const AppConfig,
    argument_count: c_int,
    argument_values: *mut *mut c_char,
) -> c_int {
    DEV_FEATURES_ENABLED.store(ENABLE_DEV_FEATURES, Ordering::Relaxed);
    if configuration.is_null() {
        return 1;
    }

    // SAFETY: Caller guarantees `configuration` is non-null and points to a valid `AppConfig`.
    let configuration_ref = unsafe { &*configuration };
    STATIC_APP_CONFIG_POINTER.store(configuration.cast_mut(), Ordering::SeqCst);

    let fork_entry_id =
        capture_process_startup_state(configuration_ref, argument_count, argument_values);

    if let Some(ui_hook) = configuration_ref.ui_main_loop_hook
        && fork_entry_id.is_none()
    {
        *lock_unpoisoned(&UI_RUNTIME_RUNNER) =
            Some(|| run_runtime_for_entry_impl::<ENABLE_DEV_FEATURES>(0));
        // SAFETY: Caller guarantees `ui_hook` is valid to call with arguments.
        return unsafe { ui_hook(argument_count, argument_values) };
    }

    run_runtime_for_entry_impl::<ENABLE_DEV_FEATURES>(fork_entry_id.unwrap_or(0))
}

type UiRuntimeRunner = fn() -> i32;

static UI_RUNTIME_RUNNER: LazyLock<Mutex<Option<UiRuntimeRunner>>> =
    LazyLock::new(|| Mutex::new(None));

/// Runs the registered Hermes runtime bootstrap directly without invoking `ui_main_loop_hook`.
///
/// Called by `ttunlov_ui_window_main_loop` after initializing the desktop/headless UI event loop
/// so the hook does not recurse back into itself.
#[must_use]
pub fn run_runtime_for_ui_loop() -> i32 {
    let runner = *lock_unpoisoned(&UI_RUNTIME_RUNNER);
    runner.map_or(1, |callback| callback())
}

fn run_runtime_for_entry_impl<const ENABLE_DEV_FEATURES: bool>(target_entry_id: u32) -> i32 {
    let config_pointer = STATIC_APP_CONFIG_POINTER.load(Ordering::SeqCst);
    if config_pointer.is_null() {
        return 1;
    }
    // SAFETY: `STATIC_APP_CONFIG_POINTER` is initialized from the static `AppConfig` in `app_config.c`.
    let configuration_ref = unsafe { &*config_pointer };

    #[cfg(all(feature = "hermes-bridge", not(test)))]
    {
        *lock_unpoisoned(&STATIC_WORKER_RUNNER) =
            Some(run_worker_with_ffi_bridge_impl::<ENABLE_DEV_FEATURES>);
        if ENABLE_DEV_FEATURES
            && target_entry_id == 0
            && let Some(initial_unit_path) = std::env::var_os(hot_reload::HOT_UNIT_PATH_ENV)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
        {
            let initial_sourcemap_path = std::env::var_os(hot_reload::HOT_SOURCEMAP_PATH_ENV)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from);
            let control_socket_path = std::env::var_os(hot_reload::HOT_CONTROL_SOCKET_ENV)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from);
            return run_hot_reload_loop(
                configuration_ref,
                initial_unit_path,
                initial_sourcemap_path,
                control_socket_path.as_deref(),
            );
        }

        let run_result = if ENABLE_DEV_FEATURES {
            // SAFETY: Caller guarantees `configuration_ref` holds valid initializers and `export_unit_fn`.
            unsafe { run_with_bridge_entry(configuration_ref, target_entry_id) }
        } else {
            // SAFETY: Caller guarantees `configuration_ref` holds valid initializers and `export_unit_fn`.
            unsafe { run_with_bridge_entry_release(configuration_ref, target_entry_id) }
        };
        match run_result {
            Ok(exit_code) => exit_code,
            Err(error) => {
                report_runtime_error(&error);
                1
            }
        }
    }

    #[cfg(not(all(feature = "hermes-bridge", not(test))))]
    {
        let _ = target_entry_id;
        let mut registry = NativeRegistry::new();
        // SAFETY: `configuration_ref` and `registry` satisfy `dispatch_module_initializers` invariants.
        if unsafe { dispatch_module_initializers(configuration_ref, registry.as_raw_ptr()) }
            .is_err()
        {
            return 1;
        }
        0
    }
}

#[cfg(all(feature = "hermes-bridge", not(test)))]
struct ClearControllerGuard;

#[cfg(all(feature = "hermes-bridge", not(test)))]
impl Drop for ClearControllerGuard {
    fn drop(&mut self) {
        *lock_unpoisoned(&ACTIVE_HOT_CONTROLLER) = None;
    }
}

#[cfg(all(feature = "hermes-bridge", not(test)))]
fn run_hot_reload_loop(
    base_configuration: &AppConfig,
    mut current_unit_path: PathBuf,
    mut current_sourcemap_path: Option<PathBuf>,
    control_socket_path: Option<&std::path::Path>,
) -> i32 {
    let controller = match control_socket_path {
        Some(socket_path) => match hot_reload::HotReloadController::connect(socket_path) {
            Ok(connected) => {
                let shared = Arc::new(connected);
                *lock_unpoisoned(&ACTIVE_HOT_CONTROLLER) = Some(Arc::clone(&shared));
                Some(shared)
            }
            Err(error) => {
                eprintln!("ttunlov: {error}");
                return 1;
            }
        },
        None => None,
    };

    let _clear_controller_guard = ClearControllerGuard;

    loop {
        let loaded_unit = match hot_reload::LoadedHotUnit::load(
            &current_unit_path,
            current_sourcemap_path.as_deref(),
        ) {
            Ok(unit) => unit,
            Err(error) => {
                eprintln!("ttunlov: {error}");
                let Some(active_controller) = controller.as_ref() else {
                    return 1;
                };
                match active_controller.wait_for_next_action() {
                    hot_reload::PendingHotAction::Reload {
                        unit_path,
                        sourcemap_path,
                    } => {
                        run_reload_reset_hooks();
                        current_unit_path = unit_path;
                        current_sourcemap_path = sourcemap_path;
                        continue;
                    }
                    hot_reload::PendingHotAction::Shutdown => return 0,
                }
            }
        };

        let effective_configuration = loaded_unit.apply_to_config(base_configuration);
        // SAFETY: `effective_configuration` borrows from `loaded_unit` which outlives this call.
        let run_result = unsafe { run_with_bridge_entry(&effective_configuration, 0) };
        drop(loaded_unit);

        let Some(active_controller) = controller.as_ref() else {
            return match run_result {
                Ok(exit_code) => exit_code,
                Err(error) => {
                    report_runtime_error(&error);
                    1
                }
            };
        };

        if let Some(pending_action) = active_controller.take_pending_action() {
            match pending_action {
                hot_reload::PendingHotAction::Reload {
                    unit_path,
                    sourcemap_path,
                } => {
                    run_reload_reset_hooks();
                    current_unit_path = unit_path;
                    current_sourcemap_path = sourcemap_path;
                    continue;
                }
                hot_reload::PendingHotAction::Shutdown => return 0,
            }
        }

        match run_result {
            Ok(exit_code) => return exit_code,
            Err(error) => {
                report_runtime_error(&error);
                match active_controller.wait_for_next_action() {
                    hot_reload::PendingHotAction::Reload {
                        unit_path,
                        sourcemap_path,
                    } => {
                        run_reload_reset_hooks();
                        current_unit_path = unit_path;
                        current_sourcemap_path = sourcemap_path;
                    }
                    hot_reload::PendingHotAction::Shutdown => return 0,
                }
            }
        }
    }
}

/// Encodes startup arguments into a lossless length-prefixed UTF-8 frame (`<byte_len>:<arg>`).
#[must_use]
pub fn encode_fork_args(arguments: &[String]) -> String {
    use std::fmt::Write as _;

    let total_capacity = arguments
        .iter()
        .map(|argument| argument.len().saturating_add(16))
        .sum();
    let mut encoded = String::with_capacity(total_capacity);
    for argument in arguments {
        let _ = write!(encoded, "{}:{argument}", argument.len());
    }
    encoded
}

/// Decodes length-prefixed UTF-8 fork arguments produced by [`encode_fork_args`].
///
/// Stops decoding cleanly if a truncated or malformed frame is encountered.
#[must_use]
pub fn decode_fork_args(encoded: &str) -> Vec<String> {
    let mut parsed = Vec::new();
    let mut remaining = encoded;
    while !remaining.is_empty() {
        let Some((length_text, rest)) = remaining.split_once(':') else {
            break;
        };
        let Ok(byte_length) = length_text.parse::<usize>() else {
            break;
        };
        let Some(argument) = rest.get(..byte_length) else {
            break;
        };
        parsed.push(argument.to_owned());
        remaining = &rest[byte_length..];
    }
    parsed
}

/// Entry point linked into standalone debug binaries alongside `app_config.c`.
///
/// Reads the external `ttunlov_app_config` symbol emitted by Stage 3 without directly
/// referencing optional capability crates, enabling `lld` dead-code stripping.
///
/// # Safety
///
/// `argc` and `argv` must satisfy the platform C `main` contract, and the linked
/// `ttunlov_app_config` symbol must be validly initialized.
#[cfg(all(feature = "linked-app-config", not(test)))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ttunlov_host_main(
    argument_count: c_int,
    argument_values: *mut *mut c_char,
) -> c_int {
    // SAFETY: `ttunlov_app_config` is a static C symbol emitted in `app_config.c`.
    unsafe {
        ttunlov_host_run_with_config(
            &raw const abi::ttunlov_app_config,
            argument_count,
            argument_values,
        )
    }
}

/// Entry point linked into standalone `--release` binaries that require the async `tokio`
/// event loop, omitting `hot_reload` and `sourcemap` so `lld --gc-sections` dead-strips them.
///
/// # Safety
///
/// `argc` and `argv` must satisfy the platform C `main` contract, and the linked
/// `ttunlov_app_config` symbol must be validly initialized.
#[cfg(all(feature = "linked-app-config", not(test)))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ttunlov_host_main_release(
    argument_count: c_int,
    argument_values: *mut *mut c_char,
) -> c_int {
    // SAFETY: `ttunlov_app_config` is a static C symbol emitted in `app_config.c`.
    unsafe {
        run_with_config_impl::<false>(
            &raw const abi::ttunlov_app_config,
            argument_count,
            argument_values,
        )
    }
}

/// Entry point linked into synchronous-only `--release` binaries (for example `console.log`
/// CLI tools), omitting `tokio`, `hot_reload`, and `sourcemap` so `lld --gc-sections`
/// dead-strips them completely.
///
/// # Safety
///
/// `argc` and `argv` must satisfy the platform C `main` contract, and the linked
/// `ttunlov_app_config` symbol must be validly initialized.
#[cfg(all(feature = "linked-app-config", not(test)))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ttunlov_host_main_sync_release(
    argument_count: c_int,
    argument_values: *mut *mut c_char,
) -> c_int {
    // SAFETY: `ttunlov_app_config` is a static C symbol emitted in `app_config.c`.
    let configuration = &raw const abi::ttunlov_app_config;
    // SAFETY: Caller guarantees `configuration` is valid.
    let configuration_ref = unsafe { &*configuration };
    STATIC_APP_CONFIG_POINTER.store(configuration.cast_mut(), Ordering::SeqCst);
    let _ = capture_process_startup_state(configuration_ref, argument_count, argument_values);

    #[cfg(all(feature = "hermes-bridge", not(test)))]
    {
        // SAFETY: Caller guarantees `configuration_ref` holds valid initializers and `export_unit_fn`.
        match unsafe { bridge::run_sync_with_bridge(configuration_ref, 0) } {
            Ok(()) => 0,
            Err(error) => {
                report_runtime_error(&error);
                1
            }
        }
    }
    #[cfg(not(all(feature = "hermes-bridge", not(test))))]
    {
        0
    }
}

#[cfg(all(feature = "hermes-bridge", not(test)))]
fn report_runtime_error(error: &RuntimeError) {
    if matches!(
        error,
        RuntimeError::BridgeFailure {
            status: bridge::BridgeStatus::ErrJsException,
            detail,
            ..
        } if !detail.is_empty()
    ) {
        eprintln!("{error}");
    } else {
        eprintln!("ttunlov: {error}");
    }
}

fn capture_process_startup_state(
    configuration_ref: &AppConfig,
    argument_count: c_int,
    argument_values: *mut *mut c_char,
) -> Option<u32> {
    let mut fork_entry_id: Option<u32> = None;
    if let Ok(raw_entry_id) = std::env::var(FORK_ENTRY_ID_ENVIRONMENT_VARIABLE)
        && let Ok(parsed_entry_id) = raw_entry_id.parse::<u32>()
    {
        fork_entry_id = Some(parsed_entry_id);
        set_is_worker_context(true);
        set_is_forked_process(true);
        if let Ok(raw_fd) = std::env::var(FORK_IPC_FD_ENVIRONMENT_VARIABLE)
            && let Ok(parsed_fd) = raw_fd.parse::<i32>()
        {
            set_fork_ipc_fd(Some(parsed_fd));
        }
        if let Ok(raw_args) = std::env::var(FORK_ARGS_ENVIRONMENT_VARIABLE) {
            set_startup_arguments(decode_fork_args(&raw_args));
        } else {
            set_startup_arguments(Vec::new());
        }
    }

    if fork_entry_id.is_none() {
        let mut captured_arguments = Vec::new();
        if !argument_values.is_null() && argument_count > 1 {
            let count_usize = usize::try_from(argument_count).unwrap_or(0);
            for argument_index in 1..count_usize {
                // SAFETY: Caller guarantees `argument_values` points to `argument_count` entries.
                let argument_pointer = unsafe { *argument_values.add(argument_index) };
                if argument_pointer.is_null() {
                    continue;
                }
                // SAFETY: Each non-null `argv[i]` entry is a valid nul-terminated C string.
                let decoded_argument = unsafe { CStr::from_ptr(argument_pointer) }
                    .to_string_lossy()
                    .into_owned();
                captured_arguments.push(decoded_argument);
            }
        }
        set_startup_arguments(captured_arguments);
    }

    if let Ok(identifier) = unsafe { configuration_ref.project_id_str() } {
        set_project_identifier(identifier.to_owned());
    }
    if !configuration_ref.embedded_vfs_data.is_null() && configuration_ref.embedded_vfs_len > 0 {
        // SAFETY: `AppConfig` guarantees `embedded_vfs_data` points to static immutable bytes.
        let vfs_slice = unsafe {
            slice::from_raw_parts(
                configuration_ref.embedded_vfs_data,
                configuration_ref.embedded_vfs_len,
            )
        };
        // SAFETY: `app_config.c` emits static storage.
        unsafe { set_embedded_vfs_bytes(vfs_slice) };
    } else {
        EMBEDDED_VFS_POINTER.store(std::ptr::null_mut(), Ordering::SeqCst);
        EMBEDDED_VFS_LENGTH.store(0, Ordering::SeqCst);
    }

    fork_entry_id
}

#[cfg(test)]
mod tests;
