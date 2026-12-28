//! `Intl.Collator` backed by `icu_collator` (`compiled_data`).

use core::cmp::Ordering;

use icu_collator::options::{AlternateHandling, CaseLevel, CollatorOptions, Strength};
use icu_collator::{Collator, CollatorBorrowed, CollatorPreferences};
use serde_json::{Value, json};

use ttunlov_interop::InteropError;

use crate::locale::resolve_primary_locale;
use crate::rpc::{RpcResult, option_bool, option_str};

/// Dispatches `collator.*` RPC operations.
///
/// # Errors
///
/// Returns an [`IntlRpcError`] if options or locale tags are invalid.
pub fn handle_collator(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation {
        "compare" => handle_compare(payload),
        "resolvedOptions" => handle_resolved_options(payload),
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.Collator op: {unknown_operation}"
        ))),
    }
}

fn handle_compare(payload: &Value) -> RpcResult<Value> {
    let left_text = payload
        .get("x")
        .and_then(Value::as_str)
        .ok_or_else(|| InteropError::type_error("compare expects string arguments"))?;
    let right_text = payload
        .get("y")
        .and_then(Value::as_str)
        .ok_or_else(|| InteropError::type_error("compare expects string arguments"))?;
    let collator = build_collator(payload)?;
    let ordering = collator.compare(left_text, right_text);
    let comparison_code = match ordering {
        Ordering::Less => -1,
        Ordering::Equal => 0,
        Ordering::Greater => 1,
    };
    Ok(json!(comparison_code))
}

fn handle_resolved_options(payload: &Value) -> RpcResult<Value> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let usage = option_str(payload, "usage").unwrap_or("sort");
    let sensitivity = option_str(payload, "sensitivity").unwrap_or("variant");
    let is_numeric = option_bool(payload, "numeric").unwrap_or(false);
    let should_ignore_punctuation = option_bool(payload, "ignorePunctuation").unwrap_or(false);
    let case_first = option_str(payload, "caseFirst").unwrap_or("false");
    let collation = option_str(payload, "collation").unwrap_or("default");

    Ok(json!({
        "locale": locale.to_string(),
        "usage": usage,
        "sensitivity": sensitivity,
        "ignorePunctuation": should_ignore_punctuation,
        "numeric": is_numeric,
        "caseFirst": case_first,
        "collation": collation,
    }))
}

fn build_collator(payload: &Value) -> RpcResult<CollatorBorrowed<'static>> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let mut preferences = CollatorPreferences::from(&locale);
    let mut collator_options = CollatorOptions::default();

    if let Some(options) = payload.get("options").and_then(Value::as_object) {
        if let Some(sensitivity) = options.get("sensitivity").and_then(Value::as_str) {
            match sensitivity {
                "base" => collator_options.strength = Some(Strength::Primary),
                "accent" => collator_options.strength = Some(Strength::Secondary),
                "case" => {
                    collator_options.strength = Some(Strength::Primary);
                    collator_options.case_level = Some(CaseLevel::On);
                }
                "variant" => collator_options.strength = Some(Strength::Tertiary),
                unknown_sensitivity => {
                    return Err(InteropError::range_error(format!(
                        "Invalid sensitivity `{unknown_sensitivity}`"
                    )));
                }
            }
        }
        let should_ignore_punctuation = options
            .get("ignorePunctuation")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if should_ignore_punctuation {
            collator_options.alternate_handling = Some(AlternateHandling::Shifted);
        }
        if let Some(is_numeric) = options.get("numeric").and_then(Value::as_bool) {
            preferences.numeric_ordering = Some(if is_numeric {
                icu_collator::preferences::CollationNumericOrdering::True
            } else {
                icu_collator::preferences::CollationNumericOrdering::False
            });
        }
        if let Some(case_first) = options.get("caseFirst").and_then(Value::as_str) {
            preferences.case_first = match case_first {
                "upper" => Some(icu_collator::preferences::CollationCaseFirst::Upper),
                "lower" => Some(icu_collator::preferences::CollationCaseFirst::Lower),
                "false" => Some(icu_collator::preferences::CollationCaseFirst::False),
                unknown_case_first => {
                    return Err(InteropError::range_error(format!(
                        "Invalid caseFirst `{unknown_case_first}`"
                    )));
                }
            };
        }
    }

    Collator::try_new(preferences, collator_options).map_err(|error| {
        InteropError::range_error(format!("Failed to initialize Collator: {error}"))
    })
}
