//! Multi-entry browser ES module bundler built on `rolldown` and `ttunlov_svelte_compiler`.
//!
//! Compiles `.svelte` components with `SvelteTarget::Client` (omitting Blitz CSS hooks so
//! scoped stylesheets emit as real content-hashed `.css` assets), inlines pure-TS `ttunlov:*`
//! modules, rejects native-only `ttunlov:*` modules, and produces an asset + entry manifest
//! suitable for SPA and hybrid-MPA serving or static output.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use oxc_allocator::Allocator;
use oxc_ast::ast::{CallExpression, Expression, ImportDeclarationSpecifier, Statement};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType};
use rolldown::{
    Bundler, BundlerOptions, InputItem, ModuleType, OutputFormat, Platform, RawMinifyOptions,
    SourceMapType,
};
use rolldown_common::{Output, side_effects::HookSideEffects};
use rolldown_plugin::{
    HookLoadArgs, HookLoadOutput, HookLoadReturn, HookResolveIdArgs, HookResolveIdOutput,
    HookResolveIdReturn, HookUsage, Plugin, PluginContext, SharedLoadPluginContext,
};
use ttunlov_svelte_compiler::{
    SvelteTarget, compile_svelte_component_for_browser, compile_svelte_ts_module_for_target,
};

use crate::frontend::{FrontendError, shared_rolldown_runtime};
use crate::importmap::ImportMap;
use crate::lowering::{OXC_RUNTIME_HELPER_PREFIX, resolve_oxc_runtime_helper};
use crate::stdlib::{
    SVELTE_CLIENT_ENTRY_WRAPPER_JS, SvelteModuleResolution, lookup_internal_shim_js,
    lookup_vendored_svelte_file, resolve_builtin_module, resolve_internal_shim_relative,
    resolve_svelte_specifier, resolve_vendored_svelte_relative, scoped_module_capability,
};

/// Configuration options for [`bundle_browser_in_project`].
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct BrowserBundleOptions {
    /// Minify emitted JavaScript and CSS chunks.
    pub minify: bool,
    /// Emit `.js.map` Source Map v3 assets alongside JS chunks.
    pub emit_source_map: bool,
    /// Optional public URL prefix (defaults to `"/"`).
    pub public_path: Option<String>,
}

/// A single emitted JS, CSS, or source-map asset from [`bundle_browser_in_project`].
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BrowserBundleAsset {
    /// Relative output path within the bundle (e.g. `"main-abc123.js"` or `"assets/main-def456.css"`).
    pub file_path: String,
    /// Raw bytes of the emitted asset.
    pub bytes: Vec<u8>,
    /// MIME content type for HTTP serving.
    pub content_type: String,
    /// `true` when this asset is a top-level entry JavaScript module.
    pub is_entry: bool,
    /// `true` when this asset is a `.map` source map file.
    pub is_source_map: bool,
}

/// Per-entry manifest mapping a logical entry name to its emitted script, stylesheets, and preloads.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BrowserBundleEntry {
    /// Relative output path of this entry's JavaScript module.
    pub script_path: String,
    /// Ordered relative output paths of CSS stylesheets required by this entry.
    pub style_paths: Vec<String>,
    /// Relative output paths of statically imported shared JS chunks (for `modulepreload`).
    pub preload_paths: Vec<String>,
}

/// Complete in-memory result returned by [`bundle_browser_in_project`].
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BrowserBundleOutput {
    /// All emitted JS, CSS, and source-map assets.
    pub assets: Vec<BrowserBundleAsset>,
    /// Per-entry manifest keyed by logical entry name.
    pub entries: BTreeMap<String, BrowserBundleEntry>,
    /// Canonical filesystem paths of all transitive source and config files read during bundling.
    pub input_files: Vec<String>,
}

fn lock_unpoisoned<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn has_extension(file_path: &str, expected: &str) -> bool {
    Path::new(file_path)
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case(expected))
}

fn infer_asset_content_type(file_path: &str) -> &'static str {
    if has_extension(file_path, "js") || has_extension(file_path, "mjs") {
        "text/javascript; charset=utf-8"
    } else if has_extension(file_path, "css") {
        "text/css; charset=utf-8"
    } else if has_extension(file_path, "map") || has_extension(file_path, "json") {
        "application/json; charset=utf-8"
    } else if has_extension(file_path, "svg") {
        "image/svg+xml"
    } else if has_extension(file_path, "wasm") {
        "application/wasm"
    } else {
        "application/octet-stream"
    }
}

