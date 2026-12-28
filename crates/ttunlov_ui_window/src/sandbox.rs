//! Zero-script HTML/CSS sandbox and `blob:`-only resource loader.
//!
//! Enforces two strict invariants inside every window's DOM:
//! 1. No inline script execution: `<script>` tags, `javascript:` URLs, and inline `on*` event
//!    handler attributes are rejected/recorded without executing.
//! 2. `blob:ttunlov/<uuid>`-only external resources: `<img src>`, `<link href>`, `@font-face`,
//!    and CSS `url(...)` (including custom properties such as `var(--bg)`) resolve exclusively
//!    through [`ttunlov_web_blob::object_url_registry`]. Schemes such as `http://`, `https://`,
//!    `file://`, `data:`, and `embedded://` are hard-blocked.

use std::cell::{Cell, RefCell};
use std::sync::{Arc, Mutex};

use blitz_traits::net::{Bytes, NetHandler, NetProvider, Request};
use html5ever::tendril::StrTendril;
use html5ever::tokenizer::states::RawKind;
use html5ever::tokenizer::{
    BufferQueue, Tag, TagKind, Token, TokenSink, TokenSinkResult, Tokenizer, TokenizerOpts,
};
use serde_json::{Value, json};
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_web_blob::{BlobEntry, object_url_registry};
use url::Url;

/// Prefix required for all external resource URLs loaded by the UI sandbox.
pub const ALLOWED_BLOB_URL_PREFIX: &str = "blob:ttunlov/";

/// Schemes explicitly hard-blocked by the UI resource sandbox.
const BLOCKED_SCHEMES: &[&str] = &[
    "http",
    "https",
    "file",
    "data",
    "embedded",
    "javascript",
    "vbscript",
];

/// Diagnostic entry recorded whenever the sandbox blocks a script, inline handler, or resource URL.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SandboxViolation {
    /// Category of violation (`"script"`, `"inline-handler"`, `"url-scheme"`, `"css-url"`, `"blob-missing"`).
    pub kind: String,
    /// Element tag, attribute name, or CSS property associated with the blocked attempt.
    pub target: String,
    /// Human-readable explanation of why the attempt was blocked.
    pub reason: String,
}

impl SandboxViolation {
    /// Creates a new [`SandboxViolation`].
    #[must_use]
    pub fn new(
        kind: impl Into<String>,
        target: impl Into<String>,
        reason: impl Into<String>,
    ) -> Self {
        Self {
            kind: kind.into(),
            target: target.into(),
            reason: reason.into(),
        }
    }

    /// Serializes this violation as a JSON object for RPC diagnostics.
    #[must_use]
    pub fn to_json(&self) -> Value {
        json!({ "kind": self.kind, "target": self.target, "reason": self.reason })
    }
}

/// Resolution result returned by [`resolve_blob_resource`].
#[derive(Clone, Debug)]
pub struct ResolvedBlobResource {
    /// Normalized `blob:ttunlov/<uuid>` URL.
    pub url: String,
    /// Zero-copy [`BlobEntry`] handle from `ttunlov_web_blob`.
    pub entry: BlobEntry,
}

/// Returns `true` if `attribute_name` is an inline HTML event handler (`onclick`, `onload`, etc.).
#[must_use]
pub fn is_inline_event_handler(attribute_name: &str) -> bool {
    attribute_name.len() > 2 && attribute_name.as_bytes()[..2].eq_ignore_ascii_case(b"on")
}

/// Returns `true` if `attribute_name` carries a URL on the given element tag.
#[must_use]
pub fn is_resource_url_attribute(tag_name: &str, attribute_name: &str) -> bool {
    let tag_matches = |candidates: &[&str]| {
        candidates
            .iter()
            .any(|candidate| tag_name.eq_ignore_ascii_case(candidate))
    };
    let attr_matches = |candidates: &[&str]| {
        candidates
            .iter()
            .any(|candidate| attribute_name.eq_ignore_ascii_case(candidate))
    };
    (tag_matches(&["img", "source", "image"]) && attr_matches(&["src", "srcset"]))
        || (tag_matches(&["link", "a", "area"]) && attr_matches(&["href"]))
        || (tag_matches(&["iframe", "embed", "object"]) && attr_matches(&["src", "data"]))
}

