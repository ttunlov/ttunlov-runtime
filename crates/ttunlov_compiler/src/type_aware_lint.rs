//! Single-pass `tsrs` type-checking and `tsrs_lint` type-aware linting driver.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::env;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tsrs_vfs::{FS, bundled, osvfs};

use crate::frontend::{
    FrontendError, ParsedTypeDiagnostic, is_excluded_standard_lib, normalize_diagnostic_path,
};

/// Configuration for a single `tsrs_lint` type-aware rule.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct TypeAwareRuleConfig {
    /// Rule name in `tsrs_lint` format (for example `"no-floating-promises"`).
    pub name: String,
    /// Optional rule configuration payload serialized from `oxc_linter`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<serde_json::Value>,
}

/// Single type-aware lint diagnostic reported by `tsrs_lint`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TypeAwareLintDiagnostic {
    /// Project-relative file path.
    pub file_path: String,
    /// 1-based line number of the primary span.
    pub line: usize,
    /// 1-based column number (UTF-8 byte offset within the line) of the primary span.
    pub column: usize,
    /// Canonical rule identifier (for example `"typescript/no-floating-promises"`).
    pub rule_code: String,
    /// Human-readable diagnostic message.
    pub message: String,
    /// Optional remediation hint when provided by the rule.
    pub help: Option<String>,
}

/// Combined output of a single-pass `tsrs` type-check and `tsrs_lint` run.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TypeAwareCheckResult {
    /// TypeScript syntactic and semantic compiler diagnostics.
    pub type_diagnostics: Vec<ParsedTypeDiagnostic>,
    /// Type-aware lint diagnostics emitted by `tsrs_lint`.
    pub lint_diagnostics: Vec<TypeAwareLintDiagnostic>,
}

#[derive(Deserialize)]
struct WireFrameDiagnostic {
    kind: u8,
    message: WireRuleMessage,
    file_path: Option<String>,
    range: Option<WireRange>,
    rule: Option<String>,
}

#[derive(Deserialize)]
struct WireRuleMessage {
    id: String,
    description: String,
    #[serde(default)]
    help: String,
}

#[derive(Deserialize)]
struct WireRange {
    pos: u32,
}

#[derive(Deserialize)]
struct WireErrorMessage {
    error: String,
}

#[derive(Serialize)]
struct WirePayloadConfig {
    file_paths: Vec<String>,
    rules: Vec<TypeAwareRuleConfig>,
}

/// Runs `tsrs` syntactic/semantic type-checking and `tsrs_lint` type-aware rules in a single
/// `Program` pass over staged files inside `tsrs_src_dir`.
///
/// # Errors
///
/// Returns [`FrontendError`] if writing the staged `tsconfig.json`, deserializing the lint
/// payload, running `tsrs_lint`, or decoding protocol frames fails.
pub(crate) fn run_single_pass_type_aware_check(
    tsrs_src_dir: &Path,
    tsrs_input_files: &[PathBuf],
    svelte_virtual_ts_files: &BTreeSet<PathBuf>,
    ambient_paths: &[PathBuf],
    rules_for_file: &dyn Fn(&str) -> Vec<TypeAwareRuleConfig>,
) -> Result<TypeAwareCheckResult, FrontendError> {
    if tsrs_input_files.is_empty() {
        return Ok(TypeAwareCheckResult {
            type_diagnostics: Vec::new(),
            lint_diagnostics: Vec::new(),
        });
    }

    let canonical_source_directory =
        fs::canonicalize(tsrs_src_dir).unwrap_or_else(|_| tsrs_src_dir.to_path_buf());
    let libs_directory = canonical_source_directory.join("_ttunlov_libs");
    stage_filtered_esnext_libs(&libs_directory)?;
    write_staged_tsconfig(&canonical_source_directory, tsrs_input_files, ambient_paths)?;

    let payload = build_lint_payload(
        &canonical_source_directory,
        tsrs_src_dir,
        tsrs_input_files,
        svelte_virtual_ts_files,
        rules_for_file,
    )?;

    let working_directory = canonical_source_directory
        .to_string_lossy()
        .replace('\\', "/");
    let mut frame_buffer = Vec::new();
    {
        static TSRS_LINT_LOCK: Mutex<()> = Mutex::new(());
        let _lock = TSRS_LINT_LOCK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let _lib_path_guard = TsrsLibPathGuard::set(&libs_directory);
        tsrs_lint::engine::run(
            &payload,
            tsrs_lint::engine::Options::default(),
            &working_directory,
            &mut frame_buffer,
        )
        .map_err(|message| FrontendError::ResolutionFailed {
            message: format!("type-aware check failed: {message}"),
        })?;
    }

    decode_frames(&frame_buffer, &canonical_source_directory, tsrs_src_dir)
}

