//! Built-in `oxc_linter` (`oxlint`) driver for `ttunlov check` and `ttunlov:toolchain/linting`.
//!
//! Enables `correctness`, `suspicious`, `perf`, and `pedantic` rule categories plus
//! selected non-contradictory `restriction` rules (`no-var`, `typescript/no-explicit-any`,
//! `typescript/no-non-null-assertion`, etc.) across `eslint`, `typescript`, `unicorn`,
//! `oxc`, and `promise` while intentionally excluding `style`, the blanket `restriction`
//! category, and `nursery`.

use std::ffi::OsStr;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use oxc_allocator::Allocator;
use oxc_linter::{
    ConfigStore, ConfigStoreBuilder, ExternalPluginStore, LintOptions, LintService,
    LintServiceOptions, Linter, Oxlintrc, RuntimeFileSystem, oxc_code_short_canonical_name,
};
use oxc_parser::Source;
use oxc_span::SourceType;
use serde::{Deserialize, Serialize};
use ttunlov_compiler::type_aware_lint::TypeAwareRuleConfig;

/// Input entry for batch parallel file linting (`lintFiles`).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileLintEntry {
    pub(crate) file_path: String,
    pub(crate) language: String,
}

/// Output result for a single file from `lintFiles`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileLintResult {
    pub(crate) file_path: String,
    pub(crate) diagnostics: Vec<SourceLintDiagnostic>,
}

/// A single lint diagnostic reported for an in-memory source string.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SourceLintDiagnostic {
    /// 1-based line number of the primary span.
    pub(crate) line: usize,
    /// 1-based column number (UTF-8 byte offset within line) of the primary span.
    pub(crate) column: usize,
    /// Canonical rule identifier (for example `no-debugger` or `eqeqeq`).
    pub(crate) rule_code: String,
    /// Diagnostic message text.
    pub(crate) message: String,
    /// Optional fix/remediation hint.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) help: Option<String>,
}

struct InMemoryFileSystem<'source> {
    source_text: &'source str,
}

impl RuntimeFileSystem for InMemoryFileSystem<'_> {
    fn read_source<'a>(
        &self,
        _path: &Path,
        source_type: SourceType,
        allocator: &'a Allocator,
    ) -> std::io::Result<Source<'a>> {
        Ok(Source::from_str(self.source_text, source_type, allocator))
    }

    fn write_file(&self, _path: &Path, _content: &str) -> std::io::Result<()> {
        Ok(())
    }
}

/// Lints an in-memory source string using `ttunlov`'s built-in `oxc_linter` profile
/// for an explicit language name (`javascript`, `jsx`, `typescript`, `tsx`, or `svelte`).
///
/// # Errors
///
/// Returns `("TypeError", message)` if `language` is unsupported, or `("LintError", message)`
/// if the built-in linter configuration fails to initialize.
pub(crate) fn lint_source_by_language(
    source_text: &str,
    language: &str,
    file_path: Option<&str>,
) -> Result<Vec<SourceLintDiagnostic>, (&'static str, String)> {
    let synthetic_filename = lint_synthetic_filename(language)?;
    let effective_path = file_path
        .filter(|path| !path.is_empty() && Path::new(path).extension().is_some())
        .unwrap_or(synthetic_filename);

    let config_store = shared_config_store().map_err(|message| ("LintError", message))?;
    let linter = Linter::new(LintOptions::default(), config_store.clone(), None);
    let service = LintService::new(linter, LintServiceOptions::new(Path::new(".")));
    let file_system = InMemoryFileSystem { source_text };
    let path_arc: Arc<OsStr> = Arc::from(OsStr::new(effective_path));
    let messages = service.run_source(&file_system, vec![path_arc]);

    let mut diagnostics = Vec::with_capacity(messages.len());
    for message in messages {
        let offset = usize::try_from(message.span.start).unwrap_or(0);
        let (line, column) = line_and_column(source_text, offset);
        let rule_code = oxc_code_short_canonical_name(&message.error.code)
            .unwrap_or_else(|| "oxlint".to_owned());
        diagnostics.push(SourceLintDiagnostic {
            line,
            column,
            rule_code,
            message: message.error.message.to_string(),
            help: message.error.help.as_ref().map(ToString::to_string),
        });
    }
    Ok(diagnostics)
}

