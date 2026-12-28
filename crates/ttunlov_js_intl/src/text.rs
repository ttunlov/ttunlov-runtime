//! `Intl.ListFormat` and `Intl.Segmenter` backed by `icu_list` and `icu_segmenter`.

use icu_list::options::{ListFormatterOptions, ListLength};
use icu_list::{ListFormatter, ListFormatterPreferences};
use icu_segmenter::options::{SentenceBreakInvariantOptions, WordBreakInvariantOptions};
use icu_segmenter::{GraphemeClusterSegmenter, SentenceSegmenter, WordSegmenter};
use serde_json::{Value, json};

use ttunlov_interop::InteropError;

use crate::locale::resolve_primary_locale;
use crate::rpc::{RpcResult, option_str};

/// Dispatches `listFormat.*` RPC operations.
///
/// # Errors
///
/// Returns an [`IntlRpcError`] if options, locale tags, or list elements are invalid.
pub fn handle_list_format(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation {
        "resolvedOptions" => {
            let locale = resolve_primary_locale(payload.get("locales"))?;
            let (list_format_type, list_format_style) = parse_list_options(payload)?;
            Ok(json!({
                "locale": locale.to_string(),
                "type": list_format_type,
                "style": list_format_style,
            }))
        }
        "format" | "formatToParts" => handle_list_format_value(operation, payload),
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.ListFormat op: {unknown_operation}"
        ))),
    }
}

/// Dispatches `segmenter.*` RPC operations.
///
/// # Errors
///
/// Returns an [`IntlRpcError`] if options, locale tags, or input text are invalid.
pub fn handle_segmenter(operation: &str, payload: &Value) -> RpcResult<Value> {
    match operation {
        "resolvedOptions" => {
            let locale = resolve_primary_locale(payload.get("locales"))?;
            let granularity = parse_granularity(payload)?;
            Ok(json!({
                "locale": locale.to_string(),
                "granularity": granularity,
            }))
        }
        "segment" => {
            let input_text = payload.get("input").and_then(Value::as_str).unwrap_or("");
            let granularity = parse_granularity(payload)?;
            let segments = match granularity {
                "grapheme" => segment_graphemes(input_text),
                "word" => segment_words(input_text),
                _ => segment_sentences(input_text),
            };
            Ok(json!(segments))
        }
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown Intl.Segmenter op: {unknown_operation}"
        ))),
    }
}

fn handle_list_format_value(operation: &str, payload: &Value) -> RpcResult<Value> {
    let locale = resolve_primary_locale(payload.get("locales"))?;
    let (list_format_type, list_format_style) = parse_list_options(payload)?;
    let list_length = match list_format_style {
        "long" => ListLength::Wide,
        "short" => ListLength::Short,
        _ => ListLength::Narrow,
    };
    let preferences = ListFormatterPreferences::from(&locale);
    let formatter_options = ListFormatterOptions::default().with_length(list_length);
    let formatter = match list_format_type {
        "conjunction" => ListFormatter::try_new_and(preferences, formatter_options),
        "disjunction" => ListFormatter::try_new_or(preferences, formatter_options),
        _ => ListFormatter::try_new_unit(preferences, formatter_options),
    }
    .map_err(|error| InteropError::range_error(format!("ListFormat error: {error}")))?;

    let list_elements: Vec<String> = payload
        .get("list")
        .and_then(Value::as_array)
        .map_or_default(|raw_entries| {
            raw_entries
                .iter()
                .filter_map(|raw_entry| raw_entry.as_str().map(ToOwned::to_owned))
                .collect()
        });

    let formatted_text = formatter
        .format(list_elements.iter().map(String::as_str))
        .to_string();
    if operation == "format" {
        Ok(json!(formatted_text))
    } else {
        Ok(json!(split_list_parts(&formatted_text, &list_elements)))
    }
}

