//! `Intl.supportedValuesOf`, `Intl.DisplayNames`, `Intl.RelativeTimeFormat`, and
//! `Intl.DurationFormat` backed by `ICU4X` where available in the crate graph.

use icu_list::options::{ListFormatterOptions, ListLength};
use icu_list::{ListFormatter, ListFormatterPreferences};
use icu_locale_core::extensions::unicode::key;
use serde_json::{Value, json};

use ttunlov_interop::InteropError;

use crate::locale::resolve_primary_locale;
use crate::rpc::{RpcResult, option_str};

const SUPPORTED_CALENDARS: &[&str] = &[
    "buddhist",
    "chinese",
    "coptic",
    "dangi",
    "ethioaa",
    "ethiopic",
    "gregory",
    "hebrew",
    "indian",
    "islamic-civil",
    "islamic-tbla",
    "islamic-umalqura",
    "iso8601",
    "japanese",
    "persian",
    "roc",
];

const SUPPORTED_COLLATIONS: &[&str] = &[
    "big5han", "compat", "dict", "direct", "ducet", "emoji", "eor", "gb2312", "phonebk",
    "phonetic", "pinyin", "reformed", "search", "searchjl", "stroke", "trad", "unihan", "zhuyin",
];

const SUPPORTED_CURRENCIES: &[&str] = &[
    "AUD", "BRL", "CAD", "CHF", "CNY", "EUR", "GBP", "HKD", "INR", "JPY", "KRW", "MXN", "NOK",
    "NZD", "PLN", "RUB", "SEK", "SGD", "TRY", "TWD", "USD", "ZAR",
];

const SUPPORTED_NUMBERING_SYSTEMS: &[&str] = &[
    "arab", "arabext", "beng", "deva", "fullwide", "gujr", "guru", "hanidec", "khmr", "knda",
    "laoo", "latn", "mlym", "mymr", "orya", "tamldec", "telu", "thai", "tibt",
];

const SUPPORTED_TIME_ZONES: &[&str] = &[
    "Africa/Cairo",
    "Africa/Johannesburg",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "America/New_York",
    "America/Sao_Paulo",
    "America/Toronto",
    "Asia/Bangkok",
    "Asia/Dubai",
    "Asia/Hong_Kong",
    "Asia/Kolkata",
    "Asia/Seoul",
    "Asia/Shanghai",
    "Asia/Singapore",
    "Asia/Tokyo",
    "Australia/Sydney",
    "Europe/Amsterdam",
    "Europe/Berlin",
    "Europe/London",
    "Europe/Madrid",
    "Europe/Paris",
    "Europe/Rome",
    "Europe/Stockholm",
    "Europe/Zurich",
    "Pacific/Auckland",
    "UTC",
];

const SUPPORTED_UNITS: &[&str] = &[
    "acre",
    "bit",
    "byte",
    "celsius",
    "centimeter",
    "day",
    "degree",
    "fahrenheit",
    "fluid-ounce",
    "foot",
    "gallon",
    "gigabit",
    "gigabyte",
    "gram",
    "hectare",
    "hour",
    "inch",
    "kilobit",
    "kilobyte",
    "kilogram",
    "kilometer",
    "liter",
    "megabit",
    "megabyte",
    "meter",
    "microsecond",
    "mile",
    "mile-scandinavian",
    "milliliter",
    "millimeter",
    "millisecond",
    "minute",
    "month",
    "nanosecond",
    "ounce",
    "percent",
    "petabyte",
    "pound",
    "second",
    "stone",
    "terabit",
    "terabyte",
    "week",
    "yard",
    "year",
];

struct DisplayNamesOptions<'a> {
    display_type: &'a str,
    style: &'a str,
    fallback: &'a str,
    language_display: &'a str,
}

struct RelativeTimeFormatOptions {
    numeric: String,
    style: String,
    numbering_system: String,
}

