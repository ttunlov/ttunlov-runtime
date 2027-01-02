//! Stage 1 static ESM import graph walker and multi-file staging for `tsrs` and `rolldown`.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fmt::Write as _;
use std::fs;
use std::path::{Component, Path, PathBuf};

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    CallExpression, Expression, IdentifierReference, ImportAttributeKey,
    ImportDeclarationSpecifier, ImportExpression, Statement, WithClause,
};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_span::SourceType;
use ttunlov_svelte_compiler::SvelteTarget;

use crate::browser_bundle::{BrowserBundleOptions, BrowserBundleOutput, bundle_browser_in_project};
use crate::browser_entries::discover_static_browser_entry_calls_in_program;
use crate::dts_rollup::is_external_runtime_specifier;
use crate::frontend::{FrontendError, write_staged_file};
use crate::importmap::{ImportMap, ImportMapError};
use crate::jsx::{
    JsxConfig, is_jsx_source_path, jsx_runtime_shim_id, load_project_jsx_config,
    resolve_file_jsx_config,
};
use crate::stdlib::{is_known_svelte_specifier, resolve_builtin_module};
use crate::worker_entries::{WorkerCallKind, discover_static_worker_calls_in_program};

/// Supported compile-time ES import attribute types (`with { type: "..." }`).
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum AssetImportType {
    /// `with { type: "json" }` — parsed JSON value with inferred structural TypeScript type.
    Json,
    /// `with { type: "json5" }` — parsed JSON5 value with inferred structural TypeScript type.
    Json5,
    /// `with { type: "jsonc" }` — parsed JSONC value with inferred structural TypeScript type.
    Jsonc,
    /// `with { type: "jsonl" }` — parsed JSON Lines array with inferred structural TypeScript type.
    Jsonl,
    /// `with { type: "toml" }` — parsed TOML table with inferred structural TypeScript type.
    Toml,
    /// `with { type: "yaml" }` — parsed YAML value with inferred structural TypeScript type.
    Yaml,
    /// `with { type: "csv" }` — parsed CSV header-keyed rows with inferred TypeScript type.
    Csv,
    /// `with { type: "text" }` — UTF-8 decoded `string`.
    Text,
    /// `with { type: "bytes" }` — raw `Uint8Array<ArrayBuffer>`.
    Bytes,
    /// `with { type: "blob" }` — `Blob` with MIME type inferred from the file extension.
    Blob,
    /// `with { type: "file" }` — `File` with file basename and MIME type inferred from extension.
    File,
}

impl AssetImportType {
    /// Parses the string value of an import attribute `type` entry.
    #[must_use]
    pub fn from_attribute_value(value: &str) -> Option<Self> {
        match value {
            "json" => Some(Self::Json),
            "json5" => Some(Self::Json5),
            "jsonc" => Some(Self::Jsonc),
            "jsonl" => Some(Self::Jsonl),
            "toml" => Some(Self::Toml),
            "yaml" => Some(Self::Yaml),
            "csv" => Some(Self::Csv),
            "text" => Some(Self::Text),
            "bytes" => Some(Self::Bytes),
            "blob" => Some(Self::Blob),
            "file" => Some(Self::File),
            _ => None,
        }
    }

    /// Returns the short filename suffix used for synthesized staged asset modules.
    #[must_use]
    pub const fn suffix(self) -> &'static str {
        match self {
            Self::Json => "json",
            Self::Json5 => "json5",
            Self::Jsonc => "jsonc",
            Self::Jsonl => "jsonl",
            Self::Toml => "toml",
            Self::Yaml => "yaml",
            Self::Csv => "csv",
            Self::Text => "text",
            Self::Bytes => "bytes",
            Self::Blob => "blob",
            Self::File => "file",
        }
    }
}

/// Ordering key for a compiled Svelte component or `.svelte.ts` variant.
#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct SvelteVariantKey {
    /// Canonical filesystem path of the `.svelte` or `.svelte.ts` source file.
    pub path: PathBuf,
    /// Compilation target (`Client` or `Server`).
    pub target: SvelteTarget,
}

impl SvelteVariantKey {
    const fn target_rank(target: SvelteTarget) -> u8 {
        match target {
            SvelteTarget::Client => 0,
            SvelteTarget::Server => 1,
        }
    }
}

impl Ord for SvelteVariantKey {
    fn cmp(&self, other: &Self) -> Ordering {
        self.path
            .cmp(&other.path)
            .then_with(|| Self::target_rank(self.target).cmp(&Self::target_rank(other.target)))
    }
}

impl PartialOrd for SvelteVariantKey {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// Target-specific compiled JavaScript output for a `.svelte` component or `.svelte.ts` module.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SvelteCompiledVariant {
    /// Compiled ES module JavaScript emitted by `ttunlov_svelte_compiler` for this target.
    pub compiled_js: String,
    /// Outgoing static import/export edges extracted from `compiled_js`.
    pub compiled_js_edges: Vec<ModuleEdge>,
}

/// Rewrites a `render(Comp, ...)` argument in a mixed client+SSR module to a synthesized
/// server-target component import so the same `.svelte` component can be both SSR'd and mounted.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SsrRenderRewrite {
    /// Byte start of the component identifier argument inside `render(Comp, ...)`.
    pub span_start: usize,
    /// Byte end of the component identifier argument inside `render(Comp, ...)`.
    pub span_end: usize,
    /// Canonical filesystem path of the `.svelte` component.
    pub target: PathBuf,
    /// Synthesized local identifier bound to the server-compiled component variant.
    pub binding_name: String,
}

/// Classification of a module discovered in the static ESM import graph.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ModuleKind {
    /// User TypeScript source file (`.ts`), strictly type-checked by `tsrs`.
    UserTs,
    /// Svelte 5 single-file component (`.svelte`), checked as virtual TS and compiled per target.
    SvelteComponent {
        /// Type-checkable virtual TypeScript source emitted by `ttunlov_svelte_compiler`.
        virtual_tsx: String,
    },
    /// Svelte 5 runes TypeScript module (`.svelte.ts`), checked by `tsrs` and compiled per target.
    SvelteTsModule {
        /// Whether this `.svelte.ts` module contains a default export.
        has_default_export: bool,
    },
    /// Pre-bundled JavaScript library (`.js`), optionally paired with a sibling `.d.ts`.
    PrebundledJs {
        /// Sibling `.d.ts` declaration file if present alongside the `.js` bundle.
        dts_path: Option<PathBuf>,
    },
}

/// A single static `import` or `export ... from` edge with its exact replacement byte span.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ModuleEdge {
    /// Byte offset of the opening quote of the specifier string literal.
    pub span_start: usize,
    /// Byte offset immediately after the specifier string literal (or after its `with { ... }`
    /// clause for static asset or target-annotated imports).
    pub span_end: usize,
    /// Canonical filesystem path of the resolved target module or static asset.
    pub target: PathBuf,
    /// Compile-time asset import type when imported via `with { type: "..." }`.
    pub asset_type: Option<AssetImportType>,
    /// Svelte compilation target when `target` is a `.svelte` or `.svelte.ts` module.
    pub svelte_target: Option<SvelteTarget>,
}

/// A single byte-span replacement rewriting a validated `new URL(..., import.meta.url)`
/// or inline function worker argument to `new URL("ttunlov-entry:<entryId>")`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WorkerRewrite {
    /// Byte start of the rewritten worker argument expression.
    pub span_start: usize,
    /// Byte end of the rewritten worker argument expression.
    pub span_end: usize,
    /// Assigned static worker `entryId` (`1..N`).
    pub entry_id: u32,
    /// Whether this rewrite targets an inline `spawnFunction`/`forkFunction` argument.
    pub is_function: bool,
    /// Forwarded value import locals kept referenced in the caller for `tsrs`.
    pub forwarded_value_locals: Vec<String>,
    /// Forwarded type-only import locals kept referenced in the caller for `tsrs`.
    pub forwarded_type_locals: Vec<String>,
}

/// Ordering key for a compile-time prebundled browser entry point.
#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct BrowserBundleKey {
    /// Canonical filesystem path of the browser entry module.
    pub entry_path: PathBuf,
    /// Whether emitted JavaScript and CSS assets are minified.
    pub minify: bool,
    /// Whether `.js.map` source maps are emitted alongside JS chunks.
    pub emit_source_map: bool,
    /// Optional public URL prefix prepended to emitted script, style, and preload paths.
    pub public_path: Option<String>,
}

/// Rewrites a static `entry: new URL("<specifier>", import.meta.url)` expression in
/// `createSPAWebApp()`, `serveSPAWebApp()`, `exportSPAWebApp()`, `createMPAWebApp()`,
/// `serveMPAWebApp()`, or `exportMPAWebApp()` to a
/// synthesized precompiled browser bundle import.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BrowserBundleRewrite {
    /// Byte start of the rewritten `new URL(...)` expression.
    pub span_start: usize,
    /// Byte end of the rewritten `new URL(...)` expression.
    pub span_end: usize,
    /// Deduplication key referencing [`ModuleGraph::browser_bundles`].
    pub bundle_key: BrowserBundleKey,
    /// Synthesized local identifier bound to the staged precompiled browser bundle module.
    pub binding_name: String,
}

/// Resolved JSX metadata attached to a `.jsx` or `.tsx` module node.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct ModuleJsxInfo {
    /// Effective JSX transform mode for this file (from pragma or `ttunlov.toml` `[jsx]`).
    pub config: JsxConfig,
    /// Byte span of the `@jsxImportSource` value when declared via a per-file pragma.
    pub import_source_span: Option<(usize, usize)>,
    /// Resolved canonical local path for `<import_source>/jsx-runtime` in automatic mode.
    pub runtime_target: Option<PathBuf>,
}

/// A single node in the validated Stage 1 static ESM module graph.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ModuleNode {
    /// Canonical filesystem path of this module.
    pub path: PathBuf,
    /// Raw UTF-8 source text of this module.
    pub source: String,
    /// Whether this is user `.ts` code or a pre-bundled `.js` (+ optional `.d.ts`) module.
    pub kind: ModuleKind,
    /// Outgoing static import/export edges validated through [`ImportMap`].
    pub edges: Vec<ModuleEdge>,
    /// Static `spawn`/`fork` URL rewrites targeting `entryId` `1..N`.
    pub worker_rewrites: Vec<WorkerRewrite>,
    /// Static `createSPAWebApp`/`serveSPAWebApp`/`exportSPAWebApp`/`createMPAWebApp`/`serveMPAWebApp`/`exportMPAWebApp` `entry` URL rewrites.
    pub browser_bundle_rewrites: Vec<BrowserBundleRewrite>,
    /// Mixed-mode `render(Comp, ...)` rewrites targeting server-compiled `.svelte` variants.
    pub ssr_render_rewrites: Vec<SsrRenderRewrite>,
    /// Resolved JSX pragma/config metadata for `.jsx`/`.tsx` modules.
    pub(crate) jsx_info: Option<ModuleJsxInfo>,
}

/// Cached payload read and validated once during Stage 1 graph construction.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CachedAsset {
    /// Raw file bytes read from disk.
    pub bytes: Vec<u8>,
    /// Pre-parsed structured value for JSON/JSON5/JSONC/JSONL/TOML/YAML/CSV assets.
    pub parsed_json: Option<serde_json::Value>,
    /// Column header names in source order for CSV assets.
    pub csv_headers: Option<Vec<String>>,
}

/// Complete Stage 1 static module graph rooted at `<entry-point>`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ModuleGraph {
    /// Canonical `<PROJECT-ROOT>` directory.
    pub project_root: PathBuf,
    /// Canonical `<entry-point>` path.
    pub entry_path: PathBuf,
    /// Ordered list of discovered static worker entry modules (`index 0` -> `entryId = 1`).
    pub worker_entries: Vec<PathBuf>,
    /// All reachable modules keyed by canonical filesystem path.
    pub modules: BTreeMap<PathBuf, ModuleNode>,
    /// Target-specific compiled Svelte component and `.svelte.ts` outputs keyed by `(path, target)`.
    pub svelte_variants: BTreeMap<SvelteVariantKey, SvelteCompiledVariant>,
    /// Default Svelte runtime target for plain `.ts` files importing `svelte*` specifiers.
    pub default_svelte_target: SvelteTarget,
    /// All static asset imports (`with { type: "..." }`) keyed by `(canonical_path, asset_type)`,
    /// storing raw bytes and pre-parsed structured data read during Stage 1 graph construction.
    pub asset_imports: BTreeMap<(PathBuf, AssetImportType), CachedAsset>,
    /// All compile-time prebundled browser entry points keyed by [`BrowserBundleKey`].
    pub browser_bundles: BTreeMap<BrowserBundleKey, BrowserBundleOutput>,
}