fn content_hash_hex8(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &byte in bytes {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    let folded = (hash ^ (hash >> 32)) & 0xffff_ffff;
    format!("{:08x}", u32::try_from(folded).unwrap_or(0))
}

fn format_public_path(public_path: &str, relative_file: &str) -> String {
    let trimmed_file = relative_file.trim_start_matches('/');
    if public_path.is_empty() {
        return trimmed_file.to_owned();
    }
    let normalized_prefix = if public_path.ends_with('/') {
        public_path.to_owned()
    } else {
        format!("{public_path}/")
    };
    format!("{normalized_prefix}{trimmed_file}")
}

#[derive(Debug)]
struct TtunlovBrowserPlugin {
    project_root: PathBuf,
    import_map: ImportMap,
    extracted_css: Arc<Mutex<HashMap<String, String>>>,
    input_files: Arc<Mutex<BTreeSet<PathBuf>>>,
}

impl TtunlovBrowserPlugin {
    fn record_input(&self, path: &Path) {
        let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        lock_unpoisoned(&self.input_files).insert(canonical);
    }

    fn resolve_ttunlov_specifier(specifier: &str) -> HookResolveIdReturn {
        if !specifier.starts_with("ttunlov:") {
            return Ok(None);
        }
        if resolve_builtin_module(specifier).is_some() {
            return Ok(Some(HookResolveIdOutput {
                id: format!("\0{specifier}").into(),
                side_effects: Some(HookSideEffects::False),
                ..HookResolveIdOutput::default()
            }));
        }
        Err(std::io::Error::other(format!(
            "Unknown ttunlov:* module specifier \"{specifier}\""
        ))
        .into())
    }

    fn resolve_virtual_relative(specifier: &str, importer: &str) -> Option<HookResolveIdOutput> {
        if !(specifier.starts_with("./") || specifier.starts_with("../")) {
            return None;
        }
        if let Some(importer_relative) = importer.strip_prefix("\0stdlib/")
            && let Some(resolved_relative) =
                resolve_internal_shim_relative(importer_relative, specifier)
        {
            return Some(HookResolveIdOutput {
                id: format!("\0stdlib/{resolved_relative}").into(),
                ..HookResolveIdOutput::default()
            });
        }
        let maybe_svelte_relative = if importer == "\0svelte-entry:client" {
            Some("index-client.js")
        } else {
            importer.strip_prefix("\0svelte-src:client/")
        };
        if let Some(importer_relative) = maybe_svelte_relative
            && let Some(resolved_relative) =
                resolve_vendored_svelte_relative(importer_relative, specifier)
        {
            return Some(HookResolveIdOutput {
                id: format!("\0svelte-src:client/{resolved_relative}").into(),
                ..HookResolveIdOutput::default()
            });
        }
        None
    }

    fn resolve_svelte(specifier: &str) -> Option<HookResolveIdOutput> {
        let resolved = resolve_svelte_specifier(specifier, SvelteTarget::Client)?;
        Some(match resolved {
            SvelteModuleResolution::VendoredFile(relative_path) => HookResolveIdOutput {
                id: format!("\0svelte-src:client/{relative_path}").into(),
                ..HookResolveIdOutput::default()
            },
            SvelteModuleResolution::ClientEntryWrapper => HookResolveIdOutput {
                id: "\0svelte-entry:client".into(),
                ..HookResolveIdOutput::default()
            },
            SvelteModuleResolution::InlineModule { virtual_id, .. } => HookResolveIdOutput {
                id: format!("\0{virtual_id}").into(),
                side_effects: Some(HookSideEffects::False),
                ..HookResolveIdOutput::default()
            },
        })
    }

    fn load_virtual(id: &str) -> Option<HookLoadOutput> {
        if let Some(helper) = id.strip_prefix('\0').and_then(resolve_oxc_runtime_helper) {
            return Some(HookLoadOutput {
                code: helper.into(),
                ..HookLoadOutput::default()
            });
        }
        if let Some(specifier) = id.strip_prefix('\0')
            && specifier.starts_with("ttunlov:")
            && let Some(js_code) = resolve_builtin_module(specifier)
        {
            let loaded_code = if specifier == "ttunlov:webapp/environment" {
                const BROWSER_ENV_OVERRIDE: &str = "const $ttunlov_is_browser = true;\n";
                let mut combined =
                    String::with_capacity(BROWSER_ENV_OVERRIDE.len() + js_code.len());
                combined.push_str(BROWSER_ENV_OVERRIDE);
                combined.push_str(js_code);
                combined.into()
            } else if specifier == "ttunlov:platform/hot-reload" {
                const HOT_RELOAD_OVERRIDE: &str = "const $ttunlov_is_hot_reload_enabled = false;\n";
                let mut combined = String::with_capacity(HOT_RELOAD_OVERRIDE.len() + js_code.len());
                combined.push_str(HOT_RELOAD_OVERRIDE);
                combined.push_str(js_code);
                combined.into()
            } else {
                js_code.into()
            };
            return Some(HookLoadOutput {
                code: loaded_code,
                side_effects: Some(HookSideEffects::False),
                ..HookLoadOutput::default()
            });
        }
        if let Some(relative_path) = id.strip_prefix("\0stdlib/")
            && let Some(js_code) = lookup_internal_shim_js(relative_path)
        {
            return Some(HookLoadOutput {
                code: js_code.into(),
                ..HookLoadOutput::default()
            });
        }
        if id == "\0svelte-entry:client" {
            return Some(HookLoadOutput {
                code: SVELTE_CLIENT_ENTRY_WRAPPER_JS.into(),
                ..HookLoadOutput::default()
            });
        }
        if let Some(relative_path) = id.strip_prefix("\0svelte-src:client/")
            && let Some(js_code) = lookup_vendored_svelte_file(relative_path)
        {
            return Some(HookLoadOutput {
                code: js_code.into(),
                ..HookLoadOutput::default()
            });
        }
        if let Some(virtual_id) = id.strip_prefix('\0') {
            let inline = match virtual_id {
                "esm-env:client" => resolve_svelte_specifier("esm-env", SvelteTarget::Client),
                "devalue" => resolve_svelte_specifier("devalue", SvelteTarget::Client),
                _ => None,
            };
            if let Some(SvelteModuleResolution::InlineModule { code, .. }) = inline {
                return Some(HookLoadOutput {
                    code: code.into(),
                    ..HookLoadOutput::default()
                });
            }
        }
        None
    }
}

impl Plugin for TtunlovBrowserPlugin {
    fn name(&self) -> Cow<'static, str> {
        Cow::Borrowed("ttunlov-browser")
    }

    fn register_hook_usage(&self) -> HookUsage {
        HookUsage::ResolveId | HookUsage::Load
    }

    fn resolve_id(
        &self,
        _ctx: &PluginContext,
        args: &HookResolveIdArgs<'_>,
    ) -> impl std::future::Future<Output = HookResolveIdReturn> + Send {
        if args.specifier.starts_with(OXC_RUNTIME_HELPER_PREFIX)
            && resolve_oxc_runtime_helper(args.specifier).is_some()
        {
            return std::future::ready(Ok(Some(HookResolveIdOutput {
                id: format!("\0{}", args.specifier).into(),
                ..HookResolveIdOutput::default()
            })));
        }
        if args.specifier.starts_with("ttunlov:") {
            return std::future::ready(Self::resolve_ttunlov_specifier(args.specifier));
        }
        if let Some(importer) = args.importer
            && let Some(resolved) = Self::resolve_virtual_relative(args.specifier, importer)
        {
            return std::future::ready(Ok(Some(resolved)));
        }
        if let Some(resolved) = Self::resolve_svelte(args.specifier) {
            return std::future::ready(Ok(Some(resolved)));
        }

        // Resolve local project files via browser-aligned ESM + optional importmap.json.
        if let Some(importer) = args.importer
            && !importer.starts_with('\0')
        {
            let importer_path = Path::new(importer);
            let resolved_result = if has_extension(args.specifier, "css") {
                self.import_map
                    .resolve_asset(args.specifier, importer_path, &self.project_root)
            } else {
                self.import_map
                    .resolve(args.specifier, importer_path, &self.project_root)
            };
            if let Ok(resolved_path) = resolved_result {
                return std::future::ready(Ok(Some(HookResolveIdOutput {
                    id: resolved_path.to_string_lossy().into_owned().into(),
                    ..HookResolveIdOutput::default()
                })));
            }
        }

        std::future::ready(Ok(None))
    }

    fn load(
        &self,
        _ctx: SharedLoadPluginContext,
        args: &HookLoadArgs<'_>,
    ) -> impl std::future::Future<Output = HookLoadReturn> + Send {
        if let Some(virtual_output) = Self::load_virtual(args.id) {
            return std::future::ready(Ok(Some(virtual_output)));
        }

        let path = Path::new(args.id);
        if path.is_file() {
            self.record_input(path);
        }

        if has_extension(args.id, "css") {
            let css_source = match fs::read_to_string(path) {
                Ok(text) => text,
                Err(error) => {
                    return std::future::ready(Err(std::io::Error::other(format!(
                        "Failed to read stylesheet '{}': {error}",
                        args.id
                    ))
                    .into()));
                }
            };
            if !css_source.trim().is_empty() {
                lock_unpoisoned(&self.extracted_css).insert(args.id.to_owned(), css_source);
            }
            return std::future::ready(Ok(Some(HookLoadOutput {
                code: String::new().into(),
                module_type: Some(ModuleType::Js),
                ..HookLoadOutput::default()
            })));
        }

        if args.id.ends_with(".svelte") {
            let source = match fs::read_to_string(path) {
                Ok(text) => text,
                Err(error) => {
                    return std::future::ready(Err(std::io::Error::other(format!(
                        "Failed to read Svelte component '{}': {error}",
                        args.id
                    ))
                    .into()));
                }
            };
            let filename = path
                .file_name()
                .and_then(std::ffi::OsStr::to_str)
                .unwrap_or("Component.svelte");
            let compiled = match compile_svelte_component_for_browser(filename, &source) {
                Ok(output) => output,
                Err(error) => {
                    return std::future::ready(
                        Err(std::io::Error::other(error.to_string()).into()),
                    );
                }
            };
            if let Some(scoped_css) = compiled.scoped_css
                && !scoped_css.trim().is_empty()
            {
                lock_unpoisoned(&self.extracted_css).insert(args.id.to_owned(), scoped_css);
            }
            return std::future::ready(Ok(Some(HookLoadOutput {
                code: compiled.code.into(),
                module_type: Some(ModuleType::Js),
                ..HookLoadOutput::default()
            })));
        }

        if args.id.ends_with(".svelte.ts") || args.id.ends_with(".svelte.js") {
            let source = match fs::read_to_string(path) {
                Ok(text) => text,
                Err(error) => {
                    return std::future::ready(Err(std::io::Error::other(format!(
                        "Failed to read Svelte runes module '{}': {error}",
                        args.id
                    ))
                    .into()));
                }
            };
            let filename = path
                .file_name()
                .and_then(std::ffi::OsStr::to_str)
                .unwrap_or("module.svelte.ts");
            let compiled = match compile_svelte_ts_module_for_target(
                filename,
                &source,
                SvelteTarget::Client,
            ) {
                Ok(output) => output,
                Err(error) => {
                    return std::future::ready(
                        Err(std::io::Error::other(error.to_string()).into()),
                    );
                }
            };
            return std::future::ready(Ok(Some(HookLoadOutput {
                code: compiled.code.into(),
                module_type: Some(ModuleType::Js),
                ..HookLoadOutput::default()
            })));
        }

        if let Some(script_output) = load_browser_script_with_rpc_stripping(args.id, path) {
            return std::future::ready(Ok(Some(script_output)));
        }

        std::future::ready(Ok(None))
    }
}