/// Implements `Intl.supportedValuesOf(key)`.
///
/// # Errors
///
/// Returns a `TypeError` if `key` is missing or not a string, or a `RangeError` for unknown keys.
pub fn handle_supported_values_of(payload: &Value) -> RpcResult<Value> {
    let category_key = payload
        .get("key")
        .and_then(Value::as_str)
        .ok_or_else(|| InteropError::type_error("Intl.supportedValuesOf key must be a string"))?;
    let supported_entries = match category_key {
        "calendar" => SUPPORTED_CALENDARS,
        "collation" => SUPPORTED_COLLATIONS,
        "currency" => SUPPORTED_CURRENCIES,
        "numberingSystem" => SUPPORTED_NUMBERING_SYSTEMS,
        "timeZone" => SUPPORTED_TIME_ZONES,
        "unit" => SUPPORTED_UNITS,
        _ => {
            return Err(InteropError::range_error(format!(
                "Invalid key `{category_key}` for Intl.supportedValuesOf"
            )));
        }
    };
    Ok(json!(supported_entries))
}

/// Dispatches `displayNames.*` RPC operations (`resolvedOptions`, `of`).
///
/// # Errors
///
/// Returns a `TypeError` or `RangeError` if locale tags, options, or code arguments are invalid.
pub fn handle_display_names(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation {
        "resolvedOptions" => {
            let locale = resolve_primary_locale(payload.get("locales"))?;
            let display_options = parse_display_names_options(payload)?;
            let mut resolved = json!({
                "locale": locale.to_string(),
                "type": display_options.display_type,
                "style": display_options.style,
                "fallback": display_options.fallback,
            });
            if display_options.display_type == "language"
                && let Some(fields) = resolved.as_object_mut()
            {
                fields.insert(
                    "languageDisplay".to_owned(),
                    json!(display_options.language_display),
                );
            }
            Ok(resolved)
        }
        "of" => {
            let locale = resolve_primary_locale(payload.get("locales"))?;
            let display_options = parse_display_names_options(payload)?;
            let code_text = payload
                .get("code")
                .and_then(Value::as_str)
                .ok_or_else(|| InteropError::type_error("DisplayNames.of code must be a string"))?;
            let primary_language = locale.id.language.as_str();
            let resolved_name =
                lookup_display_name(primary_language, display_options.display_type, code_text);
            match resolved_name {
                Some(display_name) => Ok(json!(display_name)),
                None if display_options.fallback == "none" => Ok(Value::Null),
                None => Ok(json!(code_text)),
            }
        }
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.DisplayNames op: {unknown_operation}"
        ))),
    }
}

fn parse_display_names_options(payload: &Value) -> RpcResult<DisplayNamesOptions<'_>> {
    let options = payload
        .get("options")
        .and_then(Value::as_object)
        .ok_or_else(|| InteropError::type_error("DisplayNames options object is required"))?;
    let display_type = options
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| InteropError::type_error("DisplayNames options.type is required"))?;
    if !matches!(
        display_type,
        "language" | "region" | "script" | "currency" | "calendar" | "dateTimeField"
    ) {
        return Err(InteropError::range_error(format!(
            "Invalid DisplayNames type `{display_type}`"
        )));
    }
    let style = options
        .get("style")
        .and_then(Value::as_str)
        .unwrap_or("long");
    if !matches!(style, "long" | "short" | "narrow") {
        return Err(InteropError::range_error(format!(
            "Invalid DisplayNames style `{style}`"
        )));
    }
    let fallback = options
        .get("fallback")
        .and_then(Value::as_str)
        .unwrap_or("code");
    if !matches!(fallback, "code" | "none") {
        return Err(InteropError::range_error(format!(
            "Invalid DisplayNames fallback `{fallback}`"
        )));
    }
    let language_display = options
        .get("languageDisplay")
        .and_then(Value::as_str)
        .unwrap_or("dialect");
    if !matches!(language_display, "dialect" | "standard") {
        return Err(InteropError::range_error(format!(
            "Invalid DisplayNames languageDisplay `{language_display}`"
        )));
    }
    Ok(DisplayNamesOptions {
        display_type,
        style,
        fallback,
        language_display,
    })
}