/// Returns `true` if `raw_url` uses a `javascript:` or `vbscript:` pseudo-scheme.
#[must_use]
pub fn is_script_url(raw_url: &str) -> bool {
    let trimmed = raw_url.trim();
    Url::parse(trimmed).is_ok_and(|parsed| matches!(parsed.scheme(), "javascript" | "vbscript"))
}

/// Validates that `raw_url` is strictly a `blob:ttunlov/<uuid>` URL.
///
/// # Errors
///
/// Returns a descriptive violation message for any non-`blob:ttunlov/` URL.
pub fn validate_blob_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("Empty resource URL is not allowed".to_owned());
    }
    if let Ok(parsed) = Url::parse(trimmed)
        && BLOCKED_SCHEMES.contains(&parsed.scheme())
    {
        return Err(format!(
            "Blocked forbidden resource scheme '{}:' in '{trimmed}'; only blob:ttunlov/<uuid> URLs are allowed",
            parsed.scheme()
        ));
    }
    if !trimmed.starts_with(ALLOWED_BLOB_URL_PREFIX) {
        return Err(format!(
            "Blocked resource URL '{trimmed}'; only blob:ttunlov/<uuid> URLs are allowed"
        ));
    }
    Ok(trimmed.to_owned())
}

/// Resolves a resource URL directly from [`ttunlov_web_blob::object_url_registry`].
///
/// # Errors
///
/// Returns a [`SandboxViolation`] when the URL scheme is forbidden or the object URL is not registered.
pub fn resolve_blob_resource(
    target: &str,
    raw_url: &str,
) -> Result<ResolvedBlobResource, SandboxViolation> {
    let validated_url = validate_blob_url(raw_url)
        .map_err(|reason| SandboxViolation::new("url-scheme", target, reason))?;
    let entry = object_url_registry().get(&validated_url).ok_or_else(|| {
        SandboxViolation::new(
            "blob-missing",
            target,
            format!("Object URL '{validated_url}' is not registered or has been revoked"),
        )
    })?;
    Ok(ResolvedBlobResource {
        url: validated_url,
        entry,
    })
}

/// Extracts all inner URL arguments from CSS `url(...)` functions inside `css_value`.
#[must_use]
pub fn extract_css_urls(css_value: &str) -> Vec<String> {
    let mut urls = Vec::new();
    let lower = css_value.to_ascii_lowercase();
    let mut search_offset = 0;

    while let Some(relative_index) = lower[search_offset..].find("url(") {
        let content_start = search_offset + relative_index + 4;
        let Some(relative_end) = lower[content_start..].find(')') else {
            break;
        };
        let content_end = content_start + relative_end;
        urls.push(strip_matching_quotes(css_value[content_start..content_end].trim()).to_owned());
        search_offset = content_end + 1;
    }

    urls
}

/// Validates every CSS `url(...)` occurrence inside `css_value`.
///
/// Returns a list of [`SandboxViolation`] entries for any forbidden URL schemes or missing blobs.
#[must_use]
pub fn validate_css_urls(target: &str, css_value: &str) -> Vec<SandboxViolation> {
    extract_css_urls(css_value)
        .into_iter()
        .filter_map(|extracted_url| {
            validate_blob_url(&extracted_url)
                .err()
                .map(|reason| SandboxViolation::new("css-url", target, reason))
        })
        .collect()
}

/// Checks whether an HTML element attribute is permitted by the zero-script `blob:`-only sandbox.
///
/// Returns `Ok(())` when allowed or `Err(SandboxViolation)` when blocked.
///
/// # Errors
///
/// Returns a [`SandboxViolation`] for inline `on*` handlers, `javascript:` URLs, or non-`blob:`
/// resource URLs on media/link attributes.
pub fn validate_attribute(
    tag_name: &str,
    attribute_name: &str,
    attribute_value: &str,
) -> Result<(), SandboxViolation> {
    let target = || format!("<{tag_name} {attribute_name}>");
    if is_inline_event_handler(attribute_name) {
        return Err(SandboxViolation::new(
            "inline-handler",
            target(),
            format!("Blocked inline event handler attribute '{attribute_name}'"),
        ));
    }
    if is_script_url(attribute_value) {
        return Err(SandboxViolation::new(
            "url-scheme",
            target(),
            format!("Blocked script URL '{attribute_value}'"),
        ));
    }
    let is_navigation_href = attribute_name.eq_ignore_ascii_case("href")
        && (tag_name.eq_ignore_ascii_case("a") || tag_name.eq_ignore_ascii_case("area"));
    if is_resource_url_attribute(tag_name, attribute_name) && !is_navigation_href {
        validate_blob_url(attribute_value)
            .map_err(|reason| SandboxViolation::new("url-scheme", target(), reason))?;
    }
    Ok(())
}

