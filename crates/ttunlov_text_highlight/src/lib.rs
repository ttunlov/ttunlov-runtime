//! Native syntax highlighting RPCs (HTML, ANSI, structured tokens, and theme CSS) for
//! `ttunlov:text/highlight`, powered by `syntect` and `two-face`.

use std::collections::BTreeMap;
use std::io::Cursor;
use std::sync::{Arc, LazyLock, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::json;
use syntect::easy::HighlightLines;
use syntect::highlighting::{FontStyle, Theme, ThemeSet};
use syntect::html::{
    ClassStyle, ClassedHTMLGenerator, css_for_theme_with_class_style, highlighted_html_for_string,
};
use syntect::parsing::{SyntaxDefinition, SyntaxReference, SyntaxSet};
use syntect::util::{LinesWithEndings, as_24_bit_terminal_escaped};
use ttunlov_interop::{HandleTable, InteropError, RpcRequest, RpcResult, define_host_channel};

const DEFAULT_THEME_NAME: &str = "OneHalfDark";
const DEFAULT_CLASS_PREFIX: &str = "hl-";

static DEFAULT_SYNTAX_SET: LazyLock<Arc<SyntaxSet>> =
    LazyLock::new(|| Arc::new(two_face::syntax::extra_newlines()));

static DEFAULT_THEMES: LazyLock<BTreeMap<String, Theme>> =
    LazyLock::new(|| ThemeSet::from(two_face::theme::extra()).themes);

static EMPTY_THEMES: BTreeMap<String, Theme> = BTreeMap::new();

static HIGHLIGHTERS: OnceLock<HandleTable<HighlighterEntry>> = OnceLock::new();

fn highlighters_table() -> &'static HandleTable<HighlighterEntry> {
    HIGHLIGHTERS.get_or_init(HandleTable::new)
}

struct HighlighterEntry {
    syntax_set: Arc<SyntaxSet>,
    custom_themes: BTreeMap<String, Theme>,
    default_theme: String,
    class_prefix: Option<String>,
}

#[derive(Serialize)]
struct LanguageInfo {
    name: String,
    extensions: Vec<String>,
}