struct TsrsLibPathGuard {
    previous_value: Option<OsString>,
}

impl TsrsLibPathGuard {
    fn set(libs_directory: &Path) -> Self {
        let previous_value = env::var_os("TSRS_LIB_PATH");
        // SAFETY: Callers hold `TSRS_LINT_LOCK`, serializing access to `TSRS_LIB_PATH`
        // for the duration of `tsrs_lint::engine::run`.
        unsafe {
            env::set_var("TSRS_LIB_PATH", libs_directory);
        }
        Self { previous_value }
    }
}

impl Drop for TsrsLibPathGuard {
    fn drop(&mut self) {
        // SAFETY: Dropped while `TSRS_LINT_LOCK` is still held in the enclosing scope.
        unsafe {
            match &self.previous_value {
                Some(previous) => env::set_var("TSRS_LIB_PATH", previous),
                None => env::remove_var("TSRS_LIB_PATH"),
            }
        }
    }
}

fn stage_filtered_esnext_libs(libs_directory: &Path) -> Result<(), FrontendError> {
    fs::create_dir_all(libs_directory).map_err(|source| FrontendError::Io {
        action: "create staged tsrs libs directory",
        path: libs_directory.to_path_buf(),
        message: source.to_string(),
    })?;

    let bundled_fs = bundled::wrap_fs(osvfs::fs());
    let mut visited = HashSet::new();
    let mut queue = VecDeque::new();
    queue.push_back("lib.esnext.d.ts".to_owned());

    while let Some(lib_filename) = queue.pop_front() {
        if !visited.insert(lib_filename.clone()) {
            continue;
        }
        let destination = libs_directory.join(&lib_filename);
        if is_excluded_standard_lib(&lib_filename) {
            fs::write(&destination, "").map_err(|source| FrontendError::Io {
                action: "write excluded standard library stub",
                path: destination,
                message: source.to_string(),
            })?;
            continue;
        }

        let bundled_path = format!("bundled:///libs/{lib_filename}");
        let raw_content =
            bundled_fs
                .read_file(&bundled_path)
                .ok_or_else(|| FrontendError::ResolutionFailed {
                    message: format!("missing bundled TypeScript lib '{bundled_path}'"),
                })?;

        for line in raw_content.lines() {
            if let Some(referenced_lib) = parse_reference_lib_directive(line) {
                queue.push_back(format!("lib.{referenced_lib}.d.ts"));
            }
        }
        fs::write(&destination, raw_content).map_err(|source| FrontendError::Io {
            action: "write filtered standard library declaration",
            path: destination,
            message: source.to_string(),
        })?;
    }

    Ok(())
}

fn parse_reference_lib_directive(line: &str) -> Option<String> {
    let trimmed = line.trim();
    let rest = trimmed.strip_prefix("///")?;
    let rest = rest.trim_start();
    let rest = rest.strip_prefix("<reference")?;
    let lib_start = rest.find("lib=")?;
    let after_equals = &rest[lib_start + 4..];
    let quote = after_equals.bytes().next()?;
    if quote != b'"' && quote != b'\'' {
        return None;
    }
    let inner = &after_equals[1..];
    let end_quote = inner.find(char::from(quote))?;
    let lib_name = inner[..end_quote].trim();
    if lib_name.is_empty() {
        return None;
    }
    Some(lib_name.to_ascii_lowercase())
}

