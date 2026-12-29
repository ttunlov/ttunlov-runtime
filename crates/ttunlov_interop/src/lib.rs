//! Unified Rust ↔ JS interop crate for `ttunlov` capability crates.
//!
//! - **Tier 1 (`json-channel` feature, enabled by default):** Unified `HostChannel` wire protocol
//!   (`{"ok":...}` / `{"err":{"name":...,"message":...}}`), typed [`RpcRequest`] extractors,
//!   [`InteropError`], and [`define_host_channel!`].
//! - **Tier 2 (always available, zero `serde`/`serde_json` overhead):** Safe hot-path `u64` and
//!   variadic-string primitive registration via [`define_direct_module!`] for crates such as
//!   `web_console`, `web_core`, `web_performance`, `web_scheduling`, and `web_timers`.

#[cfg(feature = "json-channel")]
pub mod error;
#[cfg(feature = "json-channel")]
pub mod request;
#[cfg(feature = "json-channel")]
pub mod response;

#[cfg(feature = "json-channel")]
pub use error::InteropError;
#[cfg(feature = "json-channel")]
pub use request::RpcRequest;
#[cfg(feature = "json-channel")]
pub use response::{
    BinaryRpcResult, RpcResult, dispatch_binary_channel, dispatch_json_channel, encode_binary_json,
    encode_json_result, format_bind_address, invoke_sync_callback,
};
pub use ttunlov_host_runtime::event_queue::JsEventQueue;
pub use ttunlov_host_runtime::handle_table::HandleTable;
pub use ttunlov_host_runtime::hex::{HexDecodeError, decode_hexadecimal, encode_hexadecimal};
pub use ttunlov_host_runtime::{
    JsWakeNotifier, current_js_wake_notifier, format_json_rpc_ok, is_worker_context,
    lock_unpoisoned,
};

#[doc(hidden)]
pub use ttunlov_host_runtime::registry as __host_registry;

/// Invokes a safe `fn(&[u64]) -> u64` Tier-2 handler from a C ABI `HostU64Fn` trampoline.
///
/// # Safety
///
/// When `argument_count > 0`, `argument_values` must be valid for `argument_count` `u64` reads.
#[must_use]
pub unsafe fn invoke_direct_u64_handler<F>(
    argument_values: *const u64,
    argument_count: usize,
    handler: F,
) -> u64
where
    F: FnOnce(&[u64]) -> u64,
{
    // SAFETY: Caller guarantees `argument_values` is valid for `argument_count` `u64` reads.
    let decoded = unsafe { __host_registry::decode_u64_arguments(argument_values, argument_count) };
    handler(decoded)
}

/// Invokes a safe `fn(&[&str])` Tier-2 handler from a C ABI `HostStringsFn` trampoline.
///
/// # Safety
///
/// When `argument_count > 0`, `argument_pointers` and `argument_byte_lengths` must each be valid
/// for `argument_count` entries pointing to readable UTF-8 byte slices.
pub unsafe fn invoke_direct_strings_handler<F>(
    argument_pointers: *const *const ::core::ffi::c_char,
    argument_byte_lengths: *const usize,
    argument_count: usize,
    handler: F,
) where
    F: FnOnce(&[&str]),
{
    // SAFETY: Caller guarantees pointer/length arrays match `argument_count`.
    let decoded = unsafe {
        __host_registry::decode_c_string_args(
            argument_pointers,
            argument_byte_lengths,
            argument_count,
        )
    };
    let borrowed: Vec<&str> = decoded.iter().map(AsRef::as_ref).collect();
    handler(&borrowed);
}