/// Shared diagnostic sink receiving violations recorded by [`BlobOnlyNetProvider`].
pub type SharedViolationLog = Arc<Mutex<Vec<SandboxViolation>>>;

/// Capability-based [`blitz_traits::net::NetProvider`] enforcing the `blob:`-only sandbox.
///
/// Resolves ONLY registered `blob:ttunlov/<uuid>` object URLs from
/// [`ttunlov_web_blob::object_url_registry`]. Every other scheme (`http:`, `https:`, `file:`,
/// `data:`, `embedded:`, `javascript:`, etc.) is hard-blocked deterministically without opening
/// network sockets or reading the filesystem directly.
#[derive(Clone, Default)]
pub struct BlobOnlyNetProvider {
    violation_log: Option<SharedViolationLog>,
}

impl BlobOnlyNetProvider {
    /// Creates a new [`BlobOnlyNetProvider`] with no external violation sink.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            violation_log: None,
        }
    }

    /// Creates a new [`BlobOnlyNetProvider`] recording blocked attempts into `violation_log`.
    #[must_use]
    pub fn with_violation_log(violation_log: SharedViolationLog) -> Self {
        Self {
            violation_log: Some(violation_log),
        }
    }

    fn record_violation(&self, violation: &SandboxViolation) {
        if let Some(log) = &self.violation_log {
            lock_unpoisoned(log).push(violation.clone());
        }
    }
}

impl NetProvider for BlobOnlyNetProvider {
    fn fetch(&self, _doc_id: usize, request: Request, handler: Box<dyn NetHandler>) {
        let raw_url = request.url.as_str();
        match resolve_blob_resource("blitz-net", raw_url) {
            Ok(resolved) => match resolved.entry.read_all() {
                Ok(bytes) => handler.bytes(resolved.url, Bytes::from(bytes)),
                Err(error) => {
                    let violation = SandboxViolation::new(
                        "blob-read-error",
                        "blitz-net",
                        format!("Failed to read blob URL '{}': {error}", resolved.url),
                    );
                    self.record_violation(&violation);
                    handler.error(resolved.url, violation.reason);
                }
            },
            Err(violation) => {
                self.record_violation(&violation);
                handler.error(raw_url.to_owned(), violation.reason);
            }
        }
    }
}

/// Strips `<script>...</script>` elements and inline `on*` event handler attributes from an HTML
/// snippet using the spec-compliant `html5ever` tokenizer before handing it to Blitz's HTML parser.
///
/// Returns `(sanitized_html, violations)`.
#[must_use]
pub fn sanitize_html_snippet(raw_html: &str) -> (String, Vec<SandboxViolation>) {
    let sink = HtmlSanitizingSink {
        output: RefCell::new(String::with_capacity(raw_html.len())),
        violations: RefCell::new(Vec::new()),
        inside_script: Cell::new(false),
        inside_raw_text: Cell::new(false),
    };
    let tokenizer = Tokenizer::new(sink, TokenizerOpts::default());
    let input = BufferQueue::default();
    input.push_back(StrTendril::from(raw_html));
    let _ = tokenizer.feed(&input);
    tokenizer.end();

    (
        tokenizer.sink.output.into_inner(),
        tokenizer.sink.violations.into_inner(),
    )
}

struct HtmlSanitizingSink {
    output: RefCell<String>,
    violations: RefCell<Vec<SandboxViolation>>,
    inside_script: Cell<bool>,
    inside_raw_text: Cell<bool>,
}

