//! Stage 1 (`tsrs`) and Stage 2 (`rolldown`) frontend driver for `ttunlov_cli`.

use std::borrow::Cow;
use std::env;
use std::error::Error;
use std::fmt;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

fn lock_unpoisoned<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

use rolldown::{
    Bundler, BundlerOptions, BundlerTransformOptions, Either, OutputFormat, RawCompressOptions,
    RawMinifyOptions, RawMinifyOptionsDetailed, SourceMapType,
};
use rolldown_common::{CodeSplittingMode, Output, ResolvedExternal, side_effects::HookSideEffects};
use rolldown_plugin::{
    HookLoadArgs, HookLoadOutput, HookLoadReturn, HookResolveIdArgs, HookResolveIdOutput,
    HookResolveIdReturn, HookTransformArgs, HookTransformOutput, HookTransformReturn, HookUsage,
    Plugin, PluginContext, SharedLoadPluginContext, SharedTransformPluginContext,
};
use serde::{Deserialize, Serialize};
use tsrs_compiler::Context;
use tsrs_execute::execute::command_line;
use tsrs_execute::tsc::{ExitStatus, ReadWriteCloser, System};
use tsrs_vfs::{Entries, FS, FileInfo, bundled, osvfs};
use ttunlov_svelte_compiler::SvelteTarget;

use crate::dts_rollup::{is_external_runtime_specifier, rollup_declarations};
use crate::importmap::ImportMap;
use crate::lowering::{
    OXC_RUNTIME_HELPER_PREFIX, emit_isolated_declarations, lower_hermes_unsupported_syntax,
    resolve_oxc_runtime_helper,
};
use crate::module_graph::{ModuleGraph, build_module_graph, stage_module_graph};
use crate::sourcemap_chain::normalize_sourcemap_paths;
use crate::stdlib::{
    SVELTE_CLIENT_ENTRY_WRAPPER_JS, SvelteModuleResolution, ambient_declarations,
    lookup_internal_shim_js, lookup_vendored_svelte_file, resolve_builtin_module,
    resolve_internal_shim_relative, resolve_svelte_specifier, resolve_vendored_svelte_relative,
};

/// Writes `contents` to `destination`, creating missing parent directories first.
///
/// # Errors
///
/// Returns [`FrontendError::Io`] if creating parent directories or writing the file fails.
pub(crate) fn write_staged_file(
    destination: &Path,
    contents: impl AsRef<[u8]>,
    action: &'static str,
) -> Result<(), FrontendError> {
    let bytes = contents.as_ref();
    if let Ok(existing) = fs::read(destination)
        && existing == bytes
    {
        return Ok(());
    }
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|source| FrontendError::Io {
            action: "create staging parent directory",
            path: parent.to_path_buf(),
            message: source.to_string(),
        })?;
    }
    fs::write(destination, bytes).map_err(|source| FrontendError::Io {
        action,
        path: destination.to_path_buf(),
        message: source.to_string(),
    })
}

/// A single TypeScript diagnostic reported during Stage 1 (`tsrs`).
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TypeDiagnostic {
    /// Formatted diagnostic text reported by `tsrs`.
    pub message: String,
}

/// Structured TypeScript diagnostic parsed from `tsrs` output for `ttunlov:toolchain/typechecking`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ParsedTypeDiagnostic {
    /// Project-relative file path when present in the diagnostic header.
    pub file_path: Option<String>,
    /// 1-based line number when present in the diagnostic header.
    pub line: Option<u32>,
    /// 1-based column number when present in the diagnostic header.
    pub column: Option<u32>,
    /// TypeScript diagnostic code (for example `"TS2322"`), when present.
    pub code: Option<String>,
    /// Human-readable diagnostic message.
    pub message: String,
}

impl fmt::Display for TypeDiagnostic {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

/// Output produced by `ttunlov bundle` for reusable ES module library distribution.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LibraryBundleOutput {
    /// Standard ES module JavaScript keeping `ttunlov:*` and `svelte/*` external.
    pub code: String,
    /// Chained JSON source map mapping `code` back to original `.ts` sources.
    pub sourcemap_json: Option<String>,
    /// Rolled-up `.d.ts` declaration file when `--output-declarations` is requested.
    pub declarations_dts: Option<String>,
}

/// Output produced by `ttunlov:toolchain/bundling`'s `bundleApplication()` before Hermes AOT
/// lowering, capability analysis, and `app_config.c` generation.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ApplicationBundleOutput {
    /// Bundled main application JavaScript with `ttunlov:*` and `svelte/*` inlined.
    pub code: String,
    /// Bundled static worker entry scripts (`entryId = 1..N`).
    pub workers: Vec<String>,
    /// Optional JSON source map mapping `code` back to original `.ts` sources.
    pub sourcemap_json: Option<String>,
    /// Surviving tree-shaken `ttunlov:*` module specifiers across main and worker bundles.
    pub used_modules: Vec<String>,
    /// Canonical filesystem paths of all transitive source, asset, and config inputs read during bundling.
    pub input_files: Vec<String>,
}

/// Errors returned by the Stage 1–2 TypeScript type-checking and bundling frontend.
#[derive(Clone, Debug, Eq, PartialEq)]
#[non_exhaustive]
pub enum FrontendError {
    /// Stage 1 browser-aligned ESM or `importmap.json` resolution failed.
    ResolutionFailed {
        /// Actionable Stage 1 resolution diagnostic.
        message: String,
    },
    /// Stage 1 static type-checking failed; compilation aborts before `shermes` or Clang.
    TypeCheckFailed {
        /// One or more static type diagnostics.
        diagnostics: Vec<TypeDiagnostic>,
    },
    /// Stage 2 (`rolldown`) bundling failed.
    BundleFailed {
        /// Diagnostic message from `rolldown`.
        message: String,
    },
    /// Filesystem or runtime setup error during Stage 1 or Stage 2.
    Io {
        /// Short description of the failing action.
        action: &'static str,
        /// Relevant filesystem path.
        path: PathBuf,
        /// Underlying OS error text.
        message: String,
    },
}

impl fmt::Display for FrontendError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ResolutionFailed { message } => f.write_str(message),
            Self::TypeCheckFailed { diagnostics } => {
                writeln!(
                    f,
                    "type-checking failed with {} diagnostic(s):",
                    diagnostics.len()
                )?;
                for diag in diagnostics {
                    writeln!(f, "  {diag}")?;
                }
                Ok(())
            }
            Self::BundleFailed { message } => write!(f, "bundling failed: {message}"),
            Self::Io {
                action,
                path,
                message,
            } => write!(f, "failed to {action} `{}`: {message}", path.display()),
        }
    }
}

impl Error for FrontendError {}

const TTUNLOV_LIB_SCHEME: &str = "ttunlov-lib:///";
const TTUNLOV_LIB_PATH: &str = "ttunlov-lib:///libs";
const BUNDLED_LIB_SCHEME: &str = "bundled:///";

/// Returns `true` when a bundled TypeScript standard library file is intentionally excluded
/// from `ttunlov`'s runtime surface (`SharedArrayBuffer`/`Atomics`, built-in `JSON`, `Temporal`,
/// and `Intl` globals).
pub(crate) fn is_excluded_standard_lib(path: &str) -> bool {
    path.ends_with(".sharedmemory.d.ts")
        || path.ends_with(".json.d.ts")
        || path.ends_with(".temporal.d.ts")
        || path.ends_with(".intl.d.ts")
}

