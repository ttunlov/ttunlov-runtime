//! Native host-function registry backing the private `__native` JSI object.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::ffi::{CStr, c_char, c_void};
use std::fmt::{self, Write as _};
use std::ptr;
use std::slice;

use crate::error::RuntimeError;

/// C ABI callback receiving variadic UTF-8 string arguments from JavaScript.
///
/// Matches `ttunlov_host_fn_strings_v1` in `native/hermes-bridge/include/hermes_bridge.h`:
/// each `argument_pointers[index]` points to `argument_lengths[index]` UTF-8 bytes
/// (nul-terminated) valid strictly for the duration of the synchronous callback frame.
pub type HostStringsFn = unsafe extern "C" fn(
    callback_context: *mut c_void,
    argument_pointers: *const *const c_char,
    argument_lengths: *const usize,
    argument_count: usize,
);

/// C ABI callback receiving `u64` numeric arguments from JavaScript and returning a `u64`.
pub type HostU64Fn = unsafe extern "C" fn(
    callback_context: *mut c_void,
    arguments: *const u64,
    argument_count: usize,
) -> u64;

/// Status returned by a synchronous string-returning host RPC (`ttunlov_rpc_status_t`).
#[repr(C)]
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum RpcStatus {
    /// Return UTF-8 output buffer as a `jsi::String`.
    Ok = 0,
    /// Throw a JS `Error` with the returned UTF-8 message.
    ErrError = 1,
    /// Throw a JS `TypeError` with the returned UTF-8 message.
    ErrTypeError = 2,
    /// Throw a JS `RangeError` with the returned UTF-8 message.
    ErrRangeError = 3,
}

/// C ABI deallocator invoked by `hermes-bridge` after copying an RPC UTF-8 payload (`ttunlov_rpc_free_fn`).
pub type RpcFreeFn =
    unsafe extern "C" fn(free_context: *mut c_void, pointer: *mut c_char, byte_length: usize);

/// C ABI synchronous string-returning host RPC (`ttunlov_host_fn_string_rpc_v1`).
pub type HostStringRpcFn = unsafe extern "C" fn(
    callback_context: *mut c_void,
    argument_pointers: *const *const c_char,
    argument_lengths: *const usize,
    argument_count: usize,
    output_pointer: *mut *mut c_char,
    output_length: *mut usize,
    output_free: *mut Option<RpcFreeFn>,
    output_free_context: *mut *mut c_void,
) -> RpcStatus;

/// C ABI synchronous binary-buffer host RPC (`ttunlov_host_fn_binary_rpc_v1`).
pub type HostBinaryRpcFn = unsafe extern "C" fn(
    callback_context: *mut c_void,
    operation_utf8: *const c_char,
    operation_byte_length: usize,
    meta_json_utf8: *const c_char,
    meta_json_byte_length: usize,
    input_pointer: *const u8,
    input_byte_length: usize,
    output_pointer: *mut *mut u8,
    output_length: *mut usize,
    output_free: *mut Option<RpcFreeFn>,
    output_free_context: *mut *mut c_void,
) -> RpcStatus;

/// Transfers an owned Rust `Vec<u8>` into the output pointers of a [`HostBinaryRpcFn`].
///
/// # Safety
///
/// `output_pointer`, `output_length`, `output_free`, and `output_free_context` must each be
/// either null or valid writable pointers.
pub unsafe fn write_rpc_bytes(
    bytes: Vec<u8>,
    output_pointer: *mut *mut u8,
    output_length: *mut usize,
    output_free: *mut Option<RpcFreeFn>,
    output_free_context: *mut *mut c_void,
) {
    let boxed_bytes = bytes.into_boxed_slice();
    let byte_length = boxed_bytes.len();
    let raw_pointer = Box::into_raw(boxed_bytes).cast::<u8>();
    // SAFETY: Caller guarantees non-null output pointers are valid for writing.
    unsafe {
        if !output_pointer.is_null() {
            *output_pointer = raw_pointer;
        }
        if !output_length.is_null() {
            *output_length = byte_length;
        }
        if !output_free.is_null() {
            *output_free = Some(free_rpc_boxed_slice);
        }
        if !output_free_context.is_null() {
            *output_free_context = ptr::null_mut();
        }
    }
}

