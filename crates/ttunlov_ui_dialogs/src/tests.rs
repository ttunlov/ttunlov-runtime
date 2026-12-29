use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{Value, json};
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_ui_window::global_window_manager;

static ENV_LOCK: Mutex<()> = Mutex::new(());

use ttunlov_interop::{RpcRequest, encode_json_result};

use super::{
    AcceptExtensions, DIALOG_MOCK_RESULT_ENVIRONMENT_VARIABLE, FilePickerAcceptType,
    MessageDialogButtons, MessageDialogResult, PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE,
    RUNTIME_HEADLESS_ENVIRONMENT_VARIABLE, build_portal_filters, file_uri_to_path,
    handle_ui_dialogs_request, normalize_dismissal, parse_mock_paths, parse_mock_result,
    validate_parent_window,
};

fn call_dialogs_rpc(operation: &str, payload_json: &str) -> String {
    let result = RpcRequest::parse(operation, payload_json, &[])
        .and_then(|mut request| handle_ui_dialogs_request(&mut request));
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
    assert!(validate_parent_window(None).is_ok());
    assert!(validate_parent_window(Some("disposed-window-id")).is_err());

    let window_id = {
        let mut manager = lock_unpoisoned(global_window_manager());
        let snapshot = manager.open_window(&json!({ "title": "Dialog Parent" }));
        snapshot["id"].as_str().expect("window id").to_owned()
    };
    assert!(validate_parent_window(Some(&window_id)).is_ok());

    {
        let mut manager = lock_unpoisoned(global_window_manager());
        let _ = manager.close_window(&window_id);
    }
    assert!(validate_parent_window(Some(&window_id)).is_err());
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

#[test]
fn parses_file_uri_including_percent_encoded_spaces() {
    let path = file_uri_to_path("file:///tmp/my%20folder/notes.txt").expect("valid file URI");
    assert_eq!(path, PathBuf::from("/tmp/my folder/notes.txt"));
}

#[test]
fn rejects_non_file_uri_schemes() {
    let error = file_uri_to_path("https://example.com/file.txt").expect_err("must reject https");
    assert_eq!(error.name, "TypeError");
}

#[test]
fn parses_mock_paths_for_colon_and_newline_separators() {
    let colon_paths = parse_mock_paths("/tmp/a.txt:/tmp/b.txt").expect("colon paths");
    assert_eq!(
        colon_paths,
        vec![PathBuf::from("/tmp/a.txt"), PathBuf::from("/tmp/b.txt")]
    );

    let newline_paths =
        parse_mock_paths("/tmp/first file.txt\n\n/tmp/second.txt\n").expect("newline paths");
    assert_eq!(
        newline_paths,
        vec![
            PathBuf::from("/tmp/first file.txt"),
            PathBuf::from("/tmp/second.txt")
        ]
    );
}

#[test]
fn mock_cancel_and_empty_return_abort_error() {
    assert_eq!(
        parse_mock_paths("CANCEL").expect_err("cancel").name,
        "AbortError"
    );
    assert_eq!(
        parse_mock_paths("  cancel  ")
            .expect_err("lowercase cancel")
            .name,
        "AbortError"
    );
    assert_eq!(
        parse_mock_paths("   ").expect_err("empty").name,
        "AbortError"
    );
}

#[test]
fn converts_accept_types_to_xdg_portal_filters() {
    let mut accept = std::collections::BTreeMap::new();
    accept.insert(
        "text/markdown".to_owned(),
        AcceptExtensions::Multiple(vec![".md".to_owned(), "markdown".to_owned()]),
    );
    let filters = build_portal_filters(&[FilePickerAcceptType {
        description: Some("Markdown documents".to_owned()),
        accept,
    }]);
    assert_eq!(filters.len(), 1);
    assert_eq!(filters[0].0, "Markdown documents");
    assert!(filters[0].1.contains(&(1, "text/markdown".to_owned())));
    assert!(filters[0].1.contains(&(0, "*.md".to_owned())));
    assert!(filters[0].1.contains(&(0, "*.markdown".to_owned())));
}

#[test]
fn dispatch_returns_raw_paths_and_honors_multiple_false() {
    let _guard = lock_unpoisoned(&ENV_LOCK);
    // SAFETY: Serialized by `ENV_LOCK`; restores environment variables before returning.
    unsafe {
        std::env::set_var(
            PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE,
            "/tmp/alpha.txt:/tmp/beta.txt",
        );
    }

    let single_raw = call_dialogs_rpc("show_open_file_picker", r#"{"multiple":false}"#);
    let single_json: Value = serde_json::from_str(&single_raw).expect("valid envelope json");
    let single_paths = single_json["ok"]["paths"].as_array().expect("paths array");
    assert_eq!(single_paths.len(), 1);
    assert_eq!(single_paths[0], "/tmp/alpha.txt");

    let multi_raw = call_dialogs_rpc("show_open_file_picker", r#"{"multiple":true}"#);
    let multi_json: Value = serde_json::from_str(&multi_raw).expect("valid envelope json");
    let multi_paths = multi_json["ok"]["paths"].as_array().expect("paths array");
    assert_eq!(multi_paths.len(), 2);
    assert_eq!(multi_paths[0], "/tmp/alpha.txt");
    assert_eq!(multi_paths[1], "/tmp/beta.txt");

    let save_raw = call_dialogs_rpc("show_save_file_picker", r#"{"suggestedName":"out.txt"}"#);
    let save_json: Value = serde_json::from_str(&save_raw).expect("valid envelope json");
    assert_eq!(save_json["ok"]["path"], "/tmp/alpha.txt");

    let dir_raw = call_dialogs_rpc("show_directory_picker", "{}");
    let dir_json: Value = serde_json::from_str(&dir_raw).expect("valid envelope json");
    assert_eq!(dir_json["ok"]["path"], "/tmp/alpha.txt");

    // SAFETY: Restore process environment.
    unsafe {
        std::env::set_var(PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE, "CANCEL");
    }
    let cancel_raw = call_dialogs_rpc("show_open_file_picker", "{}");
    let cancel_json: Value = serde_json::from_str(&cancel_raw).expect("valid envelope json");
    assert_eq!(cancel_json["err"]["name"], "AbortError");

    // SAFETY: Clean up mock variable.
    unsafe {
        std::env::remove_var(PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE);
    }
}