/// Staged file paths ready for Stage 1 (`tsrs`) type-checking and Stage 2 (`rolldown`) bundling.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StagedProject {
    /// All staged user `.ts` source files to pass to `tsrs`.
    pub tsrs_input_files: Vec<PathBuf>,
    /// Subset of `tsrs_input_files` generated as virtual TypeScript wrappers for `.svelte` components.
    pub svelte_virtual_ts_files: BTreeSet<PathBuf>,
    /// Pre-bundled `.js` files copied into `emit_dir` with rewritten local imports.
    pub prebundled_js_outputs: Vec<(PathBuf, String)>,
    /// Expected emitted `.js` path for `<entry-point>` inside `emit_dir`.
    pub entry_emitted_js: PathBuf,
    /// Expected emitted `.js` paths for static worker entries (`entryId = 1..N`).
    pub worker_entry_emitted_js: Vec<PathBuf>,
}

struct GraphResolutionContext<'a> {
    canonical_root: &'a Path,
    import_map: &'a ImportMap,
    discovered_targets: &'a mut Vec<(PathBuf, SvelteTarget)>,
    asset_imports: &'a mut BTreeMap<(PathBuf, AssetImportType), CachedAsset>,
    browser_bundles: &'a mut BTreeMap<BrowserBundleKey, BrowserBundleOutput>,
    synthetic_sources: &'a mut BTreeMap<PathBuf, String>,
}

/// Walks the transitive static ESM import graph from `entry_point`, validating every specifier
/// against strict browser-aligned ESM rules and optional `<PROJECT-ROOT>/importmap.json`.
///
/// # Errors
///
/// Returns a [`FrontendError`] on invalid `importmap.json`, forbidden/unresolved specifiers,
/// or I/O errors.
pub fn build_module_graph(
    project_root: &Path,
    entry_point: &Path,
    import_map: &ImportMap,
) -> Result<ModuleGraph, FrontendError> {
    let canonical_root = fs::canonicalize(project_root).map_err(|source| FrontendError::Io {
        action: "canonicalize project root",
        path: project_root.to_path_buf(),
        message: source.to_string(),
    })?;
    let canonical_entry = fs::canonicalize(entry_point).map_err(|source| FrontendError::Io {
        action: "canonicalize entry point",
        path: entry_point.to_path_buf(),
        message: source.to_string(),
    })?;

    let project_jsx = load_project_jsx_config(&canonical_root)?;
    let mut modules: BTreeMap<PathBuf, ModuleNode> = BTreeMap::new();
    let mut svelte_variants: BTreeMap<SvelteVariantKey, SvelteCompiledVariant> = BTreeMap::new();
    let mut asset_imports = BTreeMap::new();
    let mut browser_bundles = BTreeMap::new();
    let mut synthetic_sources = BTreeMap::new();
    let mut worker_entries: Vec<PathBuf> = Vec::new();
    let mut any_svelte_server = false;
    let mut any_client_ui = false;
    let mut queue: VecDeque<(PathBuf, SvelteTarget)> = VecDeque::new();
    queue.push_back((canonical_entry.clone(), SvelteTarget::Client));

    while let Some((current_path, incoming_target)) = queue.pop_front() {
        let mut discovered_targets = Vec::new();
        let mut context = GraphResolutionContext {
            canonical_root: &canonical_root,
            import_map,
            discovered_targets: &mut discovered_targets,
            asset_imports: &mut asset_imports,
            browser_bundles: &mut browser_bundles,
            synthetic_sources: &mut synthetic_sources,
        };

        if is_svelte_source_path(&current_path) {
            process_svelte_queue_entry(
                &current_path,
                incoming_target,
                &mut modules,
                &mut svelte_variants,
                &mut context,
            )?;
        } else {
            if modules.contains_key(&current_path) {
                continue;
            }
            let signals = process_script_queue_entry(
                current_path,
                incoming_target,
                project_jsx.as_ref(),
                &mut modules,
                &mut worker_entries,
                &mut context,
            )?;
            any_svelte_server |= signals.imports_svelte_server;
            any_client_ui |= signals.imports_client_ui;
        }

        for (target_path, target_mode) in discovered_targets {
            enqueue_module_target(
                &mut queue,
                &modules,
                &svelte_variants,
                target_path,
                target_mode,
            );
        }
    }

    let default_svelte_target = if any_svelte_server && !any_client_ui {
        SvelteTarget::Server
    } else {
        SvelteTarget::Client
    };

    Ok(ModuleGraph {
        project_root: canonical_root,
        entry_path: canonical_entry,
        worker_entries,
        modules,
        svelte_variants,
        default_svelte_target,
        asset_imports,
        browser_bundles,
    })
}

fn process_svelte_queue_entry(
    current_path: &Path,
    incoming_target: SvelteTarget,
    modules: &mut BTreeMap<PathBuf, ModuleNode>,
    svelte_variants: &mut BTreeMap<SvelteVariantKey, SvelteCompiledVariant>,
    context: &mut GraphResolutionContext<'_>,
) -> Result<(), FrontendError> {
    let variant_key = SvelteVariantKey {
        path: current_path.to_path_buf(),
        target: incoming_target,
    };
    if svelte_variants.contains_key(&variant_key) {
        return Ok(());
    }
    let source = if let Some(existing) = modules.get(current_path) {
        existing.source.clone()
    } else {
        fs::read_to_string(current_path).map_err(|io_error| FrontendError::Io {
            action: "read module source",
            path: current_path.to_path_buf(),
            message: io_error.to_string(),
        })?
    };

    let compiled = compile_svelte_module_variant(
        current_path,
        &source,
        incoming_target,
        !modules.contains_key(current_path),
        context,
    )?;
    if let Some(node) = compiled.node {
        modules.insert(node.path.clone(), node);
    }
    svelte_variants.insert(variant_key, compiled.variant);
    Ok(())
}

fn process_script_queue_entry(
    current_path: PathBuf,
    incoming_target: SvelteTarget,
    project_jsx: Option<&JsxConfig>,
    modules: &mut BTreeMap<PathBuf, ModuleNode>,
    worker_entries: &mut Vec<PathBuf>,
    context: &mut GraphResolutionContext<'_>,
) -> Result<ModuleSvelteSignals, FrontendError> {
    let source = if let Some(synthetic) = context.synthetic_sources.get(&current_path) {
        synthetic.clone()
    } else {
        fs::read_to_string(&current_path).map_err(|io_error| FrontendError::Io {
            action: "read module source",
            path: current_path.clone(),
            message: io_error.to_string(),
        })?
    };
    let is_js = current_path
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .is_some_and(|ext| ext == "js" || ext == "jsx");
    let parsed_script = parse_script_module_node(
        current_path,
        source,
        is_js,
        project_jsx,
        incoming_target,
        worker_entries,
        context,
    )?;
    modules.insert(parsed_script.node.path.clone(), parsed_script.node);
    Ok(parsed_script.signals)
}

fn is_svelte_source_path(path: &Path) -> bool {
    path.file_name()
        .and_then(std::ffi::OsStr::to_str)
        .is_some_and(|name| name.ends_with(".svelte") || name.ends_with(".svelte.ts"))
}

fn enqueue_module_target(
    queue: &mut VecDeque<(PathBuf, SvelteTarget)>,
    modules: &BTreeMap<PathBuf, ModuleNode>,
    svelte_variants: &BTreeMap<SvelteVariantKey, SvelteCompiledVariant>,
    target_path: PathBuf,
    target_mode: SvelteTarget,
) {
    if is_svelte_source_path(&target_path) {
        let key = SvelteVariantKey {
            path: target_path.clone(),
            target: target_mode,
        };
        if !svelte_variants.contains_key(&key) {
            queue.push_back((target_path, target_mode));
        }
    } else if !modules.contains_key(&target_path) {
        queue.push_back((target_path, target_mode));
    }
}

struct ModuleSvelteSignals {
    imports_svelte_server: bool,
    imports_client_ui: bool,
    server_render_identifiers: BTreeSet<String>,
    server_render_namespaces: BTreeSet<String>,
}

fn inspect_module_svelte_signals(program: &oxc_ast::ast::Program<'_>) -> ModuleSvelteSignals {
    let mut imports_svelte_server = false;
    let mut imports_client_ui = false;
    let mut server_render_identifiers = BTreeSet::new();
    let mut server_render_namespaces = BTreeSet::new();

    for statement in &program.body {
        let Statement::ImportDeclaration(declaration) = statement else {
            continue;
        };
        if declaration.import_kind.is_type() {
            continue;
        }
        let Some(specifier) = declaration.source.value.as_str() else {
            continue;
        };
        if specifier == "svelte/server" {
            imports_svelte_server = true;
            if let Some(specifiers) = &declaration.specifiers {
                for import_specifier in specifiers {
                    match import_specifier {
                        ImportDeclarationSpecifier::ImportSpecifier(named) => {
                            if !named.import_kind.is_type() && named.imported.name() == "render" {
                                server_render_identifiers.insert(named.local.name.to_string());
                            }
                        }
                        ImportDeclarationSpecifier::ImportNamespaceSpecifier(namespace) => {
                            server_render_namespaces.insert(namespace.local.name.to_string());
                        }
                        ImportDeclarationSpecifier::ImportDefaultSpecifier(_) => {}
                    }
                }
            }
        } else if matches!(
            specifier,
            "ttunlov:webapp/ssr" | "ttunlov:webapp/ssg" | "ttunlov:webapp/mpa"
        ) {
            imports_svelte_server = true;
        } else if matches!(
            specifier,
            "ttunlov:app/window"
                | "ttunlov:svelte/window"
                | "ttunlov:svelte/assets"
                | "ttunlov:svelte/reactivity"
                | "svelte/reactivity/window"
        ) {
            imports_client_ui = true;
        } else if specifier == "svelte"
            && let Some(specifiers) = &declaration.specifiers
        {
            for import_specifier in specifiers {
                if let ImportDeclarationSpecifier::ImportSpecifier(named) = import_specifier
                    && !named.import_kind.is_type()
                    && matches!(
                        named.imported.name().as_str(),
                        "mount" | "hydrate" | "unmount"
                    )
                {
                    imports_client_ui = true;
                }
            }
        }
    }

    ModuleSvelteSignals {
        imports_svelte_server,
        imports_client_ui,
        server_render_identifiers,
        server_render_namespaces,
    }
}

struct RenderCallCollector<'a> {
    render_identifiers: &'a BTreeSet<String>,
    render_namespaces: &'a BTreeSet<String>,
    tracked_components: &'a BTreeSet<String>,
    render_arg_spans: BTreeMap<String, Vec<(usize, usize)>>,
    total_references: BTreeMap<String, usize>,
}

impl<'a> Visit<'a> for RenderCallCollector<'_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        let is_render_call = match &call.callee {
            Expression::Identifier(ident) => self.render_identifiers.contains(ident.name.as_str()),
            Expression::StaticMemberExpression(member) => {
                member.property.name == "render"
                    && matches!(
                        &member.object,
                        Expression::Identifier(ident)
                            if self.render_namespaces.contains(ident.name.as_str())
                    )
            }
            _ => false,
        };

        if is_render_call
            && let Some(first_argument) = call.arguments.first()
            && let Some(Expression::Identifier(component_ident)) = first_argument.as_expression()
        {
            let name = component_ident.name.as_str();
            if self.tracked_components.contains(name) {
                let start = usize::try_from(component_ident.span.start).unwrap_or(0);
                let end = usize::try_from(component_ident.span.end).unwrap_or(0);
                self.render_arg_spans
                    .entry(name.to_owned())
                    .or_default()
                    .push((start, end));
            }
        }

        walk::walk_call_expression(self, call);
    }

    fn visit_identifier_reference(&mut self, identifier: &IdentifierReference<'a>) {
        let name = identifier.name.as_str();
        if self.tracked_components.contains(name) {
            *self.total_references.entry(name.to_owned()).or_insert(0) += 1;
        }
    }
}

