//! `Intl.Locale`, `Intl.getCanonicalLocales`, and shared locale parsing.

use std::collections::BTreeSet;

use icu_locale::LocaleExpander;
use icu_locale_core::Locale;
use icu_locale_core::extensions::unicode::key;
use icu_locale_core::subtags::{Language, Region, Script};
use serde_json::{Value, json};

use ttunlov_interop::InteropError;

use crate::rpc::RpcResult;

const DEFAULT_LOCALE_TAG: &str = "en-US";

/// Parses and canonicalizes a single BCP 47 locale tag string.
///
/// # Errors
///
/// Returns a `RangeError` if `tag` is syntactically invalid per BCP 47 / UTS 35.
pub fn parse_locale_tag(tag: &str) -> RpcResult<Locale> {
    let normalized_tag = tag.trim().replace('_', "-");
    normalized_tag.parse::<Locale>().map_err(|error| {
        InteropError::range_error(format!("Invalid language tag `{tag}`: {error}"))
    })
}

/// Resolves a JSON `locales` argument (`null`, string, or array of strings) into a
/// canonical [`Locale`], defaulting to `en-US` when omitted.
///
/// # Errors
///
/// Returns a `RangeError` if any supplied tag is structurally invalid.
pub fn resolve_primary_locale(locales_json: Option<&Value>) -> RpcResult<Locale> {
    let canonical_tags = canonicalize_locales_value(locales_json)?;
    if let Some(first_tag) = canonical_tags.first() {
        parse_locale_tag(first_tag)
    } else {
        parse_locale_tag(DEFAULT_LOCALE_TAG)
    }
}

/// Canonicalizes and deduplicates a JSON `locales` value (`null`, string, or array of strings).
///
/// # Errors
///
/// Returns a `RangeError` if any supplied tag is structurally invalid.
pub fn canonicalize_locales_value(locales_json: Option<&Value>) -> RpcResult<Vec<String>> {
    let Some(raw_locales) = locales_json else {
        return Ok(Vec::new());
    };
    let raw_tags: Vec<&str> = match raw_locales {
        Value::Null => return Ok(Vec::new()),
        Value::String(single_tag) => vec![single_tag.as_str()],
        Value::Array(locale_entries) => {
            let mut extracted_tags = Vec::with_capacity(locale_entries.len());
            for locale_entry in locale_entries {
                let tag_text = locale_entry.as_str().ok_or_else(|| {
                    InteropError::type_error("Language tag must be a string or Intl.Locale")
                })?;
                extracted_tags.push(tag_text);
            }
            extracted_tags
        }
        _ => {
            return Err(InteropError::type_error(
                "Incorrect locale information provided",
            ));
        }
    };

    let mut seen_tags = BTreeSet::new();
    let mut deduplicated_tags = Vec::with_capacity(raw_tags.len());
    for raw_tag in raw_tags {
        let canonical_tag = parse_locale_tag(raw_tag)?.to_string();
        if seen_tags.insert(canonical_tag.clone()) {
            deduplicated_tags.push(canonical_tag);
        }
    }
    Ok(deduplicated_tags)
}

/// Implements `Intl.getCanonicalLocales(locales)`.
///
/// # Errors
///
/// Returns a `RangeError` if any tag is invalid.
pub fn handle_get_canonical_locales(payload: &Value) -> RpcResult<Value> {
    let canonical_tags = canonicalize_locales_value(payload.get("locales"))?;
    Ok(json!(canonical_tags))
}

/// Implements `Intl.Locale` operations (`parse`, `maximize`, `minimize`).
///
/// # Errors
///
/// Returns a `RangeError` if the tag or any option subtag is invalid.
pub fn handle_locale(operation: &str, payload: &Value) -> RpcResult<Value> {
    let tag_text = payload.get("tag").and_then(Value::as_str).ok_or_else(|| {
        InteropError::type_error("First argument to Intl.Locale must be a string")
    })?;
    let mut locale = parse_locale_tag(tag_text)?;

    if let Some(options) = payload.get("options").and_then(Value::as_object) {
        apply_locale_options(&mut locale, options)?;
    }

    match operation {
        "parse" => Ok(locale_to_json(&locale)),
        "maximize" => {
            let expander = LocaleExpander::new_extended();
            expander.maximize(&mut locale.id);
            Ok(locale_to_json(&locale))
        }
        "minimize" => {
            let expander = LocaleExpander::new_extended();
            expander.minimize(&mut locale.id);
            Ok(locale_to_json(&locale))
        }
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.Locale op: {unknown_operation}"
        ))),
    }
}

