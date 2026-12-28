//! `Intl.NumberFormat` and `Intl.PluralRules` backed by `icu_decimal`, `fixed_decimal`,
//! and `icu_plurals` (`compiled_data`).

use fixed_decimal::{Decimal, SignDisplay};
use icu_decimal::DecimalFormatter;
use icu_decimal::options::{DecimalFormatterOptions, GroupingStrategy};
use icu_plurals::{
    PluralCategory, PluralOperands, PluralRuleType, PluralRules, PluralRulesPreferences,
};
use serde_json::{Value, json};

use ttunlov_interop::InteropError;

use crate::locale::resolve_primary_locale;
use crate::rpc::{RpcResult, option_bool, option_str, option_u64, tag_range_parts};

const CURRENCY_CODE_LENGTH: usize = 3;
const DEFAULT_CURRENCY_FRACTION_DIGITS: usize = 2;
const DEFAULT_DECIMAL_MAXIMUM_FRACTION_DIGITS: usize = 3;
const DEFAULT_MINIMUM_INTEGER_DIGITS: usize = 1;
const PERCENT_SCALE_FACTOR: f64 = 100.0;

/// Dispatches `pluralRules.*` RPC operations.
///
/// # Errors
///
/// Returns an [`IntlRpcError`] if options, locale tags, or numbers are invalid.
pub fn handle_plural_rules(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation {
        "resolvedOptions" => {
            let locale = resolve_primary_locale(payload.get("locales"))?;
            let plural_rule_type = parse_plural_type(payload)?;
            Ok(json!({
                "locale": locale.to_string(),
                "type": plural_rule_type,
                "minimumIntegerDigits": DEFAULT_MINIMUM_INTEGER_DIGITS,
                "minimumFractionDigits": 0,
                "maximumFractionDigits": DEFAULT_DECIMAL_MAXIMUM_FRACTION_DIGITS,
                "pluralCategories": ["zero", "one", "two", "few", "many", "other"],
            }))
        }
        "select" => {
            let target_number = payload
                .get("value")
                .and_then(Value::as_f64)
                .ok_or_else(|| InteropError::type_error("select expects a numeric value"))?;
            let category = select_plural_category(payload, target_number)?;
            Ok(json!(plural_category_label(category)))
        }
        "selectRange" => {
            let start_number = payload
                .get("start")
                .and_then(Value::as_f64)
                .ok_or_else(|| InteropError::type_error("selectRange expects numeric start"))?;
            let end_number = payload
                .get("end")
                .and_then(Value::as_f64)
                .ok_or_else(|| InteropError::type_error("selectRange expects numeric end"))?;
            if start_number.is_nan() || end_number.is_nan() {
                return Err(InteropError::range_error("Invalid number range"));
            }
            let category = select_plural_category(payload, end_number)?;
            Ok(json!(plural_category_label(category)))
        }
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.PluralRules op: {unknown_operation}"
        ))),
    }
}

/// Dispatches `numberFormat.*` RPC operations.
///
/// # Errors
///
/// Returns an [`IntlRpcError`] if options, locale tags, or numbers are invalid.
pub fn handle_number_format(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation {
        "resolvedOptions" => handle_number_resolved_options(payload),
        "format" | "formatToParts" => {
            let target_number = payload
                .get("value")
                .and_then(Value::as_f64)
                .ok_or_else(|| InteropError::type_error("format expects a numeric value"))?;
            let (formatted_text, formatted_parts) = format_number_value(payload, target_number)?;
            if operation == "format" {
                Ok(json!(formatted_text))
            } else {
                Ok(json!(formatted_parts))
            }
        }
        "formatRange" | "formatRangeToParts" => handle_number_format_range(operation, payload),
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.NumberFormat op: {unknown_operation}"
        ))),
    }
}

fn parse_plural_type(payload: &Value) -> RpcResult<&str> {
    let plural_rule_type = option_str(payload, "type").unwrap_or("cardinal");
    if !matches!(plural_rule_type, "cardinal" | "ordinal") {
        return Err(InteropError::range_error(format!(
            "Invalid PluralRules type `{plural_rule_type}`"
        )));
    }
    Ok(plural_rule_type)
}

