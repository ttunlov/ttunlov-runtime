//! Operation dispatcher for `__native.js_intl_call(operation, payloadJson)`.

use serde_json::{Value, json};
use ttunlov_interop::InteropError;

use crate::collator::handle_collator;
use crate::datetime::handle_datetime_format;
use crate::display_rel_dur::{
    handle_display_names, handle_duration_format, handle_relative_time_format,
    handle_supported_values_of,
};
use crate::locale::{handle_get_canonical_locales, handle_locale};
use crate::number::{handle_number_format, handle_plural_rules};
use crate::text::{handle_list_format, handle_segmenter};

/// Alias for results returned by `Intl` RPC handlers.
pub type RpcResult<T> = Result<T, InteropError>;

pub(crate) fn option_str<'a>(payload: &'a Value, key: &str) -> Option<&'a str> {
    payload
        .get("options")
        .and_then(Value::as_object)
        .and_then(|fields| fields.get(key))
        .and_then(Value::as_str)
}

pub(crate) fn option_bool(payload: &Value, key: &str) -> Option<bool> {
    payload
        .get("options")
        .and_then(Value::as_object)
        .and_then(|fields| fields.get(key))
        .and_then(Value::as_bool)
}

pub(crate) fn option_u64(payload: &Value, key: &str) -> Option<u64> {
    payload
        .get("options")
        .and_then(Value::as_object)
        .and_then(|fields| fields.get(key))
        .and_then(Value::as_u64)
}

pub(crate) fn dispatch_intl_value(operation: &str, payload: &Value) -> RpcResult<Value> {
    if operation == "getCanonicalLocales" {
        handle_get_canonical_locales(payload)
    } else if operation == "supportedValuesOf" {
        handle_supported_values_of(payload)
    } else if let Some((constructor_name, method_name)) = operation.split_once('.') {
        let is_supported_locales_constructor = matches!(
            constructor_name,
            "collator"
                | "numberFormat"
                | "pluralRules"
                | "listFormat"
                | "segmenter"
                | "dateTimeFormat"
                | "displayNames"
                | "durationFormat"
                | "relativeTimeFormat"
        );
        if method_name == "supportedLocalesOf" && is_supported_locales_constructor {
            handle_get_canonical_locales(payload)
        } else {
            match constructor_name {
                "locale" => handle_locale(method_name, payload),
                "collator" => handle_collator(method_name, payload),
                "numberFormat" => handle_number_format(method_name, payload),
                "pluralRules" => handle_plural_rules(method_name, payload),
                "listFormat" => handle_list_format(method_name, payload),
                "segmenter" => handle_segmenter(method_name, payload),
                "dateTimeFormat" => handle_datetime_format(method_name, payload),
                "displayNames" => handle_display_names(method_name, payload),
                "durationFormat" => handle_duration_format(method_name, payload),
                "relativeTimeFormat" => handle_relative_time_format(method_name, payload),
                _ => Err(InteropError::type_error(format!(
                    "Unknown Intl RPC op: {operation}"
                ))),
            }
        }
    } else {
        Err(InteropError::type_error(format!(
            "Unknown Intl RPC op: {operation}"
        )))
    }
}

pub(crate) fn tag_range_parts(
    destination: &mut Vec<Value>,
    source_parts: Vec<Value>,
    source_label: &str,
) {
    for mut part in source_parts {
        if let Some(part_fields) = part.as_object_mut() {
            part_fields.insert("source".to_owned(), json!(source_label));
        }
        destination.push(part);
    }
}
