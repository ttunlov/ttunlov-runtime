//! FFI bindings and lifecycle adapter for `native/hermes-bridge/include/hermes_bridge.h`.

#[cfg(feature = "event-loop")]
use std::ffi::CString;
use std::ffi::{c_char, c_void};
#[cfg(feature = "event-loop")]
use std::io::{self, Write as _};
#[cfg(feature = "event-loop")]
use std::ptr;
#[cfg(feature = "event-loop")]
use std::slice;
#[cfg(feature = "event-loop")]
use std::sync::Arc;

#[cfg(all(feature = "hermes-bridge", not(test)))]
use crate::abi::ExportUnitFn;
#[cfg(feature = "event-loop")]
use crate::abi::{AppConfig, dispatch_module_initializers};
#[cfg(feature = "event-loop")]
use crate::error::RuntimeError;
#[cfg(feature = "event-loop")]
use crate::event_loop::{CompletionEvent, HostRuntimeContext, enter_runtime_context};
#[cfg(any(feature = "event-loop", feature = "hermes-bridge"))]
use crate::registry::HostU64Fn;
#[cfg(feature = "event-loop")]
use crate::registry::NativeRegistry;
#[cfg(all(feature = "hermes-bridge", not(test)))]
use crate::registry::{HostBinaryRpcFn, HostStringRpcFn, HostStringsFn};
#[cfg(all(feature = "event-loop", feature = "sourcemap"))]
use crate::stack_rewrite::rewrite_stack_trace;

/// Opaque single-threaded Static Hermes runtime handle (`ttunlov_hermes_runtime_t`).
#[repr(C)]
pub struct HermesRuntime {
    _private: [u8; 0],
}

/// Opaque handle backing the private `__native` JSI object (`ttunlov_native_registry_t`).
#[repr(C)]
pub struct HermesNativeRegistry {
    _private: [u8; 0],
}

/// Async `__boot` settlement callback (`ttunlov_boot_settled_fn`).
pub type BootSettledFn = unsafe extern "C" fn(
    user_data: *mut c_void,
    is_rejected: bool,
    error_utf8: *const c_char,
    error_len: usize,
);

/// Status codes returned by `libhermes_bridge.a` (`ttunlov_bridge_status_t`).
#[repr(C)]
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum BridgeStatus {
    /// Operation completed without error.
    Ok = 0,
    /// Invalid or null pointer argument.
    ErrInvalidArg = 1,
    /// Bridge function was invoked from a non-owning OS thread.
    ErrThreadAffinity = 2,
    /// JavaScript threw an exception or rejected the `__boot` promise.
    ErrJsException = 3,
    /// `globalThis.__boot` was missing after evaluating the `SHUnit`.
    ErrMissingBoot = 4,
    /// Requested global property was not found.
    ErrMissingProperty = 5,
    /// JavaScript value did not match the expected type.
    ErrTypeMismatch = 6,
    /// Caller-provided output buffer was too small.
    ErrBufferTooSmall = 7,
    /// Unexpected internal bridge error.
    ErrInternal = 8,
}