fn load_browser_script_with_rpc_stripping(file_id: &str, path: &Path) -> Option<HookLoadOutput> {
    let module_type = if has_extension(file_id, "tsx") {
        ModuleType::Tsx
    } else if has_extension(file_id, "ts") {
        ModuleType::Ts
    } else if has_extension(file_id, "jsx") {
        ModuleType::Jsx
    } else if has_extension(file_id, "js") {
        ModuleType::Js
    } else {
        return None;
    };
    let source = fs::read_to_string(path).ok()?;
    if !source.contains("ttunlov:webapp/rpc") {
        return None;
    }
    let stripped = strip_browser_rpc_endpoint_targets(file_id, &source)?;
    Some(HookLoadOutput {
        code: stripped.into(),
        module_type: Some(module_type),
        ..HookLoadOutput::default()
    })
}

/// Replaces the second (`local` target) argument of `defineRPCEndpoint(path, target, ...)`
/// calls imported from `"ttunlov:webapp/rpc"` with `undefined` when bundling for the browser,
/// preventing server-only RPC implementations from entering browser bundles.
fn strip_browser_rpc_endpoint_targets(file_path: &str, source: &str) -> Option<String> {
    let allocator = Allocator::default();
    let source_type = SourceType::from_path(file_path).unwrap_or_else(|_| SourceType::ts());
    let parsed = Parser::new(&allocator, source, source_type).parse();

    let mut local_bindings: Vec<String> = Vec::new();
    for statement in &parsed.program.body {
        let Statement::ImportDeclaration(declaration) = statement else {
            continue;
        };
        if declaration.source.value.as_str() != Some("ttunlov:webapp/rpc") {
            continue;
        }
        let Some(specifiers) = &declaration.specifiers else {
            continue;
        };
        for specifier in specifiers {
            if let ImportDeclarationSpecifier::ImportSpecifier(named) = specifier
                && !named.import_kind.is_type()
                && named.imported.name() == "defineRPCEndpoint"
            {
                local_bindings.push(named.local.name.as_str().to_owned());
            }
        }
    }
    if local_bindings.is_empty() {
        return None;
    }

    let mut collector = RpcEndpointTargetSpanCollector {
        local_bindings,
        spans: Vec::new(),
    };
    collector.visit_program(&parsed.program);
    if collector.spans.is_empty() {
        return None;
    }

    collector
        .spans
        .sort_by_key(|(start, _)| std::cmp::Reverse(*start));
    let mut rewritten = source.to_owned();
    for (start, end) in collector.spans {
        if start <= end && end <= rewritten.len() {
            rewritten.replace_range(start..end, "undefined");
        }
    }
    Some(rewritten)
}