/// Virtual filesystem wrapper over `tsrs_vfs::bundled` that serves `tsrs` standard libs
/// under `ttunlov-lib:///libs` (bypassing `tsrs_vfs::bundled::embedded_file`'s direct
/// `bundled:///` shortcut) and strips `SharedArrayBuffer` / `Atomics` (`*.sharedmemory.d.ts`)
/// so `ArrayBufferLike` resolves strictly to `ArrayBuffer`.
struct TtunlovLibFs {
    inner: Arc<dyn FS>,
}

impl TtunlovLibFs {
    fn new() -> Self {
        Self {
            inner: Arc::new(bundled::wrap_fs(osvfs::fs())),
        }
    }

    fn map_lib_path(path: &str) -> Option<String> {
        path.strip_prefix(TTUNLOV_LIB_SCHEME)
            .map(|rest| format!("{BUNDLED_LIB_SCHEME}{rest}"))
    }
}

impl FS for TtunlovLibFs {
    fn use_case_sensitive_file_names(&self) -> bool {
        self.inner.use_case_sensitive_file_names()
    }

    fn file_exists(&self, path: &str) -> bool {
        if let Some(mapped) = Self::map_lib_path(path) {
            return self.inner.file_exists(&mapped);
        }
        self.inner.file_exists(path)
    }

    fn read_file(&self, path: &str) -> Option<String> {
        if let Some(mapped) = Self::map_lib_path(path) {
            if is_excluded_standard_lib(&mapped) {
                return Some(String::new());
            }
            return self.inner.read_file(&mapped);
        }
        self.inner.read_file(path)
    }

    fn write_file(&self, path: &str, data: &str) -> Result<(), String> {
        self.inner.write_file(path, data)
    }

    fn append_file(&self, path: &str, data: &str) -> Result<(), String> {
        self.inner.append_file(path, data)
    }

    fn remove(&self, path: &str) -> Result<(), String> {
        self.inner.remove(path)
    }

    fn chtimes(&self, path: &str, a_time: SystemTime, m_time: SystemTime) -> Result<(), String> {
        self.inner.chtimes(path, a_time, m_time)
    }

    fn directory_exists(&self, path: &str) -> bool {
        if let Some(mapped) = Self::map_lib_path(path) {
            return self.inner.directory_exists(&mapped);
        }
        self.inner.directory_exists(path)
    }

    fn get_accessible_entries(&self, path: &str) -> Entries {
        if let Some(mapped) = Self::map_lib_path(path) {
            return self.inner.get_accessible_entries(&mapped);
        }
        self.inner.get_accessible_entries(path)
    }

    fn stat(&self, path: &str) -> Option<FileInfo> {
        if let Some(mapped) = Self::map_lib_path(path) {
            return self.inner.stat(&mapped);
        }
        self.inner.stat(path)
    }

    fn realpath(&self, path: &str) -> String {
        if path.starts_with(TTUNLOV_LIB_SCHEME) {
            return path.to_owned();
        }
        self.inner.realpath(path)
    }
}

struct CapturedSys {
    fs: Arc<dyn FS>,
    default_library_path: String,
    root_directory: String,
    start: Instant,
    output: Mutex<String>,
}

impl CapturedSys {
    fn new() -> Self {
        Self {
            fs: Arc::new(TtunlovLibFs::new()),
            default_library_path: TTUNLOV_LIB_PATH.to_owned(),
            root_directory: "/".to_owned(),
            start: Instant::now(),
            output: Mutex::new(String::new()),
        }
    }

    fn reset(&self) {
        lock_unpoisoned(&self.output).clear();
    }

    fn take_output(&self) -> String {
        lock_unpoisoned(&self.output).clone()
    }
}

fn reusable_captured_sys(_cwd: &Path) -> &'static CapturedSys {
    static CAPTURED_SYSTEM: OnceLock<CapturedSys> = OnceLock::new();
    let system = CAPTURED_SYSTEM.get_or_init(CapturedSys::new);
    system.reset();
    system
}

impl System for CapturedSys {
    fn since_start(&self) -> Duration {
        self.start.elapsed()
    }

    fn now(&self) -> Instant {
        Instant::now()
    }

    fn fs(&self) -> Arc<dyn FS> {
        Arc::clone(&self.fs)
    }

    fn default_library_path(&self) -> &str {
        &self.default_library_path
    }

    fn get_current_directory(&self) -> &str {
        // `tsrs` requires a borrowed `&str`; our `--rootDir` and `--outDir` are always explicit
        // absolute paths, so a stable root keeps `CapturedSys` reusable and leak-free.
        &self.root_directory
    }

    fn write(&self, text: &str) {
        if let Ok(mut guard) = self.output.lock() {
            guard.push_str(text);
        }
    }

    fn flush(&self) {}

    fn write_output_is_tty(&self) -> bool {
        false
    }

    fn get_environment_variable(&self, name: &str) -> Option<String> {
        env::var(name).ok()
    }

    fn spawn(
        &self,
        _command: &[String],
        _dir: &str,
        _stderr: Option<Box<dyn Write + Send>>,
    ) -> Result<ReadWriteCloser, String> {
        Err("subprocesses are disabled during tsrs type-checking".to_owned())
    }
}

#[derive(Clone, Copy)]
enum RolldownMode {
    AppBinary,
    LibraryEsm,
}

struct StagedTypeCheckInputs {
    tsrs_src_dir: PathBuf,
    emit_dir: PathBuf,
    tsrs_input_files: Vec<PathBuf>,
    svelte_virtual_ts_files: std::collections::BTreeSet<PathBuf>,
    ambient_paths: Vec<PathBuf>,
}

fn stage_entry_files_for_typecheck(
    project_root: &Path,
    entry_files: &[PathBuf],
    stage_root: &Path,
) -> Result<Option<StagedTypeCheckInputs>, FrontendError> {
    let import_map =
        ImportMap::load(project_root).map_err(|err| FrontendError::ResolutionFailed {
            message: err.to_string(),
        })?;
    let tsrs_src_dir = stage_root.join("tsrs_src");
    let emit_dir = stage_root.join("tsrs_out");
    fs::create_dir_all(&emit_dir).map_err(|source| FrontendError::Io {
        action: "create tsrs output directory",
        path: emit_dir.clone(),
        message: source.to_string(),
    })?;

    let mut combined_graph: Option<ModuleGraph> = None;
    for entry_file in entry_files {
        let abs_entry = fs::canonicalize(entry_file).unwrap_or_else(|_| entry_file.clone());
        let graph = build_module_graph(project_root, &abs_entry, &import_map)?;
        match &mut combined_graph {
            None => combined_graph = Some(graph),
            Some(existing) => {
                for (path, module) in graph.modules {
                    existing.modules.entry(path).or_insert(module);
                }
                for (variant_key, variant) in graph.svelte_variants {
                    existing
                        .svelte_variants
                        .entry(variant_key)
                        .or_insert(variant);
                }
                for (asset_key, bytes) in graph.asset_imports {
                    existing.asset_imports.entry(asset_key).or_insert(bytes);
                }
                for (bundle_key, bundle_output) in graph.browser_bundles {
                    existing
                        .browser_bundles
                        .entry(bundle_key)
                        .or_insert(bundle_output);
                }
            }
        }
    }

    let Some(combined_graph) = combined_graph else {
        return Ok(None);
    };
    let staged = stage_module_graph(&combined_graph, &tsrs_src_dir, &emit_dir)?;
    let ambient_dir = tsrs_src_dir.join("_ttunlov_ambient");
    let ambient_paths = stage_ambient_declarations(&ambient_dir)?;
    Ok(Some(StagedTypeCheckInputs {
        tsrs_src_dir,
        emit_dir,
        tsrs_input_files: staged.tsrs_input_files,
        svelte_virtual_ts_files: staged.svelte_virtual_ts_files,
        ambient_paths,
    }))
}