/// Transfers an owned Rust `String` into the output pointers of a [`HostStringRpcFn`].
///
/// # Safety
///
/// `output_pointer`, `output_length`, `output_free`, and `output_free_context` must each be
/// either null or valid writable pointers.
pub unsafe fn write_rpc_string(
    text: String,
    output_pointer: *mut *mut c_char,
    output_length: *mut usize,
    output_free: *mut Option<RpcFreeFn>,
    output_free_context: *mut *mut c_void,
) {
    // SAFETY: Caller guarantees output pointers are null or valid writable pointers, and
    // `*mut c_char` has the same representation as `*mut u8`.
    unsafe {
        write_rpc_bytes(
            text.into_bytes(),
            output_pointer.cast::<*mut u8>(),
            output_length,
            output_free,
            output_free_context,
        );
    }
}

unsafe extern "C" fn free_rpc_boxed_slice(
    _free_context: *mut c_void,
    pointer: *mut c_char,
    byte_length: usize,
) {
    if pointer.is_null() {
        return;
    }
    // SAFETY: `(pointer, byte_length)` was produced by `Box::into_raw(Box<[u8]>)` in `write_rpc_string`.
    let _ = unsafe {
        Box::from_raw(ptr::slice_from_raw_parts_mut(
            pointer.cast::<u8>(),
            byte_length,
        ))
    };
}

#[derive(Clone, Copy)]
struct Binding<Callback> {
    callback: Callback,
    callback_context: *mut c_void,
}

fn iter_bindings<Callback: Copy>(
    map: &BTreeMap<String, Binding<Callback>>,
) -> impl Iterator<Item = (&str, Callback, *mut c_void)> {
    map.iter()
        .map(|(name, binding)| (name.as_str(), binding.callback, binding.callback_context))
}

struct StaticBufferBinding {
    buffer_pointer: *const u8,
    buffer_byte_length: usize,
}

/// Registry collecting host bindings registered by `crates/ttunlov_*` capability crates.
#[derive(Default)]
pub struct NativeRegistry {
    strings: BTreeMap<String, Binding<HostStringsFn>>,
    u64_bindings: BTreeMap<String, Binding<HostU64Fn>>,
    string_rpc_bindings: BTreeMap<String, Binding<HostStringRpcFn>>,
    binary_rpc_bindings: BTreeMap<String, Binding<HostBinaryRpcFn>>,
    static_buffer_bindings: BTreeMap<String, StaticBufferBinding>,
}