/// Lints a batch of files from disk in parallel across OS worker threads, preserving input order.
///
/// # Errors
///
/// Returns `("TypeError", message)` for an unsupported language or `("LintError", message)`
/// if any file cannot be read or the linter fails to initialize.
pub(crate) fn lint_files_parallel(
    entries: &[FileLintEntry],
) -> Result<Vec<FileLintResult>, (&'static str, String)> {
    for entry in entries {
        let _ = lint_synthetic_filename(&entry.language)?;
    }
    if entries.is_empty() {
        return Ok(Vec::new());
    }
    let _ = shared_config_store().map_err(|message| ("LintError", message))?;

    let worker_count = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get)
        .min(entries.len());
    let next_index = AtomicUsize::new(0);
    let first_error: Mutex<Option<(&'static str, String)>> = Mutex::new(None);
    let results: Vec<Mutex<Option<FileLintResult>>> =
        (0..entries.len()).map(|_| Mutex::new(None)).collect();

    std::thread::scope(|scope| {
        for _ in 0..worker_count {
            scope.spawn(|| {
                loop {
                    if first_error.lock().is_ok_and(|guard| guard.is_some()) {
                        return;
                    }
                    let index = next_index.fetch_add(1, Ordering::Relaxed);
                    let Some(entry) = entries.get(index) else {
                        return;
                    };
                    let source_text = match fs::read_to_string(&entry.file_path) {
                        Ok(text) => text,
                        Err(error) => {
                            if let Ok(mut guard) = first_error.lock()
                                && guard.is_none()
                            {
                                *guard = Some((
                                    "LintError",
                                    format!("{}: failed to read file: {error}", entry.file_path),
                                ));
                            }
                            return;
                        }
                    };
                    match lint_source_by_language(
                        &source_text,
                        &entry.language,
                        Some(&entry.file_path),
                    ) {
                        Ok(diagnostics) => {
                            if let Ok(mut slot) = results[index].lock() {
                                *slot = Some(FileLintResult {
                                    file_path: entry.file_path.clone(),
                                    diagnostics,
                                });
                            }
                        }
                        Err((kind, message)) => {
                            if let Ok(mut guard) = first_error.lock()
                                && guard.is_none()
                            {
                                *guard = Some((kind, format!("{}: {message}", entry.file_path)));
                            }
                            return;
                        }
                    }
                }
            });
        }
    });

    if let Some(error) = first_error.into_inner().ok().flatten() {
        return Err(error);
    }
    Ok(results
        .into_iter()
        .filter_map(|slot| slot.into_inner().ok().flatten())
        .collect())
}

/// Returns the enabled `tsrs_lint` type-aware rules for `file_path` derived from `ttunlov`'s
/// built-in `oxc_linter` configuration store (including file-pattern overrides).
///
/// # Errors
///
/// Returns an error message if the built-in linter configuration fails to initialize.
pub(crate) fn enabled_type_aware_rules_for_path(
    file_path: &str,
) -> Result<Vec<TypeAwareRuleConfig>, String> {
    let config_store = shared_config_store()?;
    let resolved = config_store.resolve(Path::new(file_path));
    let mut rules = Vec::new();
    for (rule, config) in resolved.rules.iter() {
        if !config.severity.is_warn_deny() || !rule.is_tsgolint_rule() {
            continue;
        }
        let options = match rule.to_configuration() {
            Some(Ok(value)) => Some(value),
            Some(Err(error)) => {
                return Err(format!(
                    "failed to serialize configuration for type-aware rule '{}': {error}",
                    rule.name()
                ));
            }
            None => None,
        };
        rules.push(TypeAwareRuleConfig {
            name: rule.name().to_owned(),
            options,
        });
    }
    rules.sort_by(|left, right| left.name.cmp(&right.name));
    Ok(rules)
}

fn lint_synthetic_filename(language: &str) -> Result<&'static str, (&'static str, String)> {
    match language {
        "javascript" => Ok("input.js"),
        "jsx" => Ok("input.jsx"),
        "typescript" => Ok("input.ts"),
        "tsx" => Ok("input.tsx"),
        "svelte" => Ok("input.svelte"),
        other => Err(("TypeError", format!("Unsupported lint language '{other}'"))),
    }
}

