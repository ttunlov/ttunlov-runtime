//! Dedicated `staticlib` export template crate aggregating `ttunlov_host_runtime`
//! (`hermes-bridge`, `linked-app-config`) and all linkable capability crates into a
//! single `libttunlov_host_template.a` archive for `lld --gc-sections` dead-stripping.

pub use ttunlov_app_dialogs::ttunlov_register_app_dialogs;
pub use ttunlov_app_display::ttunlov_register_app_display;
pub use ttunlov_app_pickers::ttunlov_register_app_pickers;
pub use ttunlov_app_theme::ttunlov_register_app_theme;
pub use ttunlov_app_tray::ttunlov_register_app_tray;
pub use ttunlov_app_window::{ttunlov_app_window_main_loop, ttunlov_register_app_window};
pub use ttunlov_async_locks::ttunlov_register_async_locks;
pub use ttunlov_compression::ttunlov_register_compression;
pub use ttunlov_concurrency_processes::ttunlov_register_concurrency_processes;
pub use ttunlov_concurrency_threads::ttunlov_register_concurrency_threads;
pub use ttunlov_crypto_ciphers::ttunlov_register_crypto_ciphers;
pub use ttunlov_crypto_digest::ttunlov_register_crypto_digest;
pub use ttunlov_crypto_random::ttunlov_register_crypto_random;
pub use ttunlov_host_runtime::{ttunlov_host_main, ttunlov_host_run_with_config};
pub use ttunlov_io_embedded::ttunlov_register_io_embedded;
pub use ttunlov_io_ffi::ttunlov_register_io_ffi;
pub use ttunlov_io_filesystem::ttunlov_register_io_filesystem;
pub use ttunlov_io_keyvalues::ttunlov_register_io_keyvalues;
pub use ttunlov_io_shell::ttunlov_register_io_shell;
pub use ttunlov_js_intl::ttunlov_register_js_intl;
pub use ttunlov_js_temporal::ttunlov_register_js_temporal;
pub use ttunlov_net_http::ttunlov_register_net_http;
pub use ttunlov_net_quic::ttunlov_register_net_quic;
pub use ttunlov_net_tcp::ttunlov_register_net_tcp;
pub use ttunlov_net_udp::ttunlov_register_net_udp;
pub use ttunlov_net_unix::ttunlov_register_net_unix;
pub use ttunlov_net_webrtc::ttunlov_register_net_webrtc;
pub use ttunlov_net_websocket::ttunlov_register_net_websocket;
pub use ttunlov_net_webtransport::ttunlov_register_net_webtransport;
pub use ttunlov_platform::{
    ttunlov_register_platform_environment, ttunlov_register_platform_operating_system,
    ttunlov_register_platform_path,
};
pub use ttunlov_runtime_channels::ttunlov_register_runtime_channels;
pub use ttunlov_runtime_lifecycle::ttunlov_register_runtime_lifecycle;
pub use ttunlov_runtime_process::ttunlov_register_runtime_process;
pub use ttunlov_text_highlight::ttunlov_register_text_highlight;
pub use ttunlov_web_blob::ttunlov_register_web_blob;
pub use ttunlov_web_cache::ttunlov_register_web_cache;
pub use ttunlov_web_console::ttunlov_register_web_console;
pub use ttunlov_web_fetch::ttunlov_register_web_fetch;
pub use ttunlov_web_navigator::ttunlov_register_web_navigator;
pub use ttunlov_web_timers::ttunlov_register_web_timers;
pub use ttunlov_web_url::ttunlov_register_web_url;
pub use ttunlov_web_urlpattern::ttunlov_register_web_urlpattern;
pub use ttunlov_web_webrtc::ttunlov_register_web_webrtc;
pub use ttunlov_web_websocket::ttunlov_register_web_websocket;
pub use ttunlov_web_webtransport::ttunlov_register_web_webtransport;