#[cfg(all(feature = "hermes-bridge", not(test)))]
unsafe extern "C" {
    /// Instantiates a single-threaded `HermesRuntime` bound to the calling OS thread.
    pub fn ttunlov_hermes_runtime_create() -> *mut HermesRuntime;

    /// Destroys a runtime previously created by [`ttunlov_hermes_runtime_create`].
    pub fn ttunlov_hermes_runtime_destroy(rt: *mut HermesRuntime);

    /// Returns a nul-terminated diagnostic string for the most recent error on `rt`.
    pub fn ttunlov_hermes_last_error(rt: *const HermesRuntime) -> *const c_char;

    /// Returns the opaque `__native` registry handle owned by `rt`.
    pub fn ttunlov_hermes_native_registry(rt: *mut HermesRuntime) -> *mut HermesNativeRegistry;

    /// Registers a synchronous variadic-string host function on `__native.<name>`.
    pub fn ttunlov_native_register_strings_fn(
        registry: *mut HermesNativeRegistry,
        name: *const c_char,
        callback: Option<HostStringsFn>,
        user_data: *mut c_void,
    ) -> BridgeStatus;

    /// Registers a zero-copy static read-only `ArrayBuffer` property on `__native.<name>`.
    pub fn ttunlov_native_register_static_buffer(
        registry: *mut HermesNativeRegistry,
        name: *const c_char,
        buffer_pointer: *const u8,
        buffer_byte_length: usize,
    ) -> BridgeStatus;

    /// Registers a numeric `u64` host function on `__native.<name>`.
    pub fn ttunlov_native_register_u64_fn(
        registry: *mut HermesNativeRegistry,
        name: *const c_char,
        callback: Option<HostU64Fn>,
        user_data: *mut c_void,
    ) -> BridgeStatus;

    /// Registers a synchronous string-returning host RPC on `__native.<name>`.
    pub fn ttunlov_native_register_string_rpc_fn(
        registry: *mut HermesNativeRegistry,
        name: *const c_char,
        callback: Option<HostStringRpcFn>,
        user_data: *mut c_void,
    ) -> BridgeStatus;

    /// Registers a synchronous binary-buffer host RPC on `__native.<name>`.
    pub fn ttunlov_native_register_binary_rpc_fn(
        registry: *mut HermesNativeRegistry,
        name: *const c_char,
        callback: Option<HostBinaryRpcFn>,
        user_data: *mut c_void,
    ) -> BridgeStatus;

    /// Evaluates a statically compiled Static Hermes unit (`_sh_export_app_unit`).
    pub fn ttunlov_hermes_eval_sh_unit(
        rt: *mut HermesRuntime,
        unit_creator: Option<ExportUnitFn>,
    ) -> BridgeStatus;

    /// Invokes `globalThis.__boot(__native, entry_id)` and drains microtasks.
    pub fn ttunlov_hermes_call_boot(rt: *mut HermesRuntime, entry_id: u32) -> BridgeStatus;

    /// Invokes `globalThis.__boot(__native, entry_id)` and attaches `on_settled` to the
    /// returned Promise so async top-level `await` settlement notifies the host loop.
    pub fn ttunlov_hermes_start_boot(
        rt: *mut HermesRuntime,
        entry_id: u32,
        on_settled: Option<BootSettledFn>,
        user_data: *mut c_void,
    ) -> BridgeStatus;

    /// Invokes `__native.<fn_name>(arg0)` on the owning JS thread and drains microtasks.
    pub fn ttunlov_hermes_invoke_native_callback_u64(
        rt: *mut HermesRuntime,
        fn_name: *const c_char,
        arg0: u64,
    ) -> BridgeStatus;

    /// Synchronously invokes `__native.<fn_name>(payload)` re-entrantly on the current JS thread.
    pub fn ttunlov_hermes_invoke_current_native_string_callback(
        fn_name: *const c_char,
        payload_utf8: *const c_char,
        payload_byte_length: usize,
        output_pointer: *mut *mut c_char,
        output_byte_length: *mut usize,
        output_deallocator: *mut Option<crate::registry::RpcFreeFn>,
        output_deallocator_context: *mut *mut c_void,
    ) -> BridgeStatus;

    /// Reads a UTF-8 string property from `globalThis.<prop_name>` into `out_buf`.
    pub fn ttunlov_hermes_get_global_string(
        rt: *mut HermesRuntime,
        prop_name: *const c_char,
        out_buf: *mut c_char,
        out_cap: usize,
        out_len: *mut usize,
    ) -> BridgeStatus;
}

#[cfg(all(feature = "event-loop", not(all(feature = "hermes-bridge", not(test)))))]
mod stubs {
    use std::ffi::{c_char, c_void};
    use std::ptr;

    use super::{BootSettledFn, BridgeStatus, HermesNativeRegistry, HermesRuntime};
    use crate::abi::ExportUnitFn;
    use crate::registry::{HostBinaryRpcFn, HostStringRpcFn, HostStringsFn, HostU64Fn};

    pub(super) unsafe fn ttunlov_hermes_runtime_create() -> *mut HermesRuntime {
        ptr::dangling_mut()
    }

    pub(super) unsafe fn ttunlov_hermes_runtime_destroy(_rt: *mut HermesRuntime) {}

    pub(super) unsafe fn ttunlov_hermes_last_error(_rt: *const HermesRuntime) -> *const c_char {
        c"hermes-bridge stub error".as_ptr()
    }

    pub(super) unsafe fn ttunlov_hermes_native_registry(
        _rt: *mut HermesRuntime,
    ) -> *mut HermesNativeRegistry {
        ptr::dangling_mut()
    }

    pub(super) unsafe fn ttunlov_native_register_strings_fn(
        _registry: *mut HermesNativeRegistry,
        _name: *const c_char,
        _callback: Option<HostStringsFn>,
        _user_data: *mut c_void,
    ) -> BridgeStatus {
        BridgeStatus::Ok
    }

    pub(super) unsafe fn ttunlov_native_register_u64_fn(
        _registry: *mut HermesNativeRegistry,
        _name: *const c_char,
        _callback: Option<HostU64Fn>,
        _user_data: *mut c_void,
    ) -> BridgeStatus {
        BridgeStatus::Ok
    }

    pub(super) unsafe fn ttunlov_native_register_string_rpc_fn(
        _registry: *mut HermesNativeRegistry,
        _name: *const c_char,
        _callback: Option<HostStringRpcFn>,
        _user_data: *mut c_void,
    ) -> BridgeStatus {
        BridgeStatus::Ok
    }