/// Type-checks `entry_files` under `project_root` using `ttunlov`'s locked strict `tsrs`
/// profile and browser-aligned module resolution, returning structured diagnostics instead of
/// failing on type errors.
///
/// When `build_info_path` is provided, `tsrs` runs with `--incremental --tsBuildInfoFile` so
/// repeated checks reuse incremental build info across invocations.
///
/// # Errors
///
/// Returns [`FrontendError`] on import-map, resolution, Svelte compilation, or I/O errors.
pub fn check_entry_files_with_diagnostics(
    project_root: &Path,
    entry_files: &[PathBuf],
    stage_root: &Path,
    build_info_path: Option<&Path>,
) -> Result<Vec<ParsedTypeDiagnostic>, FrontendError> {
    let Some(staged) = stage_entry_files_for_typecheck(project_root, entry_files, stage_root)?
    else {
        return Ok(Vec::new());
    };
    match run_tsrs_check_and_emit_with_options(
        &staged.tsrs_src_dir,
        &staged.tsrs_input_files,
        &staged.ambient_paths,
        &staged.emit_dir,
        false,
        true,
        build_info_path,
    ) {
        Ok(()) => Ok(Vec::new()),
        Err(FrontendError::TypeCheckFailed { diagnostics }) => Ok(diagnostics
            .iter()
            .map(|diagnostic| parse_tsrs_diagnostic_line(&diagnostic.message, &staged.tsrs_src_dir))
            .collect()),
        Err(other) => Err(other),
    }
}

/// Runs single-pass strict TypeScript type-checking and `tsrs_lint` type-aware linting over
/// `entry_files` under `project_root` using the same staged `tsrs` program.
///
/// # Errors
///
/// Returns [`FrontendError`] on import-map, resolution, Svelte compilation, `tsrs_lint`, or I/O errors.
pub fn check_and_lint_entry_files(
    project_root: &Path,
    entry_files: &[PathBuf],
    stage_root: &Path,
    rules_for_file: &dyn Fn(&str) -> Vec<crate::type_aware_lint::TypeAwareRuleConfig>,
) -> Result<crate::type_aware_lint::TypeAwareCheckResult, FrontendError> {
    let Some(staged) = stage_entry_files_for_typecheck(project_root, entry_files, stage_root)?
    else {
        return Ok(crate::type_aware_lint::TypeAwareCheckResult {
            type_diagnostics: Vec::new(),
            lint_diagnostics: Vec::new(),
        });
    };
    crate::type_aware_lint::run_single_pass_type_aware_check(
        &staged.tsrs_src_dir,
        &staged.tsrs_input_files,
        &staged.svelte_virtual_ts_files,
        &staged.ambient_paths,
        rules_for_file,
    )
}

fn parse_tsrs_diagnostic_line(raw_line: &str, tsrs_src_dir: &Path) -> ParsedTypeDiagnostic {
    // Expected `tsrs --pretty false` format:
    //   path/to/file.ts(line,col): error TS2322: Type 'string' is not assignable to type 'number'.
    if let Some((location_part, rest)) = raw_line.split_once("): ")
        && let Some((raw_path, coords)) = location_part.rsplit_once('(')
        && let Some((line_str, col_str)) = coords.split_once(',')
        && let (Ok(line), Ok(column)) = (line_str.parse::<u32>(), col_str.parse::<u32>())
    {
        let normalized_path = normalize_diagnostic_path(raw_path, tsrs_src_dir);
        let (code, message) = parse_tsrs_code_and_message(rest);
        return ParsedTypeDiagnostic {
            file_path: Some(normalized_path),
            line: Some(line),
            column: Some(column),
            code,
            message,
        };
    }

    let (code, message) = parse_tsrs_code_and_message(raw_line);
    ParsedTypeDiagnostic {
        file_path: None,
        line: None,
        column: None,
        code,
        message,
    }
}

fn parse_tsrs_code_and_message(rest: &str) -> (Option<String>, String) {
    let trimmed = rest
        .strip_prefix("error ")
        .or_else(|| rest.strip_prefix("warning "))
        .unwrap_or(rest);
    if let Some((code_candidate, message)) = trimmed.split_once(": ")
        && code_candidate.starts_with("TS")
        && code_candidate[2..]
            .bytes()
            .all(|byte| byte.is_ascii_digit())
    {
        return (Some(code_candidate.to_owned()), message.to_owned());
    }
    (None, rest.to_owned())
}

pub(crate) fn normalize_diagnostic_path(raw_path: &str, tsrs_src_dir: &Path) -> String {
    let normalized_raw = raw_path.replace('\\', "/");
    let normalized_stage = tsrs_src_dir.to_string_lossy().replace('\\', "/");
    let stage_prefix = if normalized_stage.ends_with('/') {
        normalized_stage
    } else {
        format!("{normalized_stage}/")
    };
    if let Some(stripped) = normalized_raw.strip_prefix(&stage_prefix) {
        return stripped.to_owned();
    }
    if let Some((_, after)) = normalized_raw.rsplit_once("/tsrs_src/") {
        return after.to_owned();
    }
    normalized_raw
}

struct DirectRolldownStage {
    graph: ModuleGraph,
    stage_dir: PathBuf,
    staged: crate::module_graph::StagedProject,
    entry_input: PathBuf,
}

fn resolve_staged_input(tsrs_input_files: &[PathBuf], emitted_js_path: &Path) -> PathBuf {
    if emitted_js_path.is_file() {
        return emitted_js_path.to_path_buf();
    }
    if let Some(found) = tsrs_input_files
        .iter()
        .find(|path| path.with_extension("js") == emitted_js_path)
    {
        return found.clone();
    }
    let jsx_candidate = emitted_js_path.with_extension("jsx");
    if jsx_candidate.is_file() {
        return jsx_candidate;
    }
    emitted_js_path.to_path_buf()
}

fn stage_for_direct_rolldown(
    project_root: &Path,
    entry_point: &Path,
    cache_subdir: &str,
    stage_root_override: Option<&Path>,
) -> Result<DirectRolldownStage, FrontendError> {
    let abs_entry = fs::canonicalize(entry_point).map_err(|source| FrontendError::Io {
        action: "canonicalize entry point",
        path: entry_point.to_path_buf(),
        message: source.to_string(),
    })?;
    let import_map =
        ImportMap::load(project_root).map_err(|err| FrontendError::ResolutionFailed {
            message: err.to_string(),
        })?;
    let graph = build_module_graph(project_root, &abs_entry, &import_map)?;
    let stage_dir = match stage_root_override {
        Some(root) => root.join(cache_subdir).join("tsrs_src"),
        None => graph
            .project_root
            .join(".ttunlov")
            .join("cache")
            .join(cache_subdir)
            .join("tsrs_src"),
    };
    let staged = stage_module_graph(&graph, &stage_dir, &stage_dir)?;
    for (dest, content) in &staged.prebundled_js_outputs {
        write_staged_file(dest, content, "write pre-bundled js module")?;
    }
    let entry_input = resolve_staged_input(&staged.tsrs_input_files, &staged.entry_emitted_js);
    Ok(DirectRolldownStage {
        graph,
        stage_dir,
        staged,
        entry_input,
    })
}