fn select_plural_category(payload: &Value, target_number: f64) -> RpcResult<PluralCategory> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let plural_rule_type = parse_plural_type(payload)?;
    let rule_type = match plural_rule_type {
        "ordinal" => PluralRuleType::Ordinal,
        _ => PluralRuleType::Cardinal,
    };
    let preferences = PluralRulesPreferences::from(&locale);
    let mut rules_options = icu_plurals::PluralRulesOptions::default();
    rules_options.rule_type = Some(rule_type);
    let plural_rules = PluralRules::try_new(preferences, rules_options)
        .map_err(|error| InteropError::range_error(format!("PluralRules error: {error}")))?;
    let number_text = format!("{target_number}");
    let plural_operands = Decimal::try_from_str(&number_text).map_or_else(
        |_| PluralOperands::from(0_u64),
        |parsed_decimal| PluralOperands::from(&parsed_decimal),
    );
    Ok(plural_rules.category_for(plural_operands))
}

const fn plural_category_label(category: PluralCategory) -> &'static str {
    match category {
        PluralCategory::Zero => "zero",
        PluralCategory::One => "one",
        PluralCategory::Two => "two",
        PluralCategory::Few => "few",
        PluralCategory::Many => "many",
        PluralCategory::Other => "other",
    }
}

fn handle_number_resolved_options(payload: &Value) -> RpcResult<Value> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let style = option_str(payload, "style").unwrap_or("decimal");
    validate_number_options(style, payload)?;
    let notation = option_str(payload, "notation").unwrap_or("standard");
    let should_use_grouping = option_bool(payload, "useGrouping").unwrap_or(true);
    Ok(json!({
        "locale": locale.to_string(),
        "numberingSystem": "latn",
        "style": style,
        "currency": option_str(payload, "currency"),
        "unit": option_str(payload, "unit"),
        "notation": notation,
        "minimumIntegerDigits": DEFAULT_MINIMUM_INTEGER_DIGITS,
        "minimumFractionDigits": default_minimum_fraction_digits(style, payload),
        "maximumFractionDigits": default_maximum_fraction_digits(style, payload),
        "useGrouping": should_use_grouping,
    }))
}

fn handle_number_format_range(operation: &str, payload: &Value) -> RpcResult<Value> {
    let start_number = payload
        .get("start")
        .and_then(Value::as_f64)
        .ok_or_else(|| InteropError::type_error("formatRange expects numeric start"))?;
    let end_number = payload
        .get("end")
        .and_then(Value::as_f64)
        .ok_or_else(|| InteropError::type_error("formatRange expects numeric end"))?;
    let (start_text, start_parts) = format_number_value(payload, start_number)?;
    let (end_text, end_parts) = format_number_value(payload, end_number)?;

    if operation == "formatRange" {
        return Ok(json!(format!("{start_text} – {end_text}")));
    }
    let mut range_parts = Vec::new();
    tag_range_parts(&mut range_parts, start_parts, "startRange");
    range_parts.push(json!({"type": "literal", "value": " – ", "source": "shared"}));
    tag_range_parts(&mut range_parts, end_parts, "endRange");
    Ok(json!(range_parts))
}

fn validate_number_options(style: &str, payload: &Value) -> RpcResult<()> {
    match style {
        "decimal" | "percent" => Ok(()),
        "currency" => {
            let currency_code = option_str(payload, "currency").ok_or_else(|| {
                InteropError::type_error("Currency code is required with currency style")
            })?;
            let is_valid_code = currency_code.len() == CURRENCY_CODE_LENGTH
                && currency_code.bytes().all(|byte| byte.is_ascii_alphabetic());
            if !is_valid_code {
                return Err(InteropError::range_error(format!(
                    "Invalid currency code `{currency_code}`"
                )));
            }
            Ok(())
        }
        "unit" => {
            let _unit_name = option_str(payload, "unit")
                .ok_or_else(|| InteropError::type_error("Unit is required with unit style"))?;
            Ok(())
        }
        unknown_style => Err(InteropError::range_error(format!(
            "Invalid NumberFormat style `{unknown_style}`"
        ))),
    }
}

fn default_minimum_fraction_digits(style: &str, payload: &Value) -> usize {
    if let Some(explicit_digits) = option_u64(payload, "minimumFractionDigits") {
        return usize::try_from(explicit_digits).unwrap_or(0);
    }
    if style == "currency" {
        DEFAULT_CURRENCY_FRACTION_DIGITS
    } else {
        0
    }
}

fn default_maximum_fraction_digits(style: &str, payload: &Value) -> usize {
    if let Some(explicit_digits) = option_u64(payload, "maximumFractionDigits") {
        return usize::try_from(explicit_digits).unwrap_or(DEFAULT_DECIMAL_MAXIMUM_FRACTION_DIGITS);
    }
    if style == "currency" {
        DEFAULT_CURRENCY_FRACTION_DIGITS
    } else if style == "percent" {
        0
    } else {
        DEFAULT_DECIMAL_MAXIMUM_FRACTION_DIGITS
    }
}