type ToolchainExternRpcFn = unsafe extern "C" fn(
    operation_ptr: *const u8,
    operation_len: usize,
    payload_ptr: *const u8,
    payload_len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32;

unsafe extern "C" {
    fn ttunlov_toolchain_free_bytes(ptr: *mut u8, len: usize);
}

unsafe fn dispatch_toolchain_rpc(
    extern_rpc: ToolchainExternRpcFn,
    default_error: &'static str,
    failure_message: &'static str,
    buffers: ttunlov_interop::__host_registry::RawStringRpcBuffers,
) -> ttunlov_interop::__host_registry::RpcStatus {
    use ttunlov_interop::__host_registry::{RpcStatus, decode_c_string_args, write_rpc_string};
    use ttunlov_interop::InteropError;

    // SAFETY: Caller guarantees argument arrays match `argument_count`.
    let arguments = unsafe {
        decode_c_string_args(
            buffers.argument_pointers,
            buffers.argument_lengths,
            buffers.argument_count,
        )
    };
    let operation_bytes = arguments.first().map_or(&[][..], |value| value.as_bytes());
    let payload_bytes = arguments.get(1).map_or(&[][..], |value| value.as_bytes());
    let mut out_ptr: *mut u8 = std::ptr::null_mut();
    let mut out_len: usize = 0;

    // SAFETY: Slices are valid for the duration of the synchronous FFI call and
    // `out_ptr`/`out_len` are valid writable stack pointers.
    let status = unsafe {
        extern_rpc(
            operation_bytes.as_ptr(),
            operation_bytes.len(),
            payload_bytes.as_ptr(),
            payload_bytes.len(),
            &raw mut out_ptr,
            &raw mut out_len,
        )
    };
    let response_json = if status != 0 || out_ptr.is_null() {
        InteropError::new(default_error, failure_message).to_json_envelope()
    } else {
        // SAFETY: Extern RPC returned an owned UTF-8 JSON buffer of length `out_len`.
        unsafe {
            let bytes = std::slice::from_raw_parts(out_ptr, out_len);
            let text = String::from_utf8_lossy(bytes).into_owned();
            ttunlov_toolchain_free_bytes(out_ptr, out_len);
            text
        }
    };
    // SAFETY: Output pointers are valid per the `HostStringRpcFn` contract.
    unsafe {
        write_rpc_string(
            response_json,
            buffers.output_pointer,
            buffers.output_length,
            buffers.output_free,
            buffers.output_free_context,
        );
    }
    RpcStatus::Ok
}

macro_rules! define_toolchain_bridge {
    (
        mod_name = $mod_name:ident,
        extern_rpc = $extern_rpc:ident,
        register_fn = $register_fn:ident,
        binding_name = $binding_name:literal,
        trampoline_fn = $trampoline_fn:ident,
        default_error = $default_error:literal,
        label = $label:literal
    ) => {
        mod $mod_name {
            use ttunlov_interop::__host_registry::{
                RpcFreeFn, RpcStatus, ttunlov_registry_register_string_rpc,
            };

            unsafe extern "C" {
                fn $extern_rpc(
                    operation_ptr: *const u8,
                    operation_len: usize,
                    payload_ptr: *const u8,
                    payload_len: usize,
                    out_ptr: *mut *mut u8,
                    out_len: *mut usize,
                ) -> i32;
            }

            unsafe extern "C" fn $trampoline_fn(
                _callback_context: *mut ::core::ffi::c_void,
                argument_pointers: *const *const ::core::ffi::c_char,
                argument_lengths: *const usize,
                argument_count: usize,
                output_pointer: *mut *mut ::core::ffi::c_char,
                output_length: *mut usize,
                output_free: *mut Option<RpcFreeFn>,
                output_free_context: *mut *mut ::core::ffi::c_void,
            ) -> RpcStatus {
                let buffers = ttunlov_interop::__host_registry::RawStringRpcBuffers {
                    argument_pointers,
                    argument_lengths,
                    argument_count,
                    output_pointer,
                    output_length,
                    output_free,
                    output_free_context,
                };
                // SAFETY: Caller upholds the `HostStringRpcFn` pointer contract.
                unsafe {
                    super::dispatch_toolchain_rpc(
                        $extern_rpc,
                        $default_error,
                        concat!("Toolchain ", $label, " bridge call failed"),
                        buffers,
                    )
                }
            }

            /// Registers the native toolchain RPC binding on `native_registry`.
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
                // SAFETY: Caller guarantees `native_registry` is valid and `$binding_name` is static.
                let _ = unsafe {
                    ttunlov_registry_register_string_rpc(
                        native_registry,
                        $binding_name.as_ptr(),
                        Some($trampoline_fn),
                        std::ptr::null_mut(),
                    )
                };
            }
        }
    };
}