    pub(super) unsafe fn ttunlov_native_register_binary_rpc_fn(
        _registry: *mut HermesNativeRegistry,
        _name: *const c_char,
        _callback: Option<HostBinaryRpcFn>,
        _user_data: *mut c_void,
    ) -> BridgeStatus {
        BridgeStatus::Ok
    }

    pub(super) unsafe fn ttunlov_native_register_static_buffer(
        _registry: *mut HermesNativeRegistry,
        _name: *const c_char,
        _buffer_pointer: *const u8,
        _buffer_byte_length: usize,
    ) -> BridgeStatus {
        BridgeStatus::Ok
    }

    pub(super) unsafe fn ttunlov_hermes_eval_sh_unit(
        _rt: *mut HermesRuntime,
        _unit_creator: Option<ExportUnitFn>,
    ) -> BridgeStatus {
        BridgeStatus::Ok
    }

    pub(super) unsafe fn ttunlov_hermes_call_boot(
        _rt: *mut HermesRuntime,
        _entry_id: u32,
    ) -> BridgeStatus {
        BridgeStatus::Ok
    }

    pub(super) unsafe fn ttunlov_hermes_start_boot(
        _rt: *mut HermesRuntime,
        _entry_id: u32,
        on_settled: Option<BootSettledFn>,
        user_data: *mut c_void,
    ) -> BridgeStatus {
        if let Some(callback) = on_settled {
            // SAFETY: Caller guarantees `callback` and `user_data` are valid.
            unsafe { callback(user_data, false, ptr::null(), 0) };
        }
        BridgeStatus::Ok
    }

    pub(super) unsafe fn ttunlov_hermes_invoke_native_callback_u64(
        _rt: *mut HermesRuntime,
        _fn_name: *const c_char,
        _arg0: u64,
    ) -> BridgeStatus {
        BridgeStatus::Ok
    }
}

#[cfg(all(feature = "event-loop", not(all(feature = "hermes-bridge", not(test)))))]
use stubs::{
    ttunlov_hermes_call_boot, ttunlov_hermes_eval_sh_unit,
    ttunlov_hermes_invoke_native_callback_u64, ttunlov_hermes_last_error,
    ttunlov_hermes_native_registry, ttunlov_hermes_runtime_create, ttunlov_hermes_runtime_destroy,
    ttunlov_hermes_start_boot, ttunlov_native_register_binary_rpc_fn,
    ttunlov_native_register_static_buffer, ttunlov_native_register_string_rpc_fn,
    ttunlov_native_register_strings_fn, ttunlov_native_register_u64_fn,
};

#[cfg(feature = "event-loop")]
struct RuntimeGuard {
    rt: *mut HermesRuntime,
}

#[cfg(feature = "event-loop")]
impl Drop for RuntimeGuard {
    fn drop(&mut self) {
        if !self.rt.is_null() {
            // SAFETY: `self.rt` was created by `ttunlov_hermes_runtime_create()` and is destroyed once.
            unsafe { ttunlov_hermes_runtime_destroy(self.rt) };
        }
    }
}

#[cfg(feature = "event-loop")]
struct WakeNotifierResetGuard;

#[cfg(feature = "event-loop")]
impl Drop for WakeNotifierResetGuard {
    fn drop(&mut self) {
        crate::set_js_wake_notifier(None);
    }
}

#[cfg(feature = "event-loop")]
struct HotReloadRuntimeResetGuard;

#[cfg(feature = "event-loop")]
impl Drop for HotReloadRuntimeResetGuard {
    fn drop(&mut self) {
        crate::set_active_hot_reload_runtime(None);
    }
}

#[cfg(feature = "event-loop")]
struct RuntimeShutdownGuard(Arc<HostRuntimeContext>);

#[cfg(feature = "event-loop")]
impl Drop for RuntimeShutdownGuard {
    fn drop(&mut self) {
        self.0.shutdown_runtime();
    }
}

#[cfg(feature = "event-loop")]
struct BootContextBoxGuard {
    raw: *mut Arc<HostRuntimeContext>,
}

#[cfg(feature = "event-loop")]
impl Drop for BootContextBoxGuard {
    fn drop(&mut self) {
        if !self.raw.is_null() {
            // SAFETY: `self.raw` was created via `Box::into_raw` and is dropped strictly after
            // `RuntimeGuard` destroys the Hermes runtime.
            let _ = unsafe { Box::from_raw(self.raw) };
        }
    }
}

