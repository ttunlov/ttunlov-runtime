//! Native dynamic library loading, C-ABI invocation, memory inspection, and
//! W^X-safe callbacks for `ttunlov:io/ffi`.

mod abi;

use std::collections::BTreeMap;
use std::ffi::CStr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};

use libloading::Library;
use serde::Deserialize;
use serde_json::{Value, json};
use ttunlov_host_runtime::event_loop::acquire_tokio_handle_and_guard;
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, RpcRequest, RpcResult,
    current_js_wake_notifier, define_host_channel,
};

use crate::abi::{
    FfiType, PreparedArg, allocate_callback_slot, invoke_c_function, parse_pointer_json,
    prepare_arguments, release_callback_slot,
};

const WAKE_CALLBACK_NAME: &str = "__dispatch_io_ffi_event";

struct LibraryEntry {
    library: Library,
}

struct NativeAllocationEntry {
    _bytes: Box<[u8]>,
}

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static LIBRARIES: OnceLock<HandleTable<Arc<LibraryEntry>>> = OnceLock::new();
static NEXT_CALLBACK_ID: AtomicU64 = AtomicU64::new(1);
static CALLBACK_SLOTS_BY_ID: LazyLock<Mutex<BTreeMap<u64, usize>>> =
    LazyLock::new(|| Mutex::new(BTreeMap::new()));
static ALLOCATIONS: OnceLock<HandleTable<NativeAllocationEntry>> = OnceLock::new();

fn libraries_table() -> &'static HandleTable<Arc<LibraryEntry>> {
    LIBRARIES.get_or_init(HandleTable::new)
}