/// Compiles a TypeScript library entry point under an explicit `project_root` into a standard
/// ES module (plus optional `.map` and optional rolled-up `.d.ts`) without running type-checking,
/// keeping `^ttunlov:` and `^svelte($|/)` specifiers external.
///
/// # Errors
///
/// Returns a [`FrontendError`] if Stage 1 validation, `rolldown` bundling, or `.d.ts` rollup fails.
pub fn compile_library_bundle_in_project(
    project_root: &Path,
    entry_point: &Path,
    output_declarations: bool,
    emit_source_map: bool,
    stage_root_override: Option<&Path>,
) -> Result<LibraryBundleOutput, FrontendError> {
    let prepared =
        stage_for_direct_rolldown(project_root, entry_point, "bundle", stage_root_override)?;

    let rolldown_runtime = shared_rolldown_runtime()?;
    let library_target = BuildTargetMetadata::default();
    let (bundled_js, rolldown_map_json, _) = run_rolldown_with_runtime(
        rolldown_runtime,
        &RolldownRunOptions {
            cwd: &prepared.stage_dir,
            emitted_js: &prepared.entry_input,
            mode: RolldownMode::LibraryEsm,
            default_svelte_target: prepared.graph.default_svelte_target,
            minify: false,
            emit_source_map,
            build_target: &library_target,
        },
    )?;
    let sourcemap_json = if emit_source_map {
        match rolldown_map_json {
            Some(raw_map) => Some(
                normalize_sourcemap_paths(&raw_map)
                    .map_err(|message| FrontendError::BundleFailed { message })?,
            ),
            None => None,
        }
    } else {
        None
    };

    let declarations_dts = if output_declarations {
        for staged_source in &prepared.staged.tsrs_input_files {
            let source_text =
                fs::read_to_string(staged_source).map_err(|source| FrontendError::Io {
                    action: "read staged source for declarations",
                    path: staged_source.clone(),
                    message: source.to_string(),
                })?;
            let dts = emit_isolated_declarations(staged_source, &source_text)
                .map_err(|message| FrontendError::BundleFailed { message })?;
            let dts_path = staged_source.with_extension("d.ts");
            fs::write(&dts_path, dts).map_err(|source| FrontendError::Io {
                action: "write isolated declarations",
                path: dts_path,
                message: source.to_string(),
            })?;
        }
        let entry_dts = prepared.staged.entry_emitted_js.with_extension("d.ts");
        let rolled = rollup_declarations(&entry_dts)
            .map_err(|message| FrontendError::BundleFailed { message })?;
        Some(rolled)
    } else {
        None
    };

    Ok(LibraryBundleOutput {
        code: strip_source_mapping_url(&bundled_js),
        sourcemap_json,
        declarations_dts,
    })
}

/// Bundles an application entry point (plus static worker entries) under `project_root` without
/// running type-checking, inlining `ttunlov:*` and `svelte/*` modules and reporting surviving
/// tree-shaken `ttunlov:*` specifiers for downstream capability analysis.
///
/// Per-compilation target and profile metadata injected into `ttunlov:platform/build`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BuildTargetMetadata {
    /// LLVM target triple of the compiled binary (for example `"x86_64-unknown-linux-gnu"`).
    pub target_triple: String,
    /// Normalized CPU architecture identifier (`"x86-64"`, `"x86"`, `"arm64"`, or `"arm32"`).
    pub target_architecture: String,
    /// Normalized operating system identifier (`"android"`, `"ios"`, `"linux"`, `"macos"`, or `"windows"`).
    pub target_operating_system: String,
    /// Whether this compilation targets a `--release` build.
    pub is_release: bool,
    /// Whether this compilation targets a `ttunlov run --hot-reload` dynamic unit.
    pub is_hot_reload_enabled: bool,
}

impl Default for BuildTargetMetadata {
    fn default() -> Self {
        let host_architecture = match std::env::consts::ARCH {
            "x86_64" => "x86-64",
            "x86" => "x86",
            "aarch64" => "arm64",
            "arm" => "arm32",
            other => other,
        };
        Self {
            target_triple: env!("TTUNLOV_HOST_TARGET_TRIPLE").to_owned(),
            target_architecture: host_architecture.to_owned(),
            target_operating_system: std::env::consts::OS.to_owned(),
            is_release: false,
            is_hot_reload_enabled: false,
        }
    }
}

/// Default release repository URL injected when no `templates.json` manifest is present.
const DEFAULT_REPOSITORY_URL: &str = "https://github.com/ttunlov/ttunlov-runtime";
/// Environment variable pointing to an explicit `templates.json` manifest file.
const TEMPLATES_MANIFEST_ENV: &str = "TTUNLOV_TEMPLATES_MANIFEST";

/// Single export template entry injected into `ttunlov:platform/build`.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildTemplateMetadata {
    /// Target operating system identifier (`"android"`, `"ios"`, `"linux"`, `"macos"`, or `"windows"`).
    pub platform: String,
    /// Target CPU architecture identifier (`"x86-64"`, `"x86"`, `"arm64"`, or `"arm32"`).
    pub architecture: String,
    /// LLVM target triple for this template (for example `"x86_64-unknown-linux-gnu"`).
    pub triple: String,
    /// Release archive filename (for example `"ttunlov-template-linux-x86-64.tar.zst"`).
    pub archive: String,
    /// Lowercase hexadecimal SHA-256 digest of the template archive.
    pub sha256: String,
}

/// Release repository URL and export template manifest injected into `ttunlov:platform/build`.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplatesManifest {
    /// Full repository URL hosting release archives for this `ttunlov` version.
    #[serde(rename = "repositoryURL")]
    pub repository_url: String,
    /// Export templates published for this `ttunlov` version.
    pub templates: Vec<BuildTemplateMetadata>,
}

impl Default for TemplatesManifest {
    fn default() -> Self {
        Self {
            repository_url: DEFAULT_REPOSITORY_URL.to_owned(),
            templates: Vec::new(),
        }
    }
}

fn parse_templates_manifest(
    source: &str,
    origin: &Path,
) -> Result<TemplatesManifest, FrontendError> {
    let manifest: TemplatesManifest =
        serde_json::from_str(source).map_err(|error| FrontendError::BundleFailed {
            message: format!(
                "failed to parse templates manifest {}: {error}",
                origin.display()
            ),
        })?;
    if manifest.repository_url.trim().is_empty() {
        return Err(FrontendError::BundleFailed {
            message: format!(
                "templates manifest {} must specify a non-empty repositoryURL",
                origin.display()
            ),
        });
    }
    Ok(manifest)
}

