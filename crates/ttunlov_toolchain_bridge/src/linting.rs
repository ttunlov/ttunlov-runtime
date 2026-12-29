//! Built-in `oxc_linter` (`oxlint`) driver for `ttunlov lint`.
//!
//! Enables `correctness`, `suspicious`, `perf`, and `pedantic` rule categories plus
//! selected non-contradictory `restriction` rules (`no-var`, `typescript/no-explicit-any`,
//! `typescript/no-non-null-assertion`, etc.) across `eslint`, `typescript`, `unicorn`,
//! `oxc`, and `promise` while intentionally excluding `style`, the blanket `restriction`
//! category, and `nursery`.

use std::ffi::OsStr;
use std::path::Path;
use std::sync::Arc;

use oxc_allocator::Allocator;
use oxc_linter::{
    ConfigStore, ConfigStoreBuilder, ExternalPluginStore, LintOptions, LintService,
    LintServiceOptions, Linter, Oxlintrc, RuntimeFileSystem, oxc_code_short_canonical_name,
};
use oxc_parser::Source;
use oxc_span::SourceType;
use serde::Serialize;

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
    let synthetic_filename = match language {
        "javascript" => "input.js",
        "jsx" => "input.jsx",
        "typescript" => "input.ts",
        "tsx" => "input.tsx",
        "svelte" => "input.svelte",
        other => {
            return Err(("TypeError", format!("Unsupported lint language '{other}'")));
        }
    };
    let effective_path = file_path
        .filter(|path| !path.is_empty() && Path::new(path).extension().is_some())
        .unwrap_or(synthetic_filename);

    let linter = build_ttunlov_linter().map_err(|message| ("LintError", message))?;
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

fn build_ttunlov_linter() -> Result<Linter, String> {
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
    Ok(Linter::new(LintOptions::default(), config_store, None))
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