impl HtmlSanitizingSink {
    fn handle_tag(&self, tag: &Tag) -> TokenSinkResult<()> {
        let tag_name: &str = tag.name.as_ref();
        if tag_name.eq_ignore_ascii_case("script") {
            match tag.kind {
                TagKind::StartTag => {
                    self.violations.borrow_mut().push(SandboxViolation::new(
                        "script",
                        "<script>",
                        "Blocked <script> element in zero-script UI sandbox",
                    ));
                    if !tag.self_closing {
                        self.inside_script.set(true);
                        return TokenSinkResult::RawData(RawKind::ScriptData);
                    }
                }
                TagKind::EndTag => {
                    self.inside_script.set(false);
                }
            }
            return TokenSinkResult::Continue;
        }

        if self.inside_script.get() {
            return TokenSinkResult::Continue;
        }

        let mut output = self.output.borrow_mut();
        match tag.kind {
            TagKind::StartTag => {
                output.push('<');
                output.push_str(tag_name);
                let mut violations = self.violations.borrow_mut();
                for attribute in &tag.attrs {
                    let attr_name = attribute.name.local.as_ref();
                    let attr_value = attribute.value.as_ref();
                    if let Err(violation) = validate_attribute(tag_name, attr_name, attr_value) {
                        violations.push(violation);
                        continue;
                    }
                    output.push(' ');
                    output.push_str(attr_name);
                    output.push_str("=\"");
                    push_escaped_html(&mut output, attr_value, true);
                    output.push('"');
                }
                if tag.self_closing {
                    output.push_str(" />");
                } else {
                    output.push('>');
                }

                if !tag.self_closing
                    && let Some(raw_kind) = raw_text_kind_for_tag(tag_name)
                {
                    self.inside_raw_text.set(true);
                    return TokenSinkResult::RawData(raw_kind);
                }
            }
            TagKind::EndTag => {
                if raw_text_kind_for_tag(tag_name).is_some() {
                    self.inside_raw_text.set(false);
                }
                output.push_str("</");
                output.push_str(tag_name);
                output.push('>');
            }
        }
        TokenSinkResult::Continue
    }
}

impl TokenSink for HtmlSanitizingSink {
    type Handle = ();

    fn process_token(&self, token: Token, _line_number: u64) -> TokenSinkResult<Self::Handle> {
        match token {
            Token::TagToken(tag) => self.handle_tag(&tag),
            Token::CharacterTokens(text) => {
                if !self.inside_script.get() {
                    let mut output = self.output.borrow_mut();
                    if self.inside_raw_text.get() {
                        output.push_str(&text);
                    } else {
                        push_escaped_html(&mut output, &text, false);
                    }
                }
                TokenSinkResult::Continue
            }
            Token::CommentToken(comment) => {
                if !self.inside_script.get() {
                    let mut output = self.output.borrow_mut();
                    output.push_str("<!--");
                    output.push_str(&comment);
                    output.push_str("-->");
                }
                TokenSinkResult::Continue
            }
            Token::DoctypeToken(doctype) => {
                if !self.inside_script.get() {
                    let mut output = self.output.borrow_mut();
                    output.push_str("<!DOCTYPE ");
                    if let Some(name) = doctype.name {
                        output.push_str(&name);
                    } else {
                        output.push_str("html");
                    }
                    output.push('>');
                }
                TokenSinkResult::Continue
            }
            Token::NullCharacterToken | Token::EOFToken | Token::ParseError(_) => {
                TokenSinkResult::Continue
            }
        }
    }
}

fn raw_text_kind_for_tag(tag_name: &str) -> Option<RawKind> {
    if matches!(
        tag_name,
        "style" | "xmp" | "iframe" | "noembed" | "noframes"
    ) {
        Some(RawKind::Rawtext)
    } else if matches!(tag_name, "title" | "textarea") {
        Some(RawKind::Rcdata)
    } else {
        None
    }
}

fn push_escaped_html(output: &mut String, text: &str, escape_quotes: bool) {
    for character in text.chars() {
        match character {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '"' if escape_quotes => output.push_str("&quot;"),
            other => output.push(other),
        }
    }
}

fn strip_matching_quotes(raw: &str) -> &str {
    raw.strip_prefix('"')
        .and_then(|inner| inner.strip_suffix('"'))
        .or_else(|| {
            raw.strip_prefix('\'')
                .and_then(|inner| inner.strip_suffix('\''))
        })
        .unwrap_or(raw)
        .trim()
}

#[cfg(test)]
#[path = "sandbox_tests.rs"]
mod tests;