#[cfg(feature = "event-loop")]
unsafe extern "C" fn boot_settled_trampoline(
    callback_context: *mut c_void,
    is_rejected: bool,
    error_utf8: *const c_char,
    error_byte_length: usize,
) {
    if callback_context.is_null() {
        return;
    }
    // SAFETY: `callback_context` points to the live `Arc<HostRuntimeContext>` owned by `BootContextBoxGuard`.
    let runtime_context = unsafe { &*callback_context.cast::<Arc<HostRuntimeContext>>() };
    let error = is_rejected.then(|| {
        if error_utf8.is_null() || error_byte_length == 0 {
            "unhandled rejection in __boot".to_owned()
        } else {
            // SAFETY: `hermes-bridge` guarantees `error_utf8` is valid for `error_byte_length` bytes.
            let error_bytes =
                unsafe { slice::from_raw_parts(error_utf8.cast::<u8>(), error_byte_length) };
            String::from_utf8_lossy(error_bytes).into_owned()
        }
    });
    runtime_context.post_event(CompletionEvent::BootSettled { error });
}

/// Runs the full headless single-entry host lifecycle:
/// 1. Initializes the background multi-threaded `tokio` reactor and JS-thread MPSC channel.
/// 2. Dispatches `configuration.module_initializers` into a [`NativeRegistry`].
/// 3. Instantiates a `HermesRuntime` (guaranteed destroyed on all exit paths).
/// 4. Evaluates `configuration.export_unit_fn` and binds all collected string & `u64` callbacks.
/// 5. Starts `globalThis.__boot(__native, 0)` holding an active handle until it settles.
/// 6. Blocks the main OS thread on the MPSC completion channel with zero busy-polling,
///    dispatching JS callbacks + `drainMicrotasks()` until active handles reach `0`.
///
/// # Safety
///
/// `configuration` must satisfy [`AppConfig::initializers`] and contain a valid `export_unit_fn`
/// and module initializer callbacks.
///
/// # Errors
///
/// Returns a [`RuntimeError`] if initializer dispatch, runtime creation, `SHUnit` evaluation,
/// host-function registration, `__boot` execution, or any macrotask callback fails.
#[cfg(feature = "event-loop")]
pub unsafe fn run_with_bridge(configuration: &AppConfig) -> Result<(), RuntimeError> {
    // SAFETY: Caller upholds `run_with_bridge_entry` invariants.
    let _ = unsafe { run_with_bridge_entry(configuration, 0)? };
    Ok(())
}

/// Runs the full headless host lifecycle targeting a specific `entry_id` inside
/// the compiled `SHUnit` (`0` for main, `1..N` for static worker modules).
///
/// Returns the exit code requested by a `spawn()` worker thread (or `0` on natural drain).
///
/// # Safety
///
/// `configuration` must satisfy [`AppConfig::initializers`] and contain a valid `export_unit_fn`
/// and module initializer callbacks.
///
/// # Errors
///
/// Returns a [`RuntimeError`] if initializer dispatch, runtime creation, `SHUnit` evaluation,
/// host-function registration, `__boot` execution, or any macrotask callback fails.
#[cfg(feature = "event-loop")]
pub unsafe fn run_with_bridge_entry(
    configuration: &AppConfig,
    entry_id: u32,
) -> Result<i32, RuntimeError> {
    // SAFETY: Caller upholds `run_with_bridge_entry_impl` invariants.
    unsafe { run_with_bridge_entry_impl::<true>(configuration, entry_id) }
}

/// Release variant of [`run_with_bridge_entry`] that omits `sourcemap` rewriting and
/// `hot_reload` controller wiring so `lld --gc-sections` dead-strips them from `--release`
/// binaries.
///
/// # Safety
///
/// `configuration` must satisfy [`AppConfig::initializers`] and contain a valid `export_unit_fn`
/// and module initializer callbacks.
///
/// # Errors
///
/// Returns a [`RuntimeError`] if initialization, evaluation, or callback execution fails.
#[cfg(feature = "event-loop")]
pub unsafe fn run_with_bridge_entry_release(
    configuration: &AppConfig,
    entry_id: u32,
) -> Result<i32, RuntimeError> {
    // SAFETY: Caller upholds `run_with_bridge_entry_impl` invariants.
    unsafe { run_with_bridge_entry_impl::<false>(configuration, entry_id) }
}

