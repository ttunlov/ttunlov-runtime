//! Built-in `oxfmt` (`oxc_formatter*`) driver for `ttunlov format`.
//!
//! Formats TypeScript/JavaScript, CSS, JSON, and TOML files using OXC's native Rust
//! formatters.

use oxc_allocator::Allocator;
use oxc_formatter::{FormatReturn, JsFormatOptions, Source, SourceType};
use oxc_formatter_css::{CssFormatOptions, CssVariant};
use oxc_formatter_json::{JsonFormatOptions, JsonVariant};
use oxc_formatter_toml::TomlFormatOptions;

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