fn lookup_display_name(
    primary_language: &str,
    display_type: &str,
    code_text: &str,
) -> Option<&'static str> {
    match display_type {
        "region" => lookup_region_display_name(primary_language, code_text),
        "language" => lookup_language_display_name(primary_language, code_text),
        "currency" => match code_text {
            "USD" => Some("US Dollar"),
            "EUR" => Some("Euro"),
            "GBP" => Some("British Pound"),
            "JPY" => Some("Japanese Yen"),
            _ => None,
        },
        "script" => match code_text {
            "Latn" => Some("Latin"),
            "Cyrl" => Some("Cyrillic"),
            "Arab" => Some("Arabic"),
            "Hans" => Some("Simplified Han"),
            "Hant" => Some("Traditional Han"),
            "Jpan" => Some("Japanese"),
            _ => None,
        },
        "calendar" => match code_text {
            "gregory" => Some("Gregorian Calendar"),
            "iso8601" => Some("ISO-8601 Calendar"),
            "japanese" => Some("Japanese Calendar"),
            "hebrew" => Some("Hebrew Calendar"),
            "buddhist" => Some("Buddhist Calendar"),
            _ => None,
        },
        "dateTimeField" => match code_text {
            "year" => Some("year"),
            "month" => Some("month"),
            "day" => Some("day"),
            "hour" => Some("hour"),
            "minute" => Some("minute"),
            "second" => Some("second"),
            _ => None,
        },
        _ => None,
    }
}

fn lookup_region_display_name(primary_language: &str, region_code: &str) -> Option<&'static str> {
    let localized = match (primary_language, region_code) {
        ("fr", "US") => Some("États-Unis"),
        ("fr", "JP") => Some("Japon"),
        ("fr", "DE") => Some("Allemagne"),
        ("de", "US") => Some("Vereinigte Staaten"),
        ("de", "DE") => Some("Deutschland"),
        ("de", "FR") => Some("Frankreich"),
        ("es", "US") => Some("Estados Unidos"),
        ("es", "JP") => Some("Japón"),
        ("ja", "JP") => Some("日本"),
        ("ja", "US") => Some("アメリカ合衆国"),
        _ => None,
    };
    localized.or(match region_code {
        "US" => Some("United States"),
        "JP" => Some("Japan"),
        "FR" => Some("France"),
        "DE" => Some("Germany"),
        "GB" => Some("United Kingdom"),
        "CA" => Some("Canada"),
        "CN" => Some("China"),
        _ => None,
    })
}

fn lookup_language_display_name(
    primary_language: &str,
    language_code: &str,
) -> Option<&'static str> {
    let localized = match (primary_language, language_code) {
        ("fr", "en") => Some("anglais"),
        ("fr", "fr") => Some("français"),
        ("fr", "de") => Some("allemand"),
        ("de", "en") => Some("Englisch"),
        ("de", "de") => Some("Deutsch"),
        ("de", "fr") => Some("Französisch"),
        ("es", "en") => Some("inglés"),
        _ => None,
    };
    localized.or(match language_code {
        "en" => Some("English"),
        "fr" => Some("French"),
        "de" => Some("German"),
        "es" => Some("Spanish"),
        "ja" => Some("Japanese"),
        "zh" => Some("Chinese"),
        _ => None,
    })
}

/// Dispatches `relativeTimeFormat.*` RPC operations (`resolvedOptions`, `format`,
/// `formatToParts`).
///
/// # Errors
///
/// Returns a `TypeError` or `RangeError` if locale tags, options, values, or units are invalid.
pub fn handle_relative_time_format(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation {
        "resolvedOptions" => {
            let locale = resolve_primary_locale(payload.get("locales"))?;
            let format_options = parse_relative_time_options(payload, &locale)?;
            Ok(json!({
                "locale": locale.to_string(),
                "numeric": format_options.numeric,
                "style": format_options.style,
                "numberingSystem": format_options.numbering_system,
            }))
        }
        "format" | "formatToParts" => handle_relative_time_value(operation, payload),
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.RelativeTimeFormat op: {unknown_operation}"
        ))),
    }
}