/// Synchronous-only release lifecycle that runs `call_boot` directly without initializing
/// `HostRuntimeContext` (`tokio`), `sourcemap`, or `hot_reload`, allowing `lld --gc-sections`
/// to dead-strip all three from simple CLI binaries.
///
/// # Safety
///
/// `configuration` must satisfy [`AppConfig::initializers`] and contain a valid `export_unit_fn`
/// and module initializer callbacks.
///
/// # Errors
///
/// Returns a [`RuntimeError`] if initializer dispatch, runtime creation, `SHUnit` evaluation,
/// binding registration, or `__boot` execution fails.
#[cfg(feature = "event-loop")]
pub unsafe fn run_sync_with_bridge(
    configuration: &AppConfig,
    entry_id: u32,
) -> Result<(), RuntimeError> {
    let export_unit_fn = configuration
        .export_unit_fn
        .ok_or(RuntimeError::MissingExportUnit)?;
    let mut registry = NativeRegistry::new();
    // SAFETY: Caller upholds `AppConfig::initializers` and callback invariants.
    let _ = unsafe { dispatch_module_initializers(configuration, registry.as_raw_ptr())? };

    // SAFETY: `ttunlov_hermes_runtime_create` takes no arguments and returns an owned handle.
    let runtime_handle = unsafe { ttunlov_hermes_runtime_create() };
    if runtime_handle.is_null() {
        return Err(RuntimeError::RuntimeCreateFailed);
    }
    let runtime_guard = RuntimeGuard { rt: runtime_handle };

    // SAFETY: `runtime_guard.rt` is live and `export_unit_fn` is valid.
    let eval_status =
        unsafe { ttunlov_hermes_eval_sh_unit(runtime_guard.rt, Some(export_unit_fn)) };
    if eval_status != BridgeStatus::Ok {
        return Err(bridge_failure::<false>(
            &runtime_guard,
            "eval_sh_unit",
            eval_status,
            None,
        ));
    }

    // SAFETY: `runtime_guard.rt` is live.
    let native_registry = unsafe { ttunlov_hermes_native_registry(runtime_guard.rt) };
    if native_registry.is_null() {
        return Err(RuntimeError::MissingNativeRegistry);
    }
    register_native_bindings(&runtime_guard, native_registry, &registry)?;

    // SAFETY: `runtime_guard.rt` is live.
    let boot_status = unsafe { ttunlov_hermes_call_boot(runtime_guard.rt, entry_id) };
    if boot_status != BridgeStatus::Ok {
        return Err(bridge_failure::<false>(
            &runtime_guard,
            "call_boot",
            boot_status,
            None,
        ));
    }
    Ok(())
}

#[cfg(feature = "event-loop")]
unsafe fn run_with_bridge_entry_impl<const ENABLE_DEV_FEATURES: bool>(
    configuration: &AppConfig,
    entry_id: u32,
) -> Result<i32, RuntimeError> {
    let export_unit_fn = configuration
        .export_unit_fn
        .ok_or(RuntimeError::MissingExportUnit)?;

    let runtime_context = HostRuntimeContext::new()?;
    let _runtime_shutdown_guard = RuntimeShutdownGuard(Arc::clone(&runtime_context));
    let completion_receiver =
        runtime_context
            .take_receiver()
            .ok_or_else(|| RuntimeError::TokioInitFailed {
                detail: "completion receiver already taken".to_owned(),
            })?;
    let _context_guard = enter_runtime_context(Arc::clone(&runtime_context));
    if ENABLE_DEV_FEATURES {
        crate::set_active_hot_reload_runtime(Some(&runtime_context));
    }
    let _hot_reload_runtime_guard = ENABLE_DEV_FEATURES.then_some(HotReloadRuntimeResetGuard);
    let wake_context = Arc::clone(&runtime_context);
    crate::set_js_wake_notifier(Some(Arc::new(move |function_name, argument| {
        wake_context.post_event(CompletionEvent::JsCallback {
            fn_name: function_name.to_owned(),
            arg0: argument,
            release_handle_after: false,
        });
    })));
    let _wake_notifier_guard = WakeNotifierResetGuard;

    let mut registry = NativeRegistry::new();
    // SAFETY: Caller upholds `AppConfig::initializers` and callback invariants.
    let _ = unsafe { dispatch_module_initializers(configuration, registry.as_raw_ptr())? };

    // Keep `boot_context_guard` declared BEFORE `runtime_guard` so Rust drops `RuntimeGuard` first,
    // destroying `HermesRuntime` before freeing the callback context box.
    let boot_context_raw = Box::into_raw(Box::new(Arc::clone(&runtime_context)));
    let _boot_context_guard = BootContextBoxGuard {
        raw: boot_context_raw,
    };

    // SAFETY: `ttunlov_hermes_runtime_create` takes no arguments and returns an owned handle.
    let runtime_handle = unsafe { ttunlov_hermes_runtime_create() };
    if runtime_handle.is_null() {
        return Err(RuntimeError::RuntimeCreateFailed);
    }
    let runtime_guard = RuntimeGuard { rt: runtime_handle };

    // SAFETY: `runtime_guard.rt` is live and `export_unit_fn` is guaranteed valid by caller.
    let eval_status =
        unsafe { ttunlov_hermes_eval_sh_unit(runtime_guard.rt, Some(export_unit_fn)) };
    if eval_status != BridgeStatus::Ok {
        return Err(bridge_failure::<ENABLE_DEV_FEATURES>(
            &runtime_guard,
            "eval_sh_unit",
            eval_status,
            None,
        ));
    }

    // SAFETY: `runtime_guard.rt` is live.
    let native_registry = unsafe { ttunlov_hermes_native_registry(runtime_guard.rt) };
    if native_registry.is_null() {
        return Err(RuntimeError::MissingNativeRegistry);
    }

    register_native_bindings(&runtime_guard, native_registry, &registry)?;

    // Hold an active handle for the top-level `await` `__boot(__native, 0)` Promise.
    let _ = runtime_context.inc_active_handles();

    // SAFETY: `runtime_guard.rt` is live and `boot_context_raw` outlives `runtime_guard`.
    let boot_status = unsafe {
        ttunlov_hermes_start_boot(
            runtime_guard.rt,
            entry_id,
            Some(boot_settled_trampoline),
            boot_context_raw.cast::<c_void>(),
        )
    };
    if boot_status != BridgeStatus::Ok {
        let _ = runtime_context.dec_active_handles();
        return Err(bridge_failure::<ENABLE_DEV_FEATURES>(
            &runtime_guard,
            "call_boot",
            boot_status,
            Some(configuration),
        ));
    }

    pump_completion_loop::<ENABLE_DEV_FEATURES>(
        configuration,
        &runtime_guard,
        &runtime_context,
        &completion_receiver,
    )?;
    Ok(runtime_context.requested_exit_code())
}

