use std::sync::Mutex;

use serde_json::Value;
use ttunlov_host_runtime::lock_unpoisoned;

static ENV_LOCK: Mutex<()> = Mutex::new(());

use ttunlov_interop::{RpcRequest, encode_json_result};

use super::{
    DIALOG_MOCK_RESULT_ENVIRONMENT_VARIABLE, MessageDialogButtons, MessageDialogResult,
    RUNTIME_HEADLESS_ENVIRONMENT_VARIABLE, handle_app_dialogs_request, normalize_dismissal,
    parse_mock_result, validate_parent_window,
};

fn call_dialogs_rpc(operation: &str, payload_json: &str) -> String {
    let result = RpcRequest::parse(operation, payload_json, &[])
        .and_then(|mut request| handle_app_dialogs_request(&mut request));
    encode_json_result(result)
}

#[test]
fn normalizes_dismissal_for_all_button_presets() {
    assert_eq!(
        normalize_dismissal(MessageDialogButtons::Ok),
        MessageDialogResult::Ok
    );
    assert_eq!(
        normalize_dismissal(MessageDialogButtons::OkCancel),
        MessageDialogResult::Cancel
    );
    assert_eq!(
        normalize_dismissal(MessageDialogButtons::YesNo),
        MessageDialogResult::No
    );
    assert_eq!(
        normalize_dismissal(MessageDialogButtons::YesNoCancel),
        MessageDialogResult::Cancel
    );
}

#[test]
fn parses_mock_results_and_blitz_fallback_prefix() {
    let ok = parse_mock_result("ok", MessageDialogButtons::OkCancel).expect("ok mock");
    assert_eq!(ok.result, MessageDialogResult::Ok);
    assert_eq!(ok.backend, "mock");

    let escape = parse_mock_result("escape", MessageDialogButtons::YesNo).expect("escape mock");
    assert_eq!(escape.result, MessageDialogResult::No);
    assert_eq!(escape.backend, "mock");

    let close = parse_mock_result("close", MessageDialogButtons::OkCancel).expect("close mock");
    assert_eq!(close.result, MessageDialogResult::Cancel);
    assert_eq!(close.backend, "mock");

    let fallback = parse_mock_result("blitz-fallback:yes", MessageDialogButtons::YesNoCancel)
        .expect("fallback mock");
    assert_eq!(fallback.result, MessageDialogResult::Yes);
    assert_eq!(fallback.backend, "blitz-fallback");

    let fallback_escape =
        parse_mock_result("blitz-fallback:escape", MessageDialogButtons::YesNoCancel)
            .expect("fallback escape mock");
    assert_eq!(fallback_escape.result, MessageDialogResult::Cancel);
    assert_eq!(fallback_escape.backend, "blitz-fallback");

    assert!(parse_mock_result("invalid", MessageDialogButtons::Ok).is_err());
}

#[test]
fn validates_parent_window_liveness() {
    fn test_window_exists(window_id: u64) -> bool {
        window_id == 42
    }

    ttunlov_host_runtime::set_window_exists_hook(Some(test_window_exists));
    assert!(validate_parent_window(None).is_ok());
    assert!(validate_parent_window(Some("disposed-window-id")).is_err());
    assert!(validate_parent_window(Some("win-042")).is_err());
    assert!(validate_parent_window(Some("win-42")).is_ok());

    ttunlov_host_runtime::set_window_exists_hook(None);
    assert!(validate_parent_window(Some("win-42")).is_err());
}

#[test]
fn dispatch_handles_mock_results_and_headless_error() {
    let _guard = lock_unpoisoned(&ENV_LOCK);
    // SAFETY: Serialized by `ENV_LOCK`; restores environment variables before returning.
    unsafe {
        std::env::set_var(DIALOG_MOCK_RESULT_ENVIRONMENT_VARIABLE, "blitz-fallback:ok");
    }

    let ok_raw = call_dialogs_rpc(
        "show_message_dialog",
        r#"{"title":"Notice","message":"Saved.","buttons":"okCancel"}"#,
    );
    let ok_json: Value = serde_json::from_str(&ok_raw).expect("valid envelope json");
    assert_eq!(ok_json["ok"]["result"], "ok");
    assert_eq!(ok_json["ok"]["backend"], "blitz-fallback");

    // SAFETY: Clear mock and force headless mode.
    unsafe {
        std::env::remove_var(DIALOG_MOCK_RESULT_ENVIRONMENT_VARIABLE);
        std::env::set_var(RUNTIME_HEADLESS_ENVIRONMENT_VARIABLE, "1");
    }

    let headless_raw = call_dialogs_rpc(
        "show_message_dialog",
        r#"{"title":"Notice","message":"Headless check"}"#,
    );
    let headless_json: Value = serde_json::from_str(&headless_raw).expect("valid envelope json");
    assert_eq!(headless_json["err"]["name"], "DialogError");

    // SAFETY: Restore environment.
    unsafe {
        std::env::remove_var(RUNTIME_HEADLESS_ENVIRONMENT_VARIABLE);
    }
}

#[test]
fn dispatch_rejects_unknown_operation_and_invalid_json() {
    let unknown_raw = call_dialogs_rpc("does_not_exist", "{}");
    let unknown_json: Value = serde_json::from_str(&unknown_raw).expect("valid envelope json");
    assert_eq!(unknown_json["err"]["name"], "DialogError");

    let bad_json_raw = call_dialogs_rpc("show_message_dialog", "{invalid");
    let bad_json: Value = serde_json::from_str(&bad_json_raw).expect("valid envelope json");
    assert_eq!(bad_json["err"]["name"], "SyntaxError");
}

#[test]
fn dispatch_validates_text_input_and_color_picker_headless() {
    let _guard = lock_unpoisoned(&ENV_LOCK);
    // SAFETY: Serialized by `ENV_LOCK`; restores environment variables before returning.
    unsafe {
        std::env::set_var(RUNTIME_HEADLESS_ENVIRONMENT_VARIABLE, "1");
    }

    let input_raw = call_dialogs_rpc(
        "show_text_input",
        r#"{"title":"Name","message":"Enter name:","mode":"singleLine"}"#,
    );
    let input_json: Value = serde_json::from_str(&input_raw).expect("valid envelope json");
    assert_eq!(input_json["err"]["name"], "DialogError");

    let color_raw = call_dialogs_rpc(
        "show_color_picker",
        r#"{"title":"Color","red":64,"green":128,"blue":255}"#,
    );
    let color_json: Value = serde_json::from_str(&color_raw).expect("valid envelope json");
    assert_eq!(color_json["err"]["name"], "DialogError");

    // SAFETY: Restore environment.
    unsafe {
        std::env::remove_var(RUNTIME_HEADLESS_ENVIRONMENT_VARIABLE);
    }
}
