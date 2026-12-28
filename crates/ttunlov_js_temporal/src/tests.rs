use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::{InteropError, RpcRequest};

use super::{handle_temporal_rpc, ttunlov_register_js_temporal};

fn call_temporal(operation: &str, payload_json: &str) -> Result<String, InteropError> {
    let mut request = RpcRequest::parse(operation, payload_json, &[]).expect("valid request");
    handle_temporal_rpc(&mut request).map(|value| value.to_string())
}

#[test]
fn registers_temporal_rpc_binding() {
    let mut native_registry = NativeRegistry::new();
    // SAFETY: `native_registry` is a valid `NativeRegistry`.
    unsafe { ttunlov_register_js_temporal(native_registry.as_raw_ptr()) };
    assert!(native_registry.contains("js_temporal_call"));
}

#[test]
fn handles_dst_disambiguation_and_duration_rounding() {
    let rejected_response = call_temporal(
        "zonedDateTime.from",
        r#"{"item":{"year":2024,"month":3,"day":10,"hour":2,"minute":30,"timeZone":"America/New_York"},"options":{"disambiguation":"reject"}}"#,
    );
    let rejected_error = rejected_response.expect_err("reject disambiguation must error");
    assert_eq!(
        rejected_error.name, "RangeError",
        "unexpected error for message: {}",
        rejected_error.message
    );

    let compatible_response = call_temporal(
        "zonedDateTime.from",
        r#"{"item":{"year":2024,"month":3,"day":10,"hour":2,"minute":30,"timeZone":"America/New_York"},"options":{"disambiguation":"compatible"}}"#,
    )
    .expect("compatible disambiguation succeeds");
    assert!(compatible_response.contains(r#""hour":3"#));
    assert!(compatible_response.contains(r#""offset":"-04:00""#));

    let rounded_response = call_temporal(
        "duration.round",
        r#"{"self":{"minutes":90,"seconds":45},"roundTo":{"largestUnit":"hour","smallestUnit":"minute","roundingMode":"halfExpand"}}"#,
    )
    .expect("duration round succeeds");
    assert!(rounded_response.contains(r#""hours":1"#));
    assert!(rounded_response.contains(r#""minutes":31"#));
}

#[test]
fn performs_plain_date_and_plain_time_arithmetic() {
    let added_date: serde_json::Value = serde_json::from_str(
        &call_temporal(
            "plainDate.add",
            r#"{"self":{"year":2024,"month":1,"day":31},"duration":{"months":1}}"#,
        )
        .expect("plainDate.add succeeds"),
    )
    .expect("valid JSON");
    assert_eq!(added_date["year"], 2024);
    assert_eq!(added_date["month"], 2);
    assert_eq!(added_date["day"], 29);

    let wrapped_time: serde_json::Value = serde_json::from_str(
        &call_temporal(
            "plainTime.add",
            r#"{"self":{"hour":23,"minute":30},"duration":{"hours":1,"minutes":15}}"#,
        )
        .expect("plainTime.add succeeds"),
    )
    .expect("valid JSON");
    assert_eq!(wrapped_time["hour"], 0);
    assert_eq!(wrapped_time["minute"], 45);
}

#[test]
fn computes_duration_total_in_requested_unit() {
    let total_minutes: serde_json::Value = serde_json::from_str(
        &call_temporal(
            "duration.total",
            r#"{"self":{"hours":1,"minutes":30},"totalOf":"minute"}"#,
        )
        .expect("duration.total succeeds"),
    )
    .expect("valid JSON");
    assert_eq!(total_minutes, 90.0);
}

#[test]
fn disambiguates_dst_fall_back_earlier_later_and_reject() {
    let earlier_response = call_temporal(
        "zonedDateTime.from",
        r#"{"item":{"year":2024,"month":11,"day":3,"hour":1,"minute":30,"timeZone":"America/New_York"},"options":{"disambiguation":"earlier"}}"#,
    )
    .expect("earlier disambiguation succeeds");
    assert!(earlier_response.contains(r#""offset":"-04:00""#));

    let later_response = call_temporal(
        "zonedDateTime.from",
        r#"{"item":{"year":2024,"month":11,"day":3,"hour":1,"minute":30,"timeZone":"America/New_York"},"options":{"disambiguation":"later"}}"#,
    )
    .expect("later disambiguation succeeds");
    assert!(later_response.contains(r#""offset":"-05:00""#));

    let rejected_error = call_temporal(
        "zonedDateTime.from",
        r#"{"item":{"year":2024,"month":11,"day":3,"hour":1,"minute":30,"timeZone":"America/New_York"},"options":{"disambiguation":"reject"}}"#,
    )
    .expect_err("reject disambiguation must error");
    assert_eq!(rejected_error.name, "RangeError");
}

#[test]
fn rejects_unknown_operation_with_type_error() {
    let unknown_error =
        call_temporal("plainDate.nonexistent", "{}").expect_err("unknown operation must fail");
    assert_eq!(unknown_error.name, "TypeError");
}