fn shared_config_store() -> Result<&'static ConfigStore, String> {
    static CONFIG_STORE: OnceLock<Result<ConfigStore, String>> = OnceLock::new();
    match CONFIG_STORE.get_or_init(build_ttunlov_config_store) {
        Ok(store) => Ok(store),
        Err(message) => Err(message.clone()),
    }
}

/// Spec-standard Web API and ECMAScript built-in types exempted from
/// `typescript/prefer-readonly-parameter-types`.
const ALLOWED_READONLY_PARAMETER_TYPES: &[&str] = &[
    "AbortController",
    "AbortSignal",
    "AlgorithmIdentifier",
    "ArrayBuffer",
    "ArrayBufferView",
    "Blob",
    "BodyInit",
    "BufferSource",
    "CloseEvent",
    "CryptoKey",
    "CustomEvent",
    "DOMException",
    "Date",
    "Element",
    "Error",
    "ErrorEvent",
    "Event",
    "EventListener",
    "EventListenerObject",
    "EventTarget",
    "File",
    "FileSystemDirectoryHandle",
    "FileSystemFileHandle",
    "FileSystemHandle",
    "FormData",
    "Headers",
    "HeadersInit",
    "JsonWebKey",
    "MessageEvent",
    "MessagePort",
    "Node",
    "PromiseRejectionEvent",
    "RTCConfiguration",
    "RTCDataChannel",
    "RTCDataChannelEvent",
    "RTCIceCandidate",
    "RTCPeerConnection",
    "RTCPeerConnectionIceErrorEvent",
    "RTCPeerConnectionIceEvent",
    "RTCSessionDescription",
    "ReadableByteStreamController",
    "ReadableStream",
    "ReadableStreamBYOBReader",
    "ReadableStreamDefaultController",
    "ReadableStreamDefaultReader",
    "ReadonlyMap",
    "ReadonlySet",
    "RegExp",
    "Request",
    "RequestInit",
    "Response",
    "ResponseInit",
    "ShareData",
    "TransformStream",
    "TransformStreamDefaultController",
    "URL",
    "URLPattern",
    "URLPatternResult",
    "URLSearchParams",
    "WebSocket",
    "WebTransport",
    "WritableStream",
    "WritableStreamDefaultController",
    "WritableStreamDefaultWriter",
];

fn build_ttunlov_config_store() -> Result<ConfigStore, String> {
    let config_json = serde_json::json!({
        "plugins": ["eslint", "typescript", "unicorn", "oxc", "promise"],
        "categories": {
            "correctness": "error",
            "suspicious": "error",
            "perf": "error",
            "pedantic": "error"
        },
        "rules": {
            "eslint/max-classes-per-file": "off",
            "eslint/max-lines": [
                "error",
                {
                    "max": 600,
                    "skipBlankLines": true,
                    "skipComments": true
                }
            ],
            "eslint/max-lines-per-function": [
                "error",
                {
                    "max": 100,
                    "skipBlankLines": true,
                    "skipComments": true
                }
            ],
            "eslint/no-var": "error",
            "typescript/no-explicit-any": "error",
            "typescript/no-non-null-assertion": "error",
            "eslint/no-alert": "error",
            "eslint/no-inline-comments": "off",
            "eslint/no-proto": "error",
            "eslint/no-regex-spaces": "error",
            "eslint/no-sequences": "error",
            "eslint/unicode-bom": "error",
            "oxc/no-const-enum": "error",
            "typescript/no-import-type-side-effects": "error",
            "typescript/no-require-imports": "error",
            "typescript/prefer-readonly-parameter-types": [
                "error",
                {
                    "ignoreInferredTypes": true,
                    "allow": ALLOWED_READONLY_PARAMETER_TYPES
                }
            ],
            "unicorn/no-abusive-eslint-disable": "error",
            "unicorn/no-negated-condition": "off",
            "unicorn/no-typeof-undefined": "off",
            "unicorn/no-useless-undefined": [
                "error",
                {
                    "checkArguments": false
                }
            ],
            "unicorn/prefer-modern-math-apis": "error"
        },
        "overrides": [
            {
                "files": ["**/*.d.ts"],
                "rules": {
                    "eslint/max-classes-per-file": "off",
                    "eslint/max-lines": "off",
                    "eslint/no-redeclare": "off",
                    "eslint/no-shadow-restricted-names": "off",
                    "eslint/no-underscore-dangle": "off",
                    "eslint/no-unused-vars": "off",
                    "eslint/no-var": "off",
                    "typescript/ban-types": "off",
                    "typescript/no-explicit-any": "off",
                    "typescript/no-unsafe-function-type": "off",
                    "typescript/triple-slash-reference": "off"
                }
            },
            {
                "files": ["**/*.test.ts", "**/*_test.ts"],
                "rules": {
                    "eslint/max-lines": "off",
                    "eslint/max-lines-per-function": "off"
                }
            }
        ]
    });
    let oxlintrc: Oxlintrc = serde_json::from_value(config_json)
        .map_err(|error| format!("failed to parse built-in oxlint configuration: {error}"))?;

    let mut external_plugin_store = ExternalPluginStore::new(false);
    let base_config =
        ConfigStoreBuilder::from_oxlintrc(true, oxlintrc, None, &mut external_plugin_store, None)
            .map_err(|error| format!("failed to load built-in oxlint configuration: {error}"))?
            .build(&mut external_plugin_store)
            .map_err(|error| format!("failed to build oxlint configuration: {error}"))?;
    let config_store = ConfigStore::new(
        base_config,
        std::collections::HashMap::default(),
        external_plugin_store,
    );
    Ok(config_store)
}

