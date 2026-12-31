//! Build-time zero-Node Svelte 5 compiler and virtual TSX emitter for `ttunlov`.
//!
//! This crate wraps the vendored `rsvelte` Rust compiler through an isolated
//! staticlib C-ABI bridge (`rsvelte-bridge`) so its dependency graph stays
//! decoupled from `ttunlov_cli`. It is strictly a build-time dependency and is
//! never linked into compiled user binaries.

use std::error::Error;
use std::fmt;
use std::slice;

use serde::{Deserialize, Serialize};

/// Compilation target selecting between browser/Blitz client codegen and SSR server codegen.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub enum SvelteTarget {
    /// Emits client-side code importing runtime helpers from `"svelte/internal/client"`.
    Client,
    /// Emits server-side rendering code importing runtime helpers from `"svelte/internal/server"`.
    Server,
}

impl SvelteTarget {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Client => "client",
            Self::Server => "server",
        }
    }
}

/// Compiled ES module output produced from a `.svelte` component or `.svelte.ts` module.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct CompiledSvelteOutput {
    /// Compiled ES module JavaScript targeting either client or server Svelte runtime helpers.
    pub code: String,
    /// V3 JSON source map mapping generated JavaScript lines back to original source lines.
    pub sourcemap_json: String,
    /// Extracted, scoped CSS text when the `.svelte` component defines a `<style>` block.
    pub scoped_css: Option<String>,
    /// Deterministic `svelte-<hash>` scope class name when `<style>` is present.
    pub scope_class: Option<String>,
}

/// Virtual TypeScript output emitted for Stage 1 `tsrs` type-checking of a `.svelte` file.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct VirtualTsxOutput {
    /// Source-mapped TypeScript representation of the component scripts and template.
    pub code: String,
    /// V3 JSON source map mapping virtual TypeScript coordinates back to the `.svelte` source.
    pub sourcemap_json: String,
}

/// Error returned when parsing or compiling a `.svelte` component or `.svelte.ts` module fails.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SvelteCompileError {
    /// Logical filename being compiled.
    pub filename: String,
    /// One-based line number where the error occurred.
    pub line: u32,
    /// One-based column number where the error occurred.
    pub column: u32,
    /// Human-readable diagnostic message.
    pub message: String,
}

impl fmt::Display for SvelteCompileError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "{}:{}:{}: {}",
            self.filename, self.line, self.column, self.message
        )
    }
}

impl Error for SvelteCompileError {}

/// Extracted `<script module>` and `<script>` metadata from a `.svelte` component for
/// documentation generation.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct SvelteComponentScripts {
    /// Raw contents of `<script module>`, if present.
    pub module_script: Option<String>,
    /// Raw contents of the instance `<script>`, if present.
    pub instance_script: Option<String>,
    /// TypeScript type annotation on the component's `$props()` declaration, if explicitly typed.
    pub props_type: Option<String>,
}

/// Parses a `.svelte` component and returns its script blocks and `$props()` type annotation.
///
/// # Errors
///
/// Returns [`SvelteCompileError`] if the `.svelte` component markup cannot be parsed.
pub fn extract_svelte_scripts(
    filename: &str,
    source: &str,
) -> Result<SvelteComponentScripts, SvelteCompileError> {
    let request = SourceRequest { filename, source };
    invoke_bridge(&request, filename, ffi::rsvelte_bridge_extract_scripts)
}

/// Emits strict TypeScript and a V3 JSON source map for Stage 1 `tsrs` checking of `source`.
///
/// # Errors
///
/// Returns [`SvelteCompileError`] if the component cannot be parsed or projected.
pub fn emit_virtual_tsx(
    filename: &str,
    source: &str,
) -> Result<VirtualTsxOutput, SvelteCompileError> {
    let request = SourceRequest { filename, source };
    invoke_bridge(&request, filename, ffi::rsvelte_bridge_project_tsx)
}

/// Compiles a `.svelte` component for the specified [`SvelteTarget`].
///
/// For [`SvelteTarget::Client`], any non-empty scoped stylesheet is also registered
/// through `globalThis.__ttunlov_register_component_css?.(...)` immediately after
/// top-level imports so Blitz can register component styles without modifying
/// upstream `svelte/internal/client`.
///
/// # Errors
///
/// Returns [`SvelteCompileError`] if the component markup, script, or style fails to compile.
pub fn compile_svelte_component_for_target(
    filename: &str,
    source: &str,
    target: SvelteTarget,
) -> Result<CompiledSvelteOutput, SvelteCompileError> {
    let request = CompileRequest {
        filename,
        source,
        target: target.as_str(),
        inject_blitz_css: true,
    };
    invoke_bridge(&request, filename, ffi::rsvelte_bridge_compile_component)
}

