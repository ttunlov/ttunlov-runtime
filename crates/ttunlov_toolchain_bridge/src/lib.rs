//! Isolated pure C-ABI `staticlib` bridge for `ttunlov:toolchain/*` engines.
//!
//! Exports only `ttunlov_toolchain_*` C-ABI symbols with zero dependency on
//! `ttunlov_host_runtime` or `ttunlov_interop`. During template assembly, internal
//! Rust symbols are localized so `libtoolchain_bridge.a` links cleanly alongside
//! `libhost_runtime.a` with zero symbol collisions and zero overhead when unused.

mod bundling;
mod compiling;
mod formatting;
mod linting;
mod packaging;
mod signing;
mod typechecking;

use std::fs;
use std::path::{Path, PathBuf};
use std::ptr;
use std::slice;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Deserialize;
use serde_json::json;
use ttunlov_api_reference::extractor::{SourceLanguage, extract_module_docs};
use ttunlov_compiler::frontend::FrontendError;

static STAGE_COUNTER: AtomicU64 = AtomicU64::new(0);

pub(crate) struct TempStageGuard {
    pub(crate) path: PathBuf,
}

impl TempStageGuard {
    pub(crate) fn create(prefix: &str) -> Result<Self, String> {
        let sequence = STAGE_COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let path = std::env::temp_dir().join(format!("ttunlov-{prefix}-{pid}-{sequence}"));
        fs::create_dir_all(&path).map_err(|error| {
            format!(
                "failed to create staging directory '{}': {error}",
                path.display()
            )
        })?;
        Ok(Self { path })
    }
}

impl Drop for TempStageGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

pub(crate) fn resolve_path(project_root: &Path, raw: &str) -> PathBuf {
    let candidate = PathBuf::from(raw);
    if candidate.is_absolute() {
        candidate
    } else {
        project_root.join(candidate)
    }
}

pub(crate) fn classify_frontend_error(
    error: &FrontendError,
    default_code: &'static str,
) -> (&'static str, String) {
    match error {
        FrontendError::ResolutionFailed { message } => ("ResolutionError", message.clone()),
        FrontendError::Io { .. } => ("IOError", error.to_string()),
        _ => (default_code, error.to_string()),
    }
}

pub(crate) fn coded_error_envelope(name: &str, code: &str, message: impl Into<String>) -> String {
    json!({
        "err": {
            "name": name,
            "code": code,
            "message": message.into(),
        }
    })
    .to_string()
}

pub(crate) fn type_error_envelope(message: impl Into<String>) -> String {
    json!({ "err": { "name": "TypeError", "message": message.into() } }).to_string()
}

pub(crate) fn parse_payload<T: for<'de> Deserialize<'de>>(payload_json: &str) -> Result<T, String> {
    serde_json::from_str(payload_json)
        .map_err(|error| type_error_envelope(format!("Invalid JSON payload: {error}")))
}

pub(crate) fn unknown_operation(channel: &str, operation: &str) -> String {
    type_error_envelope(format!("Unknown {channel} operation '{operation}'"))
}

pub(crate) fn canonicalize_project_root(
    project_root_raw: &str,
    error_name: &str,
) -> Result<PathBuf, String> {
    if project_root_raw.trim().is_empty() {
        return Err(type_error_envelope("projectRoot must be a non-empty path"));
    }
    let project_root = PathBuf::from(project_root_raw);
    fs::canonicalize(&project_root).map_err(|error| {
        coded_error_envelope(
            error_name,
            "IOError",
            format!(
                "Failed to resolve projectRoot '{}': {error}",
                project_root.display()
            ),
        )
    })
}