fn allocations_table() -> &'static HandleTable<NativeAllocationEntry> {
    ALLOCATIONS.get_or_init(HandleTable::new)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SymbolLookupPayload {
    library_id: u64,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CallPayload {
    library_id: u64,
    symbol_name: String,
    parameters: Vec<String>,
    result: String,
    args: Vec<Value>,
    #[serde(default)]
    request_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateCallbackPayload {
    parameters: Vec<String>,
    result: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadMemoryPayload {
    pointer: Value,
    byte_length: usize,
    #[serde(default)]
    byte_offset: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PointerOffsetPayload {
    pointer: Value,
    #[serde(default)]
    byte_offset: usize,
}

struct PreparedCall {
    entry: Arc<LibraryEntry>,
    fn_ptr: usize,
    parameter_types: Vec<FfiType>,
    result_type: FfiType,
    prepared_args: Vec<PreparedArg>,
}

#[allow(clippy::unnecessary_wraps)]
fn ensure_desktop_platform() -> Result<(), InteropError> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        return Err(InteropError::new(
            "UnsupportedPlatformError",
            "ttunlov:io/ffi is only supported on desktop platforms (linux, macos, windows)",
        ));
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        Ok(())
    }
}

fn parse_signature(
    parameters: &[String],
    result: &str,
) -> Result<(Vec<FfiType>, FfiType), InteropError> {
    let mut parsed_params = Vec::with_capacity(parameters.len());
    for token in parameters {
        parsed_params.push(FfiType::parse(token)?);
    }
    let parsed_result = FfiType::parse(result)?;
    Ok((parsed_params, parsed_result))
}

fn lookup_symbol_address(library: &Library, symbol_name: &str) -> Result<usize, InteropError> {
    // SAFETY: We only inspect the raw symbol address without invoking it here.
    let symbol: libloading::Symbol<'_, *const ()> = unsafe { library.get(symbol_name.as_bytes()) }
        .map_err(|error| {
            InteropError::new(
                "FFIError",
                format!("Failed to resolve symbol '{symbol_name}': {error}"),
            )
        })?;
    Ok(*symbol as usize)
}

fn resolve_non_null_pointer(
    pointer: &Value,
    byte_offset: usize,
    action: &str,
) -> Result<usize, InteropError> {
    let base_addr = parse_pointer_json(pointer)?;
    if base_addr == 0 {
        return Err(InteropError::new(
            "FFIError",
            format!("Cannot {action} null pointer"),
        ));
    }
    base_addr
        .checked_add(byte_offset)
        .ok_or_else(|| InteropError::range_error("Pointer byte offset overflow"))
}

fn prepare_call(payload: &CallPayload) -> Result<PreparedCall, InteropError> {
    ensure_desktop_platform()?;
    let entry = libraries_table()
        .get_cloned(payload.library_id)
        .ok_or_else(|| InteropError::new("FFIError", "FFI library handle has been disposed"))?;
    let (parameter_types, result_type) = parse_signature(&payload.parameters, &payload.result)?;
    let fn_ptr = lookup_symbol_address(&entry.library, &payload.symbol_name)?;
    let prepared_args = prepare_arguments(&parameter_types, &payload.args)?;
    Ok(PreparedCall {
        entry,
        fn_ptr,
        parameter_types,
        result_type,
        prepared_args,
    })
}

fn handle_open_library(path: &str) -> RpcResult {
    ensure_desktop_platform()?;
    if path.is_empty() {
        return Err(InteropError::range_error(
            "Library path must be a non-empty string",
        ));
    }
    // SAFETY: Caller explicitly requested loading the shared library at `path`.
    let library = unsafe { Library::new(path) }.map_err(|error| {
        InteropError::new(
            "FFIError",
            format!("Failed to open shared library '{path}': {error}"),
        )
    })?;
    let library_id = libraries_table().insert(Arc::new(LibraryEntry { library }));
    Ok(json!({ "libraryId": library_id }))
}

fn handle_get_symbol_pointer(payload: &SymbolLookupPayload) -> RpcResult {
    let entry = libraries_table()
        .get_cloned(payload.library_id)
        .ok_or_else(|| InteropError::new("FFIError", "FFI library handle has been disposed"))?;
    let pointer = lookup_symbol_address(&entry.library, &payload.name)
        .ok()
        .filter(|&addr| addr != 0)
        .map(|addr| addr.to_string());
    Ok(json!({ "pointer": pointer }))
}

fn handle_call_sync(payload: &CallPayload) -> RpcResult {
    let mut call = prepare_call(payload)?;
    // SAFETY: Caller declared the C signature matching `payload.symbol_name` in `call.entry.library`.
    let value = unsafe {
        invoke_c_function(
            call.fn_ptr,
            &call.parameter_types,
            call.result_type,
            &mut call.prepared_args,
        )?
    };
    Ok(json!({ "value": value }))
}

fn handle_call_async(payload: &CallPayload) -> RpcResult {
    let mut call = prepare_call(payload)?;
    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let wake_notifier = current_js_wake_notifier();
    let request_id = payload.request_id;

    tokio_handle.spawn_blocking(move || {
        let _keep_alive = keep_alive_guard;
        // Keep `call.entry` (`Library`) alive for the entire duration of the off-thread C call.
        let _library_guard = call.entry;
        // SAFETY: Caller declared the C signature matching `call.fn_ptr` in `_library_guard.library`.
        let outcome = unsafe {
            invoke_c_function(
                call.fn_ptr,
                &call.parameter_types,
                call.result_type,
                &mut call.prepared_args,
            )
        };
        let event = match outcome {
            Ok(value) => json!({
                "requestId": request_id,
                "value": value,
            }),
            Err(error) => {
                let mut error_object = serde_json::Map::new();
                error_object.insert("name".to_owned(), json!(error.name));
                if let Some(code) = error.code {
                    error_object.insert("code".to_owned(), json!(code));
                }
                error_object.insert("message".to_owned(), json!(error.message));
                json!({
                    "requestId": request_id,
                    "error": Value::Object(error_object),
                })
            }
        };
        EVENT_QUEUE.push_serialized(wake_notifier.as_ref(), event.to_string(), request_id);
    });

    Ok(json!({}))
}

fn handle_create_callback(payload: &CreateCallbackPayload) -> RpcResult {
    ensure_desktop_platform()?;
    let (parameter_types, result_type) = parse_signature(&payload.parameters, &payload.result)?;
    let callback_id = NEXT_CALLBACK_ID.fetch_add(1, Ordering::Relaxed);
    let (slot_index, fn_ptr) = allocate_callback_slot(callback_id, parameter_types, result_type)?;
    lock_unpoisoned(&CALLBACK_SLOTS_BY_ID).insert(callback_id, slot_index);
    Ok(json!({
        "callbackId": callback_id,
        "pointer": fn_ptr.to_string(),
    }))
}

fn handle_read_cstring(payload: &PointerOffsetPayload) -> RpcResult {
    ensure_desktop_platform()?;
    let addr =
        resolve_non_null_pointer(&payload.pointer, payload.byte_offset, "read C string from")?;
    // SAFETY: Caller guarantees `addr` points to a valid NUL-terminated C string.
    let c_str = unsafe { CStr::from_ptr(addr as *const std::ffi::c_char) };
    Ok(json!({ "text": c_str.to_string_lossy() }))
}

fn handle_read_pointer(payload: &PointerOffsetPayload) -> RpcResult {
    ensure_desktop_platform()?;
    let addr =
        resolve_non_null_pointer(&payload.pointer, payload.byte_offset, "read pointer from")?;
    // SAFETY: Caller guarantees `addr` points to a readable `usize`-sized pointer slot.
    let target = unsafe { (addr as *const usize).read_unaligned() };
    let pointer = if target == 0 {
        Value::Null
    } else {
        Value::String(target.to_string())
    };
    Ok(json!({ "pointer": pointer }))
}

fn handle_allocate_memory(byte_length: usize) -> RpcResult {
    ensure_desktop_platform()?;
    if byte_length == 0 {
        return Err(InteropError::range_error(
            "Allocated memory byteLength must be greater than 0",
        ));
    }
    let bytes = vec![0u8; byte_length].into_boxed_slice();
    let pointer = bytes.as_ptr() as usize;
    let allocation_id = allocations_table().insert(NativeAllocationEntry { _bytes: bytes });
    Ok(json!({
        "allocationId": allocation_id,
        "pointer": pointer.to_string(),
        "byteLength": byte_length,
    }))
}

fn handle_io_ffi_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "open_library" => handle_open_library(request.str("path")?),
        "close_library" => {
            let _ = libraries_table().remove(request.u64("libraryId")?);
            Ok(json!({}))
        }
        "get_symbol_pointer" => handle_get_symbol_pointer(&request.into_deserialize()?),
        "call_sync" => handle_call_sync(&request.into_deserialize()?),
        "call_async" => handle_call_async(&request.into_deserialize()?),
        "create_callback" => handle_create_callback(&request.into_deserialize()?),
        "dispose_callback" => {
            let callback_id = request.u64("callbackId")?;
            if let Some(slot_index) = lock_unpoisoned(&CALLBACK_SLOTS_BY_ID).remove(&callback_id) {
                release_callback_slot(slot_index);
            }
            Ok(json!({}))
        }
        "read_cstring" => handle_read_cstring(&request.into_deserialize()?),
        "read_pointer" => handle_read_pointer(&request.into_deserialize()?),
        "allocate_memory" => {
            let byte_length = usize::try_from(request.u64("byteLength")?).map_err(|_| {
                InteropError::range_error("Allocated memory byteLength exceeds usize")
            })?;
            handle_allocate_memory(byte_length)
        }
        "free_memory" => {
            let _ = allocations_table().remove(request.u64("allocationId")?);
            Ok(json!({}))
        }
        other => Err(InteropError::type_error(format!(
            "Unknown io_ffi operation '{other}'"
        ))),
    }
}