#[derive(Serialize)]
struct RgbaColor {
    red: u8,
    green: u8,
    blue: u8,
    alpha: u8,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HighlightToken {
    text: String,
    foreground: RgbaColor,
    is_bold: bool,
    is_italic: bool,
    is_underline: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreatePayload {
    default_theme: Option<String>,
    class_prefix: Option<String>,
    #[serde(default)]
    syntaxes: Vec<String>,
    #[serde(default)]
    themes: BTreeMap<String, String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenderHtmlPayload {
    handle_id: Option<u64>,
    code: String,
    language: String,
    theme: Option<String>,
    class_prefix: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenderAnsiPayload {
    handle_id: Option<u64>,
    code: String,
    language: String,
    theme: Option<String>,
    #[serde(default)]
    include_background: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TokenizePayload {
    handle_id: Option<u64>,
    code: String,
    language: String,
    theme: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ThemeCssPayload {
    handle_id: Option<u64>,
    theme: Option<String>,
    class_prefix: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OptionalHandlePayload {
    handle_id: Option<u64>,
}

fn resolve_syntax<'a>(
    syntax_set: &'a SyntaxSet,
    language: &str,
) -> Result<&'a SyntaxReference, InteropError> {
    let trimmed = language.trim();
    if trimmed.is_empty() {
        return Ok(syntax_set.find_syntax_plain_text());
    }
    syntax_set
        .find_syntax_by_token(trimmed)
        .or_else(|| syntax_set.find_syntax_by_name(trimmed))
        .or_else(|| syntax_set.find_syntax_by_extension(trimmed))
        .ok_or_else(|| InteropError::new("HighlightError", format!("Unknown language '{trimmed}'")))
}

fn resolve_theme<'a>(
    custom_themes: &'a BTreeMap<String, Theme>,
    theme_name: &str,
) -> Result<&'a Theme, InteropError> {
    if let Some(theme) = custom_themes.get(theme_name) {
        return Ok(theme);
    }
    DEFAULT_THEMES
        .get(theme_name)
        .ok_or_else(|| InteropError::new("HighlightError", format!("Unknown theme '{theme_name}'")))
}

const DEFAULT_CLASS_STYLE: ClassStyle = ClassStyle::SpacedPrefixed {
    prefix: DEFAULT_CLASS_PREFIX,
};

fn rewrite_html_class_prefix(html: String, prefix: &str) -> String {
    if prefix == DEFAULT_CLASS_PREFIX {
        return html;
    }
    let mut output = String::with_capacity(html.len());
    let mut remaining = html.as_str();
    while let Some(attribute_start) = remaining.find("class=\"") {
        let content_start = attribute_start + "class=\"".len();
        output.push_str(&remaining[..content_start]);
        let after_quote = &remaining[content_start..];
        let Some(attribute_end) = after_quote.find('"') else {
            output.push_str(after_quote);
            return output;
        };
        let classes = &after_quote[..attribute_end];
        for (index, class_name) in classes.split(' ').enumerate() {
            if index > 0 {
                output.push(' ');
            }
            if let Some(suffix) = class_name.strip_prefix(DEFAULT_CLASS_PREFIX) {
                output.push_str(prefix);
                output.push_str(suffix);
            } else {
                output.push_str(class_name);
            }
        }
        output.push('"');
        remaining = &after_quote[attribute_end + 1..];
    }
    output.push_str(remaining);
    output
}

fn rewrite_css_class_prefix(css: String, prefix: &str) -> String {
    if prefix == DEFAULT_CLASS_PREFIX {
        return css;
    }
    let default_selector = format!(".{DEFAULT_CLASS_PREFIX}");
    let custom_selector = format!(".{prefix}");
    css.replace(&default_selector, &custom_selector)
}

fn render_html_with_context(
    syntax_set: &SyntaxSet,
    custom_themes: &BTreeMap<String, Theme>,
    code: &str,
    language: &str,
    theme_name: &str,
    class_prefix: Option<&str>,
) -> Result<String, InteropError> {
    let syntax = resolve_syntax(syntax_set, language)?;
    if let Some(prefix) = class_prefix {
        let mut generator =
            ClassedHTMLGenerator::new_with_class_style(syntax, syntax_set, DEFAULT_CLASS_STYLE);
        for line in LinesWithEndings::from(code) {
            generator
                .parse_html_for_line_which_includes_newline(line)
                .map_err(|error| InteropError::new("HighlightError", error.to_string()))?;
        }
        return Ok(rewrite_html_class_prefix(generator.finalize(), prefix));
    }

    let theme = resolve_theme(custom_themes, theme_name)?;
    highlighted_html_for_string(code, syntax_set, syntax, theme)
        .map_err(|error| InteropError::new("HighlightError", error.to_string()))
}

fn render_ansi_with_context(
    syntax_set: &SyntaxSet,
    custom_themes: &BTreeMap<String, Theme>,
    code: &str,
    language: &str,
    theme_name: &str,
    include_background: bool,
) -> Result<String, InteropError> {
    let syntax = resolve_syntax(syntax_set, language)?;
    let theme = resolve_theme(custom_themes, theme_name)?;
    let mut highlighter = HighlightLines::new(syntax, theme);
    let mut output = String::with_capacity(code.len().saturating_mul(2));
    for line in LinesWithEndings::from(code) {
        let ranges = highlighter
            .highlight_line(line, syntax_set)
            .map_err(|error| InteropError::new("HighlightError", error.to_string()))?;
        output.push_str(&as_24_bit_terminal_escaped(&ranges, include_background));
    }
    output.push_str("\x1b[0m");
    Ok(output)
}

fn tokenize_with_context(
    syntax_set: &SyntaxSet,
    custom_themes: &BTreeMap<String, Theme>,
    code: &str,
    language: &str,
    theme_name: &str,
) -> Result<Vec<Vec<HighlightToken>>, InteropError> {
    let syntax = resolve_syntax(syntax_set, language)?;
    let theme = resolve_theme(custom_themes, theme_name)?;
    let mut highlighter = HighlightLines::new(syntax, theme);
    let mut lines = Vec::new();
    for line in LinesWithEndings::from(code) {
        let ranges = highlighter
            .highlight_line(line, syntax_set)
            .map_err(|error| InteropError::new("HighlightError", error.to_string()))?;
        let tokens = ranges
            .into_iter()
            .map(|(style, text)| HighlightToken {
                text: text.to_owned(),
                foreground: RgbaColor {
                    red: style.foreground.r,
                    green: style.foreground.g,
                    blue: style.foreground.b,
                    alpha: style.foreground.a,
                },
                is_bold: style.font_style.contains(FontStyle::BOLD),
                is_italic: style.font_style.contains(FontStyle::ITALIC),
                is_underline: style.font_style.contains(FontStyle::UNDERLINE),
            })
            .collect();
        lines.push(tokens);
    }
    Ok(lines)
}

fn theme_css_with_context(
    custom_themes: &BTreeMap<String, Theme>,
    theme_name: &str,
    class_prefix: &str,
) -> Result<String, InteropError> {
    let theme = resolve_theme(custom_themes, theme_name)?;
    let css = css_for_theme_with_class_style(theme, DEFAULT_CLASS_STYLE)
        .map_err(|error| InteropError::new("HighlightError", error.to_string()))?;
    Ok(rewrite_css_class_prefix(css, class_prefix))
}

fn list_languages_for_set(syntax_set: &SyntaxSet) -> Vec<LanguageInfo> {
    let mut languages: Vec<LanguageInfo> = syntax_set
        .syntaxes()
        .iter()
        .map(|syntax| LanguageInfo {
            name: syntax.name.clone(),
            extensions: syntax.file_extensions.clone(),
        })
        .collect();
    languages.sort_by(|left, right| left.name.cmp(&right.name));
    languages
}

fn list_themes_for_map(custom_themes: &BTreeMap<String, Theme>) -> Vec<String> {
    let mut names: Vec<String> = DEFAULT_THEMES
        .keys()
        .chain(custom_themes.keys())
        .cloned()
        .collect();
    names.sort();
    names.dedup();
    names
}

fn handle_create(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: CreatePayload = request.into_deserialize()?;

    let syntax_set = if parsed.syntaxes.is_empty() {
        Arc::clone(&DEFAULT_SYNTAX_SET)
    } else {
        let mut builder = DEFAULT_SYNTAX_SET.as_ref().clone().into_builder();
        for (index, syntax_source) in parsed.syntaxes.iter().enumerate() {
            let definition =
                SyntaxDefinition::load_from_str(syntax_source, true, None).map_err(|error| {
                    InteropError::new(
                        "HighlightError",
                        format!("Failed to parse custom syntax #{index}: {error}"),
                    )
                })?;
            builder.add(definition);
        }
        Arc::new(builder.build())
    };

    let mut custom_themes = BTreeMap::new();
    for (theme_name, theme_xml) in &parsed.themes {
        let mut cursor = Cursor::new(theme_xml.as_bytes());
        let theme = ThemeSet::load_from_reader(&mut cursor).map_err(|error| {
            InteropError::new(
                "HighlightError",
                format!("Failed to parse custom theme '{theme_name}': {error}"),
            )
        })?;
        custom_themes.insert(theme_name.clone(), theme);
    }

    let default_theme = parsed
        .default_theme
        .unwrap_or_else(|| DEFAULT_THEME_NAME.to_owned());
    let _ = resolve_theme(&custom_themes, &default_theme)?;

    let handle_id = highlighters_table().insert(HighlighterEntry {
        syntax_set,
        custom_themes,
        default_theme,
        class_prefix: parsed.class_prefix,
    });
    Ok(json!({ "handleId": handle_id }))
}

fn lookup_entry_error() -> InteropError {
    InteropError::new("HighlightError", "Highlighter has been disposed")
}

fn with_highlighter_context<T>(
    handle_id: Option<u64>,
    callback: impl FnOnce(
        &SyntaxSet,
        &BTreeMap<String, Theme>,
        &str,
        Option<&str>,
    ) -> Result<T, InteropError>,
) -> Result<T, InteropError> {
    if let Some(id) = handle_id {
        highlighters_table()
            .with_entry(id, |entry| {
                callback(
                    &entry.syntax_set,
                    &entry.custom_themes,
                    &entry.default_theme,
                    entry.class_prefix.as_deref(),
                )
            })
            .ok_or_else(lookup_entry_error)?
    } else {
        callback(&DEFAULT_SYNTAX_SET, &EMPTY_THEMES, DEFAULT_THEME_NAME, None)
    }
}

/// Dispatches a `ttunlov:text/highlight` RPC request.
///
/// # Errors
///
/// Returns an [`InteropError`] if the operation is unknown, a language/theme is not found, or
/// a highlighter handle has been disposed.
pub fn dispatch_text_highlight_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "create" => handle_create(request),
        "dispose" => {
            let handle_id = request.u64("handleId")?;
            let _ = highlighters_table().remove(handle_id);
            Ok(json!({}))
        }
        "render_html" => {
            let parsed: RenderHtmlPayload = request.into_deserialize()?;
            let html = with_highlighter_context(
                parsed.handle_id,
                |syntaxes, themes, default_theme, default_prefix| {
                    render_html_with_context(
                        syntaxes,
                        themes,
                        &parsed.code,
                        &parsed.language,
                        parsed.theme.as_deref().unwrap_or(default_theme),
                        parsed.class_prefix.as_deref().or(default_prefix),
                    )
                },
            )?;
            Ok(json!({ "html": html }))
        }
        "render_ansi" => {
            let parsed: RenderAnsiPayload = request.into_deserialize()?;
            let ansi = with_highlighter_context(
                parsed.handle_id,
                |syntaxes, themes, default_theme, _| {
                    render_ansi_with_context(
                        syntaxes,
                        themes,
                        &parsed.code,
                        &parsed.language,
                        parsed.theme.as_deref().unwrap_or(default_theme),
                        parsed.include_background,
                    )
                },
            )?;
            Ok(json!({ "ansi": ansi }))
        }
        "tokenize" => {
            let parsed: TokenizePayload = request.into_deserialize()?;
            let lines = with_highlighter_context(
                parsed.handle_id,
                |syntaxes, themes, default_theme, _| {
                    tokenize_with_context(
                        syntaxes,
                        themes,
                        &parsed.code,
                        &parsed.language,
                        parsed.theme.as_deref().unwrap_or(default_theme),
                    )
                },
            )?;
            Ok(json!({ "lines": lines }))
        }
        "theme_css" => {
            let parsed: ThemeCssPayload = request.into_deserialize()?;
            let css = with_highlighter_context(
                parsed.handle_id,
                |_, themes, default_theme, default_prefix| {
                    theme_css_with_context(
                        themes,
                        parsed.theme.as_deref().unwrap_or(default_theme),
                        parsed
                            .class_prefix
                            .as_deref()
                            .or(default_prefix)
                            .unwrap_or(DEFAULT_CLASS_PREFIX),
                    )
                },
            )?;
            Ok(json!({ "css": css }))
        }
        "list_languages" => {
            let parsed: OptionalHandlePayload = request.into_deserialize()?;
            let languages = with_highlighter_context(parsed.handle_id, |syntaxes, _, _, _| {
                Ok(list_languages_for_set(syntaxes))
            })?;
            Ok(json!({ "languages": languages }))
        }
        "list_themes" => {
            let parsed: OptionalHandlePayload = request.into_deserialize()?;
            let themes = with_highlighter_context(parsed.handle_id, |_, themes, _, _| {
                Ok(list_themes_for_map(themes))
            })?;
            Ok(json!({ "themes": themes }))
        }
        unknown => Err(InteropError::type_error(format!(
            "Unknown text_highlight operation '{unknown}'"
        ))),
    }
}

define_host_channel! {
    register_fn = ttunlov_register_text_highlight,
    binding_name = c"text_highlight_call",
    handler = dispatch_text_highlight_rpc,
}

#[cfg(test)]
mod tests;