fn format_number_value(payload: &Value, raw_number: f64) -> RpcResult<(String, Vec<Value>)> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let style = option_str(payload, "style").unwrap_or("decimal");
    validate_number_options(style, payload)?;

    if raw_number.is_nan() {
        return Ok((
            "NaN".to_owned(),
            vec![json!({"type": "nan", "value": "NaN"})],
        ));
    }
    if raw_number.is_infinite() {
        let infinity_text = if raw_number.is_sign_negative() {
            "-∞"
        } else {
            "∞"
        };
        return Ok((
            infinity_text.to_owned(),
            vec![json!({"type": "infinity", "value": "∞"})],
        ));
    }

    let scaled_number = if style == "percent" {
        raw_number * PERCENT_SCALE_FACTOR
    } else {
        raw_number
    };

    let minimum_fraction_digits = default_minimum_fraction_digits(style, payload);
    let maximum_fraction_digits =
        default_maximum_fraction_digits(style, payload).max(minimum_fraction_digits);

    let scaled_text = format!("{scaled_number}");
    let mut decimal = Decimal::try_from_str(&scaled_text)
        .map_err(|error| InteropError::range_error(format!("Invalid decimal value: {error}")))?;
    let maximum_position = -i16::try_from(maximum_fraction_digits)
        .unwrap_or(i16::try_from(DEFAULT_DECIMAL_MAXIMUM_FRACTION_DIGITS).unwrap_or(3));
    decimal.round(maximum_position);
    let minimum_position = -i16::try_from(minimum_fraction_digits).unwrap_or(0);
    decimal.pad_end(minimum_position);
    if option_str(payload, "signDisplay") == Some("always") {
        decimal.apply_sign_display(SignDisplay::Always);
    }

    let should_use_grouping = option_bool(payload, "useGrouping").unwrap_or(true);
    let mut formatter_options = DecimalFormatterOptions::default();
    formatter_options.grouping_strategy = Some(if should_use_grouping {
        GroupingStrategy::Auto
    } else {
        GroupingStrategy::Never
    });

    let formatter = DecimalFormatter::try_new((&locale).into(), formatter_options)
        .map_err(|error| InteropError::range_error(format!("DecimalFormatter error: {error}")))?;
    let formatted_digits = formatter.format(&decimal).to_string();

    Ok(apply_number_style(
        style,
        &locale,
        payload,
        formatted_digits,
    ))
}

fn apply_number_style(
    style: &str,
    locale: &icu_locale_core::Locale,
    payload: &Value,
    formatted_digits: String,
) -> (String, Vec<Value>) {
    let mut parts = Vec::new();
    let unsigned_digits = if formatted_digits.starts_with('-') || formatted_digits.starts_with('+')
    {
        let sign_character = &formatted_digits[..1];
        let part_type = if sign_character == "-" {
            "minusSign"
        } else {
            "plusSign"
        };
        parts.push(json!({"type": part_type, "value": sign_character}));
        &formatted_digits[1..]
    } else {
        formatted_digits.as_str()
    };
    parts.push(json!({"type": "integer", "value": unsigned_digits}));

    let formatted_text = match style {
        "currency" => {
            let currency_code = option_str(payload, "currency")
                .unwrap_or("USD")
                .to_ascii_uppercase();
            let symbol = currency_symbol(&currency_code);
            let language = locale.id.language.as_str();
            if language == "de" || language == "fr" {
                parts.push(json!({"type": "literal", "value": " "}));
                parts.push(json!({"type": "currency", "value": symbol}));
                format!("{formatted_digits} {symbol}")
            } else {
                parts.insert(0, json!({"type": "currency", "value": symbol}));
                format!("{symbol}{formatted_digits}")
            }
        }
        "percent" => {
            parts.push(json!({"type": "percentSign", "value": "%"}));
            format!("{formatted_digits}%")
        }
        "unit" => {
            let unit_label = option_str(payload, "unit").unwrap_or("");
            parts.push(json!({"type": "literal", "value": " "}));
            parts.push(json!({"type": "unit", "value": unit_label}));
            format!("{formatted_digits} {unit_label}")
        }
        _ => formatted_digits,
    };

    (formatted_text, parts)
}

fn currency_symbol(currency_code: &str) -> &str {
    match currency_code {
        "USD" => "$",
        "EUR" => "€",
        "GBP" => "£",
        "JPY" => "¥",
        "CNY" => "CN¥",
        "KRW" => "₩",
        "INR" => "₹",
        fallback_code => fallback_code,
    }
}
