use serde_json::Value;
use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::{InteropError, RpcRequest};
use ttunlov_js_intl::{handle_intl_rpc, ttunlov_register_js_intl};

fn call_intl(operation: &str, payload_json: &str) -> Result<Value, InteropError> {
    let mut request = RpcRequest::parse(operation, payload_json, &[]).expect("valid request");
    handle_intl_rpc(&mut request)
}

fn parse_rpc_json(operation: &str, payload_json: &str) -> Value {
    call_intl(operation, payload_json)
        .unwrap_or_else(|error| panic!("{operation} failed: {} ({})", error.name, error.message))
}

#[test]
fn registers_intl_rpc_binding() {
    let mut native_registry = NativeRegistry::new();
    // SAFETY: `native_registry` is a valid `NativeRegistry`.
    unsafe { ttunlov_register_js_intl(native_registry.as_raw_ptr()) };

    assert!(native_registry.contains("js_intl_call"));
}

#[test]
fn formats_numbers_and_selects_plural_rules() {
    let decimal = parse_rpc_json(
        "numberFormat.format",
        r#"{"locales":"en-US","value":1234.5,"options":{"style":"decimal","minimumFractionDigits":2}}"#,
    );
    assert_eq!(decimal, "1,234.50");

    let currency = parse_rpc_json(
        "numberFormat.format",
        r#"{"locales":"en-US","value":42,"options":{"style":"currency","currency":"USD"}}"#,
    );
    assert_eq!(currency, "$42.00");

    let percent = parse_rpc_json(
        "numberFormat.format",
        r#"{"locales":"en-US","value":0.75,"options":{"style":"percent"}}"#,
    );
    assert_eq!(percent, "75%");

    let cardinal_one = parse_rpc_json("pluralRules.select", r#"{"locales":"en-US","value":1}"#);
    assert_eq!(cardinal_one, "one");

    let cardinal_other = parse_rpc_json("pluralRules.select", r#"{"locales":"en-US","value":2}"#);
    assert_eq!(cardinal_other, "other");

    let ordinal_two = parse_rpc_json(
        "pluralRules.select",
        r#"{"locales":"en-US","value":2,"options":{"type":"ordinal"}}"#,
    );
    assert_eq!(ordinal_two, "two");
}

#[test]
fn formats_dates_and_lists() {
    let formatted_date = parse_rpc_json(
        "dateTimeFormat.format",
        r#"{"locales":"en-US","value":{"kind":"PlainDate","year":2024,"month":3,"day":15},"options":{"dateStyle":"short"}}"#,
    );
    let date_text = formatted_date.as_str().expect("formatted date string");
    assert!(date_text.contains("24"), "unexpected date: {date_text}");
    assert!(date_text.contains("15"), "unexpected date: {date_text}");

    let formatted_list = parse_rpc_json(
        "listFormat.format",
        r#"{"locales":"en-US","list":["a","b","c"],"options":{"type":"conjunction","style":"long"}}"#,
    );
    assert_eq!(formatted_list, "a, b, and c");
}

#[test]
fn compares_strings_and_segments_words() {
    let numeric_order = parse_rpc_json(
        "collator.compare",
        r#"{"locales":"en-US","x":"item2","y":"item10","options":{"numeric":true}}"#,
    );
    assert_eq!(numeric_order, -1);

    let word_segments = parse_rpc_json(
        "segmenter.segment",
        r#"{"locales":"en-US","input":"hi there","options":{"granularity":"word"}}"#,
    );
    let segment_entries = word_segments.as_array().expect("segment array");
    assert_eq!(segment_entries.len(), 3);
    assert_eq!(segment_entries[0]["segment"], "hi");
    assert_eq!(segment_entries[0]["isWordLike"], true);
    assert_eq!(segment_entries[1]["segment"], " ");
    assert_eq!(segment_entries[1]["isWordLike"], false);
    assert_eq!(segment_entries[2]["segment"], "there");
    assert_eq!(segment_entries[2]["isWordLike"], true);
}

#[test]
fn parses_maximizes_minimizes_locale_and_rejects_invalid_tag() {
    let parsed_locale = parse_rpc_json("locale.parse", r#"{"tag":"en_US"}"#);
    assert_eq!(parsed_locale["tag"], "en-US");
    assert_eq!(parsed_locale["language"], "en");
    assert_eq!(parsed_locale["region"], "US");

    let maximized_locale = parse_rpc_json("locale.maximize", r#"{"tag":"zh"}"#);
    assert_eq!(maximized_locale["script"], "Hans");
    assert_eq!(maximized_locale["region"], "CN");

    let minimized_locale = parse_rpc_json("locale.minimize", r#"{"tag":"zh-Hans-CN"}"#);
    assert_eq!(minimized_locale["tag"], "zh");

    let invalid_error = call_intl("locale.parse", r#"{"tag":"not_a_valid_locale!!!"}"#)
        .expect_err("invalid locale tag must fail");
    assert_eq!(invalid_error.name, "RangeError");
}