fn write_staged_tsconfig(
    canonical_source_directory: &Path,
    tsrs_input_files: &[PathBuf],
    ambient_paths: &[PathBuf],
) -> Result<(), FrontendError> {
    let mut files: Vec<String> = Vec::with_capacity(tsrs_input_files.len() + ambient_paths.len());
    for file_path in tsrs_input_files.iter().chain(ambient_paths.iter()) {
        let canonical_file = fs::canonicalize(file_path).unwrap_or_else(|_| file_path.clone());
        let relative = canonical_file
            .strip_prefix(canonical_source_directory)
            .unwrap_or(&canonical_file);
        files.push(relative.to_string_lossy().replace('\\', "/"));
    }

    let tsconfig = json!({
        "compilerOptions": {
            "strict": true,
            "allowJs": true,
            "checkJs": false,
            "noUncheckedIndexedAccess": true,
            "exactOptionalPropertyTypes": true,
            "noImplicitOverride": true,
            "noPropertyAccessFromIndexSignature": true,
            "noFallthroughCasesInSwitch": true,
            "noUnusedLocals": true,
            "noUnusedParameters": true,
            "allowUnreachableCode": false,
            "allowUnusedLabels": false,
            "erasableSyntaxOnly": true,
            "verbatimModuleSyntax": true,
            "isolatedModules": true,
            "moduleDetection": "force",
            "noUncheckedSideEffectImports": true,
            "noEmitOnError": true,
            "noEmit": true,
            "allowImportingTsExtensions": true,
            "module": "esnext",
            "moduleResolution": "bundler",
            "jsx": "react-jsx",
            "target": "esnext",
            "lib": ["esnext"],
            "types": [],
            "rootDir": "."
        },
        "files": files
    });

    let tsconfig_path = canonical_source_directory.join("tsconfig.json");
    let tsconfig_text =
        serde_json::to_string(&tsconfig).map_err(|error| FrontendError::ResolutionFailed {
            message: format!("failed to serialize staged tsconfig.json: {error}"),
        })?;
    fs::write(&tsconfig_path, tsconfig_text).map_err(|source| FrontendError::Io {
        action: "write staged tsconfig.json",
        path: tsconfig_path,
        message: source.to_string(),
    })
}

fn build_lint_payload(
    canonical_source_directory: &Path,
    tsrs_src_dir: &Path,
    tsrs_input_files: &[PathBuf],
    svelte_virtual_ts_files: &BTreeSet<PathBuf>,
    rules_for_file: &dyn Fn(&str) -> Vec<TypeAwareRuleConfig>,
) -> Result<tsrs_lint::payload::Payload, FrontendError> {
    let mut grouped_files: BTreeMap<String, (Vec<TypeAwareRuleConfig>, Vec<String>)> =
        BTreeMap::new();
    let canonical_svelte_files: HashSet<PathBuf> = svelte_virtual_ts_files
        .iter()
        .map(|path| fs::canonicalize(path).unwrap_or_else(|_| path.clone()))
        .collect();

    for input_file in tsrs_input_files {
        let canonical_file = fs::canonicalize(input_file).unwrap_or_else(|_| input_file.clone());
        let file_string = canonical_file.to_string_lossy().replace('\\', "/");
        let normalized_relative = normalize_diagnostic_path(&file_string, tsrs_src_dir);
        let normalized_relative =
            normalize_diagnostic_path(&normalized_relative, canonical_source_directory);

        // Synthesized Svelte virtual TypeScript wrappers and declaration files still receive full
        // TypeScript type-checking (`report_syntactic` / `report_semantic`), but skip type-aware
        // lint rules to avoid false positives on generated wrapper glue and ambient declarations.
        let rules: Vec<TypeAwareRuleConfig> = if canonical_svelte_files.contains(&canonical_file)
            || normalized_relative.ends_with(".d.ts")
        {
            Vec::new()
        } else {
            rules_for_file(&normalized_relative)
                .into_iter()
                .filter(|rule| tsrs_lint::registry::require_implemented(&rule.name).is_ok())
                .collect()
        };

        let group_key =
            serde_json::to_string(&rules).map_err(|error| FrontendError::ResolutionFailed {
                message: format!("failed to serialize type-aware rule key: {error}"),
            })?;
        grouped_files
            .entry(group_key)
            .or_insert_with(|| (rules, Vec::new()))
            .1
            .push(file_string);
    }

    let configs: Vec<WirePayloadConfig> = grouped_files
        .into_values()
        .map(|(rules, file_paths)| WirePayloadConfig { file_paths, rules })
        .collect();

    let payload_json = serde_json::to_string(&json!({
        "version": 2,
        "configs": configs,
        "report_syntactic": true,
        "report_semantic": true
    }))
    .map_err(|error| FrontendError::ResolutionFailed {
        message: format!("failed to serialize type-aware lint payload: {error}"),
    })?;

    tsrs_lint::payload::deserialize_payload(&payload_json).map_err(|message| {
        FrontendError::ResolutionFailed {
            message: format!("failed to construct type-aware lint payload: {message}"),
        }
    })
}

