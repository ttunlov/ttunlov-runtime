//! Isolated C-ABI static library bridging `ttunlov_svelte_compiler` to the
//! vendored `rsvelte` compiler workspace.
//!
//! This crate lives in its own Cargo workspace so `rsvelte`'s forked `oxc` and
//! `unicode-id-start` dependencies never collide with the main `ttunlov_cli`
//! workspace lockfile.

use std::path::Path;
use std::slice;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    Declaration, ExportDefaultDeclarationKind, Expression, Statement, VariableDeclaration,
};
use oxc_codegen::Codegen;
use oxc_parser::Parser;
use oxc_semantic::SemanticBuilder;
use oxc_span::{GetSpan, SourceType};
use oxc_transformer::{TransformOptions, Transformer};
use rsvelte_kernel::computation::database::DocumentContext;
use rsvelte_kernel::computation::registry::Registry;
use rsvelte_kernel::diagnostics::Diagnostic;
use rsvelte_kernel::source::document::{Document, DocumentError};
use rsvelte_kernel::source::positions::{LineBreaks, LineIndex};
use rsvelte_svelte_compile::{
    CompileOptions, Development, Identified, ModuleCompileOptions, Target,
};
use rsvelte_svelte_typescript_projection::EmittedProjection;
use serde::{Deserialize, Serialize};

/// Owned UTF-8 byte buffer returned across the C ABI boundary.
#[repr(C)]
pub struct BridgeString {
    /// Pointer to heap-allocated UTF-8 bytes owned by this static library.
    pub pointer: *mut u8,
    /// Number of valid UTF-8 bytes at `pointer`.
    pub length: usize,
    /// Original `Vec<u8>` capacity required to free the buffer safely.
    pub capacity: usize,
}

const fn default_true() -> bool {
    true
}

#[derive(Deserialize)]
struct CompileRequest {
    filename: String,
    source: String,
    target: String,
    #[serde(default = "default_true")]
    inject_blitz_css: bool,
}

