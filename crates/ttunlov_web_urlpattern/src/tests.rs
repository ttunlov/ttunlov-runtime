use serde_json::{Value, json};
use ttunlov_host_runtime::NativeRegistry;

use super::{dispatch_urlpattern_value, ttunlov_register_web_urlpattern};

#[test]
fn registers_urlpattern_rpc_binding() {
    let mut native_registry = NativeRegistry::new();
    // SAFETY: `native_registry` is valid.
    unsafe { ttunlov_register_web_urlpattern(native_registry.as_raw_ptr()) };
    assert!(native_registry.contains("web_urlpattern_call"));
}

#[test]
fn matches_named_groups_and_wildcards() {
    let compiled_response: Value = dispatch_urlpattern_value(
        "compile",
        &json!({ "input": { "pathname": "/v1/projects/:projectId/files/*" } }),
    )
    .expect("compile");
    let pattern_handle_id = compiled_response["id"].as_u64().expect("id");

    let test_response: Value = dispatch_urlpattern_value(
        "test",
        &json!({
            "id": pattern_handle_id,
            "input": "https://example.com/v1/projects/alpha/files/docs/readme.md"
        }),
    )
    .expect("test");
    assert_eq!(test_response["matched"], true);

    let execution_response: Value = dispatch_urlpattern_value(
        "exec",
        &json!({
            "id": pattern_handle_id,
            "input": "https://example.com/v1/projects/alpha/files/docs/readme.md"
        }),
    )
    .expect("exec");
    assert_eq!(
        execution_response["result"]["pathname"]["groups"]["projectId"],
        "alpha"
    );
    assert_eq!(
        execution_response["result"]["pathname"]["groups"]["0"],
        "docs/readme.md"
    );

    let _ = dispatch_urlpattern_value("drop", &json!({ "id": pattern_handle_id })).expect("drop");
    assert!(
        dispatch_urlpattern_value(
            "test",
            &json!({ "id": pattern_handle_id, "input": "https://example.com/" }),
        )
        .is_err()
    );
}

#[test]
fn returns_false_and_null_for_non_matching_url() {
    let compiled_response: Value = dispatch_urlpattern_value(
        "compile",
        &json!({ "input": { "pathname": "/api/items/:id" } }),
    )
    .expect("compile");
    let pattern_handle_id = compiled_response["id"].as_u64().expect("id");

    let test_response: Value = dispatch_urlpattern_value(
        "test",
        &json!({ "id": pattern_handle_id, "input": "https://example.com/other/path" }),
    )
    .expect("test");
    assert_eq!(test_response["matched"], false);

    let execution_response: Value = dispatch_urlpattern_value(
        "exec",
        &json!({ "id": pattern_handle_id, "input": "https://example.com/other/path" }),
    )
    .expect("exec");
    assert!(execution_response["result"].is_null());
}

#[test]
fn matches_regexp_constrained_named_group() {
    let compiled_response: Value = dispatch_urlpattern_value(
        "compile",
        &json!({ "input": { "pathname": "/users/:id(\\d+)" } }),
    )
    .expect("compile");
    let pattern_handle_id = compiled_response["id"].as_u64().expect("id");

    let matching_execution: Value = dispatch_urlpattern_value(
        "exec",
        &json!({ "id": pattern_handle_id, "input": "https://example.com/users/42" }),
    )
    .expect("exec match");
    assert_eq!(
        matching_execution["result"]["pathname"]["groups"]["id"],
        "42"
    );

    let non_matching_test: Value = dispatch_urlpattern_value(
        "test",
        &json!({ "id": pattern_handle_id, "input": "https://example.com/users/abc" }),
    )
    .expect("test non-match");
    assert_eq!(non_matching_test["matched"], false);
}

#[test]
fn rejects_invalid_pattern_and_unknown_handle() {
    let invalid_pattern = dispatch_urlpattern_value(
        "compile",
        &json!({ "input": { "pathname": "/users/:id([invalid" } }),
    );
    assert!(invalid_pattern.is_err());

    let missing_handle = dispatch_urlpattern_value(
        "test",
        &json!({ "id": 999_999, "input": "https://example.com/" }),
    );
    assert!(missing_handle.is_err());
}