fn apply_locale_options(
    locale: &mut Locale,
    options: &serde_json::Map<String, Value>,
) -> RpcResult<()> {
    if let Some(language_text) = options.get("language").and_then(Value::as_str) {
        locale.id.language = language_text.parse::<Language>().map_err(|error| {
            InteropError::range_error(format!("Invalid language `{language_text}`: {error}"))
        })?;
    }
    if let Some(script_text) = options.get("script").and_then(Value::as_str) {
        locale.id.script = Some(script_text.parse::<Script>().map_err(|error| {
            InteropError::range_error(format!("Invalid script `{script_text}`: {error}"))
        })?);
    }
    if let Some(region_text) = options.get("region").and_then(Value::as_str) {
        locale.id.region = Some(region_text.parse::<Region>().map_err(|error| {
            InteropError::range_error(format!("Invalid region `{region_text}`: {error}"))
        })?);
    }
    apply_unicode_option(locale, options, "calendar", key!("ca"))?;
    apply_unicode_option(locale, options, "collation", key!("co"))?;
    apply_unicode_option(locale, options, "hourCycle", key!("hc"))?;
    apply_unicode_option(locale, options, "numberingSystem", key!("nu"))?;
    apply_unicode_option(locale, options, "caseFirst", key!("kf"))?;
    if let Some(is_numeric) = options.get("numeric").and_then(Value::as_bool) {
        let boolean_text = if is_numeric { "true" } else { "false" };
        let parsed_keyword_value = boolean_text
            .parse()
            .map_err(|_| InteropError::range_error("Invalid numeric option"))?;
        locale
            .extensions
            .unicode
            .keywords
            .set(key!("kn"), parsed_keyword_value);
    }
    Ok(())
}

fn apply_unicode_option(
    locale: &mut Locale,
    options: &serde_json::Map<String, Value>,
    option_name: &str,
    unicode_key: icu_locale_core::extensions::unicode::Key,
) -> RpcResult<()> {
    let Some(raw_option_text) = options.get(option_name).and_then(Value::as_str) else {
        return Ok(());
    };
    let parsed_keyword_value = raw_option_text.parse().map_err(|error| {
        InteropError::range_error(format!(
            "Invalid {option_name} `{raw_option_text}`: {error}"
        ))
    })?;
    locale
        .extensions
        .unicode
        .keywords
        .set(unicode_key, parsed_keyword_value);
    Ok(())
}

fn unicode_keyword_string(
    locale: &Locale,
    unicode_key: icu_locale_core::extensions::unicode::Key,
) -> Option<String> {
    locale
        .extensions
        .unicode
        .keywords
        .get(&unicode_key)
        .map(ToString::to_string)
}

fn locale_to_json(locale: &Locale) -> Value {
    let base_name = locale.id.to_string();
    let is_numeric = unicode_keyword_string(locale, key!("kn"))
        .map(|keyword_value| keyword_value.is_empty() || keyword_value == "true");
    let calendar = unicode_keyword_string(locale, key!("ca"));
    let collation = unicode_keyword_string(locale, key!("co"));
    let hour_cycle = unicode_keyword_string(locale, key!("hc"));
    let numbering_system = unicode_keyword_string(locale, key!("nu"));
    let case_first = unicode_keyword_string(locale, key!("kf"));

    json!({
        "tag": locale.to_string(),
        "baseName": base_name,
        "language": locale.id.language.to_string(),
        "script": locale.id.script.map(|script_subtag| script_subtag.to_string()),
        "region": locale.id.region.map(|region_subtag| region_subtag.to_string()),
        "calendar": calendar,
        "collation": collation,
        "hourCycle": hour_cycle,
        "numberingSystem": numbering_system,
        "caseFirst": case_first,
        "numeric": is_numeric,
    })
}
