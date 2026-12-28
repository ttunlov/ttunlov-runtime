//! Built-in `oxc_linter` (`oxlint`) driver for `ttunlov lint`.
//!
//! Enables `correctness`, `suspicious`, `perf`, and `pedantic` rule categories across
//! `eslint`, `typescript`, `unicorn`, `oxc`, and `promise` plugins while intentionally
//! excluding `style`, `restriction`, and `nursery`.

use std::ffi::OsStr;
use std::path::Path;
use std::sync::Arc;

use oxc_allocator::Allocator;
use oxc_linter::{
    ConfigStore, ConfigStoreBuilder, ExternalPluginStore, LintFilter, LintFilterKind, LintOptions,
    LintPlugins, LintService, LintServiceOptions, Linter, RuleCategory, RuntimeFileSystem,
    oxc_code_short_canonical_name,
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

    let linter = build_ttunlov_linter().map_err(|message| ("LintError", message))?;
    let service = LintService::new(linter, LintServiceOptions::new(Path::new(".")));
    let file_system = InMemoryFileSystem { source_text };
    let path_arc: Arc<OsStr> = Arc::from(OsStr::new(synthetic_filename));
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
    let plugins = LintPlugins::ESLINT
        | LintPlugins::TYPESCRIPT
        | LintPlugins::UNICORN
        | LintPlugins::OXC
        | LintPlugins::PROMISE;
    let filters = [
        LintFilter::deny(LintFilterKind::Category(RuleCategory::Correctness)),
        LintFilter::deny(LintFilterKind::Category(RuleCategory::Suspicious)),
        LintFilter::deny(LintFilterKind::Category(RuleCategory::Perf)),
        LintFilter::deny(LintFilterKind::Category(RuleCategory::Pedantic)),
    ];

    let mut external_plugin_store = ExternalPluginStore::new(false);
    let base_config = ConfigStoreBuilder::empty()
        .with_builtin_plugins(plugins)
        .with_filters(&filters)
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
        let clean_diagnostics =
            lint_source_by_language(clean_source, "typescript").expect("lint clean typescript");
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
            lint_source_by_language(bad_source, "typescript").expect("lint bad typescript");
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
            lint_source_by_language(svelte_source, "svelte").expect("lint svelte source");
        assert!(
            svelte_diagnostics
                .iter()
                .any(|diag| diag.rule_code == "no-debugger"),
            "expected Svelte script block to be linted, got: {svelte_diagnostics:?}"
        );
    }
}