fn handle_io_ffi_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    ensure_desktop_platform()?;
    let input_bytes = request.bytes;
    match request.operation {
        "read_bytes" => {
            let payload: ReadMemoryPayload = request.into_deserialize()?;
            let addr =
                resolve_non_null_pointer(&payload.pointer, payload.byte_offset, "read bytes from")?;
            if payload.byte_length == 0 {
                return Ok(Vec::new());
            }
            // SAFETY: Caller guarantees `[addr, addr + byte_length)` is readable memory.
            let slice =
                unsafe { core::slice::from_raw_parts(addr as *const u8, payload.byte_length) };
            Ok(slice.to_vec())
        }
        "write_bytes" => {
            let payload: PointerOffsetPayload = request.into_deserialize()?;
            let addr =
                resolve_non_null_pointer(&payload.pointer, payload.byte_offset, "write bytes to")?;
            if !input_bytes.is_empty() {
                // SAFETY: Caller guarantees `[addr, addr + input_bytes.len())` is writable memory.
                unsafe {
                    core::ptr::copy_nonoverlapping(
                        input_bytes.as_ptr(),
                        addr as *mut u8,
                        input_bytes.len(),
                    );
                }
            }
            Ok(Vec::new())
        }
        other => Err(InteropError::type_error(format!(
            "Unknown io_ffi binary operation '{other}'"
        ))),
    }
}

define_host_channel! {
    register_fn = ttunlov_register_io_ffi,
    binding_name = c"io_ffi_call",
    handler = handle_io_ffi_rpc,
    binary_binding_name = c"io_ffi_binary_call",
    binary_handler = handle_io_ffi_binary_rpc,
    event_queue = &EVENT_QUEUE,
}

#[cfg(test)]
mod tests;