#[derive(Deserialize)]
struct SourceRequest {
    filename: String,
    source: String,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum BridgeResponse<T> {
    Ok { value: T },
    Err { error: BridgeError },
}

#[derive(Serialize)]
struct BridgeError {
    filename: String,
    line: u32,
    column: u32,
    message: String,
}

#[derive(Serialize)]
struct CompiledOutputPayload {
    code: String,
    sourcemap_json: String,
    scoped_css: Option<String>,
    scope_class: Option<String>,
}

#[derive(Serialize)]
struct VirtualTsxPayload {
    code: String,
    sourcemap_json: String,
}

#[derive(Serialize)]
struct ExtractedScriptsPayload {
    module_script: Option<String>,
    instance_script: Option<String>,
    props_type: Option<String>,
}

macro_rules! export_bridge_fn {
    ($(#[$meta:meta])* $fn_name:ident => $handler:path) => {
        $(#[$meta])*
        ///
        /// # Safety
        ///
        /// `request_pointer` must point to `request_length` readable bytes of valid UTF-8 JSON.
        /// The returned [`BridgeString`] must be freed once via [`rsvelte_bridge_free_string`].
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $fn_name(
            request_pointer: *const u8,
            request_length: usize,
        ) -> BridgeString {
            // SAFETY: Caller upholds that `request_pointer` is valid for `request_length` readable bytes.
            let request_bytes = unsafe { read_request_slice(request_pointer, request_length) };
            let response = $handler(request_bytes);
            serialize_response(&response)
        }
    };
}

export_bridge_fn!(
    /// Compiles a `.svelte` component for the requested target (`"client"` or `"server"`).
    rsvelte_bridge_compile_component => handle_compile_component
);
export_bridge_fn!(
    /// Compiles a `.svelte.ts` or `.svelte.js` module for the requested target.
    rsvelte_bridge_compile_module => handle_compile_module
);
export_bridge_fn!(
    /// Emits virtual TypeScript and a V3 source map for a `.svelte` component.
    rsvelte_bridge_project_tsx => handle_project_tsx
);
export_bridge_fn!(
    /// Extracts `<script module>`, `<script>`, and explicit `$props()` type metadata.
    rsvelte_bridge_extract_scripts => handle_extract_scripts
);

/// Releases a [`BridgeString`] previously returned by this static library.
///
/// # Safety
///
/// `value` must have been returned by one of the `rsvelte_bridge_*` entry points and
/// must not be freed more than once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rsvelte_bridge_free_string(value: BridgeString) {
    if value.pointer.is_null() {
        return;
    }
    // SAFETY: `value` was constructed by `String::into_bytes` in `serialize_response`
    // using the same allocator and has not been freed yet.
    let _ = unsafe { Vec::from_raw_parts(value.pointer, value.length, value.capacity) };
}

unsafe fn read_request_slice<'a>(request_pointer: *const u8, request_length: usize) -> &'a [u8] {
    if request_length == 0 || request_pointer.is_null() {
        return &[];
    }
    // SAFETY: Caller guarantees `request_pointer` is valid for `request_length` bytes.
    unsafe { slice::from_raw_parts(request_pointer, request_length) }
}

fn serialize_response<T: Serialize>(response: &BridgeResponse<T>) -> BridgeString {
    let json = serde_json::to_string(response).unwrap_or_else(|error| {
        format!(
            r#"{{"status":"err","error":{{"filename":"<bridge>","line":1,"column":1,"message":"failed to serialize response: {error}"}}}}"#
        )
    });
    let mut bytes = json.into_bytes();
    let pointer = bytes.as_mut_ptr();
    let length = bytes.len();
    let capacity = bytes.capacity();
    std::mem::forget(bytes);
    BridgeString {
        pointer,
        length,
        capacity,
    }
}

fn bridge_error(filename: &str, message: impl Into<String>) -> BridgeError {
    BridgeError {
        filename: filename.to_owned(),
        line: 1,
        column: 1,
        message: message.into(),
    }
}

fn parse_request<T: for<'de> Deserialize<'de>>(
    request_bytes: &[u8],
    context: &str,
) -> Result<T, BridgeError> {
    serde_json::from_slice(request_bytes)
        .map_err(|error| bridge_error("<bridge>", format!("invalid {context} request: {error}")))
}

fn handle_compile_component(request_bytes: &[u8]) -> BridgeResponse<CompiledOutputPayload> {
    let request: CompileRequest = match parse_request(request_bytes, "compile component") {
        Ok(request) => request,
        Err(error) => return BridgeResponse::Err { error },
    };

    let target = match parse_target(&request.target) {
        Ok(target) => target,
        Err(message) => {
            return BridgeResponse::Err {
                error: bridge_error(&request.filename, message),
            };
        }
    };

    let options = CompileOptions {
        filename: request.filename.clone(),
        generate: target,
        development: Development::default(),
        experimental_async: true,
        ..CompileOptions::default()
    };

    let compiled = match rsvelte_svelte_compile::compile(&request.source, &options) {
        Ok(compiled) => compiled,
        Err(diagnostic) => {
            return BridgeResponse::Err {
                error: diagnostic_to_bridge_error(&request.filename, &request.source, &diagnostic),
            };
        }
    };

    let scope_class = if compiled.css.is_some() {
        resolve_stylesheet_scope_class(&request.filename, &request.source)
    } else {
        None
    };

    let mut code = compiled.js.code;
    let mut sourcemap_json = compiled.js.map;
    let scoped_css = compiled.css.map(|stylesheet| stylesheet.code);
    if let Some(scoped_css_text) = scoped_css.as_deref()
        && !scoped_css_text.is_empty()
    {
        match target {
            Target::Client if request.inject_blitz_css => {
                (code, sourcemap_json) =
                    inject_blitz_css_hook(&code, &sourcemap_json, scoped_css_text);
            }
            Target::Client => {}
            Target::Server => {
                let hash = scope_class.as_deref().unwrap_or("svelte-css");
                (code, sourcemap_json) =
                    inject_server_css_registration(&code, &sourcemap_json, hash, scoped_css_text);
            }
        }
    }

    BridgeResponse::Ok {
        value: CompiledOutputPayload {
            code,
            sourcemap_json,
            scoped_css,
            scope_class,
        },
    }
}

fn handle_compile_module(request_bytes: &[u8]) -> BridgeResponse<CompiledOutputPayload> {
    let request: CompileRequest = match parse_request(request_bytes, "compile module") {
        Ok(request) => request,
        Err(error) => return BridgeResponse::Err { error },
    };

    let target = match parse_target(&request.target) {
        Ok(target) => target,
        Err(message) => {
            return BridgeResponse::Err {
                error: bridge_error(&request.filename, message),
            };
        }
    };

    let javascript_source = match strip_typescript_types(&request.filename, &request.source) {
        Ok(source) => source,
        Err(error) => return BridgeResponse::Err { error },
    };

    let options = ModuleCompileOptions {
        filename: request.filename.clone(),
        generate: target,
        experimental_async: true,
        ..ModuleCompileOptions::default()
    };

    match rsvelte_svelte_compile::compile_module(&javascript_source, &options) {
        Ok(compiled) => BridgeResponse::Ok {
            value: CompiledOutputPayload {
                code: compiled.js.code,
                sourcemap_json: compiled.js.map,
                scoped_css: None,
                scope_class: None,
            },
        },
        Err(diagnostic) => BridgeResponse::Err {
            error: diagnostic_to_bridge_error(&request.filename, &javascript_source, &diagnostic),
        },
    }
}

fn handle_project_tsx(request_bytes: &[u8]) -> BridgeResponse<VirtualTsxPayload> {
    let request: SourceRequest = match parse_request(request_bytes, "project tsx") {
        Ok(request) => request,
        Err(error) => return BridgeResponse::Err { error },
    };

    let document = match create_document(&request.filename, &request.source) {
        Ok(document) => document,
        Err(error) => return BridgeResponse::Err { error },
    };

    let mut registry = Registry::new();
    rsvelte_svelte_typescript_projection::register_artifacts(&mut registry);
    let context = DocumentContext::new(&document, registry.artifacts());

    match context.get::<EmittedProjection>() {
        Ok(projection) => {
            let sourcemap_json = projection.source_map(
                context.source_text(),
                context.lines(LineBreaks::Newline),
                source_basename(&request.filename),
            );
            BridgeResponse::Ok {
                value: VirtualTsxPayload {
                    code: projection.out.clone(),
                    sourcemap_json,
                },
            }
        }
        Err(diagnostic) => BridgeResponse::Err {
            error: diagnostic_to_bridge_error(&request.filename, &request.source, diagnostic),
        },
    }
}

fn handle_extract_scripts(request_bytes: &[u8]) -> BridgeResponse<ExtractedScriptsPayload> {
    let request: SourceRequest = match parse_request(request_bytes, "extract scripts") {
        Ok(request) => request,
        Err(error) => return BridgeResponse::Err { error },
    };

    let component = match rsvelte_svelte_syntax::parse::parse(&request.source) {
        Ok(component) => component,
        Err(parse_error) => {
            return BridgeResponse::Err {
                error: diagnostic_to_bridge_error(&request.filename, &request.source, &parse_error),
            };
        }
    };

    let module_script = component
        .module
        .as_ref()
        .map(|script| script.content.text(&request.source).to_owned());
    let instance_script = component
        .instance
        .as_ref()
        .map(|script| script.content.text(&request.source).to_owned());
    let props_type = instance_script
        .as_deref()
        .and_then(detect_explicit_props_type);

    BridgeResponse::Ok {
        value: ExtractedScriptsPayload {
            module_script,
            instance_script,
            props_type,
        },
    }
}

fn parse_target(target_name: &str) -> Result<Target, String> {
    match target_name {
        "client" => Ok(Target::Client),
        "server" => Ok(Target::Server),
        other => Err(format!("unsupported Svelte target: {other:?}")),
    }
}

fn create_document(filename: &str, source: &str) -> Result<Document, BridgeError> {
    Document::new(filename.to_owned(), source.to_owned()).map_err(
        |DocumentError::TooLarge(size)| {
            bridge_error(
                filename,
                format!("source is {size} bytes, too large for 32-bit positions"),
            )
        },
    )
}

fn diagnostic_to_bridge_error(
    filename: &str,
    source: &str,
    diagnostic: &Diagnostic,
) -> BridgeError {
    let line_index = LineIndex::new(source);
    let position = line_index.line_column(diagnostic.span.start_offset);
    BridgeError {
        filename: filename.to_owned(),
        line: position.line,
        column: position.column + 1,
        message: diagnostic.message.clone(),
    }
}

fn source_basename(filename: &str) -> &str {
    filename
        .rfind(['/', '\\'])
        .map_or(filename, |separator_index| &filename[separator_index + 1..])
}

fn resolve_stylesheet_scope_class(filename: &str, source: &str) -> Option<String> {
    let document = Document::new(filename.to_owned(), source.to_owned()).ok()?;
    let mut registry = Registry::new();
    rsvelte_svelte_compile::register(&mut registry);
    let context = DocumentContext::new(&document, registry.artifacts());
    context
        .get::<Identified>()
        .as_ref()
        .ok()
        .and_then(|identity| identity.stylesheet_hash.clone())
}

fn count_newlines(text: &str) -> usize {
    text.bytes().filter(|&byte| byte == b'\n').count()
}

fn json_quote(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_owned())
}

fn inject_blitz_css_hook(code: &str, sourcemap_json: &str, scoped_css: &str) -> (String, String) {
    let escaped_css = json_quote(scoped_css);
    let hook_statement = format!("globalThis.__ttunlov_register_component_css?.({escaped_css});");

    let insertion_offset = find_post_imports_offset(code);
    let inserted_line_index = count_newlines(&code[..insertion_offset]);

    let mut updated_code = String::with_capacity(code.len() + hook_statement.len() + 2);
    updated_code.push_str(&code[..insertion_offset]);
    if !updated_code.is_empty() && !updated_code.ends_with('\n') {
        updated_code.push('\n');
    }
    updated_code.push_str(&hook_statement);
    updated_code.push('\n');
    updated_code.push_str(&code[insertion_offset..]);

    let updated_sourcemap = shift_sourcemap_line(sourcemap_json, inserted_line_index);
    (updated_code, updated_sourcemap)
}

fn inject_server_css_registration(
    code: &str,
    sourcemap_json: &str,
    scope_class: &str,
    scoped_css: &str,
) -> (String, String) {
    let Some((export_start_offset, body_open_offset)) = find_server_component_offsets(code) else {
        return (code.to_owned(), sourcemap_json.to_owned());
    };

    let escaped_hash = json_quote(scope_class);
    let escaped_css = json_quote(scoped_css);
    let css_declaration =
        format!("const $$ttunlov_css = {{ hash: {escaped_hash}, code: {escaped_css} }};\n");
    let css_registration = "\n\t$$renderer.global.css.add($$ttunlov_css);";

    let declaration_line_index = count_newlines(&code[..export_start_offset]);
    let registration_line_index = count_newlines(&code[..body_open_offset]) + 2;

    let mut updated_code =
        String::with_capacity(code.len() + css_declaration.len() + css_registration.len());
    updated_code.push_str(&code[..export_start_offset]);
    updated_code.push_str(&css_declaration);
    updated_code.push_str(&code[export_start_offset..body_open_offset]);
    updated_code.push_str(css_registration);
    updated_code.push_str(&code[body_open_offset..]);

    let shifted_once = shift_sourcemap_line(sourcemap_json, declaration_line_index);
    let updated_sourcemap = shift_sourcemap_line(&shifted_once, registration_line_index);
    (updated_code, updated_sourcemap)
}

fn find_server_component_offsets(code: &str) -> Option<(usize, usize)> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, code, SourceType::mjs()).parse();
    for statement in &parsed.program.body {
        let Statement::ExportDefaultDeclaration(export_default) = statement else {
            continue;
        };
        let ExportDefaultDeclarationKind::FunctionDeclaration(function) =
            &export_default.declaration
        else {
            continue;
        };
        let body = function.body.as_ref()?;
        return Some((
            export_default.span.start as usize,
            body.span.start as usize + 1,
        ));
    }
    None
}