/// Compiles a `.svelte` component for browser ES module bundling (`SvelteTarget::Client`)
/// without injecting Blitz's `globalThis.__ttunlov_register_component_css` hook so
/// extracted `scoped_css` can be emitted as standalone `.css` assets.
///
/// # Errors
///
/// Returns [`SvelteCompileError`] if the component markup, script, or style fails to compile.
pub fn compile_svelte_component_for_browser(
    filename: &str,
    source: &str,
) -> Result<CompiledSvelteOutput, SvelteCompileError> {
    let request = CompileRequest {
        filename,
        source,
        target: SvelteTarget::Client.as_str(),
        inject_blitz_css: false,
    };
    invoke_bridge(&request, filename, ffi::rsvelte_bridge_compile_component)
}

/// Compiles a `.svelte.ts` or `.svelte.js` runes module for the specified [`SvelteTarget`].
///
/// # Errors
///
/// Returns [`SvelteCompileError`] if the module fails to parse or lower runes.
pub fn compile_svelte_ts_module_for_target(
    filename: &str,
    source: &str,
    target: SvelteTarget,
) -> Result<CompiledSvelteOutput, SvelteCompileError> {
    let request = CompileRequest {
        filename,
        source,
        target: target.as_str(),
        inject_blitz_css: false,
    };
    invoke_bridge(&request, filename, ffi::rsvelte_bridge_compile_module)
}

#[derive(Serialize)]
struct CompileRequest<'a> {
    filename: &'a str,
    source: &'a str,
    target: &'static str,
    inject_blitz_css: bool,
}

#[derive(Serialize)]
struct SourceRequest<'a> {
    filename: &'a str,
    source: &'a str,
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum BridgeResponse<T> {
    Ok { value: T },
    Err { error: BridgeErrorPayload },
}

#[derive(Deserialize)]
struct BridgeErrorPayload {
    filename: String,
    line: u32,
    column: u32,
    message: String,
}

fn invoke_bridge<Request, Response>(
    request: &Request,
    filename: &str,
    bridge_entry_point: unsafe extern "C" fn(*const u8, usize) -> ffi::BridgeString,
) -> Result<Response, SvelteCompileError>
where
    Request: Serialize,
    Response: for<'de> Deserialize<'de>,
{
    let request_json = serde_json::to_vec(request).map_err(|error| SvelteCompileError {
        filename: filename.to_owned(),
        line: 1,
        column: 1,
        message: format!("failed to serialize rsvelte bridge request: {error}"),
    })?;

    // SAFETY: `request_json` is a valid contiguous byte buffer for the duration of the FFI call.
    let raw_response = unsafe { bridge_entry_point(request_json.as_ptr(), request_json.len()) };
    let response_text = copy_and_free_bridge_string(raw_response, filename)?;

    let parsed: BridgeResponse<Response> =
        serde_json::from_str(&response_text).map_err(|error| SvelteCompileError {
            filename: filename.to_owned(),
            line: 1,
            column: 1,
            message: format!("failed to decode rsvelte bridge response: {error}"),
        })?;

    match parsed {
        BridgeResponse::Ok { value } => Ok(value),
        BridgeResponse::Err { error } => Err(SvelteCompileError {
            filename: error.filename,
            line: error.line,
            column: error.column,
            message: error.message,
        }),
    }
}

fn copy_and_free_bridge_string(
    raw_string: ffi::BridgeString,
    filename: &str,
) -> Result<String, SvelteCompileError> {
    if raw_string.pointer.is_null() {
        return Err(SvelteCompileError {
            filename: filename.to_owned(),
            line: 1,
            column: 1,
            message: "rsvelte bridge returned a null response buffer".to_owned(),
        });
    }

    // SAFETY: `raw_string.pointer` is non-null and valid for `raw_string.length` bytes
    // allocated by `rsvelte_bridge` until `rsvelte_bridge_free_string` is called below.
    let copied_bytes =
        unsafe { slice::from_raw_parts(raw_string.pointer, raw_string.length) }.to_vec();

    // SAFETY: `raw_string` was returned by `rsvelte_bridge` and is freed exactly once here.
    unsafe { ffi::rsvelte_bridge_free_string(raw_string) };

    String::from_utf8(copied_bytes).map_err(|error| SvelteCompileError {
        filename: filename.to_owned(),
        line: 1,
        column: 1,
        message: format!("rsvelte bridge returned invalid UTF-8: {error}"),
    })
}

mod ffi {
    #[repr(C)]
    pub(crate) struct BridgeString {
        pub(crate) pointer: *mut u8,
        pub(crate) length: usize,
        pub(crate) capacity: usize,
    }

    unsafe extern "C" {
        pub(crate) fn rsvelte_bridge_compile_component(
            request_pointer: *const u8,
            request_length: usize,
        ) -> BridgeString;
        pub(crate) fn rsvelte_bridge_compile_module(
            request_pointer: *const u8,
            request_length: usize,
        ) -> BridgeString;
        pub(crate) fn rsvelte_bridge_project_tsx(
            request_pointer: *const u8,
            request_length: usize,
        ) -> BridgeString;
        pub(crate) fn rsvelte_bridge_extract_scripts(
            request_pointer: *const u8,
            request_length: usize,
        ) -> BridgeString;
        pub(crate) fn rsvelte_bridge_free_string(value: BridgeString);
    }
}