fn decode_frames(
    frame_buffer: &[u8],
    canonical_source_directory: &Path,
    tsrs_src_dir: &Path,
) -> Result<TypeAwareCheckResult, FrontendError> {
    let mut type_diagnostics = Vec::new();
    let mut lint_diagnostics = Vec::new();
    let mut source_cache: HashMap<String, String> = HashMap::new();

    let mut offset = 0usize;
    while offset < frame_buffer.len() {
        if frame_buffer.len().saturating_sub(offset) < 5 {
            return Err(FrontendError::ResolutionFailed {
                message: "truncated frame header from tsrs_lint".to_owned(),
            });
        }
        let length = u32::from_le_bytes([
            frame_buffer[offset],
            frame_buffer[offset + 1],
            frame_buffer[offset + 2],
            frame_buffer[offset + 3],
        ]) as usize;
        let message_type = frame_buffer[offset + 4];
        offset += 5;

        if frame_buffer.len().saturating_sub(offset) < length {
            return Err(FrontendError::ResolutionFailed {
                message: "truncated frame payload from tsrs_lint".to_owned(),
            });
        }
        let payload_bytes = &frame_buffer[offset..offset + length];
        offset += length;

        match message_type {
            0 => {
                let wire_error: WireErrorMessage =
                    serde_json::from_slice(payload_bytes).map_err(|error| {
                        FrontendError::ResolutionFailed {
                            message: format!("failed to decode tsrs_lint error frame: {error}"),
                        }
                    })?;
                return Err(FrontendError::ResolutionFailed {
                    message: format!("type-aware check error: {}", wire_error.error),
                });
            }
            1 => {
                let wire_diagnostic: WireFrameDiagnostic = serde_json::from_slice(payload_bytes)
                    .map_err(|error| FrontendError::ResolutionFailed {
                        message: format!("failed to decode tsrs_lint diagnostic frame: {error}"),
                    })?;
                push_decoded_diagnostic(
                    wire_diagnostic,
                    canonical_source_directory,
                    tsrs_src_dir,
                    &mut source_cache,
                    &mut type_diagnostics,
                    &mut lint_diagnostics,
                );
            }
            _ => {}
        }
    }

    Ok(TypeAwareCheckResult {
        type_diagnostics,
        lint_diagnostics,
    })
}

fn push_decoded_diagnostic(
    wire: WireFrameDiagnostic,
    canonical_source_directory: &Path,
    tsrs_src_dir: &Path,
    source_cache: &mut HashMap<String, String>,
    type_diagnostics: &mut Vec<ParsedTypeDiagnostic>,
    lint_diagnostics: &mut Vec<TypeAwareLintDiagnostic>,
) {
    let raw_file_path = wire.file_path.as_deref();
    let position = match (raw_file_path, wire.range) {
        (Some(raw_path), Some(range)) => {
            let source_text = source_cache
                .entry(raw_path.to_owned())
                .or_insert_with(|| fs::read_to_string(raw_path).unwrap_or_default());
            Some(line_and_column(source_text, range.pos as usize))
        }
        _ => None,
    };

    let normalized_file = raw_file_path.map(|raw_path| {
        let stripped = normalize_diagnostic_path(raw_path, canonical_source_directory);
        normalize_diagnostic_path(&stripped, tsrs_src_dir)
    });

    if wire.kind == 0
        && let Some(rule_name) = wire.rule
    {
        let (line, column) = position.unwrap_or((1, 1));
        if let Some(raw_path) = raw_file_path
            && let Some(source_text) = source_cache.get(raw_path)
            && is_suppressed_by_disable_comment(source_text, line, &rule_name)
        {
            return;
        }
        let help = (!wire.message.help.is_empty()).then_some(wire.message.help);
        lint_diagnostics.push(TypeAwareLintDiagnostic {
            file_path: normalized_file.unwrap_or_default(),
            line,
            column,
            rule_code: format!("typescript/{rule_name}"),
            message: wire.message.description,
            help,
        });
        return;
    }

    let code = (!wire.message.id.is_empty()).then_some(wire.message.id);
    type_diagnostics.push(ParsedTypeDiagnostic {
        file_path: normalized_file,
        line: position.and_then(|(line, _)| u32::try_from(line).ok()),
        column: position.and_then(|(_, column)| u32::try_from(column).ok()),
        code,
        message: wire.message.description,
    });
}

fn is_suppressed_by_disable_comment(source_text: &str, line: usize, rule_name: &str) -> bool {
    let lines: Vec<&str> = source_text.lines().collect();
    if line >= 2
        && let Some(previous_line) = lines.get(line - 2)
        && comment_disables_rule(previous_line, "disable-next-line", rule_name)
    {
        return true;
    }
    if line >= 1
        && let Some(current_line) = lines.get(line - 1)
        && comment_disables_rule(current_line, "disable-line", rule_name)
    {
        return true;
    }
    let mut is_block_disabled = false;
    for candidate_line in lines.iter().take(line) {
        if comment_disables_rule(candidate_line, "disable", rule_name) {
            is_block_disabled = true;
        } else if comment_disables_rule(candidate_line, "enable", rule_name) {
            is_block_disabled = false;
        }
    }
    is_block_disabled
}