fn load_templates_manifest() -> Result<TemplatesManifest, FrontendError> {
    if let Some(explicit_path) = env::var_os(TEMPLATES_MANIFEST_ENV)
        && !explicit_path.is_empty()
    {
        let path = PathBuf::from(explicit_path);
        let source = fs::read_to_string(&path).map_err(|error| FrontendError::BundleFailed {
            message: format!(
                "failed to read {TEMPLATES_MANIFEST_ENV} at {}: {error}",
                path.display()
            ),
        })?;
        return parse_templates_manifest(&source, &path);
    }

    if let Ok(executable_path) = env::current_exe()
        && let Some(cli_root) = executable_path.parent().and_then(Path::parent)
    {
        let bundled_manifest = cli_root.join("lib").join("templates.json");
        if bundled_manifest.is_file() {
            let source = fs::read_to_string(&bundled_manifest).map_err(|error| {
                FrontendError::BundleFailed {
                    message: format!(
                        "failed to read bundled templates manifest {}: {error}",
                        bundled_manifest.display()
                    ),
                }
            })?;
            return parse_templates_manifest(&source, &bundled_manifest);
        }
    }

    Ok(TemplatesManifest::default())
}

impl BuildTargetMetadata {
    fn render_platform_build_overrides(&self, manifest: &TemplatesManifest) -> String {
        let triple_json = serde_json::to_string(&self.target_triple)
            .expect("serialize target_triple as JSON string");
        let architecture_json = serde_json::to_string(&self.target_architecture)
            .expect("serialize target_architecture as JSON string");
        let operating_system_json = serde_json::to_string(&self.target_operating_system)
            .expect("serialize target_operating_system as JSON string");
        let is_release_literal = if self.is_release { "true" } else { "false" };
        let repository_url_json = serde_json::to_string(&manifest.repository_url)
            .expect("serialize repository_url as JSON string");
        let templates_json =
            serde_json::to_string(&manifest.templates).expect("serialize templates as JSON array");
        format!(
            "const $ttunlov_target_triple = {triple_json};\n\
             const $ttunlov_target_architecture = {architecture_json};\n\
             const $ttunlov_target_operating_system = {operating_system_json};\n\
             const $ttunlov_is_release = {is_release_literal};\n\
             const $ttunlov_repository_url = {repository_url_json};\n\
             const $ttunlov_templates = {templates_json};\n"
        )
    }
}

/// # Errors
///
/// Returns a [`FrontendError`] if Stage 1 validation or `rolldown` bundling fails.
pub fn bundle_application_in_project(
    project_root: &Path,
    entry_point: &Path,
    emit_source_map: bool,
    minify: bool,
    stage_root_override: Option<&Path>,
) -> Result<ApplicationBundleOutput, FrontendError> {
    bundle_application_in_project_with_target(
        project_root,
        entry_point,
        emit_source_map,
        minify,
        stage_root_override,
        &BuildTargetMetadata {
            is_release: minify,
            ..BuildTargetMetadata::default()
        },
    )
}

/// Bundles an application entry point and its static workers with explicit
/// per-target metadata injected into `ttunlov:platform/build`.
///
/// # Errors
///
/// Returns a [`FrontendError`] if Stage 1 validation or `rolldown` bundling fails.
pub fn bundle_application_in_project_with_target(
    project_root: &Path,
    entry_point: &Path,
    emit_source_map: bool,
    minify: bool,
    stage_root_override: Option<&Path>,
    build_target: &BuildTargetMetadata,
) -> Result<ApplicationBundleOutput, FrontendError> {
    let prepared =
        stage_for_direct_rolldown(project_root, entry_point, "app_bundle", stage_root_override)?;

    let rolldown_runtime = shared_rolldown_runtime()?;
    let (bundled_js, rolldown_map_json, mut used_modules) = run_rolldown_with_runtime(
        rolldown_runtime,
        &RolldownRunOptions {
            cwd: &prepared.stage_dir,
            emitted_js: &prepared.entry_input,
            mode: RolldownMode::AppBinary,
            default_svelte_target: prepared.graph.default_svelte_target,
            minify,
            emit_source_map,
            build_target,
        },
    )?;
    let sourcemap_json = if emit_source_map {
        match rolldown_map_json {
            Some(raw_map) => Some(
                normalize_sourcemap_paths(&raw_map)
                    .map_err(|message| FrontendError::BundleFailed { message })?,
            ),
            None => None,
        }
    } else {
        None
    };

    let mut workers = Vec::with_capacity(prepared.staged.worker_entry_emitted_js.len());
    if !prepared.staged.worker_entry_emitted_js.is_empty() {
        let worker_inputs: Vec<PathBuf> = prepared
            .staged
            .worker_entry_emitted_js
            .iter()
            .map(|worker_emitted_js| {
                resolve_staged_input(&prepared.staged.tsrs_input_files, worker_emitted_js)
            })
            .collect();
        let worker_results = rolldown_runtime.block_on(async {
            let mut join_set = tokio::task::JoinSet::new();
            for (index, worker_input) in worker_inputs.into_iter().enumerate() {
                let stage_dir = prepared.stage_dir.clone();
                let worker_build_target = build_target.clone();
                join_set.spawn(async move {
                    let result = run_rolldown_async(&RolldownRunOptions {
                        cwd: &stage_dir,
                        emitted_js: &worker_input,
                        mode: RolldownMode::AppBinary,
                        default_svelte_target: SvelteTarget::Client,
                        minify,
                        emit_source_map: false,
                        build_target: &worker_build_target,
                    })
                    .await;
                    (index, result)
                });
            }
            let mut ordered: Vec<Option<(String, Vec<String>)>> =
                vec![None; prepared.staged.worker_entry_emitted_js.len()];
            while let Some(joined) = join_set.join_next().await {
                let (index, result) = joined.map_err(|error| FrontendError::BundleFailed {
                    message: format!("worker bundle task failed: {error}"),
                })?;
                let (worker_bundled_js, _worker_map, worker_scoped) = result?;
                ordered[index] = Some((worker_bundled_js, worker_scoped));
            }
            Ok::<Vec<(String, Vec<String>)>, FrontendError>(ordered.into_iter().flatten().collect())
        })?;
        for (worker_bundled_js, worker_scoped) in worker_results {
            workers.push(strip_source_mapping_url(&worker_bundled_js));
            for specifier in worker_scoped {
                if !used_modules.contains(&specifier) {
                    used_modules.push(specifier);
                }
            }
        }
    }
    used_modules.sort();
    used_modules.dedup();

    let input_files = collect_application_input_files(&prepared.graph);

    Ok(ApplicationBundleOutput {
        code: strip_source_mapping_url(&bundled_js),
        workers,
        sourcemap_json,
        used_modules,
        input_files,
    })
}

fn collect_application_input_files(graph: &ModuleGraph) -> Vec<String> {
    let mut input_files: Vec<String> = graph
        .modules
        .keys()
        .chain(graph.asset_imports.keys().map(|(path, _)| path))
        .map(|path| path.to_string_lossy().into_owned())
        .chain(
            graph
                .browser_bundles
                .values()
                .flat_map(|bundle| bundle.input_files.iter().cloned()),
        )
        .collect();
    for config_name in ["importmap.json", "ttunlov.toml"] {
        let config_path = graph.project_root.join(config_name);
        if config_path.is_file() {
            input_files.push(config_path.to_string_lossy().into_owned());
        }
    }
    input_files.sort();
    input_files.dedup();
    input_files
}

#[derive(Debug)]
struct TtunlovExternalPlugin;

impl Plugin for TtunlovExternalPlugin {
    fn name(&self) -> Cow<'static, str> {
        Cow::Borrowed("ttunlov-external")
    }

    fn register_hook_usage(&self) -> HookUsage {
        HookUsage::ResolveId
    }

    fn resolve_id(
        &self,
        _ctx: &PluginContext,
        args: &HookResolveIdArgs<'_>,
    ) -> impl std::future::Future<Output = HookResolveIdReturn> + Send {
        if is_external_runtime_specifier(args.specifier) {
            return std::future::ready(Ok(Some(HookResolveIdOutput {
                id: args.specifier.into(),
                external: Some(ResolvedExternal::Bool(true)),
                ..HookResolveIdOutput::default()
            })));
        }
        std::future::ready(Ok(None))
    }
}