impl NativeRegistry {
    /// Creates an empty native binding registry.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            strings: BTreeMap::new(),
            u64_bindings: BTreeMap::new(),
            string_rpc_bindings: BTreeMap::new(),
            binary_rpc_bindings: BTreeMap::new(),
            static_buffer_bindings: BTreeMap::new(),
        }
    }

    /// Registers a named variadic-string host callback, replacing any existing entry.
    pub fn register_strings(
        &mut self,
        name: impl Into<String>,
        callback: HostStringsFn,
        callback_context: *mut c_void,
    ) {
        self.strings.insert(
            name.into(),
            Binding {
                callback,
                callback_context,
            },
        );
    }

    /// Registers a named `u64`-argument host callback, replacing any existing entry.
    pub fn register_u64(
        &mut self,
        name: impl Into<String>,
        callback: HostU64Fn,
        callback_context: *mut c_void,
    ) {
        self.u64_bindings.insert(
            name.into(),
            Binding {
                callback,
                callback_context,
            },
        );
    }

    /// Registers a named synchronous string-returning host RPC callback.
    pub fn register_string_rpc(
        &mut self,
        name: impl Into<String>,
        callback: HostStringRpcFn,
        callback_context: *mut c_void,
    ) {
        self.string_rpc_bindings.insert(
            name.into(),
            Binding {
                callback,
                callback_context,
            },
        );
    }

    /// Registers a named synchronous binary-buffer host RPC callback.
    pub fn register_binary_rpc(
        &mut self,
        name: impl Into<String>,
        callback: HostBinaryRpcFn,
        callback_context: *mut c_void,
    ) {
        self.binary_rpc_bindings.insert(
            name.into(),
            Binding {
                callback,
                callback_context,
            },
        );
    }

    /// Registers a named zero-copy static read-only `ArrayBuffer` property.
    pub fn register_static_buffer(
        &mut self,
        name: impl Into<String>,
        buffer_pointer: *const u8,
        buffer_byte_length: usize,
    ) {
        self.static_buffer_bindings.insert(
            name.into(),
            StaticBufferBinding {
                buffer_pointer,
                buffer_byte_length,
            },
        );
    }

    /// Returns `true` if a host function or property with `name` is registered.
    #[must_use]
    pub fn contains(&self, name: &str) -> bool {
        self.strings.contains_key(name)
            || self.u64_bindings.contains_key(name)
            || self.string_rpc_bindings.contains_key(name)
            || self.binary_rpc_bindings.contains_key(name)
            || self.static_buffer_bindings.contains_key(name)
    }

    /// Returns the number of registered host bindings.
    #[must_use]
    pub fn len(&self) -> usize {
        self.strings.len()
            + self.u64_bindings.len()
            + self.string_rpc_bindings.len()
            + self.binary_rpc_bindings.len()
            + self.static_buffer_bindings.len()
    }

    /// Returns `true` if no host bindings are registered.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.strings.is_empty()
            && self.u64_bindings.is_empty()
            && self.string_rpc_bindings.is_empty()
            && self.binary_rpc_bindings.is_empty()
            && self.static_buffer_bindings.is_empty()
    }

    /// Invokes a registered variadic-string host callback by `name`.
    ///
    /// # Safety
    ///
    /// The registered callback and its `callback_context` pointer must be valid to invoke on the
    /// current thread.
    ///
    /// # Errors
    ///
    /// Returns [`RuntimeError::UnknownBinding`] if `name` has not been registered.
    pub unsafe fn call_strings(&self, name: &str, arguments: &[&str]) -> Result<(), RuntimeError> {
        let Some(binding) = self.strings.get(name) else {
            return Err(RuntimeError::UnknownBinding {
                name: name.to_owned(),
            });
        };

        let mut nul_terminated_buffers: Vec<Vec<u8>> = Vec::with_capacity(arguments.len());
        let mut byte_lengths: Vec<usize> = Vec::with_capacity(arguments.len());
        for argument in arguments {
            let mut buffer = Vec::with_capacity(argument.len() + 1);
            buffer.extend_from_slice(argument.as_bytes());
            buffer.push(0);
            byte_lengths.push(argument.len());
            nul_terminated_buffers.push(buffer);
        }
        let pointers: Vec<*const c_char> = nul_terminated_buffers
            .iter()
            .map(|buffer| buffer.as_ptr().cast::<c_char>())
            .collect();

        // SAFETY: `pointers` and `byte_lengths` remain live for the duration of the synchronous
        // call, each buffer is nul-terminated, and caller guarantees the callback is valid.
        unsafe {
            (binding.callback)(
                binding.callback_context,
                pointers.as_ptr(),
                byte_lengths.as_ptr(),
                arguments.len(),
            );
        }
        Ok(())
    }

    /// Returns an iterator over all registered binding names across all binding kinds.
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.strings
            .keys()
            .chain(self.u64_bindings.keys())
            .chain(self.string_rpc_bindings.keys())
            .chain(self.binary_rpc_bindings.keys())
            .chain(self.static_buffer_bindings.keys())
            .map(String::as_str)
    }

    /// Returns an iterator over all registered string `(name, callback, callback_context)` entries.
    pub fn iter_strings(&self) -> impl Iterator<Item = (&str, HostStringsFn, *mut c_void)> {
        iter_bindings(&self.strings)
    }

    /// Returns an iterator over all registered `u64` `(name, callback, callback_context)` entries.
    pub fn iter_u64(&self) -> impl Iterator<Item = (&str, HostU64Fn, *mut c_void)> {
        iter_bindings(&self.u64_bindings)
    }

    /// Returns an iterator over all registered string-RPC `(name, callback, callback_context)` entries.
    pub fn iter_string_rpc(&self) -> impl Iterator<Item = (&str, HostStringRpcFn, *mut c_void)> {
        iter_bindings(&self.string_rpc_bindings)
    }

    /// Returns an iterator over all registered binary-RPC `(name, callback, callback_context)` entries.
    pub fn iter_binary_rpc(&self) -> impl Iterator<Item = (&str, HostBinaryRpcFn, *mut c_void)> {
        iter_bindings(&self.binary_rpc_bindings)
    }

    /// Returns an iterator over all registered static buffer `(name, buffer_pointer, buffer_byte_length)` entries.
    pub fn iter_static_buffers(&self) -> impl Iterator<Item = (&str, *const u8, usize)> {
        self.static_buffer_bindings.iter().map(|(name, binding)| {
            (
                name.as_str(),
                binding.buffer_pointer,
                binding.buffer_byte_length,
            )
        })
    }

    /// Invokes a registered `u64` host callback by `name`.
    ///
    /// # Safety
    ///
    /// The registered callback and its `callback_context` pointer must be valid to invoke on the
    /// current thread.
    ///
    /// # Errors
    ///
    /// Returns [`RuntimeError::UnknownBinding`] if `name` has not been registered.
    pub unsafe fn call_u64(&self, name: &str, arguments: &[u64]) -> Result<u64, RuntimeError> {
        let Some(binding) = self.u64_bindings.get(name) else {
            return Err(RuntimeError::UnknownBinding {
                name: name.to_owned(),
            });
        };
        // SAFETY: `arguments` is a valid slice and caller guarantees the callback is valid.
        Ok(unsafe {
            (binding.callback)(
                binding.callback_context,
                arguments.as_ptr(),
                arguments.len(),
            )
        })
    }

    /// Converts a mutable reference into the opaque C ABI registry pointer.
    #[must_use]
    pub fn as_raw_ptr(&mut self) -> *mut c_void {
        (&raw mut *self).cast::<c_void>()
    }
}