#[cfg(feature = "event-loop")]
fn bridge_last_error(rt: *const HermesRuntime) -> String {
    // SAFETY: Caller guarantees `rt` is a live runtime handle.
    let error_pointer = unsafe { ttunlov_hermes_last_error(rt) };
    if error_pointer.is_null() {
        return String::new();
    }
    // SAFETY: `ttunlov_hermes_last_error` returns a nul-terminated string valid until next call.
    unsafe { std::ffi::CStr::from_ptr(error_pointer) }
        .to_string_lossy()
        .into_owned()
}

#[cfg(feature = "event-loop")]
fn bridge_failure<const ENABLE_DEV_FEATURES: bool>(
    runtime_guard: &RuntimeGuard,
    operation: &'static str,
    status: BridgeStatus,
    configuration: Option<&AppConfig>,
) -> RuntimeError {
    let raw_detail = bridge_last_error(runtime_guard.rt.cast_const());
    let detail = if ENABLE_DEV_FEATURES {
        match configuration {
            Some(configuration) => maybe_rewrite_error(configuration, raw_detail),
            None => raw_detail,
        }
    } else {
        raw_detail
    };
    RuntimeError::BridgeFailure {
        operation,
        status,
        detail,
    }
}

#[cfg(feature = "event-loop")]
fn invoke_native_callback<const ENABLE_DEV_FEATURES: bool>(
    configuration: &AppConfig,
    runtime_guard: &RuntimeGuard,
    callback_c_name: &std::ffi::CStr,
    argument: u64,
) -> Result<(), RuntimeError> {
    // SAFETY: `runtime_guard.rt` is live and `callback_c_name` is nul-terminated.
    let status = unsafe {
        ttunlov_hermes_invoke_native_callback_u64(
            runtime_guard.rt,
            callback_c_name.as_ptr(),
            argument,
        )
    };
    if status == BridgeStatus::Ok {
        return Ok(());
    }
    Err(bridge_failure::<ENABLE_DEV_FEATURES>(
        runtime_guard,
        "invoke_native_callback_u64",
        status,
        Some(configuration),
    ))
}

#[cfg(feature = "event-loop")]
fn dispatch_completion_event<const ENABLE_DEV_FEATURES: bool>(
    event: CompletionEvent,
    configuration: &AppConfig,
    runtime_guard: &RuntimeGuard,
    runtime_context: &HostRuntimeContext,
    is_boot_handle_released: &mut bool,
) -> Result<(), RuntimeError> {
    match event {
        CompletionEvent::JsCallback {
            fn_name,
            arg0,
            release_handle_after,
        } => {
            let callback_c_name = CString::new(fn_name.as_str())
                .map_err(|_| RuntimeError::InvalidBindingName { name: fn_name })?;
            let callback_result = invoke_native_callback::<ENABLE_DEV_FEATURES>(
                configuration,
                runtime_guard,
                &callback_c_name,
                arg0,
            );
            if release_handle_after {
                let _ = runtime_context.dec_active_handles();
            }
            callback_result?;
        }
        CompletionEvent::BootSettled { error } => {
            if !*is_boot_handle_released {
                *is_boot_handle_released = true;
                let _ = runtime_context.dec_active_handles();
            }
            if let Some(raw_detail) = error {
                let detail = if ENABLE_DEV_FEATURES {
                    maybe_rewrite_error(configuration, raw_detail)
                } else {
                    raw_detail
                };
                return Err(RuntimeError::BridgeFailure {
                    operation: "call_boot",
                    status: BridgeStatus::ErrJsException,
                    detail,
                });
            }
        }
        CompletionEvent::CheckExit => {}
    }
    Ok(())
}