fn line_and_column(source_text: &str, byte_offset: usize) -> (usize, usize) {
    let clamped = byte_offset.min(source_text.len());
    let prefix = &source_text[..clamped];
    let line = prefix.bytes().filter(|&byte| byte == b'\n').count() + 1;
    let last_newline = prefix.rfind('\n').map_or(0, |index| index + 1);
    let column = clamped.saturating_sub(last_newline) + 1;
    (line, column)
}

#[cfg(test)]
mod tests {
    use super::lint_source_by_language;

    #[test]
    fn lint_enforces_correctness_suspicious_perf_and_pedantic_but_allows_console() {
        // Clean TypeScript using `console.log` (Restriction rule `no-console` must NOT fire).
        let clean_source = "export function add(left: number, right: number): number {\n\
               console.log(left, right);\n\
               return left + right;\n\
             }\n";
        let clean_diagnostics = lint_source_by_language(clean_source, "typescript", None)
            .expect("lint clean typescript");
        assert!(
            clean_diagnostics.is_empty(),
            "expected zero diagnostics on clean typescript, got: {clean_diagnostics:?}"
        );

        // Violates Correctness (`no-debugger`) and Pedantic (`eqeqeq`).
        let bad_source = "export function check(value: number): boolean {\n\
               debugger;\n\
               return value == 1;\n\
             }\n";
        let bad_diagnostics =
            lint_source_by_language(bad_source, "typescript", None).expect("lint bad typescript");
        let codes: Vec<&str> = bad_diagnostics
            .iter()
            .map(|diag| diag.rule_code.as_str())
            .collect();
        assert!(
            codes.contains(&"no-debugger"),
            "expected correctness rule `no-debugger`, got: {codes:?}"
        );
        assert!(
            codes.contains(&"eqeqeq"),
            "expected pedantic rule `eqeqeq`, got: {codes:?}"
        );

        // Svelte component script block is linted cleanly via oxc_linter partial loader.
        let svelte_source = "<script lang=\"ts\">\n\
               debugger;\n\
             </script>\n\
             <button>Hi</button>\n";
        let svelte_diagnostics =
            lint_source_by_language(svelte_source, "svelte", None).expect("lint svelte source");
        assert!(
            svelte_diagnostics
                .iter()
                .any(|diag| diag.rule_code == "no-debugger"),
            "expected Svelte script block to be linted, got: {svelte_diagnostics:?}"
        );
    }