struct RpcEndpointTargetSpanCollector {
    local_bindings: Vec<String>,
    spans: Vec<(usize, usize)>,
}

impl<'a> Visit<'a> for RpcEndpointTargetSpanCollector {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if let Expression::Identifier(callee) = &call.callee
            && self
                .local_bindings
                .iter()
                .any(|binding| binding == callee.name.as_str())
            && let Some(target_argument) = call.arguments.get(1)
        {
            let span = target_argument.span();
            self.spans.push((span.start as usize, span.end as usize));
        }
        walk::walk_call_expression(self, call);
    }
}

struct CollectedBrowserOutputs {
    assets: Vec<BrowserBundleAsset>,
    chunk_css_files: HashMap<String, String>,
    chunk_imports: HashMap<String, Vec<String>>,
    chunk_dynamic_imports: HashMap<String, Vec<String>>,
    entry_chunks: Vec<(String, String)>,
}

fn collect_emitted_browser_assets(
    emitted_assets: &[Output],
    css_by_module: &HashMap<String, String>,
) -> Result<CollectedBrowserOutputs, FrontendError> {
    let mut assets = Vec::new();
    let mut chunk_imports: HashMap<String, Vec<String>> = HashMap::new();
    let mut chunk_dynamic_imports: HashMap<String, Vec<String>> = HashMap::new();
    let mut chunk_css_files: HashMap<String, String> = HashMap::new();
    let mut entry_chunks: Vec<(String, String)> = Vec::new();

    for emitted in emitted_assets {
        match emitted {
            Output::Chunk(chunk) => {
                // Reject any surviving native-only `ttunlov:*` modules after tree-shaking.
                for (module_id, rendered) in chunk.modules.keys.iter().zip(&chunk.modules.values) {
                    if rendered.rendered_exports.is_empty() {
                        continue;
                    }
                    let specifier = module_id.as_str().trim_start_matches('\0');
                    if let Some(capability) = scoped_module_capability(specifier) {
                        return Err(FrontendError::BundleFailed {
                            message: format!(
                                "Cannot import native-only module \"{specifier}\" (requires {capability:?}) in a browser bundle"
                            ),
                        });
                    }
                }

                let filename = chunk.filename.to_string();
                assets.push(BrowserBundleAsset {
                    file_path: filename.clone(),
                    bytes: chunk.code.as_bytes().to_vec(),
                    content_type: infer_asset_content_type(&filename).to_owned(),
                    is_entry: chunk.is_entry,
                    is_source_map: false,
                });
                if let Some(map) = &chunk.map {
                    assets.push(BrowserBundleAsset {
                        file_path: format!("{filename}.map"),
                        bytes: map.to_json_string().into_bytes(),
                        content_type: "application/json; charset=utf-8".to_owned(),
                        is_entry: false,
                        is_source_map: true,
                    });
                }

                let mut combined_css = String::new();
                for module_id in &chunk.modules.keys {
                    if let Some(css) = css_by_module.get(module_id.as_str()) {
                        if !combined_css.is_empty() {
                            combined_css.push('\n');
                        }
                        combined_css.push_str(css);
                    }
                }
                if !combined_css.is_empty() {
                    let css_bytes = combined_css.into_bytes();
                    let hash = content_hash_hex8(&css_bytes);
                    let css_filename = format!("assets/{}-{hash}.css", chunk.name);
                    chunk_css_files.insert(filename.clone(), css_filename.clone());
                    assets.push(BrowserBundleAsset {
                        file_path: css_filename,
                        bytes: css_bytes,
                        content_type: "text/css; charset=utf-8".to_owned(),
                        is_entry: false,
                        is_source_map: false,
                    });
                }

                chunk_imports.insert(
                    filename.clone(),
                    chunk.imports.iter().map(ToString::to_string).collect(),
                );
                chunk_dynamic_imports.insert(
                    filename.clone(),
                    chunk
                        .dynamic_imports
                        .iter()
                        .map(ToString::to_string)
                        .collect(),
                );
                if chunk.is_entry {
                    entry_chunks.push((chunk.name.to_string(), filename));
                }
            }
            Output::Asset(asset) => {
                let filename = asset.filename.to_string();
                assets.push(BrowserBundleAsset {
                    file_path: filename.clone(),
                    bytes: asset.source.as_bytes().to_vec(),
                    content_type: infer_asset_content_type(&filename).to_owned(),
                    is_entry: false,
                    is_source_map: has_extension(&filename, "map"),
                });
            }
        }
    }

    Ok(CollectedBrowserOutputs {
        assets,
        chunk_css_files,
        chunk_imports,
        chunk_dynamic_imports,
        entry_chunks,
    })
}