struct CompiledSvelteVariantResult {
    node: Option<ModuleNode>,
    variant: SvelteCompiledVariant,
}

struct ParsedScriptModuleResult {
    node: ModuleNode,
    signals: ModuleSvelteSignals,
}

fn compile_svelte_module_variant(
    current_path: &Path,
    source: &str,
    target: SvelteTarget,
    needs_module_node: bool,
    context: &mut GraphResolutionContext<'_>,
) -> Result<CompiledSvelteVariantResult, FrontendError> {
    let file_name = current_path
        .file_name()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or("Component.svelte");
    let is_svelte_component = file_name.ends_with(".svelte");

    let maybe_node = if needs_module_node {
        Some(build_svelte_module_node(
            current_path,
            file_name,
            source,
            is_svelte_component,
            target,
            context,
        )?)
    } else {
        None
    };

    let compiled_js = if is_svelte_component {
        ttunlov_svelte_compiler::compile_svelte_component_for_target(file_name, source, target)
            .map_err(|error| FrontendError::BundleFailed {
                message: format!(
                    "{}:{}:{}: {}",
                    error.filename, error.line, error.column, error.message
                ),
            })?
            .code
    } else {
        ttunlov_svelte_compiler::compile_svelte_ts_module_for_target(file_name, source, target)
            .map_err(|error| FrontendError::BundleFailed {
                message: format!(
                    "{}:{}:{}: {}",
                    error.filename, error.line, error.column, error.message
                ),
            })?
            .code
    };

    let compiled_allocator = Allocator::default();
    let compiled_parsed = Parser::new(&compiled_allocator, &compiled_js, SourceType::mjs()).parse();
    let compiled_js_edges = resolve_program_edges(
        current_path,
        &compiled_js,
        &compiled_parsed.program,
        target,
        context,
    )?;

    Ok(CompiledSvelteVariantResult {
        node: maybe_node,
        variant: SvelteCompiledVariant {
            compiled_js,
            compiled_js_edges,
        },
    })
}

fn build_svelte_module_node(
    current_path: &Path,
    file_name: &str,
    source: &str,
    is_svelte_component: bool,
    target: SvelteTarget,
    context: &mut GraphResolutionContext<'_>,
) -> Result<ModuleNode, FrontendError> {
    if is_svelte_component {
        let virtual_tsx = ttunlov_svelte_compiler::emit_virtual_tsx(file_name, source)
            .map_err(|error| FrontendError::BundleFailed {
                message: format!(
                    "{}:{}:{}: {}",
                    error.filename, error.line, error.column, error.message
                ),
            })?
            .code;
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, &virtual_tsx, SourceType::ts()).parse();
        let edges =
            resolve_program_edges(current_path, &virtual_tsx, &parsed.program, target, context)?;
        Ok(ModuleNode {
            path: current_path.to_path_buf(),
            source: source.to_owned(),
            kind: ModuleKind::SvelteComponent { virtual_tsx },
            edges,
            worker_rewrites: Vec::new(),
            browser_bundle_rewrites: Vec::new(),
            ssr_render_rewrites: Vec::new(),
            jsx_info: None,
        })
    } else {
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::ts()).parse();
        let has_default_export = parsed
            .program
            .body
            .iter()
            .any(|statement| matches!(statement, Statement::ExportDefaultDeclaration(_)));
        let edges = resolve_program_edges(current_path, source, &parsed.program, target, context)?;
        Ok(ModuleNode {
            path: current_path.to_path_buf(),
            source: source.to_owned(),
            kind: ModuleKind::SvelteTsModule { has_default_export },
            edges,
            worker_rewrites: Vec::new(),
            browser_bundle_rewrites: Vec::new(),
            ssr_render_rewrites: Vec::new(),
            jsx_info: None,
        })
    }
}

fn parse_script_module_node(
    current_path: PathBuf,
    source: String,
    is_js: bool,
    project_jsx: Option<&JsxConfig>,
    incoming_target: SvelteTarget,
    worker_entries: &mut Vec<PathBuf>,
    context: &mut GraphResolutionContext<'_>,
) -> Result<ParsedScriptModuleResult, FrontendError> {
    let is_jsx = is_jsx_source_path(&current_path);
    let (kind, source_type) = if is_js {
        let sibling_dts = current_path.with_extension("d.ts");
        let dts_path = sibling_dts.is_file().then_some(sibling_dts);
        let js_source_type = if is_jsx {
            SourceType::jsx()
        } else {
            SourceType::mjs()
        };
        (ModuleKind::PrebundledJs { dts_path }, js_source_type)
    } else {
        let ts_source_type = if is_jsx {
            SourceType::tsx()
        } else {
            SourceType::ts()
        };
        (ModuleKind::UserTs, ts_source_type)
    };

    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, &source, source_type).parse();
    let signals = inspect_module_svelte_signals(&parsed.program);

    let file_default_target = if signals.imports_svelte_server && !signals.imports_client_ui {
        SvelteTarget::Server
    } else if signals.imports_client_ui {
        SvelteTarget::Client
    } else {
        incoming_target
    };

    let mut edges = resolve_program_edges(
        &current_path,
        &source,
        &parsed.program,
        file_default_target,
        context,
    )?;

    let mut ssr_render_rewrites = Vec::new();
    if signals.imports_svelte_server && signals.imports_client_ui {
        apply_mixed_render_target_detection(
            &parsed.program,
            &signals,
            &mut edges,
            context.discovered_targets,
            &mut ssr_render_rewrites,
        );
    }

    let worker_rewrites = resolve_worker_rewrites(
        &current_path,
        &source,
        &parsed.program,
        worker_entries,
        context,
    )?;
    let browser_bundle_rewrites =
        resolve_browser_bundle_rewrites(&current_path, &source, &parsed.program, context)?;
    let jsx_info = if is_jsx {
        Some(resolve_module_jsx_info(
            &current_path,
            &source,
            project_jsx,
            file_default_target,
            context,
        )?)
    } else {
        None
    };

    Ok(ParsedScriptModuleResult {
        node: ModuleNode {
            path: current_path,
            source,
            kind,
            edges,
            worker_rewrites,
            browser_bundle_rewrites,
            ssr_render_rewrites,
            jsx_info,
        },
        signals,
    })
}

fn resolve_browser_bundle_rewrites(
    current_path: &Path,
    source: &str,
    program: &oxc_ast::ast::Program<'_>,
    context: &mut GraphResolutionContext<'_>,
) -> Result<Vec<BrowserBundleRewrite>, FrontendError> {
    let discovered_calls = discover_static_browser_entry_calls_in_program(source, program)
        .map_err(|error| FrontendError::ResolutionFailed {
            message: error.message,
        })?;
    let mut rewrites = Vec::with_capacity(discovered_calls.len());
    for (index, call_site) in discovered_calls.into_iter().enumerate() {
        let entry_path = context
            .import_map
            .resolve(&call_site.specifier, current_path, context.canonical_root)
            .map_err(|resolution_error| FrontendError::ResolutionFailed {
                message: resolution_error.to_string(),
            })?;
        let bundle_key = BrowserBundleKey {
            entry_path,
            minify: call_site.minify.unwrap_or(call_site.is_export),
            emit_source_map: call_site.source_map.unwrap_or(false),
            public_path: call_site.public_path,
        };
        if !context.browser_bundles.contains_key(&bundle_key) {
            let mut entries = BTreeMap::new();
            entries.insert("app".to_owned(), bundle_key.entry_path.clone());
            let options = BrowserBundleOptions {
                minify: bundle_key.minify,
                emit_source_map: bundle_key.emit_source_map,
                public_path: bundle_key.public_path.clone(),
            };
            let output = bundle_browser_in_project(context.canonical_root, &entries, &options)?;
            context.browser_bundles.insert(bundle_key.clone(), output);
        }
        rewrites.push(BrowserBundleRewrite {
            span_start: call_site.expression_span_start,
            span_end: call_site.expression_span_end,
            bundle_key,
            binding_name: format!("__ttunlov_browser_bundle_{index}"),
        });
    }
    Ok(rewrites)
}

fn resolve_worker_rewrites(
    current_path: &Path,
    source: &str,
    program: &oxc_ast::ast::Program<'_>,
    worker_entries: &mut Vec<PathBuf>,
    context: &mut GraphResolutionContext<'_>,
) -> Result<Vec<WorkerRewrite>, FrontendError> {
    let discovered_workers =
        discover_static_worker_calls_in_program(source, program).map_err(|error| {
            FrontendError::ResolutionFailed {
                message: error.message,
            }
        })?;
    let mut worker_rewrites = Vec::with_capacity(discovered_workers.len());
    for call_site in discovered_workers {
        match call_site.kind {
            WorkerCallKind::Module { specifier } => {
                let target = context
                    .import_map
                    .resolve(&specifier, current_path, context.canonical_root)
                    .map_err(|resolution_error| FrontendError::ResolutionFailed {
                        message: resolution_error.to_string(),
                    })?;
                let entry_id = if let Some(existing_index) =
                    worker_entries.iter().position(|entry| entry == &target)
                {
                    u32::try_from(existing_index + 1).unwrap_or(1)
                } else {
                    worker_entries.push(target.clone());
                    u32::try_from(worker_entries.len()).unwrap_or(1)
                };
                context
                    .discovered_targets
                    .push((target, SvelteTarget::Client));
                worker_rewrites.push(WorkerRewrite {
                    span_start: call_site.argument_span_start,
                    span_end: call_site.argument_span_end,
                    entry_id,
                    is_function: false,
                    forwarded_value_locals: Vec::new(),
                    forwarded_type_locals: Vec::new(),
                });
            }
            WorkerCallKind::Function {
                synthetic_source,
                forwarded_value_locals,
                forwarded_type_locals,
            } => {
                let entry_id = u32::try_from(worker_entries.len() + 1).unwrap_or(1);
                let stem = current_path
                    .file_stem()
                    .and_then(std::ffi::OsStr::to_str)
                    .unwrap_or("module");
                let extension = current_path
                    .extension()
                    .and_then(std::ffi::OsStr::to_str)
                    .filter(|ext| matches!(*ext, "js" | "jsx" | "ts" | "tsx"))
                    .unwrap_or("ts");
                let target = current_path
                    .with_file_name(format!("__ttunlov_fn_worker_{entry_id}_{stem}.{extension}"));
                context
                    .synthetic_sources
                    .insert(target.clone(), synthetic_source);
                worker_entries.push(target.clone());
                context
                    .discovered_targets
                    .push((target, SvelteTarget::Client));
                worker_rewrites.push(WorkerRewrite {
                    span_start: call_site.argument_span_start,
                    span_end: call_site.argument_span_end,
                    entry_id,
                    is_function: true,
                    forwarded_value_locals,
                    forwarded_type_locals,
                });
            }
        }
    }
    Ok(worker_rewrites)
}

fn resolve_module_jsx_info(
    current_path: &Path,
    source: &str,
    project_jsx: Option<&JsxConfig>,
    file_default_target: SvelteTarget,
    context: &mut GraphResolutionContext<'_>,
) -> Result<ModuleJsxInfo, FrontendError> {
    let (jsx_config, import_source_span) =
        resolve_file_jsx_config(current_path, source, project_jsx)?;
    let runtime_target = match &jsx_config {
        JsxConfig::Automatic { import_source } => {
            let runtime_specifier = format!("{import_source}/jsx-runtime");
            let target = context
                .import_map
                .resolve(&runtime_specifier, current_path, context.canonical_root)
                .map_err(|resolution_error| FrontendError::ResolutionFailed {
                    message: resolution_error.to_string(),
                })?;
            context
                .discovered_targets
                .push((target.clone(), file_default_target));
            Some(target)
        }
        JsxConfig::Classic { .. } => None,
    };
    Ok(ModuleJsxInfo {
        config: jsx_config,
        import_source_span,
        runtime_target,
    })
}