    #[test]
    fn lint_enforces_selected_restriction_rules_without_contradictory_rules() {
        let restricted_source = "export function demo(value?: string): number {\n\
               var count = 1;\n\
               const anything: any = count;\n\
               console.log(anything, value!);\n\
               return count;\n\
             }\n";
        let diagnostics = lint_source_by_language(restricted_source, "typescript", None)
            .expect("lint restricted ts");
        let codes: Vec<&str> = diagnostics
            .iter()
            .map(|diag| diag.rule_code.as_str())
            .collect();
        assert!(
            codes.contains(&"no-var") || codes.contains(&"eslint/no-var"),
            "expected `no-var` diagnostic, got: {codes:?}"
        );
        assert!(
            codes.contains(&"no-explicit-any") || codes.contains(&"typescript/no-explicit-any"),
            "expected `typescript/no-explicit-any` diagnostic, got: {codes:?}"
        );
        assert!(
            codes.contains(&"no-non-null-assertion")
                || codes.contains(&"typescript/no-non-null-assertion"),
            "expected `typescript/no-non-null-assertion` diagnostic, got: {codes:?}"
        );

        let allowed_source = "export function bitwise(\n\
               first: number | null,\n\
               second: number | undefined,\n\
             ): number {\n\
               console.log(first, second);\n\
               return 1 << 2;\n\
             }\n";
        let allowed_diagnostics =
            lint_source_by_language(allowed_source, "typescript", None).expect("lint allowed ts");
        assert!(
            allowed_diagnostics.is_empty(),
            "expected zero diagnostics for console.log, null, undefined, and bitwise shift, got: {allowed_diagnostics:?}"
        );
    }

    #[test]
    fn lint_allows_functions_up_to_100_lines_and_rejects_longer_functions() {
        use std::fmt::Write as _;

        let mut sixty_line_function =
            String::from("export function sixtyLines(): number {\n  let total = 0;\n");
        for index in 0..56 {
            let _ = writeln!(sixty_line_function, "  total += {index};");
        }
        sixty_line_function.push_str("  return total;\n}\n");
        let sixty_diagnostics = lint_source_by_language(&sixty_line_function, "typescript", None)
            .expect("lint 60-line fn");
        assert!(
            sixty_diagnostics.is_empty(),
            "expected 60-line function to pass 100-line limit, got: {sixty_diagnostics:?}"
        );

        let mut oversized_function =
            String::from("export function oversized(): number {\n  let total = 0;\n");
        for index in 0..102 {
            let _ = writeln!(oversized_function, "  total += {index};");
        }
        oversized_function.push_str("  return total;\n}\n");
        let oversized_diagnostics =
            lint_source_by_language(&oversized_function, "typescript", None)
                .expect("lint >100-line fn");
        assert!(
            oversized_diagnostics
                .iter()
                .any(|diag| diag.rule_code == "max-lines-per-function"
                    || diag.rule_code == "eslint/max-lines-per-function"),
            "expected `max-lines-per-function` on >100-line function, got: {oversized_diagnostics:?}"
        );

        let test_override_diagnostics = lint_source_by_language(
            &oversized_function,
            "typescript",
            Some("stdlib/demo/sample.test.ts"),
        )
        .expect("lint >100-line fn in test file");
        assert!(
            test_override_diagnostics.is_empty(),
            "expected test file override to allow >100-line function, got: {test_override_diagnostics:?}"
        );
    }

    #[test]
    fn lint_applies_ambient_declaration_overrides_and_allows_typeof_undefined() {
        let ambient_source = "/// <reference path=\"./core.d.ts\" />\n\
             declare var globalValue: any;\n\
             declare var Infinity: number;\n\
             declare const __internal_helper: unknown;\n";
        let ambient_diagnostics = lint_source_by_language(
            ambient_source,
            "typescript",
            Some("stdlib/ambient/sample.d.ts"),
        )
        .expect("lint ambient .d.ts");
        assert!(
            ambient_diagnostics.is_empty(),
            "expected zero diagnostics on ambient .d.ts, got: {ambient_diagnostics:?}"
        );

        let bridge_guard = "declare const $ttunlov_demo_bridge: unknown;\n\
             export const hasBridge = typeof $ttunlov_demo_bridge !== \"undefined\";\n";
        let guard_diagnostics = lint_source_by_language(bridge_guard, "typescript", None)
            .expect("lint typeof undefined guard");
        assert!(
            guard_diagnostics.is_empty(),
            "expected typeof undefined guard to be allowed, got: {guard_diagnostics:?}"
        );
    }
}