fn build_browser_entry_manifest(
    collected: &CollectedBrowserOutputs,
    public_path: &str,
) -> BTreeMap<String, BrowserBundleEntry> {
    let mut manifest_entries = BTreeMap::new();
    for (entry_name, entry_filename) in &collected.entry_chunks {
        let mut preload_paths = Vec::new();
        let mut style_paths = Vec::new();
        let mut visited_static = BTreeSet::new();
        let mut static_queue = VecDeque::new();
        visited_static.insert(entry_filename.clone());
        static_queue.push_back(entry_filename.clone());

        if let Some(entry_css) = collected.chunk_css_files.get(entry_filename) {
            style_paths.push(format_public_path(public_path, entry_css));
        }

        while let Some(current_chunk) = static_queue.pop_front() {
            if let Some(imports) = collected.chunk_imports.get(&current_chunk) {
                for imported in imports {
                    if visited_static.insert(imported.clone()) {
                        preload_paths.push(format_public_path(public_path, imported));
                        if let Some(chunk_css) = collected.chunk_css_files.get(imported) {
                            let formatted = format_public_path(public_path, chunk_css);
                            if !style_paths.contains(&formatted) {
                                style_paths.push(formatted);
                            }
                        }
                        static_queue.push_back(imported.clone());
                    }
                }
            }
        }

        // Also include CSS emitted by dynamically imported chunks so lazy Svelte
        // routes keep their scoped stylesheets without adding their JS chunks to
        // static `modulepreload` links.
        let mut visited_all = visited_static;
        let mut css_queue: VecDeque<String> = visited_all.iter().cloned().collect();
        while let Some(current_chunk) = css_queue.pop_front() {
            let outgoing = collected
                .chunk_imports
                .get(&current_chunk)
                .into_iter()
                .flatten()
                .chain(
                    collected
                        .chunk_dynamic_imports
                        .get(&current_chunk)
                        .into_iter()
                        .flatten(),
                );
            for imported in outgoing {
                if visited_all.insert(imported.clone()) {
                    if let Some(chunk_css) = collected.chunk_css_files.get(imported) {
                        let formatted = format_public_path(public_path, chunk_css);
                        if !style_paths.contains(&formatted) {
                            style_paths.push(formatted);
                        }
                    }
                    css_queue.push_back(imported.clone());
                }
            }
        }

        manifest_entries.insert(
            entry_name.clone(),
            BrowserBundleEntry {
                script_path: format_public_path(public_path, entry_filename),
                style_paths,
                preload_paths,
            },
        );
    }
    manifest_entries
}