fn find_post_imports_offset(code: &str) -> usize {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, code, SourceType::mjs()).parse();
    let mut last_import_end: Option<usize> = None;
    for statement in &parsed.program.body {
        if matches!(statement, Statement::ImportDeclaration(_)) {
            last_import_end = Some(statement.span().end as usize);
        }
    }
    let Some(end_offset) = last_import_end else {
        return 0;
    };
    let tail = &code[end_offset..];
    if let Some(newline_index) = tail.find('\n') {
        end_offset + newline_index + 1
    } else {
        code.len()
    }
}

fn shift_sourcemap_line(sourcemap_json: &str, inserted_line_index: usize) -> String {
    let Ok(mut parsed_map) = serde_json::from_str::<serde_json::Value>(sourcemap_json) else {
        return sourcemap_json.to_owned();
    };
    let Some(mappings) = parsed_map
        .get("mappings")
        .and_then(serde_json::Value::as_str)
    else {
        return sourcemap_json.to_owned();
    };
    let mut lines: Vec<&str> = mappings.split(';').collect();
    let clamp_index = inserted_line_index.min(lines.len());
    lines.insert(clamp_index, "");
    parsed_map["mappings"] = serde_json::Value::String(lines.join(";"));
    serde_json::to_string(&parsed_map).unwrap_or_else(|_| sourcemap_json.to_owned())
}