fn apply_mixed_render_target_detection(
    program: &oxc_ast::ast::Program<'_>,
    signals: &ModuleSvelteSignals,
    edges: &mut [ModuleEdge],
    discovered_targets: &mut Vec<(PathBuf, SvelteTarget)>,
    ssr_render_rewrites: &mut Vec<SsrRenderRewrite>,
) {
    // Map default-imported `.svelte` component local identifiers to their edge index.
    let mut default_svelte_imports: BTreeMap<String, usize> = BTreeMap::new();
    for statement in &program.body {
        let Statement::ImportDeclaration(declaration) = statement else {
            continue;
        };
        if declaration.import_kind.is_type() || declaration.with_clause.is_some() {
            continue;
        }
        let lit_start = usize::try_from(declaration.source.span.start).unwrap_or(0);
        let Some(edge_index) = edges.iter().position(|edge| {
            edge.span_start == lit_start
                && edge
                    .target
                    .file_name()
                    .and_then(std::ffi::OsStr::to_str)
                    .is_some_and(|name| name.ends_with(".svelte"))
        }) else {
            continue;
        };
        if let Some(specifiers) = &declaration.specifiers {
            for specifier in specifiers {
                if let ImportDeclarationSpecifier::ImportDefaultSpecifier(default_spec) = specifier
                {
                    default_svelte_imports.insert(default_spec.local.name.to_string(), edge_index);
                }
            }
        }
    }

    if default_svelte_imports.is_empty() {
        return;
    }

    let tracked_components: BTreeSet<String> = default_svelte_imports.keys().cloned().collect();
    let mut collector = RenderCallCollector {
        render_identifiers: &signals.server_render_identifiers,
        render_namespaces: &signals.server_render_namespaces,
        tracked_components: &tracked_components,
        render_arg_spans: BTreeMap::new(),
        total_references: BTreeMap::new(),
    };
    collector.visit_program(program);

    let mut synthesized_index: usize = 0;
    for (local_name, edge_index) in default_svelte_imports {
        let Some(render_spans) = collector.render_arg_spans.get(&local_name) else {
            continue;
        };
        let total_refs = collector
            .total_references
            .get(&local_name)
            .copied()
            .unwrap_or(0);
        let component_path = edges[edge_index].target.clone();

        if render_spans.len() == total_refs {
            // Component is exclusively passed to `render(...)` — compile as Server directly.
            edges[edge_index].svelte_target = Some(SvelteTarget::Server);
            discovered_targets.retain(|(path, target)| {
                !(path == &component_path && *target == SvelteTarget::Client)
            });
            discovered_targets.push((component_path, SvelteTarget::Server));
        } else {
            // Component is used in BOTH `render(...)` and client code (`mount(...)`, etc.).
            // Keep the original import as Client and synthesize a Server import for `render(...)`.
            let binding_name = format!("__ttunlov_ssr_{local_name}_{synthesized_index}");
            synthesized_index += 1;
            for &(span_start, span_end) in render_spans {
                ssr_render_rewrites.push(SsrRenderRewrite {
                    span_start,
                    span_end,
                    target: component_path.clone(),
                    binding_name: binding_name.clone(),
                });
            }
            discovered_targets.push((component_path, SvelteTarget::Server));
        }
    }
}

fn resolve_program_edges(
    current_path: &Path,
    parse_source: &str,
    program: &oxc_ast::ast::Program<'_>,
    default_target: SvelteTarget,
    context: &mut GraphResolutionContext<'_>,
) -> Result<Vec<ModuleEdge>, FrontendError> {
    let raw_edges = extract_static_specifiers_from_program(current_path, parse_source, program)?;
    let mut edges = Vec::with_capacity(raw_edges.len());

    for raw_edge in raw_edges {
        if let Some(asset_type) = raw_edge.asset_type {
            edges.push(resolve_asset_edge(
                current_path,
                &raw_edge,
                asset_type,
                context,
            )?);
            continue;
        }

        if is_external_runtime_specifier(&raw_edge.specifier) {
            validate_external_runtime_specifier(current_path, &raw_edge.specifier)?;
            continue;
        }

        let target = context
            .import_map
            .resolve(&raw_edge.specifier, current_path, context.canonical_root)
            .map_err(|resolution_error| FrontendError::ResolutionFailed {
                message: resolution_error.to_string(),
            })?;
        let effective_target = raw_edge.svelte_target.unwrap_or(default_target);
        let edge_svelte_target = is_svelte_source_path(&target).then_some(effective_target);
        context
            .discovered_targets
            .push((target.clone(), effective_target));
        edges.push(ModuleEdge {
            span_start: raw_edge.span_start,
            span_end: raw_edge.span_end,
            target,
            asset_type: None,
            svelte_target: edge_svelte_target,
        });
    }

    Ok(edges)
}

fn validate_external_runtime_specifier(
    current_path: &Path,
    specifier: &str,
) -> Result<(), FrontendError> {
    if specifier.starts_with("ttunlov:") && resolve_builtin_module(specifier).is_none() {
        return Err(FrontendError::ResolutionFailed {
            message: ImportMapError::UnknownBuiltinModule {
                specifier: specifier.to_owned(),
                from: current_path.to_path_buf(),
            }
            .to_string(),
        });
    }
    if (specifier == "svelte" || specifier.starts_with("svelte/"))
        && !is_known_svelte_specifier(specifier)
    {
        return Err(FrontendError::ResolutionFailed {
            message: ImportMapError::UnknownBuiltinModule {
                specifier: specifier.to_owned(),
                from: current_path.to_path_buf(),
            }
            .to_string(),
        });
    }
    Ok(())
}

fn resolve_asset_edge(
    current_path: &Path,
    raw_edge: &RawStaticSpecifier,
    asset_type: AssetImportType,
    context: &mut GraphResolutionContext<'_>,
) -> Result<ModuleEdge, FrontendError> {
    if is_external_runtime_specifier(&raw_edge.specifier) {
        return Err(FrontendError::ResolutionFailed {
            message: format!(
                "import attribute error in `{}`: built-in module `{}` cannot be imported with `type: \"{}\"`",
                current_path.display(),
                raw_edge.specifier,
                asset_type.suffix()
            ),
        });
    }
    let target = context
        .import_map
        .resolve_asset(&raw_edge.specifier, current_path, context.canonical_root)
        .map_err(|resolution_error| FrontendError::ResolutionFailed {
            message: resolution_error.to_string(),
        })?;
    let asset_key = (target.clone(), asset_type);
    if let std::collections::btree_map::Entry::Vacant(entry) =
        context.asset_imports.entry(asset_key)
    {
        let bytes = fs::read(&target).map_err(|io_error| FrontendError::Io {
            action: "read imported asset",
            path: target.clone(),
            message: io_error.to_string(),
        })?;
        let (parsed_json, csv_headers) = match asset_type {
            AssetImportType::Json
            | AssetImportType::Json5
            | AssetImportType::Jsonc
            | AssetImportType::Jsonl
            | AssetImportType::Toml
            | AssetImportType::Yaml => (
                Some(parse_structured_asset(&target, asset_type, &bytes)?),
                None,
            ),
            AssetImportType::Csv => {
                let (rows, headers) = parse_csv_asset(&target, &bytes)?;
                (Some(rows), Some(headers))
            }
            AssetImportType::Text => {
                std::str::from_utf8(&bytes).map_err(|error| FrontendError::ResolutionFailed {
                    message: format!(
                        "failed to decode UTF-8 text asset `{}`: {error}",
                        target.display()
                    ),
                })?;
                (None, None)
            }
            AssetImportType::Bytes | AssetImportType::Blob | AssetImportType::File => (None, None),
        };
        entry.insert(CachedAsset {
            bytes,
            parsed_json,
            csv_headers,
        });
    }
    Ok(ModuleEdge {
        span_start: raw_edge.span_start,
        span_end: raw_edge.span_end,
        target,
        asset_type: Some(asset_type),
        svelte_target: None,
    })
}

/// Stages all discovered modules into `src_dir` (for `tsrs`) and prepares pre-bundled `.js`
/// copies for `emit_dir` (for `rolldown`), rewriting every validated import specifier to its
/// exact relative `.js` path.
///
/// # Errors
///
/// Returns [`FrontendError::Io`] if staging directories or files cannot be written.
struct StagingContext<'a> {
    graph: &'a ModuleGraph,
    rel_paths: &'a BTreeMap<PathBuf, PathBuf>,
    asset_rel_paths: &'a BTreeMap<(PathBuf, AssetImportType), PathBuf>,
    browser_bundle_rel_paths: &'a BTreeMap<BrowserBundleKey, PathBuf>,
    jsx_shim_dirs: &'a BTreeMap<PathBuf, PathBuf>,
    source_directory: &'a Path,
    emit_directory: &'a Path,
}

pub fn stage_module_graph(
    graph: &ModuleGraph,
    source_directory: &Path,
    emit_directory: &Path,
) -> Result<StagedProject, FrontendError> {
    if source_directory.exists() {
        let _ = fs::remove_dir_all(source_directory);
    }
    fs::create_dir_all(source_directory).map_err(|source| FrontendError::Io {
        action: "create staged tsrs source directory",
        path: source_directory.to_path_buf(),
        message: source.to_string(),
    })?;

    let rel_paths = assign_relative_module_paths(graph);
    let mut prebundled_js_outputs = Vec::new();
    let asset_rel_paths = stage_asset_imports(
        graph,
        source_directory,
        emit_directory,
        &mut prebundled_js_outputs,
    )?;
    let browser_bundle_rel_paths = stage_browser_bundles(
        graph,
        source_directory,
        emit_directory,
        &mut prebundled_js_outputs,
    )?;
    let jsx_shim_dirs = stage_jsx_shims(
        graph,
        &rel_paths,
        source_directory,
        emit_directory,
        &mut prebundled_js_outputs,
    )?;
    let staging = StagingContext {
        graph,
        rel_paths: &rel_paths,
        asset_rel_paths: &asset_rel_paths,
        browser_bundle_rel_paths: &browser_bundle_rel_paths,
        jsx_shim_dirs: &jsx_shim_dirs,
        source_directory,
        emit_directory,
    };
    let (tsrs_input_files, svelte_virtual_ts_files) =
        stage_module_files(&staging, &mut prebundled_js_outputs)?;

    let entry_rel = &rel_paths[&graph.entry_path];
    let entry_emitted_js = if is_svelte_source_path(&graph.entry_path) {
        emit_directory.join(staged_svelte_js_rel(entry_rel, graph.default_svelte_target))
    } else {
        emit_directory.join(entry_rel.with_extension("js"))
    };
    let worker_entry_emitted_js = graph
        .worker_entries
        .iter()
        .map(|worker_path| {
            let worker_rel = &rel_paths[worker_path];
            if is_svelte_source_path(worker_path) {
                emit_directory.join(staged_svelte_js_rel(worker_rel, SvelteTarget::Client))
            } else {
                emit_directory.join(worker_rel.with_extension("js"))
            }
        })
        .collect();

    Ok(StagedProject {
        tsrs_input_files,
        svelte_virtual_ts_files,
        prebundled_js_outputs,
        entry_emitted_js,
        worker_entry_emitted_js,
    })
}

fn assign_relative_module_paths(graph: &ModuleGraph) -> BTreeMap<PathBuf, PathBuf> {
    let mut rel_paths: BTreeMap<PathBuf, PathBuf> = BTreeMap::new();
    let mut external_index: usize = 0;
    for path in graph.modules.keys() {
        let rel = if let Ok(stripped) = path.strip_prefix(&graph.project_root) {
            stripped.to_path_buf()
        } else {
            let file_name = path
                .file_name()
                .and_then(std::ffi::OsStr::to_str)
                .unwrap_or("module.ts");
            let ext_rel = PathBuf::from("_external")
                .join(external_index.to_string())
                .join(file_name);
            external_index += 1;
            ext_rel
        };
        rel_paths.insert(path.clone(), rel);
    }
    rel_paths
}