impl fmt::Debug for NativeRegistry {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let binding_names: Vec<&str> = self.names().collect();
        formatter
            .debug_struct("NativeRegistry")
            .field("bindings", &binding_names)
            .finish()
    }
}

/// Decodes C ABI variadic UTF-8 string arguments from a [`HostStringsFn`] invocation.
///
/// Returns an empty `Vec` if `argument_count == 0`, `argument_pointers` is null, or
/// `argument_lengths` is null.
///
/// # Safety
///
/// When `argument_count > 0` and both pointers are non-null:
/// - `argument_pointers` must be valid for `argument_count` reads.
/// - `argument_lengths` must be valid for `argument_count` reads.
/// - Each non-null `argument_pointers[index]` must be valid for `argument_lengths[index]` byte
///   reads for `'a`.
#[must_use]
pub unsafe fn decode_c_string_args<'a>(
    argument_pointers: *const *const c_char,
    argument_lengths: *const usize,
    argument_count: usize,
) -> Vec<Cow<'a, str>> {
    if argument_count == 0 || argument_pointers.is_null() || argument_lengths.is_null() {
        return Vec::new();
    }

    // SAFETY: Caller guarantees `argument_pointers` and `argument_lengths` are valid for reads.
    let pointers = unsafe { slice::from_raw_parts(argument_pointers, argument_count) };
    // SAFETY: Caller guarantees `argument_lengths` is valid for `argument_count` reads.
    let byte_lengths = unsafe { slice::from_raw_parts(argument_lengths, argument_count) };

    let mut decoded_arguments = Vec::with_capacity(argument_count);
    for (&pointer, &byte_length) in pointers.iter().zip(byte_lengths.iter()) {
        if pointer.is_null() || byte_length == 0 {
            decoded_arguments.push(Cow::Borrowed(""));
            continue;
        }
        // SAFETY: Caller guarantees `pointer` is valid for `byte_length` bytes for `'a`.
        let utf8_bytes = unsafe { slice::from_raw_parts(pointer.cast::<u8>(), byte_length) };
        decoded_arguments.push(String::from_utf8_lossy(utf8_bytes));
    }
    decoded_arguments
}