fn strip_typescript_types(filename: &str, source: &str) -> Result<String, BridgeError> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, SourceType::ts()).parse();
    if let Some(first_error) = parsed.diagnostics.first() {
        let offset = first_error
            .labels
            .first()
            .map_or(0, oxc_span::LabeledSpan::offset);
        let position = LineIndex::new(source).line_column(offset);
        return Err(BridgeError {
            filename: filename.to_owned(),
            line: position.line,
            column: position.column + 1,
            message: first_error.to_string(),
        });
    }

    let mut program = parsed.program;
    let scoping = SemanticBuilder::new()
        .build(&program)
        .semantic
        .into_scoping();
    let transform_result = Transformer::new(
        &allocator,
        Path::new(filename),
        &TransformOptions::default(),
    )
    .build_with_scoping(scoping, &mut program);

    if let Some(first_error) = transform_result.diagnostics.first() {
        return Err(bridge_error(filename, first_error.to_string()));
    }

    Ok(Codegen::new().build(&program).code)
}

fn detect_explicit_props_type(script_source: &str) -> Option<String> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, script_source, SourceType::ts()).parse();
    for statement in &parsed.program.body {
        let declaration = match statement {
            Statement::VariableDeclaration(variable_declaration) => {
                Some(variable_declaration.as_ref())
            }
            Statement::ExportDeclaration(export_declaration) => {
                match &export_declaration.declaration {
                    Declaration::VariableDeclaration(variable_declaration) => {
                        Some(variable_declaration.as_ref())
                    }
                    _ => None,
                }
            }
            _ => None,
        };
        if let Some(variable_declaration) = declaration
            && let Some(props_type) =
                find_props_type_in_declaration(variable_declaration, script_source)
        {
            return Some(props_type);
        }
    }
    None
}

fn find_props_type_in_declaration(
    declaration: &VariableDeclaration<'_>,
    source: &str,
) -> Option<String> {
    for declarator in &declaration.declarations {
        let Some(Expression::CallExpression(call)) = &declarator.init else {
            continue;
        };
        let is_props_call = matches!(
            &call.callee,
            Expression::Identifier(identifier) if identifier.name.as_str() == "$props"
        );
        if !is_props_call {
            continue;
        }
        if let Some(annotation) = &declarator.type_annotation {
            let span = annotation.type_annotation.span();
            let candidate = source[span.start as usize..span.end as usize].trim();
            if !candidate.is_empty() {
                return Some(candidate.to_owned());
            }
        }
    }
    None
}