/// Bundles one or more named entry points into browser-ready, code-split ES modules and
/// content-hashed CSS assets.
///
/// # Errors
///
/// Returns [`FrontendError`] if entries are empty, files cannot be read, a native-only
/// `ttunlov:*` module is imported, or `rolldown` bundling fails.
pub fn bundle_browser_in_project(
    project_root: &Path,
    entries: &BTreeMap<String, PathBuf>,
    options: &BrowserBundleOptions,
) -> Result<BrowserBundleOutput, FrontendError> {
    if entries.is_empty() {
        return Err(FrontendError::BundleFailed {
            message: "browser bundle requires at least one entry point".to_owned(),
        });
    }

    let canonical_root = fs::canonicalize(project_root).unwrap_or_else(|_| project_root.to_owned());
    let import_map =
        ImportMap::load(&canonical_root).map_err(|error| FrontendError::ResolutionFailed {
            message: error.to_string(),
        })?;

    let input_files = Arc::new(Mutex::new(BTreeSet::<PathBuf>::new()));
    let importmap_file = canonical_root.join("importmap.json");
    if importmap_file.is_file() {
        lock_unpoisoned(&input_files).insert(importmap_file);
    }

    let mut rolldown_inputs = Vec::with_capacity(entries.len());
    for (entry_name, entry_path) in entries {
        let canonical_entry = fs::canonicalize(entry_path).map_err(|error| FrontendError::Io {
            action: "canonicalize browser entry point",
            path: entry_path.clone(),
            message: error.to_string(),
        })?;
        lock_unpoisoned(&input_files).insert(canonical_entry.clone());
        rolldown_inputs.push(InputItem {
            name: Some(entry_name.clone()),
            import: canonical_entry.to_string_lossy().into_owned(),
        });
    }

    let extracted_css = Arc::new(Mutex::new(HashMap::<String, String>::new()));
    let plugin = TtunlovBrowserPlugin {
        project_root: canonical_root.clone(),
        import_map,
        extracted_css: Arc::clone(&extracted_css),
        input_files: Arc::clone(&input_files),
    };

    let runtime = shared_rolldown_runtime()?;
    let output = runtime.block_on(async {
        let mut bundler = Bundler::with_plugins(
            BundlerOptions {
                input: Some(rolldown_inputs),
                cwd: Some(canonical_root),
                format: Some(OutputFormat::Esm),
                platform: Some(Platform::Browser),
                entry_filenames: Some("[name]-[hash].js".to_owned().into()),
                chunk_filenames: Some("chunks/[name]-[hash].js".to_owned().into()),
                asset_filenames: Some("assets/[name]-[hash][extname]".to_owned().into()),
                minify: options.minify.then_some(RawMinifyOptions::Bool(true)),
                sourcemap: options.emit_source_map.then_some(SourceMapType::File),
                ..BundlerOptions::default()
            },
            vec![TtunlovBrowserPlugin::new_shared(plugin)],
        )
        .map_err(|error| FrontendError::BundleFailed {
            message: format!("{error:?}"),
        })?;

        bundler
            .generate()
            .await
            .map_err(|error| FrontendError::BundleFailed {
                message: format!("{error:?}"),
            })
    })?;

    let css_by_module = lock_unpoisoned(&extracted_css);
    let collected = collect_emitted_browser_assets(&output.assets, &css_by_module)?;
    let public_path = options.public_path.as_deref().unwrap_or("/");
    let manifest_entries = build_browser_entry_manifest(&collected, public_path);

    let collected_inputs = lock_unpoisoned(&input_files)
        .iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect();

    Ok(BrowserBundleOutput {
        assets: collected.assets,
        entries: manifest_entries,
        input_files: collected_inputs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_temp_project(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ttunlov-browser-bundle-{label}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).expect("create temp project dir");
        dir
    }

    #[test]
    fn bundles_svelte_component_and_pure_ts_rpc_with_hashed_css() {
        let root = create_temp_project("single");
        fs::write(
            root.join("src/App.svelte"),
            r#"<script lang="ts">
  import { createHTTPClient } from "ttunlov:rpc/http";
  const client = createHTTPClient<{ ping(): string }>(new URL("https://api.example.test/rpc"));
  let label = $state("ready");
</script>
<main>{label} {typeof client}</main>
<style>
  main { color: rebeccapurple; }
</style>
"#,
        )
        .expect("write App.svelte");
        fs::write(
            root.join("src/main.ts"),
            r#"import { mount } from "svelte";
import App from "./App.svelte";
export function start(target: HTMLElement) {
  return mount(App, { target });
}
"#,
        )
        .expect("write main.ts");

        let mut entries = BTreeMap::new();
        entries.insert("main".to_owned(), root.join("src/main.ts"));

        let result = bundle_browser_in_project(
            &root,
            &entries,
            &BrowserBundleOptions {
                minify: false,
                emit_source_map: true,
                public_path: Some("/assets/".to_owned()),
            },
        )
        .expect("browser bundle should succeed");

        let entry = result.entries.get("main").expect("main entry in manifest");
        assert!(entry.script_path.starts_with("/assets/main-"));
        assert!(has_extension(&entry.script_path, "js"));
        assert!(
            !entry.style_paths.is_empty(),
            "expected extracted CSS stylesheet in entry manifest: {entry:?}"
        );
        assert!(has_extension(&entry.style_paths[0], "css"));

        let entry_js = result
            .assets
            .iter()
            .find(|asset| asset.is_entry)
            .expect("entry JS asset");
        let entry_code = std::str::from_utf8(&entry_js.bytes).expect("utf8 js");
        assert!(!entry_code.contains("__ttunlov_register_component_css"));
        assert!(!entry_code.contains("__boot("));

        let css_asset = result
            .assets
            .iter()
            .find(|asset| has_extension(&asset.file_path, "css"))
            .expect("css asset");
        let css_text = std::str::from_utf8(&css_asset.bytes).expect("utf8 css");
        assert!(css_text.contains("rebeccapurple"));

        assert!(result.assets.iter().any(|asset| asset.is_source_map));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn splits_shared_chunks_across_multiple_browser_entries() {
        let root = create_temp_project("multi");
        fs::write(
            root.join("src/shared.ts"),
            "export const SHARED_BANNER = 'shared-payload-value-1234567890';\nexport function formatBanner(name: string): string { return `${SHARED_BANNER}:${name}`; }\n",
        )
        .expect("write shared.ts");
        fs::write(
            root.join("src/home.ts"),
            "import { formatBanner } from './shared.ts';\nconsole.log(formatBanner('home'));\n",
        )
        .expect("write home.ts");
        fs::write(
            root.join("src/about.ts"),
            "import { formatBanner } from './shared.ts';\nconsole.log(formatBanner('about'));\n",
        )
        .expect("write about.ts");

        let mut entries = BTreeMap::new();
        entries.insert("home".to_owned(), root.join("src/home.ts"));
        entries.insert("about".to_owned(), root.join("src/about.ts"));

        let result = bundle_browser_in_project(&root, &entries, &BrowserBundleOptions::default())
            .expect("multi-entry browser bundle should succeed");

        let home = result.entries.get("home").expect("home entry");
        let about = result.entries.get("about").expect("about entry");
        assert!(
            !home.preload_paths.is_empty(),
            "expected shared preload chunk"
        );
        assert_eq!(home.preload_paths, about.preload_paths);
        assert!(
            result
                .assets
                .iter()
                .any(|asset| asset.file_path.starts_with("chunks/") && !asset.is_entry)
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_native_only_ttunlov_modules_in_browser_bundles() {
        let root = create_temp_project("native-reject");
        fs::write(
            root.join("src/bad.ts"),
            "import { readText } from 'ttunlov:io/filesystem';\nconsole.log(readText);\n",
        )
        .expect("write bad.ts");

        let mut entries = BTreeMap::new();
        entries.insert("bad".to_owned(), root.join("src/bad.ts"));

        let error = bundle_browser_in_project(&root, &entries, &BrowserBundleOptions::default())
            .expect_err("native-only module must fail browser bundling");
        let message = error.to_string();
        assert!(
            message.contains("native-only") && message.contains("IoFilesystem"),
            "unexpected error message: {message}"
        );
        let _ = fs::remove_dir_all(&root);
    }
}
