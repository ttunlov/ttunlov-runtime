//! Built-in `oxfmt` (`oxc_formatter*`) driver for `ttunlov format`.
//!
//! Formats TypeScript/JavaScript, CSS, JSON, and TOML files using OXC's native Rust
//! formatters.

use std::fs;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use oxc_allocator::Allocator;
use oxc_formatter::{FormatReturn, JsFormatOptions, Source, SourceType};
use oxc_formatter_css::{CssFormatOptions, CssVariant};
use oxc_formatter_json::{JsonFormatOptions, JsonVariant};
use oxc_formatter_toml::TomlFormatOptions;
use serde::{Deserialize, Serialize};

/// Input entry for batch parallel file formatting or checking (`formatFiles` / `checkFiles`).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileFormatEntry {
    pub(crate) file_path: String,
    pub(crate) language: String,
}

/// Output result for a single file from `formatFiles` / `checkFiles`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileFormatResult {
    pub(crate) file_path: String,
    pub(crate) changed: bool,
}

/// Supported native `oxfmt` file kinds for `ttunlov format`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum FormatLanguage {
    Js(SourceType),
    Css(CssVariant),
    Json(JsonVariant),
    Toml,
}

macro_rules! finish_format {
    ($result:expr) => {
        $result
            .map_err(|diagnostic| diagnostic.message.to_string())?
            .print()
            .map(|printed| printed.into_code())
            .map_err(|error| error.to_string())
    };
}

fn format_source(source_text: &str, language: FormatLanguage) -> Result<String, String> {
    if source_text.trim().is_empty() {
        return Ok(String::new());
    }

    let allocator = Allocator::default();
    match language {
        FormatLanguage::Js(source_type) => {
            let source = Source::from_str(source_text, source_type, &allocator);
            let FormatReturn { result, .. } =
                oxc_formatter::format(source, JsFormatOptions::default());
            finish_format!(result)
        }
        FormatLanguage::Css(variant) => {
            let options = CssFormatOptions {
                variant,
                ..CssFormatOptions::default()
            };
            finish_format!(oxc_formatter_css::format(&allocator, source_text, options))
        }
        FormatLanguage::Json(variant) => {
            let options = JsonFormatOptions {
                variant,
                ..JsonFormatOptions::default()
            };
            finish_format!(oxc_formatter_json::format(&allocator, source_text, options))
        }
        FormatLanguage::Toml => {
            finish_format!(oxc_formatter_toml::format(
                &allocator,
                source_text,
                TomlFormatOptions::default()
            ))
        }
    }
}

/// Formats `source_text` according to an explicit `FORMAT_LANGUAGES` identifier.
///
/// # Errors
///
/// Returns `("TypeError", message)` for unknown languages or `("FormatError", message)`
/// for parse or formatting failures.
pub(crate) fn format_source_by_language(
    source_text: &str,
    language_name: &str,
) -> Result<String, (&'static str, String)> {
    let language = parse_format_language(language_name)?;
    format_source(source_text, language).map_err(|message| ("FormatError", message))
}