fn comment_disables_rule(line_text: &str, directive_kind: &str, rule_name: &str) -> bool {
    let Some(comment_body) = extract_directive_body(line_text, directive_kind) else {
        return false;
    };
    let rule_list = comment_body
        .split("--")
        .next()
        .unwrap_or(comment_body)
        .trim();
    if rule_list.is_empty() {
        return true;
    }
    let qualified_rule = format!("typescript/{rule_name}");
    rule_list
        .split([',', ' ', '\t'])
        .filter(|token| !token.is_empty())
        .any(|token| token == rule_name || token == qualified_rule)
}

fn extract_directive_body<'a>(line_text: &'a str, directive_kind: &str) -> Option<&'a str> {
    let comment_text = extract_comment_text(line_text)?;
    let trimmed = comment_text.trim();
    for prefix in ["oxlint-", "eslint-"] {
        let marker = format!("{prefix}{directive_kind}");
        if let Some(rest) = trimmed.strip_prefix(&marker) {
            if rest
                .chars()
                .next()
                .is_some_and(|ch| ch.is_ascii_alphanumeric() || ch == '-')
            {
                continue;
            }
            return Some(rest.trim());
        }
    }
    None
}

fn extract_comment_text(line_text: &str) -> Option<&str> {
    let bytes = line_text.as_bytes();
    let mut index = 0usize;
    let mut active_quote: Option<u8> = None;

    while index < bytes.len() {
        let byte = bytes[index];
        if let Some(quote) = active_quote {
            if byte == b'\\' {
                index += 2;
                continue;
            }
            if byte == quote {
                active_quote = None;
            }
            index += 1;
            continue;
        }
        if matches!(byte, b'"' | b'\'' | b'`') {
            active_quote = Some(byte);
            index += 1;
            continue;
        }
        if byte == b'/' && index + 1 < bytes.len() {
            if bytes[index + 1] == b'/' {
                return Some(&line_text[index + 2..]);
            }
            if bytes[index + 1] == b'*' {
                let body = &line_text[index + 2..];
                let end = body.find("*/").unwrap_or(body.len());
                return Some(&body[..end]);
            }
        }
        index += 1;
    }
    None
}

fn line_and_column(source_text: &str, byte_offset: usize) -> (usize, usize) {
    let mut clamped = byte_offset.min(source_text.len());
    while clamped > 0 && !source_text.is_char_boundary(clamped) {
        clamped -= 1;
    }
    let prefix = &source_text[..clamped];
    let line = prefix.bytes().filter(|&byte| byte == b'\n').count() + 1;
    let last_newline = prefix.rfind('\n').map_or(0, |index| index + 1);
    let column = clamped.saturating_sub(last_newline) + 1;
    (line, column)
}

#[cfg(test)]
mod tests {
    use super::is_suppressed_by_disable_comment;

    #[test]
    fn suppresses_exact_typescript_rule_via_next_line_and_block_comments() {
        let source = "\
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates buffer\n\
function read(target: Uint8Array): void {}\n\
/* oxlint-disable no-floating-promises */\n\
fetchData();\n\
/* oxlint-enable no-floating-promises */\n\
fetchData();\n";

        assert!(is_suppressed_by_disable_comment(
            source,
            2,
            "prefer-readonly-parameter-types"
        ));
        assert!(!is_suppressed_by_disable_comment(
            source,
            2,
            "no-floating-promises"
        ));
        assert!(is_suppressed_by_disable_comment(
            source,
            4,
            "no-floating-promises"
        ));
        assert!(!is_suppressed_by_disable_comment(
            source,
            6,
            "no-floating-promises"
        ));
    }

    #[test]
    fn ignores_disable_markers_inside_string_literals_and_wrong_plugin_prefixes() {
        let source = "\
const message = \"/* oxlint-disable prefer-readonly-parameter-types */\";\n\
function read(target: Uint8Array): void {}\n\
// oxlint-disable-next-line unicorn/prefer-readonly-parameter-types\n\
function write(target: Uint8Array): void {}\n";

        assert!(!is_suppressed_by_disable_comment(
            source,
            2,
            "prefer-readonly-parameter-types"
        ));
        assert!(!is_suppressed_by_disable_comment(
            source,
            4,
            "prefer-readonly-parameter-types"
        ));
    }
}