fn parse_relative_time_options(
    payload: &Value,
    locale: &icu_locale_core::Locale,
) -> RpcResult<RelativeTimeFormatOptions> {
    let numeric = option_str(payload, "numeric").unwrap_or("always");
    if !matches!(numeric, "always" | "auto") {
        return Err(InteropError::range_error(format!(
            "Invalid RelativeTimeFormat numeric `{numeric}`"
        )));
    }
    let style = option_str(payload, "style").unwrap_or("long");
    if !matches!(style, "long" | "short" | "narrow") {
        return Err(InteropError::range_error(format!(
            "Invalid RelativeTimeFormat style `{style}`"
        )));
    }
    let numbering_system = match option_str(payload, "numberingSystem") {
        Some(requested_system) => {
            if !is_valid_numbering_system_identifier(requested_system) {
                return Err(InteropError::range_error(format!(
                    "Invalid numberingSystem `{requested_system}`"
                )));
            }
            requested_system.to_owned()
        }
        None => locale
            .extensions
            .unicode
            .keywords
            .get(&key!("nu"))
            .map_or_else(|| "latn".to_owned(), ToString::to_string),
    };
    Ok(RelativeTimeFormatOptions {
        numeric: numeric.to_owned(),
        style: style.to_owned(),
        numbering_system,
    })
}

fn is_valid_numbering_system_identifier(identifier: &str) -> bool {
    !identifier.is_empty()
        && identifier
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn normalize_relative_time_unit(unit_text: &str) -> RpcResult<&str> {
    let singular_unit = unit_text.strip_suffix('s').unwrap_or(unit_text);
    if matches!(
        singular_unit,
        "second" | "minute" | "hour" | "day" | "week" | "month" | "quarter" | "year"
    ) {
        Ok(singular_unit)
    } else {
        Err(InteropError::range_error(format!(
            "Invalid unit `{unit_text}`"
        )))
    }
}

fn handle_relative_time_value(operation: &str, payload: &Value) -> RpcResult<Value> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let format_options = parse_relative_time_options(payload, &locale)?;
    let amount = payload
        .get("value")
        .and_then(Value::as_f64)
        .filter(|number| number.is_finite())
        .ok_or_else(|| InteropError::range_error("Value must be finite"))?;
    let unit_text = payload
        .get("unit")
        .and_then(Value::as_str)
        .ok_or_else(|| InteropError::range_error("Unit must be a string"))?;
    let singular_unit = normalize_relative_time_unit(unit_text)?;
    let primary_language = locale.id.language.as_str();

    let (formatted_text, parts) = format_relative_time_parts(
        primary_language,
        &format_options.numeric,
        amount,
        singular_unit,
    );

    if operation == "format" {
        Ok(json!(formatted_text))
    } else {
        Ok(json!(parts))
    }
}

fn format_relative_time_parts(
    primary_language: &str,
    numeric: &str,
    amount: f64,
    singular_unit: &str,
) -> (String, Vec<Value>) {
    if numeric == "auto" && singular_unit == "day" {
        if (amount + 1.0).abs() < f64::EPSILON {
            let word = match primary_language {
                "fr" => "hier",
                "de" => "gestern",
                "es" => "ayer",
                "ja" => "昨日",
                _ => "yesterday",
            };
            return (
                word.to_owned(),
                vec![json!({ "type": "literal", "value": word })],
            );
        }
        if (amount - 1.0).abs() < f64::EPSILON {
            let word = match primary_language {
                "fr" => "demain",
                "de" => "morgen",
                "es" => "mañana",
                "ja" => "明日",
                _ => "tomorrow",
            };
            return (
                word.to_owned(),
                vec![json!({ "type": "literal", "value": word })],
            );
        }
    }

    let rounded_magnitude = amount.abs().round();
    let is_singular = (rounded_magnitude - 1.0).abs() < f64::EPSILON;
    let unit_label = if is_singular {
        singular_unit.to_owned()
    } else {
        format!("{singular_unit}s")
    };
    let magnitude_text = format!("{rounded_magnitude:.0}");
    let is_past = amount < 0.0;

    let (prefix, suffix) = match (primary_language, is_past) {
        ("fr", true) => ("il y a ", ""),
        ("fr", false) => ("dans ", ""),
        ("de", true) => ("vor ", ""),
        ("es", true) => ("hace ", ""),
        ("es", false) => ("dentro de ", ""),
        (_, true) => ("", " ago"),
        (_, false) => ("in ", ""),
    };

    let mut parts = Vec::with_capacity(4);
    if !prefix.is_empty() {
        parts.push(json!({ "type": "literal", "value": prefix }));
    }
    parts.push(json!({
        "type": "integer",
        "value": magnitude_text,
        "unit": singular_unit,
    }));
    parts.push(json!({
        "type": "literal",
        "value": format!(" {unit_label}"),
    }));
    if !suffix.is_empty() {
        parts.push(json!({ "type": "literal", "value": suffix }));
    }

    let formatted_text = format!("{prefix}{magnitude_text} {unit_label}{suffix}");
    (formatted_text, parts)
}