fn stage_asset_imports(
    graph: &ModuleGraph,
    source_directory: &Path,
    emit_directory: &Path,
    prebundled_js_outputs: &mut Vec<(PathBuf, String)>,
) -> Result<BTreeMap<(PathBuf, AssetImportType), PathBuf>, FrontendError> {
    let mut asset_rel_paths: BTreeMap<(PathBuf, AssetImportType), PathBuf> = BTreeMap::new();
    for (asset_index, ((asset_path, asset_type), cached)) in graph.asset_imports.iter().enumerate()
    {
        let stem = format!("asset_{asset_index}_{}", asset_type.suffix());
        let asset_js_rel = PathBuf::from("_assets").join(format!("{stem}.js"));
        let asset_dts_rel = PathBuf::from("_assets").join(format!("{stem}.d.ts"));

        let (dts_content, js_content) = synthesize_asset_module(asset_path, *asset_type, cached)?;
        let dts_destination = source_directory.join(&asset_dts_rel);
        write_staged_file(
            &dts_destination,
            dts_content,
            "write staged asset declaration file",
        )?;

        prebundled_js_outputs.push((emit_directory.join(&asset_js_rel), js_content));
        asset_rel_paths.insert((asset_path.clone(), *asset_type), asset_js_rel);
    }
    Ok(asset_rel_paths)
}

fn stage_browser_bundles(
    graph: &ModuleGraph,
    source_directory: &Path,
    emit_directory: &Path,
    prebundled_js_outputs: &mut Vec<(PathBuf, String)>,
) -> Result<BTreeMap<BrowserBundleKey, PathBuf>, FrontendError> {
    let mut bundle_rel_paths: BTreeMap<BrowserBundleKey, PathBuf> = BTreeMap::new();
    for (bundle_index, (bundle_key, bundle_output)) in graph.browser_bundles.iter().enumerate() {
        let stem = format!("bundle_{bundle_index}");
        let bundle_js_rel = PathBuf::from("_browser_bundles").join(format!("{stem}.js"));
        let bundle_dts_rel = PathBuf::from("_browser_bundles").join(format!("{stem}.d.ts"));

        let dts_content = "declare const bundle: URL;\nexport default bundle;\n";
        let js_content =
            synthesize_browser_bundle_module(bundle_key, bundle_output, &graph.project_root)?;
        let dts_destination = source_directory.join(&bundle_dts_rel);
        write_staged_file(
            &dts_destination,
            dts_content,
            "write staged browser bundle declaration file",
        )?;

        prebundled_js_outputs.push((emit_directory.join(&bundle_js_rel), js_content));
        bundle_rel_paths.insert(bundle_key.clone(), bundle_js_rel);
    }
    Ok(bundle_rel_paths)
}

const BROWSER_BUNDLE_BASE64_DECODER_JS: &str = "function __decodeBase64(encoded) {\n\
  if (encoded.length === 0) return new Uint8Array(0);\n\
  const alphabet = \"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/\";\n\
  let padding = 0;\n\
  if (encoded.endsWith(\"==\")) padding = 2;\n\
  else if (encoded.endsWith(\"=\")) padding = 1;\n\
  const outputLength = ((encoded.length * 3) >> 2) - padding;\n\
  const output = new Uint8Array(outputLength);\n\
  let outIndex = 0;\n\
  for (let index = 0; index < encoded.length; index += 4) {\n\
    const a = alphabet.indexOf(encoded.charAt(index));\n\
    const b = alphabet.indexOf(encoded.charAt(index + 1));\n\
    const c = encoded.charAt(index + 2) === \"=\" ? 0 : alphabet.indexOf(encoded.charAt(index + 2));\n\
    const d = encoded.charAt(index + 3) === \"=\" ? 0 : alphabet.indexOf(encoded.charAt(index + 3));\n\
    const triple = (a << 18) | (b << 12) | (c << 6) | d;\n\
    if (outIndex < outputLength) output[outIndex++] = (triple >> 16) & 255;\n\
    if (outIndex < outputLength) output[outIndex++] = (triple >> 8) & 255;\n\
    if (outIndex < outputLength) output[outIndex++] = triple & 255;\n\
  }\n\
  return output;\n\
}\n";

fn synthesize_browser_bundle_module(
    bundle_key: &BrowserBundleKey,
    bundle_output: &BrowserBundleOutput,
    project_root: &Path,
) -> Result<String, FrontendError> {
    let serialized_entry_path = serde_json::to_string(&bundle_key.entry_path.to_string_lossy())
        .map_err(|error| FrontendError::BundleFailed {
            message: format!("failed to serialize browser bundle entry path: {error}"),
        })?;
    let serialized_project_root =
        serde_json::to_string(&project_root.to_string_lossy()).map_err(|error| {
            FrontendError::BundleFailed {
                message: format!("failed to serialize browser bundle project root: {error}"),
            }
        })?;
    let serialized_input_files =
        serde_json::to_string(&bundle_output.input_files).map_err(|error| {
            FrontendError::BundleFailed {
                message: format!("failed to serialize browser bundle input files: {error}"),
            }
        })?;

    let mut js = String::from(BROWSER_BUNDLE_BASE64_DECODER_JS);
    js.push_str("const bundle = {\n");
    let _ = writeln!(
        js,
        "  [Symbol.for(\"ttunlov.webapp.precompiledBundle\")]: true,"
    );
    let _ = writeln!(
        js,
        "  [Symbol.for(\"ttunlov.webapp.precompiledEntryPath\")]: {serialized_entry_path},"
    );
    let _ = writeln!(
        js,
        "  [Symbol.for(\"ttunlov.webapp.precompiledProjectRoot\")]: {serialized_project_root},"
    );
    js.push_str("  assets: [\n");
    for asset in &bundle_output.assets {
        let file_path = serde_json::to_string(&asset.file_path).map_err(|error| {
            FrontendError::BundleFailed {
                message: format!("failed to serialize browser asset path: {error}"),
            }
        })?;
        let content_type = serde_json::to_string(&asset.content_type).map_err(|error| {
            FrontendError::BundleFailed {
                message: format!("failed to serialize browser asset contentType: {error}"),
            }
        })?;
        let encoded_bytes = encode_base64(&asset.bytes);
        let _ = writeln!(
            js,
            "    {{ bytes: __decodeBase64(\"{encoded_bytes}\"), contentType: {content_type}, filePath: {file_path}, isEntry: {}, isSourceMap: {} }},",
            asset.is_entry, asset.is_source_map
        );
    }
    js.push_str("  ],\n");
    js.push_str("  entries: {\n");
    for (entry_name, entry) in &bundle_output.entries {
        let serialized_name =
            serde_json::to_string(entry_name).map_err(|error| FrontendError::BundleFailed {
                message: format!("failed to serialize browser entry name: {error}"),
            })?;
        let script_path = serde_json::to_string(&entry.script_path).map_err(|error| {
            FrontendError::BundleFailed {
                message: format!("failed to serialize browser entry scriptPath: {error}"),
            }
        })?;
        let style_paths = serde_json::to_string(&entry.style_paths).map_err(|error| {
            FrontendError::BundleFailed {
                message: format!("failed to serialize browser entry stylePaths: {error}"),
            }
        })?;
        let preload_paths = serde_json::to_string(&entry.preload_paths).map_err(|error| {
            FrontendError::BundleFailed {
                message: format!("failed to serialize browser entry preloadPaths: {error}"),
            }
        })?;
        let _ = writeln!(
            js,
            "    {serialized_name}: {{ preloadPaths: {preload_paths}, scriptPath: {script_path}, stylePaths: {style_paths} }},"
        );
    }
    js.push_str("  },\n");
    let _ = writeln!(js, "  inputFiles: {serialized_input_files},");
    js.push_str("};\nexport default bundle;\n");
    Ok(js)
}

fn stage_jsx_shims(
    graph: &ModuleGraph,
    rel_paths: &BTreeMap<PathBuf, PathBuf>,
    source_directory: &Path,
    emit_directory: &Path,
    prebundled_js_outputs: &mut Vec<(PathBuf, String)>,
) -> Result<BTreeMap<PathBuf, PathBuf>, FrontendError> {
    let mut jsx_shim_dirs: BTreeMap<PathBuf, PathBuf> = BTreeMap::new();
    for node in graph.modules.values() {
        let Some(jsx_info) = &node.jsx_info else {
            continue;
        };
        let Some(runtime_target) = &jsx_info.runtime_target else {
            continue;
        };
        if jsx_shim_dirs.contains_key(runtime_target) {
            continue;
        }
        let Some(target_rel) = rel_paths.get(runtime_target) else {
            continue;
        };
        let shim_id = jsx_runtime_shim_id(&target_rel.to_string_lossy());
        let shim_dir_rel = PathBuf::from("_jsx").join(shim_id);
        let shim_file_rel = shim_dir_rel.join("jsx-runtime.ts");
        let target_js_rel = target_rel.with_extension("js");
        let export_specifier = relative_specifier(&shim_file_rel, &target_js_rel);
        let shim_export = format!("export * from \"{export_specifier}\";\n");

        let is_prebundled_target = matches!(
            graph.modules.get(runtime_target).map(|entry| &entry.kind),
            Some(ModuleKind::PrebundledJs { .. })
        );
        if is_prebundled_target {
            let js_rel = shim_dir_rel.join("jsx-runtime.js");
            prebundled_js_outputs.push((emit_directory.join(&js_rel), shim_export.clone()));
            write_staged_file(
                &source_directory.join(&js_rel),
                &shim_export,
                "write staged jsx-runtime js shim",
            )?;
            let dts_rel = shim_dir_rel.join("jsx-runtime.d.ts");
            write_staged_file(
                &source_directory.join(&dts_rel),
                &shim_export,
                "write staged jsx-runtime d.ts shim",
            )?;
        } else {
            write_staged_file(
                &source_directory.join(&shim_file_rel),
                &shim_export,
                "write staged jsx-runtime ts shim",
            )?;
        }
        jsx_shim_dirs.insert(runtime_target.clone(), shim_dir_rel);
    }
    Ok(jsx_shim_dirs)
}

fn stage_module_files(
    staging: &StagingContext<'_>,
    prebundled_js_outputs: &mut Vec<(PathBuf, String)>,
) -> Result<(Vec<PathBuf>, BTreeSet<PathBuf>), FrontendError> {
    let mut tsrs_input_files = Vec::new();
    let mut svelte_virtual_ts_files = BTreeSet::new();
    for (path, node) in &staging.graph.modules {
        let rel = &staging.rel_paths[path];
        let mut rewritten = rewrite_specifiers_and_workers(
            &node.source,
            &node.edges,
            &node.worker_rewrites,
            &node.ssr_render_rewrites,
            &node.browser_bundle_rewrites,
            rel,
            staging,
        );
        if let Some(jsx_info) = &node.jsx_info {
            rewritten = apply_staged_jsx_pragma(rewritten, rel, jsx_info, staging.jsx_shim_dirs);
        }

        match &node.kind {
            ModuleKind::UserTs => {
                let destination = staging.source_directory.join(rel);
                write_staged_file(&destination, rewritten, "write staged typescript module")?;
                tsrs_input_files.push(destination);
            }
            ModuleKind::SvelteComponent { virtual_tsx } => {
                let ts_rel = rel.with_extension("ts");
                let destination = staging.source_directory.join(&ts_rel);
                let rewritten_virtual_tsx = rewrite_specifiers_and_workers(
                    virtual_tsx,
                    &node.edges,
                    &[],
                    &[],
                    &[],
                    &ts_rel,
                    staging,
                );
                write_staged_file(
                    &destination,
                    rewritten_virtual_tsx,
                    "write staged svelte virtual ts",
                )?;
                svelte_virtual_ts_files.insert(destination.clone());
                tsrs_input_files.push(destination);

                let base_js_name = ts_rel
                    .with_extension("js")
                    .file_name()
                    .and_then(std::ffi::OsStr::to_str)
                    .unwrap_or("Component.js")
                    .to_owned();
                stage_svelte_variants(
                    staging,
                    path,
                    rel,
                    &base_js_name,
                    true,
                    prebundled_js_outputs,
                )?;
            }
            ModuleKind::SvelteTsModule { has_default_export } => {
                let destination = staging.source_directory.join(rel);
                write_staged_file(&destination, rewritten, "write staged svelte.ts module")?;
                tsrs_input_files.push(destination);

                let base_js_name = rel
                    .with_extension("js")
                    .file_name()
                    .and_then(std::ffi::OsStr::to_str)
                    .unwrap_or("module.svelte.js")
                    .to_owned();
                stage_svelte_variants(
                    staging,
                    path,
                    rel,
                    &base_js_name,
                    *has_default_export,
                    prebundled_js_outputs,
                )?;
            }
            ModuleKind::PrebundledJs { dts_path } => {
                stage_prebundled_js_module(
                    staging,
                    rel,
                    dts_path.as_deref(),
                    rewritten,
                    prebundled_js_outputs,
                )?;
            }
        }
    }
    Ok((tsrs_input_files, svelte_virtual_ts_files))
}