unsafe fn decode_registration_arguments<'a>(
    native_registry: *mut c_void,
    name: *const c_char,
) -> Option<(&'a mut NativeRegistry, &'a str)> {
    if native_registry.is_null() || name.is_null() {
        return None;
    }
    // SAFETY: Caller guarantees `name` is a valid nul-terminated C string.
    let binding_name = unsafe { CStr::from_ptr(name) }.to_str().ok()?;
    // SAFETY: Caller guarantees `native_registry` points to an exclusively borrowed `NativeRegistry`.
    let registry = unsafe { &mut *native_registry.cast::<NativeRegistry>() };
    Some((registry, binding_name))
}

macro_rules! define_registry_c_export {
    ($doc:literal, $export_name:ident, $callback_type:ty, $method_name:ident) => {
        #[doc = $doc]
        ///
        /// # Safety
        ///
        /// - If `native_registry` is non-null, it must point to a valid, exclusively borrowed
        ///   [`NativeRegistry`] instance for the duration of this call.
        /// - If `name` is non-null, it must point to a valid nul-terminated C string.
        /// - `callback_context` must remain valid whenever `callback` is invoked.
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $export_name(
            native_registry: *mut c_void,
            name: *const c_char,
            callback: Option<$callback_type>,
            callback_context: *mut c_void,
        ) -> bool {
            let Some(callback) = callback else {
                return false;
            };
            // SAFETY: Caller upholds `decode_registration_arguments` pointer invariants.
            let Some((registry, binding_name)) =
                (unsafe { decode_registration_arguments(native_registry, name) })
            else {
                return false;
            };
            registry.$method_name(binding_name, callback, callback_context);
            true
        }
    };
}

define_registry_c_export!(
    "Registers a variadic-string host callback into an opaque [`NativeRegistry`] pointer across the C ABI.",
    ttunlov_registry_register_strings,
    HostStringsFn,
    register_strings
);
define_registry_c_export!(
    "Registers a `u64`-argument host callback into an opaque [`NativeRegistry`] pointer across the C ABI.",
    ttunlov_registry_register_u64,
    HostU64Fn,
    register_u64
);
define_registry_c_export!(
    "Registers a synchronous string-returning host RPC callback into an opaque [`NativeRegistry`] pointer across the C ABI.",
    ttunlov_registry_register_string_rpc,
    HostStringRpcFn,
    register_string_rpc
);
define_registry_c_export!(
    "Registers a synchronous binary-buffer host RPC callback into an opaque [`NativeRegistry`] pointer across the C ABI.",
    ttunlov_registry_register_binary_rpc,
    HostBinaryRpcFn,
    register_binary_rpc
);

/// Registers a zero-copy static read-only `ArrayBuffer` property across the C ABI.
///
/// Returns `0` on success, or `-1` if `native_registry` or `name` is null, or `name` is invalid UTF-8.
///
/// # Safety
///
/// `native_registry` must point to a live [`NativeRegistry`], `name` must be a valid nul-terminated
/// UTF-8 C string, and `buffer_pointer` must remain valid for `buffer_byte_length` immutable bytes
/// for the lifetime of the runtime.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ttunlov_registry_register_static_buffer(
    native_registry: *mut c_void,
    name: *const c_char,
    buffer_pointer: *const u8,
    buffer_byte_length: usize,
) -> i32 {
    if native_registry.is_null() || name.is_null() {
        return -1;
    }
    if buffer_byte_length > 0 && buffer_pointer.is_null() {
        return -1;
    }
    // SAFETY: Caller guarantees `name` is a valid nul-terminated C string.
    let Ok(name_str) = (unsafe { CStr::from_ptr(name) }).to_str() else {
        return -1;
    };
    // SAFETY: Caller guarantees `native_registry` points to a live `NativeRegistry`.
    let registry = unsafe { &mut *native_registry.cast::<NativeRegistry>() };
    registry.register_static_buffer(name_str, buffer_pointer, buffer_byte_length);
    0
}