/// Formats or checks a batch of files from disk in parallel across OS worker threads,
/// preserving input order.
///
/// # Errors
///
/// Returns `("TypeError", message)` for an unsupported language or `("FormatError", message)`
/// with `<file_path>: <reason>` on the first syntax or I/O error.
pub(crate) fn format_files_parallel(
    entries: &[FileFormatEntry],
    write_in_place: bool,
) -> Result<Vec<FileFormatResult>, (&'static str, String)> {
    let parsed_languages: Vec<FormatLanguage> = entries
        .iter()
        .map(|entry| parse_format_language(&entry.language))
        .collect::<Result<_, _>>()?;
    if entries.is_empty() {
        return Ok(Vec::new());
    }

    let worker_count = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get)
        .min(entries.len());
    let next_index = AtomicUsize::new(0);
    let first_error: Mutex<Option<(&'static str, String)>> = Mutex::new(None);
    let results: Vec<Mutex<Option<FileFormatResult>>> =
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
                    let language = parsed_languages[index];
                    let source_text = match fs::read_to_string(&entry.file_path) {
                        Ok(text) => text,
                        Err(error) => {
                            record_first_format_error(
                                &first_error,
                                &entry.file_path,
                                &format!("failed to read file: {error}"),
                            );
                            return;
                        }
                    };
                    let formatted = match format_source(&source_text, language) {
                        Ok(output) => output,
                        Err(message) => {
                            record_first_format_error(&first_error, &entry.file_path, &message);
                            return;
                        }
                    };
                    let changed = formatted != source_text;
                    if write_in_place
                        && changed
                        && let Err(error) = fs::write(&entry.file_path, &formatted)
                    {
                        record_first_format_error(
                            &first_error,
                            &entry.file_path,
                            &format!("failed to write file: {error}"),
                        );
                        return;
                    }
                    if let Ok(mut slot) = results[index].lock() {
                        *slot = Some(FileFormatResult {
                            file_path: entry.file_path.clone(),
                            changed,
                        });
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

fn record_first_format_error(
    first_error: &Mutex<Option<(&'static str, String)>>,
    file_path: &str,
    detail: &str,
) {
    if let Ok(mut guard) = first_error.lock()
        && guard.is_none()
    {
        *guard = Some(("FormatError", format!("{file_path}: {detail}")));
    }
}

fn parse_format_language(language_name: &str) -> Result<FormatLanguage, (&'static str, String)> {
    match language_name {
        "javascript" => Ok(FormatLanguage::Js(SourceType::mjs())),
        "jsx" => Ok(FormatLanguage::Js(SourceType::jsx())),
        "typescript" => Ok(FormatLanguage::Js(SourceType::ts())),
        "tsx" => Ok(FormatLanguage::Js(SourceType::tsx())),
        "css" => Ok(FormatLanguage::Css(CssVariant::Css)),
        "scss" => Ok(FormatLanguage::Css(CssVariant::Scss)),
        "less" => Ok(FormatLanguage::Css(CssVariant::Less)),
        "json" => Ok(FormatLanguage::Json(JsonVariant::Json)),
        "jsonc" => Ok(FormatLanguage::Json(JsonVariant::Jsonc)),
        "json5" => Ok(FormatLanguage::Json(JsonVariant::Json5)),
        "toml" => Ok(FormatLanguage::Toml),
        other => Err((
            "TypeError",
            format!("Unsupported format language '{other}'"),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::format_source_by_language;

    #[test]
    fn formats_typescript_and_json_sources_idempotently() {
        let original_ts = "export const   answer:number=42\n";
        let formatted_ts =
            format_source_by_language(original_ts, "typescript").expect("format typescript");
        assert_eq!(formatted_ts, "export const answer: number = 42;\n");

        let second_ts =
            format_source_by_language(&formatted_ts, "typescript").expect("reformat typescript");
        assert_eq!(second_ts, formatted_ts);

        let original_json = "{\"imports\":{\"app\":\"./main.ts\"}}\n";
        let formatted_json = format_source_by_language(original_json, "json").expect("format json");
        assert_ne!(formatted_json, original_json);

        let second_json =
            format_source_by_language(&formatted_json, "json").expect("reformat json");
        assert_eq!(second_json, formatted_json);
    }

    #[test]
    fn returns_empty_string_for_whitespace_only_source() {
        let formatted = format_source_by_language("   \n\t  ", "typescript").expect("empty input");
        assert_eq!(formatted, "");
    }

    #[test]
    fn reports_parse_errors_and_unsupported_languages() {
        let (error_kind, _message) =
            format_source_by_language("export const x = (;\n", "typescript")
                .expect_err("parse error");
        assert_eq!(error_kind, "FormatError");

        let (unsupported_kind, _message) =
            format_source_by_language("<p>hi</p>", "svelte").expect_err("unsupported language");
        assert_eq!(unsupported_kind, "TypeError");
    }
}