define_toolchain_bridge! {
    mod_name = toolchain_formatting,
    extern_rpc = ttunlov_toolchain_format_rpc,
    register_fn = ttunlov_register_toolchain_formatting,
    binding_name = c"toolchain_formatting_call",
    trampoline_fn = host_toolchain_formatting_call,
    default_error = "FormatError",
    label = "formatting"
}

define_toolchain_bridge! {
    mod_name = toolchain_linting,
    extern_rpc = ttunlov_toolchain_lint_rpc,
    register_fn = ttunlov_register_toolchain_linting,
    binding_name = c"toolchain_linting_call",
    trampoline_fn = host_toolchain_linting_call,
    default_error = "LintError",
    label = "linting"
}

define_toolchain_bridge! {
    mod_name = toolchain_packaging,
    extern_rpc = ttunlov_toolchain_packaging_rpc,
    register_fn = ttunlov_register_toolchain_packaging,
    binding_name = c"toolchain_packaging_call",
    trampoline_fn = host_toolchain_packaging_call,
    default_error = "PackagingError",
    label = "packaging"
}

define_toolchain_bridge! {
    mod_name = toolchain_signing,
    extern_rpc = ttunlov_toolchain_signing_rpc,
    register_fn = ttunlov_register_toolchain_signing,
    binding_name = c"toolchain_signing_call",
    trampoline_fn = host_toolchain_signing_call,
    default_error = "SigningError",
    label = "signing"
}

define_toolchain_bridge! {
    mod_name = toolchain_symbols,
    extern_rpc = ttunlov_toolchain_symbols_rpc,
    register_fn = ttunlov_register_toolchain_symbols,
    binding_name = c"toolchain_symbols_call",
    trampoline_fn = host_toolchain_symbols_call,
    default_error = "SymbolExtractionError",
    label = "symbols"
}

define_toolchain_bridge! {
    mod_name = toolchain_bundling,
    extern_rpc = ttunlov_toolchain_bundling_rpc,
    register_fn = ttunlov_register_toolchain_bundling,
    binding_name = c"toolchain_bundling_call",
    trampoline_fn = host_toolchain_bundling_call,
    default_error = "BundleError",
    label = "bundling"
}

define_toolchain_bridge! {
    mod_name = toolchain_compiling,
    extern_rpc = ttunlov_toolchain_compiling_rpc,
    register_fn = ttunlov_register_toolchain_compiling,
    binding_name = c"toolchain_compiling_call",
    trampoline_fn = host_toolchain_compiling_call,
    default_error = "CompileError",
    label = "compiling"
}

define_toolchain_bridge! {
    mod_name = toolchain_typechecking,
    extern_rpc = ttunlov_toolchain_typechecking_rpc,
    register_fn = ttunlov_register_toolchain_typechecking,
    binding_name = c"toolchain_typechecking_call",
    trampoline_fn = host_toolchain_typechecking_call,
    default_error = "TypeCheckError",
    label = "typechecking"
}

pub use toolchain_bundling::ttunlov_register_toolchain_bundling;
pub use toolchain_compiling::ttunlov_register_toolchain_compiling;
pub use toolchain_formatting::ttunlov_register_toolchain_formatting;
pub use toolchain_linting::ttunlov_register_toolchain_linting;
pub use toolchain_packaging::ttunlov_register_toolchain_packaging;
pub use toolchain_signing::ttunlov_register_toolchain_signing;
pub use toolchain_symbols::ttunlov_register_toolchain_symbols;
pub use toolchain_typechecking::ttunlov_register_toolchain_typechecking;