fn stage_prebundled_js_module(
    staging: &StagingContext<'_>,
    rel: &Path,
    dts_path: Option<&Path>,
    rewritten: String,
    prebundled_js_outputs: &mut Vec<(PathBuf, String)>,
) -> Result<(), FrontendError> {
    if let Some(dts) = dts_path {
        let dts_rel = rel.with_extension("d.ts");
        let dts_destination = staging.source_directory.join(&dts_rel);
        let dts_content = fs::read_to_string(dts).map_err(|source| FrontendError::Io {
            action: "read sibling declaration file",
            path: dts.to_path_buf(),
            message: source.to_string(),
        })?;
        write_staged_file(
            &dts_destination,
            dts_content,
            "write staged declaration file",
        )?;
    } else {
        let js_source_destination = staging.source_directory.join(rel);
        write_staged_file(
            &js_source_destination,
            &rewritten,
            "write staged javascript module",
        )?;
    }
    let js_emit_destination = staging.emit_directory.join(rel);
    prebundled_js_outputs.push((js_emit_destination, rewritten));
    Ok(())
}

fn stage_svelte_variants(
    staging: &StagingContext<'_>,
    path: &Path,
    rel: &Path,
    base_js_name: &str,
    has_default_export: bool,
    prebundled_js_outputs: &mut Vec<(PathBuf, String)>,
) -> Result<(), FrontendError> {
    for target in [SvelteTarget::Client, SvelteTarget::Server] {
        let key = SvelteVariantKey {
            path: path.to_path_buf(),
            target,
        };
        let Some(variant) = staging.graph.svelte_variants.get(&key) else {
            continue;
        };
        let dts_rel = staged_svelte_dts_rel(rel, target);
        let dts_destination = staging.source_directory.join(&dts_rel);
        let dts_content = if has_default_export {
            format!(
                "export {{ default }} from \"./{base_js_name}\";\nexport * from \"./{base_js_name}\";\n"
            )
        } else {
            format!("export * from \"./{base_js_name}\";\n")
        };
        fs::write(&dts_destination, dts_content).map_err(|source| FrontendError::Io {
            action: "write staged svelte variant declaration",
            path: dts_destination,
            message: source.to_string(),
        })?;

        let js_rel = staged_svelte_js_rel(rel, target);
        let js_emit_destination = staging.emit_directory.join(&js_rel);
        let rewritten_compiled_js = rewrite_specifiers_and_workers(
            &variant.compiled_js,
            &variant.compiled_js_edges,
            &[],
            &[],
            &[],
            &js_rel,
            staging,
        );
        prebundled_js_outputs.push((js_emit_destination, rewritten_compiled_js));
    }
    Ok(())
}

fn apply_staged_jsx_pragma(
    source: String,
    importer_rel: &Path,
    jsx_info: &ModuleJsxInfo,
    jsx_shim_dirs: &BTreeMap<PathBuf, PathBuf>,
) -> String {
    match &jsx_info.config {
        JsxConfig::Automatic { import_source } => {
            let Some(runtime_target) = &jsx_info.runtime_target else {
                return source;
            };
            let Some(shim_dir_rel) = jsx_shim_dirs.get(runtime_target) else {
                return source;
            };
            let relative_shim_dir = relative_specifier(importer_rel, shim_dir_rel);
            if jsx_info.import_source_span.is_some() {
                // Replace the @jsxImportSource value in place without shifting line numbers.
                let pattern = format!("@jsxImportSource {import_source}");
                if let Some(pos) = source.find(&pattern) {
                    let mut updated = String::with_capacity(source.len() + relative_shim_dir.len());
                    updated.push_str(&source[..pos]);
                    updated.push_str("@jsxImportSource ");
                    updated.push_str(&relative_shim_dir);
                    updated.push_str(&source[pos + pattern.len()..]);
                    return updated;
                }
            }
            format!("/** @jsxImportSource {relative_shim_dir} */ {source}")
        }
        JsxConfig::Classic { factory, fragment } => {
            let mut prefix = String::new();
            if !source.contains("@jsxRuntime") {
                prefix.push_str("/** @jsxRuntime classic */ ");
            }
            if !source.contains("@jsx ") && !source.contains("@jsx\t") {
                prefix.push_str("/** @jsx ");
                prefix.push_str(factory);
                prefix.push_str(" */ ");
            }
            if let Some(fragment_name) = fragment
                && !source.contains("@jsxFrag")
            {
                prefix.push_str("/** @jsxFrag ");
                prefix.push_str(fragment_name);
                prefix.push_str(" */ ");
            }
            if prefix.is_empty() {
                source
            } else {
                prefix.push_str(&source);
                prefix
            }
        }
    }
}

fn staged_svelte_js_rel(rel: &Path, target: SvelteTarget) -> PathBuf {
    let suffix = match target {
        SvelteTarget::Client => "client.js",
        SvelteTarget::Server => "server.js",
    };
    let mut file_name = rel
        .file_name()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or("module.svelte")
        .to_owned();
    file_name.push('.');
    file_name.push_str(suffix);
    rel.with_file_name(file_name)
}

fn staged_svelte_dts_rel(rel: &Path, target: SvelteTarget) -> PathBuf {
    let suffix = match target {
        SvelteTarget::Client => "client.d.ts",
        SvelteTarget::Server => "server.d.ts",
    };
    let mut file_name = rel
        .file_name()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or("module.svelte")
        .to_owned();
    file_name.push('.');
    file_name.push_str(suffix);
    rel.with_file_name(file_name)
}

struct RawStaticSpecifier {
    span_start: usize,
    span_end: usize,
    specifier: String,
    asset_type: Option<AssetImportType>,
    svelte_target: Option<SvelteTarget>,
}

struct ParsedImportAttributes {
    asset_type: Option<AssetImportType>,
    svelte_target: Option<SvelteTarget>,
    clause_end: usize,
}

fn extract_static_specifiers_from_program(
    current_path: &Path,
    source: &str,
    program: &oxc_ast::ast::Program<'_>,
) -> Result<Vec<RawStaticSpecifier>, FrontendError> {
    let mut specifiers = Vec::new();

    for statement in &program.body {
        let extracted = match statement {
            Statement::ImportDeclaration(declaration) => {
                Some((&declaration.source, declaration.with_clause.as_deref()))
            }
            Statement::ExportFromDeclaration(declaration) => {
                Some((&declaration.source, declaration.with_clause.as_deref()))
            }
            Statement::ExportAllDeclaration(declaration) => {
                Some((&declaration.source, declaration.with_clause.as_deref()))
            }
            _ => None,
        };
        if let Some((literal, with_clause)) = extracted {
            let start = usize::try_from(literal.span.start).unwrap_or(0);
            let end = usize::try_from(literal.span.end).unwrap_or(0);
            if start < end
                && end <= source.len()
                && let Some(value) = literal.value.as_str()
            {
                let parsed_attribute = parse_import_attributes(current_path, with_clause)?;
                let (asset_type, svelte_target, replace_end) = match parsed_attribute {
                    Some(parsed) => (
                        parsed.asset_type,
                        parsed.svelte_target,
                        parsed.clause_end.max(end),
                    ),
                    None => (None, None, end),
                };
                specifiers.push(RawStaticSpecifier {
                    span_start: start,
                    span_end: replace_end,
                    specifier: value.to_owned(),
                    asset_type,
                    svelte_target,
                });
            }
        }
    }

    let mut collector = DynamicImportCollector {
        source,
        specifiers: &mut specifiers,
    };
    collector.visit_program(program);

    Ok(specifiers)
}

struct DynamicImportCollector<'a> {
    source: &'a str,
    specifiers: &'a mut Vec<RawStaticSpecifier>,
}

impl<'a> Visit<'a> for DynamicImportCollector<'_> {
    fn visit_import_expression(&mut self, expression: &ImportExpression<'a>) {
        if let Expression::StringLiteral(literal) = &expression.source {
            let start = usize::try_from(literal.span.start).unwrap_or(0);
            let end = usize::try_from(literal.span.end).unwrap_or(0);
            if start < end
                && end <= self.source.len()
                && let Some(value) = literal.value.as_str()
            {
                self.specifiers.push(RawStaticSpecifier {
                    span_start: start,
                    span_end: end,
                    specifier: value.to_owned(),
                    asset_type: None,
                    svelte_target: None,
                });
            }
        }
        walk::walk_import_expression(self, expression);
    }
}

fn parse_import_attributes(
    current_path: &Path,
    with_clause: Option<&WithClause<'_>>,
) -> Result<Option<ParsedImportAttributes>, FrontendError> {
    let Some(clause) = with_clause else {
        return Ok(None);
    };
    if clause.with_entries.is_empty() {
        return Ok(None);
    }

    let mut asset_type = None;
    let mut svelte_target = None;
    for entry in &clause.with_entries {
        let key_name = match &entry.key {
            ImportAttributeKey::Identifier(identifier) => identifier.name.as_str(),
            ImportAttributeKey::StringLiteral(literal) => {
                literal.value.as_str().unwrap_or_default()
            }
        };
        let value = entry.value.value.as_str().unwrap_or_default();
        match key_name {
            "type" => {
                let Some(parsed_type) = AssetImportType::from_attribute_value(value) else {
                    return Err(FrontendError::ResolutionFailed {
                        message: format!(
                            "import attribute error in `{}`: unsupported import attribute type `{value}` (supported types: blob, bytes, csv, file, json, json5, jsonc, jsonl, text, toml, yaml)",
                            current_path.display()
                        ),
                    });
                };
                asset_type = Some(parsed_type);
            }
            "target" => {
                let parsed_target = match value {
                    "client" => SvelteTarget::Client,
                    "server" => SvelteTarget::Server,
                    _ => {
                        return Err(FrontendError::ResolutionFailed {
                            message: format!(
                                "import attribute error in `{}`: unsupported import attribute target `{value}` (supported targets: client, server)",
                                current_path.display()
                            ),
                        });
                    }
                };
                svelte_target = Some(parsed_target);
            }
            _ => {
                return Err(FrontendError::ResolutionFailed {
                    message: format!(
                        "import attribute error in `{}`: unsupported import attribute `{key_name}` (supported attributes: type, target)",
                        current_path.display()
                    ),
                });
            }
        }
    }

    let clause_end = usize::try_from(clause.span.end).unwrap_or(0);
    if asset_type.is_none() && svelte_target.is_none() {
        return Ok(None);
    }
    Ok(Some(ParsedImportAttributes {
        asset_type,
        svelte_target,
        clause_end,
    }))
}