/// Defines a `#[unsafe(no_mangle)]` `ttunlov_register_*` C ABI function and safe Rust trampolines
/// for Tier-2 hot-path direct `u64` and variadic-string primitives.
///
/// - Each `u64_fns` entry takes `(c"binding_name", trampoline_ident, handler)` where
///   `handler: Fn(&[u64]) -> u64`.
/// - Each `string_fns` entry takes `(c"binding_name", trampoline_ident, handler)` where
///   `handler: Fn(&[&str])`.
/// - An optional `on_register = || { ... }` closure runs once per non-null registration.
#[macro_export]
macro_rules! define_direct_module {
    (
        register_fn = $register_fn:ident,
        $(on_register = $on_register:expr,)?
        $(u64_fns = [ $(($u64_name:expr, $u64_trampoline:ident, $u64_handler:expr)),* $(,)? ],)?
        $(string_fns = [ $(($str_name:expr, $str_trampoline:ident, $str_handler:expr)),* $(,)? ],)?
    ) => {
        /// Registers the Tier-2 direct native primitive bindings on `native_registry`.
        ///
        /// # Safety
        ///
        /// `native_registry` must be either null (no-op) or a valid pointer to a
        /// `ttunlov_host_runtime::NativeRegistry`.
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $register_fn(native_registry: *mut ::core::ffi::c_void) {
            if native_registry.is_null() {
                return;
            }
            $(($on_register)();)?
            $(
                $(
                    let binding_name: &::core::ffi::CStr = $u64_name;
                    // SAFETY: Caller guarantees `native_registry` is valid and `binding_name` is static.
                    let _ = unsafe {
                        $crate::__host_registry::ttunlov_registry_register_u64(
                            native_registry,
                            binding_name.as_ptr(),
                            Some($u64_trampoline),
                            ::core::ptr::null_mut(),
                        )
                    };
                )*
            )?
            $(
                $(
                    let binding_name: &::core::ffi::CStr = $str_name;
                    // SAFETY: Caller guarantees `native_registry` is valid and `binding_name` is static.
                    let _ = unsafe {
                        $crate::__host_registry::ttunlov_registry_register_strings(
                            native_registry,
                            binding_name.as_ptr(),
                            Some($str_trampoline),
                            ::core::ptr::null_mut(),
                        )
                    };
                )*
            )?
        }

        $(
            $(
                unsafe extern "C" fn $u64_trampoline(
                    _callback_context: *mut ::core::ffi::c_void,
                    argument_values: *const u64,
                    argument_count: usize,
                ) -> u64 {
                    let handler: fn(&[u64]) -> u64 = $u64_handler;
                    // SAFETY: Bridge upholds the `HostU64Fn` argument contract.
                    unsafe {
                        $crate::invoke_direct_u64_handler(
                            argument_values,
                            argument_count,
                            handler,
                        )
                    }
                }
            )*
        )?

        $(
            $(
                unsafe extern "C" fn $str_trampoline(
                    _callback_context: *mut ::core::ffi::c_void,
                    argument_pointers: *const *const ::core::ffi::c_char,
                    argument_byte_lengths: *const usize,
                    argument_count: usize,
                ) {
                    let handler: fn(&[&str]) = $str_handler;
                    // SAFETY: Bridge upholds the `HostStringsFn` argument contract.
                    unsafe {
                        $crate::invoke_direct_strings_handler(
                            argument_pointers,
                            argument_byte_lengths,
                            argument_count,
                            handler,
                        );
                    }
                }
            )*
        )?
    };
}