#[cfg(feature = "event-loop")]
fn pump_completion_loop<const ENABLE_DEV_FEATURES: bool>(
    configuration: &AppConfig,
    runtime_guard: &RuntimeGuard,
    runtime_context: &HostRuntimeContext,
    completion_receiver: &std::sync::mpsc::Receiver<CompletionEvent>,
) -> Result<(), RuntimeError> {
    let mut is_boot_handle_released = false;
    let mut last_before_exit_epoch: Option<u64> = None;

    loop {
        while !runtime_context.is_exit_requested()
            && !runtime_context.is_hot_reload_requested()
            && runtime_context.active_handle_count() > 0
        {
            if let Some(pump_function) = crate::current_ui_loop_pump_fn() {
                let mut is_channel_disconnected = false;
                while !runtime_context.is_exit_requested()
                    && !runtime_context.is_hot_reload_requested()
                    && runtime_context.active_handle_count() > 0
                {
                    match completion_receiver.try_recv() {
                        Ok(event) => dispatch_completion_event::<ENABLE_DEV_FEATURES>(
                            event,
                            configuration,
                            runtime_guard,
                            runtime_context,
                            &mut is_boot_handle_released,
                        )?,
                        Err(std::sync::mpsc::TryRecvError::Empty) => break,
                        Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                            is_channel_disconnected = true;
                            break;
                        }
                    }
                }
                if is_channel_disconnected {
                    break;
                }
                if !runtime_context.is_exit_requested()
                    && !runtime_context.is_hot_reload_requested()
                    && runtime_context.active_handle_count() > 0
                    && !pump_function(Some(std::time::Duration::from_millis(16)))
                {
                    break;
                }
            } else {
                let Ok(event) = completion_receiver.recv() else {
                    break;
                };
                dispatch_completion_event::<ENABLE_DEV_FEATURES>(
                    event,
                    configuration,
                    runtime_guard,
                    runtime_context,
                    &mut is_boot_handle_released,
                )?;
            }
        }

        if runtime_context.is_exit_requested() || runtime_context.is_hot_reload_requested() {
            break;
        }

        let should_dispatch_before_exit = runtime_context.has_before_exit_hook()
            && !runtime_context.is_before_exit_in_flight()
            && last_before_exit_epoch
                .is_none_or(|previous| runtime_context.active_handle_increment_epoch() > previous);
        if should_dispatch_before_exit {
            last_before_exit_epoch = Some(runtime_context.begin_before_exit_guard());
            if let Err(error) = invoke_native_callback::<ENABLE_DEV_FEATURES>(
                configuration,
                runtime_guard,
                c"__dispatch_before_exit",
                0,
            ) {
                runtime_context.finish_before_exit_guard();
                return Err(error);
            }
            continue;
        }

        break;
    }

    if !runtime_context.is_exit_requested()
        && !runtime_context.is_hot_reload_requested()
        && runtime_context.has_exit_hook()
    {
        invoke_native_callback::<ENABLE_DEV_FEATURES>(
            configuration,
            runtime_guard,
            c"__dispatch_exit",
            0,
        )?;
    }

    Ok(())
}

#[cfg(feature = "event-loop")]
fn register_binding_entry(
    runtime_guard: &RuntimeGuard,
    binding_name: &str,
    operation: &'static str,
    register: impl FnOnce(*const c_char) -> BridgeStatus,
) -> Result<(), RuntimeError> {
    let binding_c_name =
        CString::new(binding_name).map_err(|_| RuntimeError::InvalidBindingName {
            name: binding_name.to_owned(),
        })?;
    let status = register(binding_c_name.as_ptr());
    if status != BridgeStatus::Ok {
        return Err(bridge_failure::<false>(
            runtime_guard,
            operation,
            status,
            None,
        ));
    }
    Ok(())
}

#[cfg(feature = "event-loop")]
const DEFAULT_UNCAUGHT_ERROR_MESSAGE: &str = "Uncaught error";