/// Decodes a C ABI `u64` argument array from a [`HostU64Fn`] invocation.
///
/// Returns an empty slice when `argument_pointer` is null or `argument_count == 0`.
///
/// # Safety
///
/// When `argument_count > 0` and `argument_pointer` is non-null, it must be valid for
/// `argument_count` reads for `'a`.
#[must_use]
pub unsafe fn decode_u64_arguments<'a>(
    argument_pointer: *const u64,
    argument_count: usize,
) -> &'a [u64] {
    if argument_pointer.is_null() || argument_count == 0 {
        return &[];
    }
    // SAFETY: Caller guarantees `argument_pointer` is valid for `argument_count` reads for `'a`.
    unsafe { slice::from_raw_parts(argument_pointer, argument_count) }
}

/// Escapes `input` as the interior characters of a JSON double-quoted string (without quotes).
#[must_use]
pub fn escape_json_string(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len());
    for character in input.chars() {
        match character {
            '"' => escaped.push_str("\\\""),
            '\\' => escaped.push_str("\\\\"),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            '\x08' => escaped.push_str("\\b"),
            '\x0c' => escaped.push_str("\\f"),
            control if (control as u32) < 0x20 => {
                let _ = write!(escaped, "\\u{:04x}", control as u32);
            }
            other => escaped.push(other),
        }
    }
    escaped
}

/// Formats a `{"ok":<ok_json>}` RPC envelope without pulling `serde_json` into `host_runtime`.
#[must_use]
pub fn format_json_rpc_ok(ok_json: &str) -> String {
    let mut envelope = String::with_capacity(ok_json.len() + 8);
    envelope.push_str("{\"ok\":");
    envelope.push_str(ok_json);
    envelope.push('}');
    envelope
}

/// Decodes a UTF-8 slice from a `(pointer, byte_length)` C ABI pair, returning `""` if null/empty.
///
/// # Safety
///
/// When `pointer` is non-null and `byte_length > 0`, `pointer` must be valid for `byte_length` reads.
#[must_use]
pub unsafe fn decode_c_utf8_slice<'a>(pointer: *const c_char, byte_length: usize) -> Cow<'a, str> {
    if pointer.is_null() || byte_length == 0 {
        return Cow::Borrowed("");
    }
    // SAFETY: Caller guarantees `pointer` is valid for `byte_length` reads.
    let bytes = unsafe { slice::from_raw_parts(pointer.cast::<u8>(), byte_length) };
    String::from_utf8_lossy(bytes)
}

/// Decodes a raw byte slice from a `(pointer, byte_length)` C ABI pair, returning `&[]` if null/empty.
///
/// # Safety
///
/// When `pointer` is non-null and `byte_length > 0`, `pointer` must be valid for `byte_length` reads.
#[must_use]
pub unsafe fn decode_c_bytes<'a>(pointer: *const u8, byte_length: usize) -> &'a [u8] {
    if pointer.is_null() || byte_length == 0 {
        return &[];
    }
    // SAFETY: Caller guarantees `pointer` is valid for `byte_length` reads.
    unsafe { slice::from_raw_parts(pointer, byte_length) }
}

/// Raw C ABI input and output pointers for a [`HostStringRpcFn`] invocation.
#[derive(Clone, Copy)]
pub struct RawStringRpcBuffers {
    /// Array of UTF-8 argument pointers.
    pub argument_pointers: *const *const c_char,
    /// Array of UTF-8 argument byte lengths.
    pub argument_lengths: *const usize,
    /// Number of entries in `argument_pointers` and `argument_lengths`.
    pub argument_count: usize,
    /// Output pointer receiving the allocated UTF-8 response buffer.
    pub output_pointer: *mut *mut c_char,
    /// Output pointer receiving the response byte length.
    pub output_length: *mut usize,
    /// Output pointer receiving the release callback for the response buffer.
    pub output_free: *mut Option<RpcFreeFn>,
    /// Output pointer receiving the opaque context passed to `output_free`.
    pub output_free_context: *mut *mut c_void,
}