fn strip_source_mapping_url(js: &str) -> String {
    let mut stripped_output = String::with_capacity(js.len());
    for line in js.lines() {
        if line.trim_start().starts_with("//# sourceMappingURL=") {
            continue;
        }
        stripped_output.push_str(line);
        stripped_output.push('\n');
    }
    stripped_output
}

#[derive(Debug)]
struct TtunlovStdlibPlugin {
    default_svelte_target: SvelteTarget,
    virtual_entry: Option<(String, String)>,
    build_target: BuildTargetMetadata,
    templates_manifest: TemplatesManifest,
}

impl TtunlovStdlibPlugin {
    fn target_tag(target: SvelteTarget) -> &'static str {
        match target {
            SvelteTarget::Client => "client",
            SvelteTarget::Server => "server",
        }
    }

    fn svelte_target_for_importer(&self, importer: Option<&str>) -> SvelteTarget {
        let Some(importer) = importer else {
            return self.default_svelte_target;
        };
        if importer.starts_with("\0svelte-src:server/")
            || importer == "\0svelte/server"
            || importer.ends_with(".server.js")
        {
            return SvelteTarget::Server;
        }
        if importer.starts_with("\0svelte-src:client/")
            || importer == "\0svelte-entry:client"
            || importer.starts_with("\0ttunlov:svelte/")
            || importer == "\0svelte/reactivity/window"
            || importer.ends_with(".client.js")
        {
            return SvelteTarget::Client;
        }
        self.default_svelte_target
    }

    fn effective_target_for_vendored_file(
        relative_path: &str,
        importer_target: SvelteTarget,
    ) -> SvelteTarget {
        if relative_path.starts_with("server/") || relative_path.starts_with("internal/server/") {
            SvelteTarget::Server
        } else if relative_path.starts_with("internal/client/") {
            SvelteTarget::Client
        } else {
            importer_target
        }
    }
}

impl Plugin for TtunlovStdlibPlugin {
    fn name(&self) -> Cow<'static, str> {
        Cow::Borrowed("ttunlov-stdlib")
    }

    fn register_hook_usage(&self) -> HookUsage {
        HookUsage::ResolveId | HookUsage::Load | HookUsage::Transform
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

        if let Some((entry_id, _)) = &self.virtual_entry
            && args.specifier == entry_id.as_str()
        {
            return std::future::ready(Ok(Some(HookResolveIdOutput {
                id: entry_id.clone().into(),
                ..HookResolveIdOutput::default()
            })));
        }
        if args.specifier.starts_with("ttunlov:")
            && resolve_builtin_module(args.specifier).is_some()
        {
            return std::future::ready(Ok(Some(HookResolveIdOutput {
                id: format!("\0{}", args.specifier).into(),
                side_effects: Some(HookSideEffects::False),
                ..HookResolveIdOutput::default()
            })));
        }

        // Relative imports between embedded `stdlib/{web,js}/*` boot shims and their
        // private `_<mod>/*.ts` helper files, and between vendored Svelte `.js` files.
        if (args.specifier.starts_with("./") || args.specifier.starts_with("../"))
            && let Some(importer) = args.importer
        {
            if let Some(importer_relative) = importer.strip_prefix("\0stdlib/")
                && let Some(resolved_relative) =
                    resolve_internal_shim_relative(importer_relative, args.specifier)
            {
                return std::future::ready(Ok(Some(HookResolveIdOutput {
                    id: format!("\0stdlib/{resolved_relative}").into(),
                    ..HookResolveIdOutput::default()
                })));
            }
            let maybe_svelte_importer = if importer == "\0svelte-entry:client" {
                Some((SvelteTarget::Client, "index-client.js"))
            } else if let Some(rest) = importer.strip_prefix("\0svelte-src:client/") {
                Some((SvelteTarget::Client, rest))
            } else {
                importer
                    .strip_prefix("\0svelte-src:server/")
                    .map(|rest| (SvelteTarget::Server, rest))
            };
            if let Some((importer_target, importer_relative)) = maybe_svelte_importer
                && let Some(resolved_relative) =
                    resolve_vendored_svelte_relative(importer_relative, args.specifier)
            {
                let effective_target =
                    Self::effective_target_for_vendored_file(resolved_relative, importer_target);
                let tag = Self::target_tag(effective_target);
                return std::future::ready(Ok(Some(HookResolveIdOutput {
                    id: format!("\0svelte-src:{tag}/{resolved_relative}").into(),
                    ..HookResolveIdOutput::default()
                })));
            }
        }

        // Bare `svelte`, `svelte/*`, `#client/constants`, `esm-env`, `devalue`.
        let importer_target = self.svelte_target_for_importer(args.importer);
        if let Some(resolved) = resolve_svelte_specifier(args.specifier, importer_target) {
            let output = match resolved {
                SvelteModuleResolution::VendoredFile(relative_path) => {
                    let effective_target =
                        Self::effective_target_for_vendored_file(relative_path, importer_target);
                    let tag = Self::target_tag(effective_target);
                    HookResolveIdOutput {
                        id: format!("\0svelte-src:{tag}/{relative_path}").into(),
                        ..HookResolveIdOutput::default()
                    }
                }
                SvelteModuleResolution::ClientEntryWrapper => HookResolveIdOutput {
                    id: "\0svelte-entry:client".into(),
                    ..HookResolveIdOutput::default()
                },
                SvelteModuleResolution::InlineModule { virtual_id, .. } => HookResolveIdOutput {
                    id: format!("\0{virtual_id}").into(),
                    side_effects: Some(HookSideEffects::False),
                    ..HookResolveIdOutput::default()
                },
            };
            return std::future::ready(Ok(Some(output)));
        }

        std::future::ready(Ok(None))
    }

    fn load(
        &self,
        _ctx: SharedLoadPluginContext,
        args: &HookLoadArgs<'_>,
    ) -> impl std::future::Future<Output = HookLoadReturn> + Send {
        if let Some((entry_id, entry_code)) = &self.virtual_entry
            && args.id == entry_id.as_str()
        {
            return std::future::ready(Ok(Some(HookLoadOutput {
                code: entry_code.clone().into(),
                ..HookLoadOutput::default()
            })));
        }
        if let Some(relative_path) = args.id.strip_prefix("\0stdlib/")
            && let Some(code) = lookup_internal_shim_js(relative_path)
        {
            return std::future::ready(Ok(Some(HookLoadOutput {
                code: code.into(),
                ..HookLoadOutput::default()
            })));
        }
        if args.id == "\0svelte-entry:client" {
            return std::future::ready(Ok(Some(HookLoadOutput {
                code: SVELTE_CLIENT_ENTRY_WRAPPER_JS.into(),
                ..HookLoadOutput::default()
            })));
        }

        if let Some(relative_path) = args
            .id
            .strip_prefix("\0svelte-src:client/")
            .or_else(|| args.id.strip_prefix("\0svelte-src:server/"))
            && let Some(code) = lookup_vendored_svelte_file(relative_path)
        {
            return std::future::ready(Ok(Some(HookLoadOutput {
                code: code.into(),
                ..HookLoadOutput::default()
            })));
        }

        if let Some(specifier) = args.id.strip_prefix('\0') {
            if let Some(code) = resolve_oxc_runtime_helper(specifier) {
                return std::future::ready(Ok(Some(HookLoadOutput {
                    code: code.into(),
                    side_effects: Some(HookSideEffects::False),
                    ..HookLoadOutput::default()
                })));
            }
            if let Some(code) = resolve_builtin_module(specifier) {
                let loaded_code = if specifier == "ttunlov:platform/build" {
                    let overrides = self
                        .build_target
                        .render_platform_build_overrides(&self.templates_manifest);
                    let mut combined = String::with_capacity(overrides.len() + code.len());
                    combined.push_str(&overrides);
                    combined.push_str(code);
                    combined.into()
                } else if specifier == "ttunlov:platform/hot-reload" {
                    let hot_reload_override = if self.build_target.is_hot_reload_enabled {
                        "const $ttunlov_is_hot_reload_enabled = true;\n"
                    } else {
                        "const $ttunlov_is_hot_reload_enabled = false;\n"
                    };
                    let mut combined =
                        String::with_capacity(hot_reload_override.len() + code.len());
                    combined.push_str(hot_reload_override);
                    combined.push_str(code);
                    combined.into()
                } else if specifier == "ttunlov:webapp/environment" {
                    const SERVER_ENV_OVERRIDE: &str = "const $ttunlov_is_browser = false;\n";
                    let mut combined =
                        String::with_capacity(SERVER_ENV_OVERRIDE.len() + code.len());
                    combined.push_str(SERVER_ENV_OVERRIDE);
                    combined.push_str(code);
                    combined.into()
                } else {
                    code.into()
                };
                return std::future::ready(Ok(Some(HookLoadOutput {
                    code: loaded_code,
                    side_effects: Some(HookSideEffects::False),
                    ..HookLoadOutput::default()
                })));
            }
            let inline_resolution = match specifier {
                "esm-env:client" => resolve_svelte_specifier("esm-env", SvelteTarget::Client),
                "esm-env:server" => resolve_svelte_specifier("esm-env", SvelteTarget::Server),
                "devalue" => resolve_svelte_specifier("devalue", SvelteTarget::Server),
                _ => None,
            };
            if let Some(SvelteModuleResolution::InlineModule { code, .. }) = inline_resolution {
                return std::future::ready(Ok(Some(HookLoadOutput {
                    code: code.into(),
                    side_effects: Some(HookSideEffects::False),
                    ..HookLoadOutput::default()
                })));
            }
        }
        std::future::ready(Ok(None))
    }

    fn transform(
        &self,
        _ctx: SharedTransformPluginContext,
        args: &HookTransformArgs<'_>,
    ) -> impl std::future::Future<Output = HookTransformReturn> + Send {
        if args.id.starts_with("\0@oxc-project/runtime/helpers/")
            || args.id.starts_with("\0ttunlov:")
            || args.id.starts_with("ttunlov:")
        {
            return std::future::ready(Ok(None));
        }

        let lowered = lower_hermes_unsupported_syntax(args.id, args.code);
        std::future::ready(Ok(lowered.map(|code| HookTransformOutput {
            code: Some(code),
            ..HookTransformOutput::default()
        })))
    }
}