/// Defines a `#[unsafe(no_mangle)]` `ttunlov_register_*` C ABI function and its canonical
/// `HostChannel` JSON-RPC trampoline (and optional companion binary-RPC trampoline).
///
/// The JSON handler signature is `fn(&mut RpcRequest<'_>) -> RpcResult`.
/// The optional binary handler signature is `fn(&mut RpcRequest<'_>) -> BinaryRpcResult`.
#[cfg(feature = "json-channel")]
#[macro_export]
macro_rules! define_host_channel {
    (
        register_fn = $register_fn:ident,
        binding_name = $binding_name:expr,
        handler = $handler:expr,
        $(binary_binding_name = $binary_binding_name:expr, binary_handler = $binary_handler:expr,)?
        $(event_queue = $event_queue:expr,)?
        $(main_thread_only = ($mt_error:expr, $mt_module:expr),)?
        $(on_register = $on_register:expr,)?
    ) => {
        /// Registers the native `HostChannel` RPC binding(s) on `native_registry`.
        ///
        /// # Safety
        ///
        /// `native_registry` must be either null (no-op) or a valid pointer to a
        /// `ttunlov_host_runtime::NativeRegistry`.
        #[unsafe(no_mangle)]
        #[allow(clippy::too_many_lines)]
        pub unsafe extern "C" fn $register_fn(native_registry: *mut ::core::ffi::c_void) {
            #[allow(unused_mut, unused_assignments)]
            const MAIN_THREAD_ONLY: Option<(&str, &str)> = {
                let mut configured: Option<(&str, &str)> = None;
                $(configured = Some(($mt_error, $mt_module));)?
                configured
            };

            unsafe extern "C" fn json_trampoline(
                _callback_context: *mut ::core::ffi::c_void,
                argument_pointers: *const *const ::core::ffi::c_char,
                argument_lengths: *const usize,
                argument_count: usize,
                output_pointer: *mut *mut ::core::ffi::c_char,
                output_length: *mut usize,
                output_free: *mut Option<$crate::__host_registry::RpcFreeFn>,
                output_free_context: *mut *mut ::core::ffi::c_void,
            ) -> $crate::__host_registry::RpcStatus {
                // SAFETY: Caller guarantees argument arrays match `argument_count`.
                let arguments = unsafe {
                    $crate::__host_registry::decode_c_string_args(
                        argument_pointers,
                        argument_lengths,
                        argument_count,
                    )
                };
                let operation = arguments.first().map_or("", ::core::convert::AsRef::as_ref);
                let payload_json = arguments.get(1).map_or("", ::core::convert::AsRef::as_ref);

                let response_json = 'dispatch: {
                    if let Some((mt_error, mt_module)) = MAIN_THREAD_ONLY
                        && $crate::is_worker_context()
                    {
                        break 'dispatch $crate::InteropError::new(
                            mt_error,
                            format!("{mt_module} APIs may only be called from the main runtime thread"),
                        )
                        .to_json_envelope();
                    }
                    $(
                        if operation == "drain_events" {
                            break 'dispatch $crate::format_json_rpc_ok(&($event_queue).drain_json_array());
                        }
                    )?
                    $crate::dispatch_json_channel(operation, payload_json, $handler)
                };

                // SAFETY: Output pointers are valid per the `HostStringRpcFn` contract.
                unsafe {
                    $crate::__host_registry::write_rpc_string(
                        response_json,
                        output_pointer,
                        output_length,
                        output_free,
                        output_free_context,
                    );
                }
                $crate::__host_registry::RpcStatus::Ok
            }

            $(
                unsafe extern "C" fn binary_trampoline(
                    _callback_context: *mut ::core::ffi::c_void,
                    operation_utf8: *const ::core::ffi::c_char,
                    operation_byte_length: usize,
                    meta_json_utf8: *const ::core::ffi::c_char,
                    meta_json_byte_length: usize,
                    input_pointer: *const u8,
                    input_byte_length: usize,
                    output_pointer: *mut *mut u8,
                    output_length: *mut usize,
                    output_free: *mut Option<$crate::__host_registry::RpcFreeFn>,
                    output_free_context: *mut *mut ::core::ffi::c_void,
                ) -> $crate::__host_registry::RpcStatus {
                    let dispatch = |operation: &str, meta_json: &str, input_bytes: &[u8]| {
                        if let Some((mt_error, mt_module)) = MAIN_THREAD_ONLY
                            && $crate::is_worker_context()
                        {
                            return Err((
                                $crate::__host_registry::RpcStatus::ErrError,
                                $crate::InteropError::new(
                                    mt_error,
                                    format!(
                                        "{mt_module} APIs may only be called from the main runtime thread"
                                    ),
                                )
                                .to_json_envelope(),
                            ));
                        }
                        $crate::dispatch_binary_channel(
                            operation,
                            meta_json,
                            input_bytes,
                            $binary_handler,
                        )
                    };
                    // SAFETY: Caller upholds the `HostBinaryRpcFn` pointer contract.
                    unsafe {
                        $crate::__host_registry::invoke_binary_rpc_handler(
                            operation_utf8,
                            operation_byte_length,
                            meta_json_utf8,
                            meta_json_byte_length,
                            input_pointer,
                            input_byte_length,
                            output_pointer,
                            output_length,
                            output_free,
                            output_free_context,
                            dispatch,
                        )
                    }
                }
            )?

            if native_registry.is_null() {
                return;
            }
            $(($on_register)();)?
            let binding_pointer = $binding_name.as_ptr();
            // SAFETY: Caller guarantees `native_registry` is valid and `binding_pointer` is static.
            let _ = unsafe {
                $crate::__host_registry::ttunlov_registry_register_string_rpc(
                    native_registry,
                    binding_pointer,
                    Some(json_trampoline),
                    ::core::ptr::null_mut(),
                )
            };
            $(
                let binary_binding_pointer = $binary_binding_name.as_ptr();
                // SAFETY: Caller guarantees `native_registry` is valid and `binary_binding_pointer` is static.
                let _ = unsafe {
                    $crate::__host_registry::ttunlov_registry_register_binary_rpc(
                        native_registry,
                        binary_binding_pointer,
                        Some(binary_trampoline),
                        ::core::ptr::null_mut(),
                    )
                };
            )?
        }
    };
}

#[cfg(test)]
mod tests;