/// Raw C ABI input and output pointers for a [`HostBinaryRpcFn`] invocation.
#[derive(Clone, Copy)]
pub struct RawBinaryRpcBuffers {
    /// UTF-8 RPC operation name pointer.
    pub operation_utf8: *const c_char,
    /// Byte length of `operation_utf8`.
    pub operation_byte_length: usize,
    /// UTF-8 metadata JSON pointer.
    pub meta_json_utf8: *const c_char,
    /// Byte length of `meta_json_utf8`.
    pub meta_json_byte_length: usize,
    /// Raw binary input buffer pointer.
    pub input_pointer: *const u8,
    /// Byte length of `input_pointer`.
    pub input_byte_length: usize,
    /// Output pointer receiving the allocated response byte buffer.
    pub output_pointer: *mut *mut u8,
    /// Output pointer receiving the response byte length.
    pub output_length: *mut usize,
    /// Output pointer receiving the release callback for the response buffer.
    pub output_free: *mut Option<RpcFreeFn>,
    /// Output pointer receiving the opaque context passed to `output_free`.
    pub output_free_context: *mut *mut c_void,
}

/// Invokes a Rust string RPC handler and writes its UTF-8 JSON response into the C ABI output
/// parameters in `buffers`.
///
/// # Safety
///
/// All C ABI input and output pointers in `buffers` must uphold the [`HostStringRpcFn`] contract.
pub unsafe fn invoke_string_rpc_handler<F>(buffers: RawStringRpcBuffers, handler: F) -> RpcStatus
where
    F: FnOnce(&str, &str) -> String,
{
    // SAFETY: Caller guarantees argument arrays match `argument_count`.
    let arguments = unsafe {
        decode_c_string_args(
            buffers.argument_pointers,
            buffers.argument_lengths,
            buffers.argument_count,
        )
    };
    let operation = arguments.first().map_or("", AsRef::as_ref);
    let payload_json = arguments.get(1).map_or("", AsRef::as_ref);
    let response_json = handler(operation, payload_json);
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

/// Invokes a Rust binary RPC handler and writes either its `Ok(Vec<u8>)` output bytes or its
/// `Err((RpcStatus, String))` error message into the C ABI output parameters.
///
/// # Safety
///
/// All C ABI input and output pointers in `buffers` must uphold the [`HostBinaryRpcFn`] contract.
pub unsafe fn invoke_binary_rpc_handler<F>(buffers: RawBinaryRpcBuffers, handler: F) -> RpcStatus
where
    F: FnOnce(&str, &str, &[u8]) -> Result<Vec<u8>, (RpcStatus, String)>,
{
    // SAFETY: Input pointers uphold the `HostBinaryRpcFn` contract.
    let operation =
        unsafe { decode_c_utf8_slice(buffers.operation_utf8, buffers.operation_byte_length) };
    // SAFETY: Input pointers uphold the `HostBinaryRpcFn` contract.
    let meta_json =
        unsafe { decode_c_utf8_slice(buffers.meta_json_utf8, buffers.meta_json_byte_length) };
    // SAFETY: Input pointers uphold the `HostBinaryRpcFn` contract.
    let input_bytes = unsafe { decode_c_bytes(buffers.input_pointer, buffers.input_byte_length) };
    match handler(operation.as_ref(), meta_json.as_ref(), input_bytes) {
        Ok(output_bytes) => {
            // SAFETY: Output pointers uphold the `HostBinaryRpcFn` contract.
            unsafe {
                write_rpc_bytes(
                    output_bytes,
                    buffers.output_pointer,
                    buffers.output_length,
                    buffers.output_free,
                    buffers.output_free_context,
                );
            }
            RpcStatus::Ok
        }
        Err((status, message)) => {
            // SAFETY: Output pointers uphold the `HostBinaryRpcFn` contract.
            unsafe {
                write_rpc_bytes(
                    message.into_bytes(),
                    buffers.output_pointer,
                    buffers.output_length,
                    buffers.output_free,
                    buffers.output_free_context,
                );
            }
            status
        }
    }
}