fn stage_ambient_declarations(ambient_dir: &Path) -> Result<Vec<PathBuf>, FrontendError> {
    fs::create_dir_all(ambient_dir).map_err(|source| FrontendError::Io {
        action: "create ambient declaration directory",
        path: ambient_dir.to_path_buf(),
        message: source.to_string(),
    })?;

    let mut ambient_paths = Vec::new();
    for asset in ambient_declarations() {
        let relative_path = asset
            .virtual_path
            .strip_prefix("stdlib/")
            .unwrap_or(asset.virtual_path);
        let destination = ambient_dir.join(relative_path);
        write_staged_file(&destination, asset.contents, "write ambient declaration")?;
        ambient_paths.push(destination);
    }
    Ok(ambient_paths)
}

/// Bundles a single in-memory embedded stdlib module (such as `stdlib/web/filesystem.ts`)
/// reusing [`TtunlovStdlibPlugin`] and [`create_rolldown_runtime`].
pub(crate) fn bundle_embedded_entry_js(entry_id: &str, entry_code: &str) -> String {
    let runtime = shared_rolldown_runtime()
        .expect("failed to initialize tokio runtime for embedded stdlib bundle");
    let entry_id_owned = entry_id.to_owned();
    let entry_code_owned = entry_code.to_owned();

    runtime.block_on(async move {
        let mut bundler = Bundler::with_plugins(
            BundlerOptions {
                input: Some(vec![entry_id_owned.clone().into()]),
                format: Some(OutputFormat::Esm),
                sourcemap: None,
                transform: Some(BundlerTransformOptions {
                    target: Some(Either::Left("es2021".to_owned())),
                    ..BundlerTransformOptions::default()
                }),
                ..BundlerOptions::default()
            },
            vec![TtunlovStdlibPlugin::new_shared(TtunlovStdlibPlugin {
                default_svelte_target: SvelteTarget::Client,
                virtual_entry: Some((entry_id_owned, entry_code_owned)),
                build_target: BuildTargetMetadata::default(),
                templates_manifest: TemplatesManifest::default(),
            })],
        )
        .expect("failed to construct rolldown bundler for embedded stdlib entry");

        let output = bundler
            .generate()
            .await
            .expect("failed to bundle embedded stdlib entry");

        output
            .assets
            .into_iter()
            .find_map(|asset| match asset {
                Output::Chunk(chunk) => Some(chunk.code.clone()),
                Output::Asset(_) => None,
            })
            .expect("rolldown produced no chunk for embedded stdlib entry")
    })
}

pub(crate) fn shared_rolldown_runtime() -> Result<&'static tokio::runtime::Runtime, FrontendError> {
    static ROLLDOWN_RUNTIME: OnceLock<Result<tokio::runtime::Runtime, String>> = OnceLock::new();
    match ROLLDOWN_RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .map_err(|source| format!("failed to initialize tokio runtime: {source}"))
    }) {
        Ok(runtime) => Ok(runtime),
        Err(message) => Err(FrontendError::BundleFailed {
            message: message.clone(),
        }),
    }
}

#[cfg(test)]
fn run_tsrs_check_and_emit(
    tsrs_src_dir: &Path,
    tsrs_input_files: &[PathBuf],
    ambient_paths: &[PathBuf],
    emit_dir: &Path,
    emit_declarations: bool,
) -> Result<(), FrontendError> {
    run_tsrs_check_and_emit_with_options(
        tsrs_src_dir,
        tsrs_input_files,
        ambient_paths,
        emit_dir,
        emit_declarations,
        !emit_declarations,
        None,
    )
}