#[cfg(feature = "event-loop")]
unsafe extern "C" fn host_core_report_error(
    _callback_context: *mut c_void,
    argument_pointers: *const *const c_char,
    argument_lengths: *const usize,
    argument_count: usize,
) {
    // SAFETY: Follows the `HostStringsFn` C ABI contract.
    let decoded_arguments = unsafe {
        crate::registry::decode_c_string_args(argument_pointers, argument_lengths, argument_count)
    };
    let error_message = decoded_arguments
        .first()
        .map_or(DEFAULT_UNCAUGHT_ERROR_MESSAGE, std::borrow::Cow::as_ref);
    let mut standard_error = io::stderr().lock();
    let _ = writeln!(standard_error, "{error_message}");
}

#[cfg(feature = "event-loop")]
fn register_shared_core_bindings(
    runtime_guard: &RuntimeGuard,
    native_registry: *mut HermesNativeRegistry,
) -> Result<(), RuntimeError> {
    for (binding_name, callback) in [
        (
            "web_core_monotonic_us",
            crate::clock::host_monotonic_us as HostU64Fn,
        ),
        (
            "web_performance_time_origin_us",
            crate::clock::host_time_origin_us as HostU64Fn,
        ),
    ] {
        register_binding_entry(
            runtime_guard,
            binding_name,
            "register_u64_fn",
            |binding_c_name| {
                // SAFETY: `native_registry` is live and `binding_c_name` is nul-terminated.
                unsafe {
                    ttunlov_native_register_u64_fn(
                        native_registry,
                        binding_c_name,
                        Some(callback),
                        ptr::null_mut(),
                    )
                }
            },
        )?;
    }

    register_binding_entry(
        runtime_guard,
        "web_core_report_error",
        "register_strings_fn",
        |binding_c_name| {
            // SAFETY: `native_registry` is live and `binding_c_name` is nul-terminated.
            unsafe {
                ttunlov_native_register_strings_fn(
                    native_registry,
                    binding_c_name,
                    Some(host_core_report_error),
                    ptr::null_mut(),
                )
            }
        },
    )
}

#[cfg(feature = "event-loop")]
fn register_native_bindings(
    runtime_guard: &RuntimeGuard,
    native_registry: *mut HermesNativeRegistry,
    registry: &NativeRegistry,
) -> Result<(), RuntimeError> {
    register_shared_core_bindings(runtime_guard, native_registry)?;

    macro_rules! register_all_callbacks {
        ($iter_method:ident, $ffi_fn:ident, $operation:literal) => {
            for (binding_name, callback, callback_context) in registry.$iter_method() {
                register_binding_entry(
                    runtime_guard,
                    binding_name,
                    $operation,
                    |binding_c_name| {
                        // SAFETY: `native_registry` is live and `binding_c_name` is nul-terminated.
                        unsafe {
                            $ffi_fn(
                                native_registry,
                                binding_c_name,
                                Some(callback),
                                callback_context,
                            )
                        }
                    },
                )?;
            }
        };
    }

    register_all_callbacks!(
        iter_strings,
        ttunlov_native_register_strings_fn,
        "register_strings_fn"
    );
    register_all_callbacks!(iter_u64, ttunlov_native_register_u64_fn, "register_u64_fn");
    register_all_callbacks!(
        iter_string_rpc,
        ttunlov_native_register_string_rpc_fn,
        "register_string_rpc_fn"
    );
    register_all_callbacks!(
        iter_binary_rpc,
        ttunlov_native_register_binary_rpc_fn,
        "register_binary_rpc_fn"
    );

    for (binding_name, buffer_pointer, buffer_byte_length) in registry.iter_static_buffers() {
        register_binding_entry(
            runtime_guard,
            binding_name,
            "register_static_buffer",
            |binding_c_name| {
                // SAFETY: `native_registry` is live and `binding_c_name` is nul-terminated.
                unsafe {
                    ttunlov_native_register_static_buffer(
                        native_registry,
                        binding_c_name,
                        buffer_pointer,
                        buffer_byte_length,
                    )
                }
            },
        )?;
    }

    Ok(())
}

#[cfg(all(feature = "event-loop", feature = "sourcemap"))]
fn maybe_rewrite_error(configuration: &AppConfig, raw_detail: String) -> String {
    if configuration.embedded_sourcemap_data.is_null() || configuration.embedded_sourcemap_len == 0
    {
        return raw_detail;
    }
    // SAFETY: Caller of `run_with_bridge` guarantees `embedded_sourcemap_data` is valid
    // for `embedded_sourcemap_len` immutable bytes when non-null.
    let sourcemap_bytes = unsafe {
        slice::from_raw_parts(
            configuration.embedded_sourcemap_data,
            configuration.embedded_sourcemap_len,
        )
    };
    rewrite_stack_trace(&raw_detail, sourcemap_bytes).unwrap_or(raw_detail)
}

#[cfg(all(feature = "event-loop", not(feature = "sourcemap")))]
fn maybe_rewrite_error(_configuration: &AppConfig, raw_detail: String) -> String {
    raw_detail
}