#[derive(Deserialize)]
struct SourceLanguagePayload {
    source: String,
    language: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LintPayload {
    source: String,
    language: String,
    file_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SymbolsPayload {
    source: String,
    language: String,
    module_path: Option<String>,
    #[serde(default)]
    is_declaration: bool,
}

fn write_envelope_output(envelope_json: String, out_ptr: *mut *mut u8, out_len: *mut usize) -> i32 {
    let mut bytes = envelope_json.into_bytes().into_boxed_slice();
    let len = bytes.len();
    let raw_ptr = bytes.as_mut_ptr();
    std::mem::forget(bytes);
    // SAFETY: Caller provides valid writable pointers for `out_ptr` and `out_len`.
    unsafe {
        *out_ptr = raw_ptr;
        *out_len = len;
    }
    0
}

unsafe fn dispatch_c_rpc(
    operation_ptr: *const u8,
    operation_len: usize,
    payload_ptr: *const u8,
    payload_len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
    handler: fn(&str, &str) -> String,
) -> i32 {
    if out_ptr.is_null() || out_len.is_null() {
        return -1;
    }
    let operation_bytes = if operation_len == 0 || operation_ptr.is_null() {
        &[]
    } else {
        // SAFETY: Caller guarantees `operation_ptr` is valid for `operation_len` bytes.
        unsafe { slice::from_raw_parts(operation_ptr, operation_len) }
    };
    let payload_bytes = if payload_len == 0 || payload_ptr.is_null() {
        &[]
    } else {
        // SAFETY: Caller guarantees `payload_ptr` is valid for `payload_len` bytes.
        unsafe { slice::from_raw_parts(payload_ptr, payload_len) }
    };
    let Ok(operation) = std::str::from_utf8(operation_bytes) else {
        return write_envelope_output(
            json!({ "err": { "name": "TypeError", "message": "Operation name is not valid UTF-8" } })
                .to_string(),
            out_ptr,
            out_len,
        );
    };
    let Ok(payload_json) = std::str::from_utf8(payload_bytes) else {
        return write_envelope_output(
            json!({ "err": { "name": "TypeError", "message": "Payload is not valid UTF-8" } })
                .to_string(),
            out_ptr,
            out_len,
        );
    };
    let envelope = handler(operation, payload_json);
    write_envelope_output(envelope, out_ptr, out_len)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FormatFilesPayload {
    entries: Vec<formatting::FileFormatEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LintFilesPayload {
    entries: Vec<linting::FileLintEntry>,
}

fn format_rpc_envelope(operation: &str, payload_json: &str) -> String {
    match operation {
        "format" => {
            let payload: SourceLanguagePayload = match parse_payload(payload_json) {
                Ok(payload) => payload,
                Err(envelope) => return envelope,
            };
            match formatting::format_source_by_language(&payload.source, &payload.language) {
                Ok(output) => json!({ "ok": { "output": output } }).to_string(),
                Err((name, message)) => {
                    json!({ "err": { "name": name, "message": message } }).to_string()
                }
            }
        }
        "format_files" | "check_files" => {
            let payload: FormatFilesPayload = match parse_payload(payload_json) {
                Ok(payload) => payload,
                Err(envelope) => return envelope,
            };
            let write_in_place = operation == "format_files";
            match formatting::format_files_parallel(&payload.entries, write_in_place) {
                Ok(results) => json!({ "ok": { "results": results } }).to_string(),
                Err((name, message)) => {
                    json!({ "err": { "name": name, "message": message } }).to_string()
                }
            }
        }
        _ => unknown_operation("toolchain_format", operation),
    }
}

fn lint_rpc_envelope(operation: &str, payload_json: &str) -> String {
    match operation {
        "lint" => {
            let payload: LintPayload = match parse_payload(payload_json) {
                Ok(payload) => payload,
                Err(envelope) => return envelope,
            };
            match linting::lint_source_by_language(
                &payload.source,
                &payload.language,
                payload.file_path.as_deref(),
            ) {
                Ok(diagnostics) => json!({ "ok": { "diagnostics": diagnostics } }).to_string(),
                Err((name, message)) => {
                    json!({ "err": { "name": name, "message": message } }).to_string()
                }
            }
        }
        "lint_files" => {
            let payload: LintFilesPayload = match parse_payload(payload_json) {
                Ok(payload) => payload,
                Err(envelope) => return envelope,
            };
            match linting::lint_files_parallel(&payload.entries) {
                Ok(results) => json!({ "ok": { "results": results } }).to_string(),
                Err((name, message)) => {
                    json!({ "err": { "name": name, "message": message } }).to_string()
                }
            }
        }
        _ => unknown_operation("toolchain_lint", operation),
    }
}

fn symbols_rpc_envelope(operation: &str, payload_json: &str) -> String {
    if operation != "extract" {
        return unknown_operation("toolchain_symbols", operation);
    }
    let payload: SymbolsPayload = match parse_payload(payload_json) {
        Ok(payload) => payload,
        Err(envelope) => return envelope,
    };
    let Some(language) = SourceLanguage::from_name(&payload.language, payload.is_declaration)
    else {
        return type_error_envelope(format!(
            "Unsupported symbol extraction language '{}'",
            payload.language
        ));
    };
    let relative_path = payload
        .module_path
        .as_deref()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| language.default_filename());
    match extract_module_docs(relative_path, language, &payload.source) {
        Ok(modules) => json!({ "ok": { "modules": modules } }).to_string(),
        Err(message) => {
            json!({ "err": { "name": "SymbolExtractionError", "message": message } }).to_string()
        }
    }
}

macro_rules! export_toolchain_rpc {
    ($(#[$meta:meta])* $fn_name:ident => $handler:path) => {
        $(#[$meta])*
        ///
        /// Caller must release `*out_ptr` / `*out_len` using [`ttunlov_toolchain_free_bytes`].
        ///
        /// # Safety
        ///
        /// `operation_ptr` and `payload_ptr` must be valid UTF-8 byte slices of their respective
        /// lengths, and `out_ptr` / `out_len` must be valid non-null writable pointers.
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $fn_name(
            operation_ptr: *const u8,
            operation_len: usize,
            payload_ptr: *const u8,
            payload_len: usize,
            out_ptr: *mut *mut u8,
            out_len: *mut usize,
        ) -> i32 {
            unsafe {
                dispatch_c_rpc(
                    operation_ptr,
                    operation_len,
                    payload_ptr,
                    payload_len,
                    out_ptr,
                    out_len,
                    $handler,
                )
            }
        }
    };
}

export_toolchain_rpc!(
    /// Executes a `ttunlov:toolchain/formatting` RPC and returns an allocated UTF-8 JSON envelope.
    ttunlov_toolchain_format_rpc => format_rpc_envelope
);
export_toolchain_rpc!(
    /// Executes a `ttunlov:toolchain/linting` RPC and returns an allocated UTF-8 JSON envelope.
    ttunlov_toolchain_lint_rpc => lint_rpc_envelope
);
export_toolchain_rpc!(
    /// Executes a `ttunlov:toolchain/symbols` RPC and returns an allocated UTF-8 JSON envelope.
    ttunlov_toolchain_symbols_rpc => symbols_rpc_envelope
);
export_toolchain_rpc!(
    /// Executes a `ttunlov:toolchain/packaging` RPC and returns an allocated UTF-8 JSON envelope.
    ttunlov_toolchain_packaging_rpc => packaging::dispatch_packaging_rpc
);
export_toolchain_rpc!(
    /// Executes a `ttunlov:toolchain/signing` RPC and returns an allocated UTF-8 JSON envelope.
    ttunlov_toolchain_signing_rpc => signing::dispatch_signing_rpc
);
export_toolchain_rpc!(
    /// Executes a `ttunlov:toolchain/typechecking` RPC and returns an allocated UTF-8 JSON envelope.
    ttunlov_toolchain_typechecking_rpc => typechecking::dispatch_typechecking_rpc
);
export_toolchain_rpc!(
    /// Executes a `ttunlov:toolchain/bundling` RPC and returns an allocated UTF-8 JSON envelope.
    ttunlov_toolchain_bundling_rpc => bundling::dispatch_bundling_rpc
);
export_toolchain_rpc!(
    /// Executes a `ttunlov:toolchain/compiling` RPC and returns an allocated UTF-8 JSON envelope.
    ttunlov_toolchain_compiling_rpc => compiling::dispatch_compiling_rpc
);

/// Frees a byte buffer previously allocated by a `ttunlov_toolchain_*_rpc` function.
///
/// # Safety
///
/// `ptr` and `len` must exactly match a buffer returned by `ttunlov_toolchain_*_rpc` and
/// must only be freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ttunlov_toolchain_free_bytes(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: Buffer was created via `Box::into_raw` (`into_boxed_slice` + `mem::forget`).
    let slice_ptr = ptr::slice_from_raw_parts_mut(ptr, len);
    unsafe {
        drop(Box::from_raw(slice_ptr));
    }
}