fn parse_structured_asset(
    asset_path: &Path,
    asset_type: AssetImportType,
    bytes: &[u8],
) -> Result<serde_json::Value, FrontendError> {
    match asset_type {
        AssetImportType::Json => {
            serde_json::from_slice::<serde_json::Value>(bytes).map_err(|error| {
                FrontendError::ResolutionFailed {
                    message: format!(
                        "failed to parse JSON asset `{}`: {error}",
                        asset_path.display()
                    ),
                }
            })
        }
        AssetImportType::Json5 => {
            let text = decode_utf8_asset(asset_path, "JSON5", bytes)?;
            json5::from_str::<serde_json::Value>(text).map_err(|error| {
                FrontendError::ResolutionFailed {
                    message: format!(
                        "failed to parse JSON5 asset `{}`: {error}",
                        asset_path.display()
                    ),
                }
            })
        }
        AssetImportType::Jsonc => {
            let text = decode_utf8_asset(asset_path, "JSONC", bytes)?;
            let options = jsonc_parser::ParseOptions {
                allow_comments: true,
                allow_trailing_commas: true,
                allow_loose_object_property_names: false,
                ..jsonc_parser::ParseOptions::default()
            };
            let parsed = jsonc_parser::parse_to_value(text, &options).map_err(|error| {
                FrontendError::ResolutionFailed {
                    message: format!(
                        "failed to parse JSONC asset `{}`: {error}",
                        asset_path.display()
                    ),
                }
            })?;
            let Some(json_value) = parsed else {
                return Err(FrontendError::ResolutionFailed {
                    message: format!(
                        "failed to parse JSONC asset `{}`: unexpected end of input",
                        asset_path.display()
                    ),
                });
            };
            jsonc_value_to_json(asset_path, json_value)
        }
        AssetImportType::Jsonl => {
            let text = decode_utf8_asset(asset_path, "JSONL", bytes)?;
            let reader =
                serde_jsonlines::JsonLinesReader::new(std::io::Cursor::new(text.as_bytes()));
            let mut values = Vec::new();
            for line_result in reader.read_all::<serde_json::Value>() {
                let value = line_result.map_err(|error| FrontendError::ResolutionFailed {
                    message: format!(
                        "failed to parse JSONL asset `{}`: {error}",
                        asset_path.display()
                    ),
                })?;
                values.push(value);
            }
            Ok(serde_json::Value::Array(values))
        }
        AssetImportType::Toml => {
            let text = decode_utf8_asset(asset_path, "TOML", bytes)?;
            let parsed: toml::Table =
                toml::from_str(text).map_err(|error| FrontendError::ResolutionFailed {
                    message: format!(
                        "failed to parse TOML asset `{}`: {error}",
                        asset_path.display()
                    ),
                })?;
            Ok(toml_value_to_json(toml::Value::Table(parsed)))
        }
        AssetImportType::Yaml => {
            let text = decode_utf8_asset(asset_path, "YAML", bytes)?;
            let parsed: serde_yaml_ng::Value =
                serde_yaml_ng::from_str(text).map_err(|error| FrontendError::ResolutionFailed {
                    message: format!(
                        "failed to parse YAML asset `{}`: {error}",
                        asset_path.display()
                    ),
                })?;
            yaml_value_to_json(asset_path, parsed)
        }
        AssetImportType::Csv => parse_csv_asset(asset_path, bytes).map(|(rows, _)| rows),
        AssetImportType::Text
        | AssetImportType::Bytes
        | AssetImportType::Blob
        | AssetImportType::File => {
            unreachable!("only structured asset types call parse_structured_asset")
        }
    }
}

fn decode_utf8_asset<'a>(
    asset_path: &Path,
    format_name: &str,
    bytes: &'a [u8],
) -> Result<&'a str, FrontendError> {
    std::str::from_utf8(bytes).map_err(|error| FrontendError::ResolutionFailed {
        message: format!(
            "failed to decode UTF-8 {format_name} asset `{}`: {error}",
            asset_path.display()
        ),
    })
}

fn jsonc_value_to_json(
    asset_path: &Path,
    value: jsonc_parser::JsonValue<'_>,
) -> Result<serde_json::Value, FrontendError> {
    match value {
        jsonc_parser::JsonValue::Null => Ok(serde_json::Value::Null),
        jsonc_parser::JsonValue::Boolean(flag) => Ok(serde_json::Value::Bool(flag)),
        jsonc_parser::JsonValue::String(text) => Ok(serde_json::Value::String(text.into_owned())),
        jsonc_parser::JsonValue::Number(raw_number) => {
            serde_json::from_str::<serde_json::Value>(raw_number).map_err(|error| {
                FrontendError::ResolutionFailed {
                    message: format!(
                        "failed to parse JSONC number in `{}`: {error}",
                        asset_path.display()
                    ),
                }
            })
        }
        jsonc_parser::JsonValue::Array(items) => {
            let mut converted = Vec::with_capacity(items.len());
            for item in items {
                converted.push(jsonc_value_to_json(asset_path, item)?);
            }
            Ok(serde_json::Value::Array(converted))
        }
        jsonc_parser::JsonValue::Object(entries) => {
            let mut map = serde_json::Map::with_capacity(entries.len());
            for (key, entry_value) in entries {
                map.insert(
                    key.into_owned(),
                    jsonc_value_to_json(asset_path, entry_value)?,
                );
            }
            Ok(serde_json::Value::Object(map))
        }
    }
}

const NON_FINITE_FLOAT_MARKER_KEY: &str = "__ttunlov_asset_float";

fn serialize_asset_js_expression(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Null => "null".to_owned(),
        serde_json::Value::Bool(flag) => flag.to_string(),
        serde_json::Value::Number(number) => number.to_string(),
        serde_json::Value::String(text) => {
            serde_json::to_string(text).unwrap_or_else(|_| "\"\"".to_owned())
        }
        serde_json::Value::Array(items) => {
            let elements: Vec<String> = items.iter().map(serialize_asset_js_expression).collect();
            format!("[{}]", elements.join(","))
        }
        serde_json::Value::Object(entries) => {
            if entries.len() == 1
                && let Some(serde_json::Value::String(tag)) =
                    entries.get(NON_FINITE_FLOAT_MARKER_KEY)
            {
                return match tag.as_str() {
                    "Infinity" => "Infinity".to_owned(),
                    "-Infinity" => "-Infinity".to_owned(),
                    _ => "NaN".to_owned(),
                };
            }
            let fields: Vec<String> = entries
                .iter()
                .map(|(key, entry_value)| {
                    let quoted_key =
                        serde_json::to_string(key).unwrap_or_else(|_| "\"\"".to_owned());
                    format!(
                        "{quoted_key}:{}",
                        serialize_asset_js_expression(entry_value)
                    )
                })
                .collect();
            format!("{{{}}}", fields.join(","))
        }
    }
}

fn non_finite_float_marker(float: f64) -> serde_json::Value {
    let tag = if float.is_nan() {
        "NaN"
    } else if float.is_sign_negative() {
        "-Infinity"
    } else {
        "Infinity"
    };
    serde_json::json!({ NON_FINITE_FLOAT_MARKER_KEY: tag })
}

fn toml_value_to_json(value: toml::Value) -> serde_json::Value {
    match value {
        toml::Value::String(text) => serde_json::Value::String(text),
        toml::Value::Integer(integer) => serde_json::Value::Number(integer.into()),
        toml::Value::Float(float) => serde_json::Number::from_f64(float)
            .map_or_else(|| non_finite_float_marker(float), serde_json::Value::Number),
        toml::Value::Boolean(flag) => serde_json::Value::Bool(flag),
        toml::Value::Datetime(datetime) => serde_json::Value::String(datetime.to_string()),
        toml::Value::Array(items) => {
            serde_json::Value::Array(items.into_iter().map(toml_value_to_json).collect())
        }
        toml::Value::Table(table) => {
            let mut map = serde_json::Map::with_capacity(table.len());
            for (key, entry_value) in table {
                map.insert(key, toml_value_to_json(entry_value));
            }
            serde_json::Value::Object(map)
        }
    }
}

fn yaml_value_to_json(
    asset_path: &Path,
    value: serde_yaml_ng::Value,
) -> Result<serde_json::Value, FrontendError> {
    match value {
        serde_yaml_ng::Value::Null => Ok(serde_json::Value::Null),
        serde_yaml_ng::Value::Bool(flag) => Ok(serde_json::Value::Bool(flag)),
        serde_yaml_ng::Value::Number(number) => {
            if let Some(signed) = number.as_i64() {
                Ok(serde_json::Value::Number(signed.into()))
            } else if let Some(unsigned) = number.as_u64() {
                Ok(serde_json::Value::Number(unsigned.into()))
            } else if let Some(float) = number.as_f64() {
                Ok(serde_json::Number::from_f64(float)
                    .map_or_else(|| non_finite_float_marker(float), serde_json::Value::Number))
            } else {
                Err(FrontendError::ResolutionFailed {
                    message: format!(
                        "unsupported YAML number `{number}` in `{}`",
                        asset_path.display()
                    ),
                })
            }
        }
        serde_yaml_ng::Value::String(text) => Ok(serde_json::Value::String(text)),
        serde_yaml_ng::Value::Sequence(items) => {
            let mut converted = Vec::with_capacity(items.len());
            for item in items {
                converted.push(yaml_value_to_json(asset_path, item)?);
            }
            Ok(serde_json::Value::Array(converted))
        }
        serde_yaml_ng::Value::Mapping(mapping) => {
            let mut map = serde_json::Map::with_capacity(mapping.len());
            for (key, entry_value) in mapping {
                let key_string = match key {
                    serde_yaml_ng::Value::Null => "null".to_owned(),
                    serde_yaml_ng::Value::Bool(flag) => flag.to_string(),
                    serde_yaml_ng::Value::Number(number) => number.to_string(),
                    serde_yaml_ng::Value::String(text) => text,
                    other => {
                        return Err(FrontendError::ResolutionFailed {
                            message: format!(
                                "unsupported non-scalar YAML mapping key `{other:?}` in `{}`",
                                asset_path.display()
                            ),
                        });
                    }
                };
                map.insert(key_string, yaml_value_to_json(asset_path, entry_value)?);
            }
            Ok(serde_json::Value::Object(map))
        }
        serde_yaml_ng::Value::Tagged(tagged) => yaml_value_to_json(asset_path, tagged.value),
    }
}

fn parse_csv_asset(
    asset_path: &Path,
    bytes: &[u8],
) -> Result<(serde_json::Value, Vec<String>), FrontendError> {
    let mut reader = csv::ReaderBuilder::new()
        .has_headers(true)
        .flexible(true)
        .from_reader(bytes);
    let headers: Vec<String> = reader
        .headers()
        .map_err(|error| FrontendError::ResolutionFailed {
            message: format!(
                "failed to parse CSV asset `{}`: {error}",
                asset_path.display()
            ),
        })?
        .iter()
        .map(ToOwned::to_owned)
        .collect();

    let mut rows = Vec::new();
    for record_result in reader.records() {
        let record = record_result.map_err(|error| FrontendError::ResolutionFailed {
            message: format!(
                "failed to parse CSV asset `{}`: {error}",
                asset_path.display()
            ),
        })?;
        let mut row_object = serde_json::Map::with_capacity(headers.len());
        for (index, header) in headers.iter().enumerate() {
            let cell = record.get(index).unwrap_or_default().to_owned();
            row_object.insert(header.clone(), serde_json::Value::String(cell));
        }
        rows.push(serde_json::Value::Object(row_object));
    }
    Ok((serde_json::Value::Array(rows), headers))
}

fn synthesize_asset_module(
    asset_path: &Path,
    asset_type: AssetImportType,
    cached: &CachedAsset,
) -> Result<(String, String), FrontendError> {
    let bytes = cached.bytes.as_slice();
    match asset_type {
        AssetImportType::Csv => Ok(synthesize_csv_asset_module(cached)),
        AssetImportType::Json
        | AssetImportType::Json5
        | AssetImportType::Jsonc
        | AssetImportType::Jsonl
        | AssetImportType::Toml
        | AssetImportType::Yaml => {
            let parsed = cached
                .parsed_json
                .as_ref()
                .expect("structured asset must have cached parsed_json");
            let ts_type = json_value_to_ts_type(parsed);
            let serialized = serialize_asset_js_expression(parsed);
            let dts = format!("declare const value: {ts_type};\nexport default value;\n");
            let js = format!("const value = {serialized};\nexport default value;\n");
            Ok((dts, js))
        }
        AssetImportType::Text => synthesize_text_asset_module(asset_path, bytes),
        AssetImportType::Bytes => {
            let dts =
                "declare const bytes: Uint8Array<ArrayBuffer>;\nexport default bytes;\n".to_owned();
            let js = format!(
                "const bytes = {};\nexport default bytes;\n",
                format_uint8_array_literal(bytes)
            );
            Ok((dts, js))
        }
        AssetImportType::Blob => Ok(synthesize_blob_asset_module(asset_path, bytes)),
        AssetImportType::File => Ok(synthesize_file_asset_module(asset_path, bytes)),
    }
}