fn run_tsrs_check_and_emit_with_options(
    tsrs_src_dir: &Path,
    tsrs_input_files: &[PathBuf],
    ambient_paths: &[PathBuf],
    emit_dir: &Path,
    emit_declarations: bool,
    no_emit: bool,
    build_info_path: Option<&Path>,
) -> Result<(), FrontendError> {
    static TSRS_SYSTEM_LOCK: Mutex<()> = Mutex::new(());
    if tsrs_input_files.is_empty() {
        return Ok(());
    }
    let _system_guard = lock_unpoisoned(&TSRS_SYSTEM_LOCK);
    let type_checker_system: &'static CapturedSys = reusable_captured_sys(tsrs_src_dir);
    let mut compiler_arguments = vec![
        "--ignoreConfig".to_owned(),
        "--pretty".to_owned(),
        "false".to_owned(),
        "--strict".to_owned(),
        "--allowJs".to_owned(),
        "--checkJs".to_owned(),
        "false".to_owned(),
        "--noUncheckedIndexedAccess".to_owned(),
        "--exactOptionalPropertyTypes".to_owned(),
        "--noImplicitOverride".to_owned(),
        "--noPropertyAccessFromIndexSignature".to_owned(),
        "--noFallthroughCasesInSwitch".to_owned(),
        "--noUnusedLocals".to_owned(),
        "--noUnusedParameters".to_owned(),
        "--allowUnreachableCode".to_owned(),
        "false".to_owned(),
        "--allowUnusedLabels".to_owned(),
        "false".to_owned(),
        "--erasableSyntaxOnly".to_owned(),
        "--verbatimModuleSyntax".to_owned(),
        "--isolatedModules".to_owned(),
        "--moduleDetection".to_owned(),
        "force".to_owned(),
        "--noUncheckedSideEffectImports".to_owned(),
        "--noEmitOnError".to_owned(),
        "--module".to_owned(),
        "esnext".to_owned(),
        "--moduleResolution".to_owned(),
        "bundler".to_owned(),
        "--jsx".to_owned(),
        "react-jsx".to_owned(),
        "--target".to_owned(),
        "esnext".to_owned(),
        "--lib".to_owned(),
        "esnext".to_owned(),
        "--types".to_owned(),
        String::new(),
        "--rootDir".to_owned(),
        tsrs_src_dir.to_string_lossy().into_owned(),
        "--outDir".to_owned(),
        emit_dir.to_string_lossy().into_owned(),
    ];
    if no_emit {
        compiler_arguments.push("--noEmit".to_owned());
        compiler_arguments.push("--allowImportingTsExtensions".to_owned());
    } else {
        compiler_arguments.push("--sourceMap".to_owned());
    }
    if emit_declarations {
        compiler_arguments.push("--declaration".to_owned());
    }
    if let Some(build_info) = build_info_path {
        compiler_arguments.push("--incremental".to_owned());
        compiler_arguments.push("--tsBuildInfoFile".to_owned());
        compiler_arguments.push(build_info.to_string_lossy().into_owned());
    }
    for input_file in tsrs_input_files {
        compiler_arguments.push(input_file.to_string_lossy().into_owned());
    }
    for ambient in ambient_paths {
        compiler_arguments.push(ambient.to_string_lossy().into_owned());
    }

    let checker_context = Context::background();
    let result = command_line(&checker_context, type_checker_system, compiler_arguments);
    if result.status == ExitStatus::Success {
        let _ = type_checker_system.take_output();
        return Ok(());
    }

    let raw_output = type_checker_system.take_output();
    let diagnostics: Vec<TypeDiagnostic> = raw_output
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| TypeDiagnostic {
            message: line.to_owned(),
        })
        .collect();

    let diagnostics = if diagnostics.is_empty() {
        vec![TypeDiagnostic {
            message: format!("tsrs exited with status {:?}", result.status),
        }]
    } else {
        diagnostics
    };

    Err(FrontendError::TypeCheckFailed { diagnostics })
}

struct RolldownRunOptions<'a> {
    cwd: &'a Path,
    emitted_js: &'a Path,
    mode: RolldownMode,
    default_svelte_target: SvelteTarget,
    minify: bool,
    emit_source_map: bool,
    build_target: &'a BuildTargetMetadata,
}

fn run_rolldown_with_runtime(
    runtime: &tokio::runtime::Runtime,
    options: &RolldownRunOptions<'_>,
) -> Result<(String, Option<String>, Vec<String>), FrontendError> {
    runtime.block_on(run_rolldown_async(options))
}

async fn run_rolldown_async(
    options: &RolldownRunOptions<'_>,
) -> Result<(String, Option<String>, Vec<String>), FrontendError> {
    let input_str = options.emitted_js.to_string_lossy().into_owned();
    let cwd_owned = options.cwd.to_path_buf();
    let build_target_owned = options.build_target.clone();
    let templates_manifest = load_templates_manifest()?;

    let (transform, plugins) = match options.mode {
        RolldownMode::AppBinary => (
            Some(BundlerTransformOptions {
                target: Some(Either::Left("es2021".to_owned())),
                ..BundlerTransformOptions::default()
            }),
            vec![TtunlovStdlibPlugin::new_shared(TtunlovStdlibPlugin {
                default_svelte_target: options.default_svelte_target,
                virtual_entry: None,
                build_target: build_target_owned,
                templates_manifest,
            })],
        ),
        RolldownMode::LibraryEsm => (
            None,
            vec![TtunlovExternalPlugin::new_shared(TtunlovExternalPlugin)],
        ),
    };

    let mut bundler = Bundler::with_plugins(
        BundlerOptions {
            input: Some(vec![input_str.into()]),
            cwd: Some(cwd_owned),
            format: Some(OutputFormat::Esm),
            code_splitting: matches!(options.mode, RolldownMode::AppBinary)
                .then_some(CodeSplittingMode::Bool(false)),
            minify: options.minify.then(|| {
                // Run full OXC compression + whitespace removal without variable mangling:
                // `shermes` compiles local identifiers to register/frame slots (so mangling
                // saves zero native bytes) and rejects certain single-letter shadowed `let`
                // bindings after `lower_loop_lexical_closures`.
                RawMinifyOptions::Object(Box::new(RawMinifyOptionsDetailed {
                    mangle: None,
                    mangle_properties: None,
                    compress: Some(RawCompressOptions::default()),
                    remove_whitespace: true,
                    ascii_only: false,
                    legal_comments: None,
                }))
            }),
            sourcemap: options.emit_source_map.then_some(SourceMapType::File),
            transform,
            ..BundlerOptions::default()
        },
        plugins,
    )
    .map_err(|err| FrontendError::BundleFailed {
        message: format!("{err:?}"),
    })?;

    let output = bundler
        .generate()
        .await
        .map_err(|err| FrontendError::BundleFailed {
            message: format!("{err:?}"),
        })?;

    for asset in output.assets {
        if let Output::Chunk(chunk) = asset {
            #[expect(
                clippy::redundant_closure_for_method_calls,
                reason = "oxc_sourcemap::SourceMap is a transitive type from rolldown"
            )]
            let map_json = chunk.map.as_ref().map(|m| m.to_json_string());
            let surviving_scoped: Vec<String> = match options.mode {
                RolldownMode::AppBinary => chunk
                    .modules
                    .keys
                    .iter()
                    .zip(&chunk.modules.values)
                    .filter(|(_, rendered)| !rendered.rendered_exports.is_empty())
                    .map(|(id, _)| id.as_str().trim_start_matches('\0'))
                    .filter(|spec| is_external_runtime_specifier(spec))
                    .map(ToOwned::to_owned)
                    .collect(),
                RolldownMode::LibraryEsm => Vec::new(),
            };
            return Ok((chunk.code.clone(), map_json, surviving_scoped));
        }
    }

    Err(FrontendError::BundleFailed {
        message: "rolldown produced no output JavaScript chunk".to_owned(),
    })
}

#[cfg(test)]
#[path = "frontend_tests.rs"]
mod stdlib_tests;
