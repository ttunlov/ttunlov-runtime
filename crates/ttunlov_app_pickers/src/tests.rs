use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::Value;
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::{RpcRequest, encode_json_result};

use super::{
    AcceptExtensions, FilePickerAcceptType, PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE,
    build_portal_filters, file_uri_to_path, handle_app_pickers_request, parse_mock_paths,
};

static ENV_LOCK: Mutex<()> = Mutex::new(());

fn call_pickers_rpc(operation: &str, payload_json: &str) -> String {
    let result = RpcRequest::parse(operation, payload_json, &[])
        .and_then(|mut request| handle_app_pickers_request(&mut request));
    encode_json_result(result)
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
fn dispatch_rejects_unknown_operation_and_invalid_json() {
    let unknown_raw = call_pickers_rpc("does_not_exist", "{}");
    let unknown_json: Value = serde_json::from_str(&unknown_raw).expect("valid envelope json");
    assert_eq!(unknown_json["err"]["name"], "DialogError");

    let bad_json_raw = call_pickers_rpc("show_open_file_picker", "{invalid");
    let bad_json: Value = serde_json::from_str(&bad_json_raw).expect("valid envelope json");
    assert_eq!(bad_json["err"]["name"], "SyntaxError");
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

    let single_raw = call_pickers_rpc("show_open_file_picker", r#"{"multiple":false}"#);
    let single_json: Value = serde_json::from_str(&single_raw).expect("valid envelope json");
    let single_paths = single_json["ok"]["paths"].as_array().expect("paths array");
    assert_eq!(single_paths.len(), 1);
    assert_eq!(single_paths[0], "/tmp/alpha.txt");

    let multi_raw = call_pickers_rpc("show_open_file_picker", r#"{"multiple":true}"#);
    let multi_json: Value = serde_json::from_str(&multi_raw).expect("valid envelope json");
    let multi_paths = multi_json["ok"]["paths"].as_array().expect("paths array");
    assert_eq!(multi_paths.len(), 2);
    assert_eq!(multi_paths[0], "/tmp/alpha.txt");
    assert_eq!(multi_paths[1], "/tmp/beta.txt");

    let save_raw = call_pickers_rpc("show_save_file_picker", r#"{"suggestedName":"out.txt"}"#);
    let save_json: Value = serde_json::from_str(&save_raw).expect("valid envelope json");
    assert_eq!(save_json["ok"]["path"], "/tmp/alpha.txt");

    let dir_raw = call_pickers_rpc("show_directory_picker", "{}");
    let dir_json: Value = serde_json::from_str(&dir_raw).expect("valid envelope json");
    assert_eq!(dir_json["ok"]["path"], "/tmp/alpha.txt");

    // SAFETY: Restore process environment.
    unsafe {
        std::env::set_var(PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE, "CANCEL");
    }
    let cancel_raw = call_pickers_rpc("show_open_file_picker", "{}");
    let cancel_json: Value = serde_json::from_str(&cancel_raw).expect("valid envelope json");
    assert_eq!(cancel_json["err"]["name"], "AbortError");

    // SAFETY: Clean up mock variable.
    unsafe {
        std::env::remove_var(PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE);
    }
}