fn parse_list_options(payload: &Value) -> RpcResult<(&str, &str)> {
    let list_format_type = option_str(payload, "type").unwrap_or("conjunction");
    let list_format_style = option_str(payload, "style").unwrap_or("long");
    if !matches!(list_format_type, "conjunction" | "disjunction" | "unit") {
        return Err(InteropError::range_error(format!(
            "Invalid ListFormat type `{list_format_type}`"
        )));
    }
    if !matches!(list_format_style, "long" | "short" | "narrow") {
        return Err(InteropError::range_error(format!(
            "Invalid ListFormat style `{list_format_style}`"
        )));
    }
    Ok((list_format_type, list_format_style))
}

fn split_list_parts(formatted_text: &str, list_elements: &[String]) -> Vec<Value> {
    let mut parts = Vec::new();
    let mut byte_cursor = 0_usize;
    for element_text in list_elements {
        if element_text.is_empty() {
            parts.push(json!({"type": "element", "value": ""}));
            continue;
        }
        let Some(relative_byte_offset) = formatted_text[byte_cursor..].find(element_text.as_str())
        else {
            continue;
        };
        if relative_byte_offset > 0 {
            let literal_end = byte_cursor + relative_byte_offset;
            parts.push(json!({
                "type": "literal",
                "value": &formatted_text[byte_cursor..literal_end],
            }));
        }
        parts.push(json!({
            "type": "element",
            "value": element_text,
        }));
        byte_cursor += relative_byte_offset + element_text.len();
    }
    if byte_cursor < formatted_text.len() {
        parts.push(json!({
            "type": "literal",
            "value": &formatted_text[byte_cursor..],
        }));
    }
    parts
}

fn parse_granularity(payload: &Value) -> RpcResult<&str> {
    let granularity = option_str(payload, "granularity").unwrap_or("grapheme");
    if !matches!(granularity, "grapheme" | "word" | "sentence") {
        return Err(InteropError::range_error(format!(
            "Invalid granularity `{granularity}`"
        )));
    }
    Ok(granularity)
}

fn byte_index_to_utf16_index(input_text: &str, byte_index: usize) -> usize {
    input_text[..byte_index].encode_utf16().count()
}

fn collect_boundary_segments(input_text: &str, boundary_indices: &[usize]) -> Vec<Value> {
    let mut segments = Vec::with_capacity(boundary_indices.len().saturating_sub(1));
    for boundary_pair in boundary_indices.windows(2) {
        let start_byte_index = boundary_pair[0];
        let end_byte_index = boundary_pair[1];
        segments.push(json!({
            "segment": &input_text[start_byte_index..end_byte_index],
            "index": byte_index_to_utf16_index(input_text, start_byte_index),
            "input": input_text,
        }));
    }
    segments
}

fn segment_graphemes(input_text: &str) -> Vec<Value> {
    let segmenter = GraphemeClusterSegmenter::new();
    let boundary_indices: Vec<usize> = segmenter.segment_str(input_text).collect();
    collect_boundary_segments(input_text, &boundary_indices)
}

fn segment_words(input_text: &str) -> Vec<Value> {
    let segmenter = WordSegmenter::new_auto(WordBreakInvariantOptions::default());
    let mut boundary_iterator = segmenter.segment_str(input_text);
    let mut segments = Vec::new();
    let mut previous_byte_index = boundary_iterator.next().unwrap_or(0);
    while let Some(next_byte_index) = boundary_iterator.next() {
        let is_word_like = boundary_iterator.is_word_like();
        segments.push(json!({
            "segment": &input_text[previous_byte_index..next_byte_index],
            "index": byte_index_to_utf16_index(input_text, previous_byte_index),
            "input": input_text,
            "isWordLike": is_word_like,
        }));
        previous_byte_index = next_byte_index;
    }
    segments
}

fn segment_sentences(input_text: &str) -> Vec<Value> {
    let segmenter = SentenceSegmenter::new(SentenceBreakInvariantOptions::default());
    let boundary_indices: Vec<usize> = segmenter.segment_str(input_text).collect();
    collect_boundary_segments(input_text, &boundary_indices)
}