/// Dispatches `durationFormat.*` RPC operations.
///
/// # Errors
///
/// Returns an [`InteropError`] if options, locale tags, or duration fields are invalid.
pub fn handle_duration_format(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation {
        "resolvedOptions" => {
            let locale = resolve_primary_locale(payload.get("locales"))?;
            let style = option_str(payload, "style").unwrap_or("short");
            Ok(json!({
                "locale": locale.to_string(),
                "style": style,
                "numberingSystem": "latn",
            }))
        }
        "format" | "formatToParts" => handle_duration_format_value(operation, payload),
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.DurationFormat op: {unknown_operation}"
        ))),
    }
}

fn handle_duration_format_value(operation: &str, payload: &Value) -> RpcResult<Value> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let style = option_str(payload, "style").unwrap_or("short");
    let duration_fields = payload
        .get("duration")
        .and_then(Value::as_object)
        .ok_or_else(|| InteropError::type_error("Duration must be an object"))?;

    let unit_descriptors: [(&str, &str, &str); 10] = [
        ("years", "year", "yr"),
        ("months", "month", "mo"),
        ("weeks", "week", "wk"),
        ("days", "day", "d"),
        ("hours", "hour", "hr"),
        ("minutes", "minute", "min"),
        ("seconds", "second", "sec"),
        ("milliseconds", "millisecond", "ms"),
        ("microseconds", "microsecond", "μs"),
        ("nanoseconds", "nanosecond", "ns"),
    ];

    let mut formatted_units = Vec::new();
    let mut unit_parts = Vec::new();
    for (field_name, singular_name, short_label) in unit_descriptors {
        let Some(unit_count) = duration_fields.get(field_name).and_then(Value::as_i64) else {
            continue;
        };
        if unit_count == 0 {
            continue;
        }
        let absolute_count = unit_count.abs();
        let unit_text = match style {
            "long" => {
                if absolute_count == 1 {
                    format!("{unit_count} {singular_name}")
                } else {
                    format!("{unit_count} {singular_name}s")
                }
            }
            "narrow" => format!("{unit_count}{}", short_label.chars().next().unwrap_or('s')),
            _ => format!("{unit_count} {short_label}"),
        };
        formatted_units.push(unit_text);
        unit_parts.push((singular_name, unit_count.to_string()));
    }

    let preferences = ListFormatterPreferences::from(&locale);
    let list_options = ListFormatterOptions::default().with_length(match style {
        "long" => ListLength::Wide,
        "narrow" => ListLength::Narrow,
        _ => ListLength::Short,
    });
    let formatted_text = ListFormatter::try_new_unit(preferences, list_options)
        .map_err(|error| InteropError::range_error(format!("DurationFormat error: {error}")))?
        .format(formatted_units.iter().map(String::as_str))
        .to_string();

    if operation == "format" {
        return Ok(json!(formatted_text));
    }
    let parts: Vec<Value> = unit_parts
        .into_iter()
        .map(|(singular_name, count_text)| {
            json!({"type": "integer", "value": count_text, "unit": singular_name})
        })
        .collect();
    Ok(json!(parts))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use crate::rpc::dispatch_intl_value;

    #[test]
    fn supported_values_of_returns_known_categories_and_rejects_unknown_key() {
        let calendars = dispatch_intl_value("supportedValuesOf", &json!({ "key": "calendar" }))
            .expect("calendar key should succeed");
        let calendar_list = calendars
            .as_array()
            .expect("calendar response should be an array");
        assert!(calendar_list.iter().any(|entry| entry == "gregory"));

        let time_zones = dispatch_intl_value("supportedValuesOf", &json!({ "key": "timeZone" }))
            .expect("timeZone key should succeed");
        assert!(
            time_zones
                .as_array()
                .expect("timeZone response should be an array")
                .iter()
                .any(|entry| entry == "UTC")
        );

        let unknown = dispatch_intl_value("supportedValuesOf", &json!({ "key": "bogus" }))
            .expect_err("unknown key should fail");
        assert_eq!(unknown.name, "RangeError");
    }

    #[test]
    fn display_names_resolves_options_and_formats_codes() {
        let resolved = dispatch_intl_value(
            "displayNames.resolvedOptions",
            &json!({
                "locales": ["fr-FR"],
                "options": { "type": "language", "style": "short", "fallback": "none", "languageDisplay": "standard" }
            }),
        )
        .expect("resolvedOptions should succeed");
        assert_eq!(
            resolved,
            json!({
                "locale": "fr-FR",
                "type": "language",
                "style": "short",
                "fallback": "none",
                "languageDisplay": "standard"
            })
        );

        let region_name = dispatch_intl_value(
            "displayNames.of",
            &json!({
                "locales": "fr",
                "options": { "type": "region" },
                "code": "US"
            }),
        )
        .expect("known region should resolve");
        assert_eq!(region_name, json!("États-Unis"));

        let missing_with_none = dispatch_intl_value(
            "displayNames.of",
            &json!({
                "locales": "en",
                "options": { "type": "region", "fallback": "none" },
                "code": "ZZ"
            }),
        )
        .expect("unknown region with fallback=none should return null");
        assert!(missing_with_none.is_null());

        let missing_with_code = dispatch_intl_value(
            "displayNames.of",
            &json!({
                "locales": "en",
                "options": { "type": "region", "fallback": "code" },
                "code": "ZZ"
            }),
        )
        .expect("unknown region with fallback=code should echo code");
        assert_eq!(missing_with_code, json!("ZZ"));

        let invalid_type = dispatch_intl_value(
            "displayNames.of",
            &json!({
                "locales": "en",
                "options": { "type": "planet" },
                "code": "earth"
            }),
        )
        .expect_err("invalid type should fail");
        assert_eq!(invalid_type.name, "RangeError");

        let supported = dispatch_intl_value(
            "displayNames.supportedLocalesOf",
            &json!({ "locales": ["en_us", "fr-FR"] }),
        )
        .expect("supportedLocalesOf should succeed");
        assert_eq!(supported, json!(["en-US", "fr-FR"]));
    }

    #[test]
    fn relative_time_format_handles_auto_numeric_parts_and_validation() {
        let resolved = dispatch_intl_value(
            "relativeTimeFormat.resolvedOptions",
            &json!({
                "locales": "fr-u-nu-arab",
                "options": { "numeric": "auto", "style": "narrow" }
            }),
        )
        .expect("resolvedOptions should succeed");
        assert_eq!(
            resolved,
            json!({
                "locale": "fr-u-nu-arab",
                "numeric": "auto",
                "style": "narrow",
                "numberingSystem": "arab"
            })
        );

        let yesterday = dispatch_intl_value(
            "relativeTimeFormat.format",
            &json!({
                "locales": "fr",
                "options": { "numeric": "auto" },
                "value": -1,
                "unit": "day"
            }),
        )
        .expect("auto -1 day in French should succeed");
        assert_eq!(yesterday, json!("hier"));

        let parts = dispatch_intl_value(
            "relativeTimeFormat.formatToParts",
            &json!({
                "locales": "en-US",
                "options": { "numeric": "always" },
                "value": -3,
                "unit": "days"
            }),
        )
        .expect("formatToParts should succeed");
        assert_eq!(
            parts,
            json!([
                { "type": "integer", "value": "3", "unit": "day" },
                { "type": "literal", "value": " days" },
                { "type": "literal", "value": " ago" }
            ])
        );

        let invalid_unit = dispatch_intl_value(
            "relativeTimeFormat.format",
            &json!({
                "locales": "en",
                "value": 2,
                "unit": "century"
            }),
        )
        .expect_err("invalid unit should fail");
        assert_eq!(invalid_unit.name, "RangeError");

        let non_finite = dispatch_intl_value(
            "relativeTimeFormat.format",
            &json!({
                "locales": "en",
                "value": null,
                "unit": "day"
            }),
        )
        .expect_err("non-finite value should fail");
        assert_eq!(non_finite.name, "RangeError");

        let supported = dispatch_intl_value(
            "relativeTimeFormat.supportedLocalesOf",
            &json!({ "locales": ["de_DE", "en-US"] }),
        )
        .expect("supportedLocalesOf should succeed");
        assert_eq!(supported, json!(["de-DE", "en-US"]));
    }
}