fn synthesize_csv_asset_module(cached: &CachedAsset) -> (String, String) {
    let parsed = cached
        .parsed_json
        .as_ref()
        .expect("CSV asset must have cached parsed_json");
    let headers = cached
        .csv_headers
        .as_deref()
        .expect("CSV asset must have cached csv_headers");
    let ts_type = if headers.is_empty() {
        "Record<string, string>[]".to_owned()
    } else {
        let fields: Vec<String> = headers
            .iter()
            .map(|header| {
                let quoted = serde_json::to_string(header).unwrap_or_else(|_| "\"\"".to_owned());
                format!("{quoted}: string;")
            })
            .collect();
        format!("{{ {} }}[]", fields.join(" "))
    };
    let serialized = serialize_asset_js_expression(parsed);
    let dts = format!("declare const value: {ts_type};\nexport default value;\n");
    let js = format!("const value = {serialized};\nexport default value;\n");
    (dts, js)
}

fn synthesize_text_asset_module(
    asset_path: &Path,
    bytes: &[u8],
) -> Result<(String, String), FrontendError> {
    let text = std::str::from_utf8(bytes).map_err(|error| FrontendError::ResolutionFailed {
        message: format!(
            "failed to decode UTF-8 text asset `{}`: {error}",
            asset_path.display()
        ),
    })?;
    let serialized = serde_json::to_string(text).map_err(|error| FrontendError::BundleFailed {
        message: format!(
            "failed to serialize text asset `{}`: {error}",
            asset_path.display()
        ),
    })?;
    let dts = "declare const content: string;\nexport default content;\n".to_owned();
    let js = format!("const content = {serialized};\nexport default content;\n");
    Ok((dts, js))
}

fn synthesize_blob_asset_module(asset_path: &Path, bytes: &[u8]) -> (String, String) {
    let mime_type = mime_type_for_path(asset_path);
    let serialized_mime = serde_json::to_string(mime_type)
        .unwrap_or_else(|_| "\"application/octet-stream\"".to_owned());
    let dts = "declare const blob: Blob;\nexport default blob;\n".to_owned();
    let js = format!(
        "const blob = new Blob([{}], {{ type: {serialized_mime} }});\nexport default blob;\n",
        format_uint8_array_literal(bytes)
    );
    (dts, js)
}

fn synthesize_file_asset_module(asset_path: &Path, bytes: &[u8]) -> (String, String) {
    let mime_type = mime_type_for_path(asset_path);
    let serialized_mime = serde_json::to_string(mime_type)
        .unwrap_or_else(|_| "\"application/octet-stream\"".to_owned());
    let file_name = asset_path
        .file_name()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or("asset");
    let serialized_name =
        serde_json::to_string(file_name).unwrap_or_else(|_| "\"asset\"".to_owned());
    let dts = "declare const file: File;\nexport default file;\n".to_owned();
    let js = format!(
        "const file = new File([{}], {serialized_name}, {{ type: {serialized_mime} }});\nexport default file;\n",
        format_uint8_array_literal(bytes)
    );
    (dts, js)
}

fn json_value_to_ts_type(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Null => "null".to_owned(),
        serde_json::Value::Bool(_) => "boolean".to_owned(),
        serde_json::Value::Number(_) => "number".to_owned(),
        serde_json::Value::String(_) => "string".to_owned(),
        serde_json::Value::Array(items) => {
            if items.is_empty() {
                return "unknown[]".to_owned();
            }
            let unique_types: BTreeSet<String> = items.iter().map(json_value_to_ts_type).collect();
            if unique_types.len() == 1
                && let Some(only_type) = unique_types.into_iter().next()
            {
                if only_type.contains(' ') || only_type.contains('|') {
                    return format!("({only_type})[]");
                }
                return format!("{only_type}[]");
            }
            let union = items
                .iter()
                .map(json_value_to_ts_type)
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect::<Vec<_>>()
                .join(" | ");
            format!("({union})[]")
        }
        serde_json::Value::Object(entries) => {
            if entries.len() == 1 && entries.contains_key(NON_FINITE_FLOAT_MARKER_KEY) {
                return "number".to_owned();
            }
            if entries.is_empty() {
                return "Record<string, never>".to_owned();
            }
            let fields: Vec<String> = entries
                .iter()
                .map(|(key, entry_value)| {
                    let quoted_key =
                        serde_json::to_string(key).unwrap_or_else(|_| "\"\"".to_owned());
                    format!("{quoted_key}: {};", json_value_to_ts_type(entry_value))
                })
                .collect();
            format!("{{ {} }}", fields.join(" "))
        }
    }
}

fn encode_base64(input: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut output = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let first = u32::from(chunk[0]);
        let second = chunk.get(1).copied().map_or(0, u32::from);
        let third = chunk.get(2).copied().map_or(0, u32::from);
        let triple = (first << 16) | (second << 8) | third;
        output.push(char::from(ALPHABET[((triple >> 18) & 0x3f) as usize]));
        output.push(char::from(ALPHABET[((triple >> 12) & 0x3f) as usize]));
        if chunk.len() > 1 {
            output.push(char::from(ALPHABET[((triple >> 6) & 0x3f) as usize]));
        } else {
            output.push('=');
        }
        if chunk.len() > 2 {
            output.push(char::from(ALPHABET[(triple & 0x3f) as usize]));
        } else {
            output.push('=');
        }
    }
    output
}

fn format_uint8_array_literal(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return "new Uint8Array(0)".to_owned();
    }
    let mut output = String::with_capacity(bytes.len() * 4 + 20);
    output.push_str("new Uint8Array([");
    for (index, byte) in bytes.iter().enumerate() {
        if index > 0 {
            output.push(',');
        }
        let _ = write!(output, "{byte}");
    }
    output.push_str("])");
    output
}

fn mime_type_for_path(path: &Path) -> &'static str {
    mime_guess::from_path(path)
        .first_raw()
        .unwrap_or("application/octet-stream")
}

fn rewrite_specifiers_and_workers(
    source: &str,
    edges: &[ModuleEdge],
    worker_rewrites: &[WorkerRewrite],
    ssr_render_rewrites: &[SsrRenderRewrite],
    browser_bundle_rewrites: &[BrowserBundleRewrite],
    importer_rel: &Path,
    staging: &StagingContext<'_>,
) -> String {
    if edges.is_empty()
        && worker_rewrites.is_empty()
        && ssr_render_rewrites.is_empty()
        && browser_bundle_rewrites.is_empty()
    {
        return source.to_owned();
    }
    let rel_paths = staging.rel_paths;
    let asset_rel_paths = staging.asset_rel_paths;
    let browser_bundle_rel_paths = staging.browser_bundle_rel_paths;
    let is_typescript = importer_rel
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .is_some_and(|ext| matches!(ext, "ts" | "tsx" | "mts" | "cts"));

    let mut replacements: Vec<(usize, usize, String)> = Vec::with_capacity(
        edges.len()
            + worker_rewrites.len()
            + ssr_render_rewrites.len()
            + browser_bundle_rewrites.len(),
    );
    for edge in edges {
        if worker_rewrites.iter().any(|rewrite| {
            rewrite.span_start <= edge.span_start && edge.span_end <= rewrite.span_end
        }) {
            continue;
        }
        if let Some(asset_type) = edge.asset_type {
            if let Some(target_asset_js_rel) =
                asset_rel_paths.get(&(edge.target.clone(), asset_type))
            {
                let relative = relative_specifier(importer_rel, target_asset_js_rel);
                replacements.push((edge.span_start, edge.span_end, format!("\"{relative}\"")));
            }
            continue;
        }
        if let Some(target_rel) = rel_paths.get(&edge.target) {
            let target_js_rel = match edge.svelte_target {
                Some(target) => staged_svelte_js_rel(target_rel, target),
                None if target_rel.extension().and_then(std::ffi::OsStr::to_str) == Some("jsx") => {
                    target_rel.clone()
                }
                None => target_rel.with_extension("js"),
            };
            let relative = relative_specifier(importer_rel, &target_js_rel);
            replacements.push((edge.span_start, edge.span_end, format!("\"{relative}\"")));
        }
    }
    for rewrite in worker_rewrites {
        let replacement = if rewrite.is_function && is_typescript {
            format!(
                "(new URL(\"ttunlov-entry:{}\") as unknown as () => void)",
                rewrite.entry_id
            )
        } else {
            format!("new URL(\"ttunlov-entry:{}\")", rewrite.entry_id)
        };
        replacements.push((rewrite.span_start, rewrite.span_end, replacement));
    }
    let mut synthesized_imports: BTreeMap<String, String> = BTreeMap::new();
    for rewrite in ssr_render_rewrites {
        replacements.push((
            rewrite.span_start,
            rewrite.span_end,
            rewrite.binding_name.clone(),
        ));
        if let Some(target_rel) = rel_paths.get(&rewrite.target) {
            let server_js_rel = staged_svelte_js_rel(target_rel, SvelteTarget::Server);
            let relative = relative_specifier(importer_rel, &server_js_rel);
            synthesized_imports.insert(rewrite.binding_name.clone(), relative);
        }
    }
    for rewrite in browser_bundle_rewrites {
        replacements.push((
            rewrite.span_start,
            rewrite.span_end,
            rewrite.binding_name.clone(),
        ));
        if let Some(target_bundle_js_rel) = browser_bundle_rel_paths.get(&rewrite.bundle_key) {
            let relative = relative_specifier(importer_rel, target_bundle_js_rel);
            synthesized_imports.insert(rewrite.binding_name.clone(), relative);
        }
    }
    replacements.sort_by_key(|entry| std::cmp::Reverse(entry.0));

    let mut rewritten_source = source.to_owned();
    for (span_start, span_end, replacement) in replacements {
        if span_start <= span_end && span_end <= rewritten_source.len() {
            rewritten_source.replace_range(span_start..span_end, &replacement);
        }
    }
    append_synthesized_imports(&mut rewritten_source, &synthesized_imports);
    if is_typescript {
        append_forwarded_import_type_refs(&mut rewritten_source, worker_rewrites);
    }
    rewritten_source
}

fn append_synthesized_imports(
    rewritten_source: &mut String,
    synthesized_imports: &BTreeMap<String, String>,
) {
    if synthesized_imports.is_empty() {
        return;
    }
    if !rewritten_source.ends_with('\n') {
        rewritten_source.push('\n');
    }
    for (binding_name, relative_path) in synthesized_imports {
        let _ = writeln!(
            rewritten_source,
            "import {binding_name} from \"{relative_path}\";"
        );
    }
}

fn append_forwarded_import_type_refs(
    rewritten_source: &mut String,
    worker_rewrites: &[WorkerRewrite],
) {
    let mut kept_values = BTreeSet::new();
    let mut kept_types = BTreeSet::new();
    for rewrite in worker_rewrites {
        for local in &rewrite.forwarded_value_locals {
            kept_values.insert(local.as_str());
        }
        for local in &rewrite.forwarded_type_locals {
            kept_types.insert(local.as_str());
        }
    }
    if kept_values.is_empty() && kept_types.is_empty() {
        return;
    }
    if !rewritten_source.ends_with('\n') {
        rewritten_source.push('\n');
    }
    rewritten_source.push_str("void (0 as unknown as [");
    let mut first = true;
    for local in kept_values {
        if !first {
            rewritten_source.push_str(", ");
        }
        let _ = write!(rewritten_source, "typeof {local}");
        first = false;
    }
    for local in kept_types {
        if !first {
            rewritten_source.push_str(", ");
        }
        rewritten_source.push_str(local);
        first = false;
    }
    rewritten_source.push_str("]);\n");
}

fn relative_specifier(from_file: &Path, to_file: &Path) -> String {
    let from_directory = from_file.parent().unwrap_or_else(|| Path::new(""));
    let from_parts: Vec<&std::ffi::OsStr> = from_directory
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s),
            _ => None,
        })
        .collect();
    let to_parts: Vec<&std::ffi::OsStr> = to_file
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s),
            _ => None,
        })
        .collect();

    let mut common = 0;
    while common < from_parts.len()
        && common < to_parts.len()
        && from_parts[common] == to_parts[common]
    {
        common += 1;
    }

    let mut segments = Vec::new();
    for _ in common..from_parts.len() {
        segments.push("..".to_owned());
    }
    for part in &to_parts[common..] {
        segments.push(part.to_string_lossy().into_owned());
    }

    let joined = segments.join("/");
    if joined.starts_with("../") {
        joined
    } else {
        format!("./{joined}")
    }
}

#[cfg(test)]
#[path = "module_graph_tests.rs"]
mod tests;
