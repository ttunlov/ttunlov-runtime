use std::fs;
use std::path::PathBuf;

use serde_json::Value;
use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::{InteropError, RpcRequest};

use super::{
    BaseDirectoryKind, dispatch_io_filesystem_binary_rpc, dispatch_io_filesystem_rpc,
    resolve_base_directory, ttunlov_register_io_filesystem,
};
#[cfg(target_os = "linux")]
use crate::watcher::create_platform_watcher;

fn dispatch(operation: &str, payload_json: &str) -> Result<Value, InteropError> {
    let mut request = RpcRequest::parse(operation, payload_json, &[]).expect("parse rpc request");
    dispatch_io_filesystem_rpc(&mut request)
}

fn dispatch_binary(
    operation: &str,
    payload_json: &str,
    bytes: &[u8],
) -> Result<Vec<u8>, InteropError> {
    let mut request =
        RpcRequest::parse(operation, payload_json, bytes).expect("parse binary rpc request");
    dispatch_io_filesystem_binary_rpc(&mut request)
}

fn decode_bytes_written(raw_json_bytes: &[u8]) -> u64 {
    let parsed: Value = serde_json::from_slice(raw_json_bytes).expect("parse binary json");
    parsed["bytesWritten"].as_u64().expect("bytesWritten")
}

fn create_test_directory(label: &str) -> PathBuf {
    let test_directory =
        std::env::temp_dir().join(format!("ttunlov_io_fs_{label}_{}", std::process::id()));
    let _ = fs::remove_dir_all(&test_directory);
    fs::create_dir_all(&test_directory).expect("create test directory");
    test_directory
}

#[test]
fn registers_io_filesystem_bindings() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry` is valid for the duration of the call.
    unsafe { ttunlov_register_io_filesystem(registry.as_raw_ptr()) };
    assert!(registry.contains("io_filesystem_call"));
    assert!(registry.contains("io_filesystem_binary_call"));
}

#[test]
fn resolves_base_directory_and_creates_it() {
    let directory_path = resolve_base_directory(BaseDirectoryKind::Cache).expect("cache dir");
    assert!(directory_path.exists());
    assert!(directory_path.is_dir());
}

#[test]
fn storage_estimate_and_persist_return_valid_payloads() {
    let estimate = dispatch("storage_estimate", "{}").expect("estimate");
    assert!(estimate["quota"].as_u64().unwrap_or(0) > 0);
    let persisted = dispatch("storage_persisted", "{}").expect("persisted");
    assert_eq!(persisted["persisted"].as_bool(), Some(true));
}

#[test]
fn disk_path_operations_cover_lifecycle_and_binary_io() {
    let test_directory = create_test_directory("disk_ops");
    let nested_directory = test_directory.join("nested/deep");
    let file_path = nested_directory.join("hello.txt");
    let copied_path = nested_directory.join("copy.txt");
    let renamed_path = nested_directory.join("renamed.txt");

    let _ = dispatch(
        "disk_create_directory",
        &serde_json::json!({ "path": nested_directory, "recursive": true }).to_string(),
    )
    .expect("create nested directory");

    let exists_before = dispatch(
        "disk_exists",
        &serde_json::json!({ "path": file_path }).to_string(),
    )
    .expect("exists before");
    assert_eq!(exists_before["exists"].as_bool(), Some(false));

    let write_response = dispatch_binary(
        "disk_write_bytes",
        &serde_json::json!({ "path": file_path, "create": true, "truncate": true }).to_string(),
        b"hello unified fs",
    )
    .expect("write bytes");
    assert_eq!(decode_bytes_written(&write_response), 16);

    let stat = dispatch(
        "disk_stat",
        &serde_json::json!({ "path": file_path }).to_string(),
    )
    .expect("stat file");
    assert_eq!(stat["kind"].as_str(), Some("file"));
    assert_eq!(stat["sizeBytes"].as_u64(), Some(16));

    let real_path = dispatch(
        "disk_real_path",
        &serde_json::json!({ "path": file_path }).to_string(),
    )
    .expect("real path");
    assert!(real_path["path"].as_str().is_some());

    let read_bytes = dispatch_binary(
        "disk_read_range",
        &serde_json::json!({ "path": file_path, "start": 6, "end": 13 }).to_string(),
        &[],
    )
    .expect("read range");
    assert_eq!(read_bytes, b"unified");

    let _ = dispatch(
        "disk_copy_file",
        &serde_json::json!({ "fromPath": file_path, "toPath": copied_path }).to_string(),
    )
    .expect("copy file");
    let _ = dispatch(
        "disk_rename",
        &serde_json::json!({ "fromPath": copied_path, "toPath": renamed_path }).to_string(),
    )
    .expect("rename file");

    let listing = dispatch(
        "disk_read_directory",
        &serde_json::json!({ "path": nested_directory }).to_string(),
    )
    .expect("read directory");
    let entries = listing["entries"].as_array().expect("entries array");
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0]["name"].as_str(), Some("hello.txt"));
    assert_eq!(entries[1]["name"].as_str(), Some("renamed.txt"));

    #[cfg(unix)]
    {
        let link_path = nested_directory.join("hello.link");
        let _ = dispatch(
            "disk_create_symbolic_link",
            &serde_json::json!({ "targetPath": file_path, "linkPath": link_path }).to_string(),
        )
        .expect("create symlink");
        let target = dispatch(
            "disk_read_symbolic_link",
            &serde_json::json!({ "path": link_path }).to_string(),
        )
        .expect("read symlink");
        assert_eq!(target["targetPath"].as_str(), file_path.to_str());
        let link_stat = dispatch(
            "disk_stat",
            &serde_json::json!({ "path": link_path, "followSymlinks": false }).to_string(),
        )
        .expect("stat symlink");
        assert_eq!(link_stat["kind"].as_str(), Some("symlink"));
        let _ = dispatch(
            "disk_set_permissions",
            &serde_json::json!({ "path": file_path, "mode": 0o640 }).to_string(),
        )
        .expect("set permissions");
        let _ = dispatch(
            "disk_remove",
            &serde_json::json!({ "path": link_path }).to_string(),
        )
        .expect("remove symlink");
    }

    let _ = dispatch(
        "disk_remove",
        &serde_json::json!({ "path": test_directory, "recursive": true }).to_string(),
    )
    .expect("remove directory recursively");
    assert!(!test_directory.exists());
}

#[test]
fn atomic_writable_stream_commits_and_aborts_cleanly() {
    let test_directory = create_test_directory("writable");
    let file_path = test_directory.join("note.txt");

    let opened = dispatch(
        "writable_open",
        &serde_json::json!({ "path": file_path }).to_string(),
    )
    .expect("open writable");
    let writer_id = opened["writerId"].as_u64().expect("writerId");
    let write_response = dispatch_binary(
        "writable_write",
        &serde_json::json!({ "writerId": writer_id }).to_string(),
        b"hello",
    )
    .expect("writable write");
    assert_eq!(decode_bytes_written(&write_response), 5);
    // Target must not exist before close() commits atomically.
    assert!(!file_path.exists());
    let _ = dispatch(
        "writable_close",
        &serde_json::json!({ "writerId": writer_id }).to_string(),
    )
    .expect("commit");
    assert_eq!(fs::read(&file_path).expect("read committed"), b"hello");

    // Abort must leave original file untouched.
    let aborted = dispatch(
        "writable_open",
        &serde_json::json!({ "path": file_path }).to_string(),
    )
    .expect("open second writable");
    let abort_writer_id = aborted["writerId"].as_u64().expect("writerId");
    let abort_write = dispatch_binary(
        "writable_write",
        &serde_json::json!({ "writerId": abort_writer_id }).to_string(),
        b"xyz",
    )
    .expect("writable write before abort");
    assert_eq!(decode_bytes_written(&abort_write), 3);
    let _ = dispatch(
        "writable_abort",
        &serde_json::json!({ "writerId": abort_writer_id }).to_string(),
    )
    .expect("abort");
    assert_eq!(fs::read(&file_path).expect("read unchanged"), b"hello");

    let _ = fs::remove_dir_all(&test_directory);
}

#[test]
fn open_file_handle_supports_random_access_and_rejects_after_close() {
    let test_directory = create_test_directory("file_handle");
    let file_path = test_directory.join("records.bin");

    let opened = dispatch(
        "file_open",
        &serde_json::json!({
            "path": file_path,
            "read": true,
            "write": true,
            "create": true
        })
        .to_string(),
    )
    .expect("open file");
    let file_id = opened["fileId"].as_u64().expect("fileId");
    let write_response = dispatch_binary(
        "file_write",
        &serde_json::json!({ "fileId": file_id, "offset": 0 }).to_string(),
        &[1, 2, 3, 4],
    )
    .expect("file write");
    assert_eq!(decode_bytes_written(&write_response), 4);
    let _ = dispatch(
        "file_sync",
        &serde_json::json!({ "fileId": file_id }).to_string(),
    )
    .expect("sync");
    let stat = dispatch(
        "file_stat",
        &serde_json::json!({ "fileId": file_id }).to_string(),
    )
    .expect("stat");
    assert_eq!(stat["kind"].as_str(), Some("file"));
    assert_eq!(stat["sizeBytes"].as_u64(), Some(4));

    let read_bytes = dispatch_binary(
        "file_read",
        &serde_json::json!({ "fileId": file_id, "offset": 1, "byteLength": 2 }).to_string(),
        &[],
    )
    .expect("file read");
    assert_eq!(read_bytes, [2, 3]);

    let _ = dispatch(
        "file_truncate",
        &serde_json::json!({ "fileId": file_id, "size": 2 }).to_string(),
    )
    .expect("truncate");
    let truncated_stat = dispatch(
        "file_stat",
        &serde_json::json!({ "fileId": file_id }).to_string(),
    )
    .expect("stat after truncate");
    assert_eq!(truncated_stat["sizeBytes"].as_u64(), Some(2));

    let _ = dispatch(
        "file_close",
        &serde_json::json!({ "fileId": file_id }).to_string(),
    )
    .expect("close");
    let after_close = dispatch(
        "file_stat",
        &serde_json::json!({ "fileId": file_id }).to_string(),
    )
    .expect_err("must reject after close");
    assert_eq!(after_close.name, "InvalidStateError");

    let _ = fs::remove_dir_all(&test_directory);
}

#[cfg(target_os = "linux")]
#[test]
fn linux_watcher_detects_created_and_modified_files_and_unobserves() {
    let test_directory = create_test_directory("watch");

    let mut watcher = create_platform_watcher().expect("create platform watcher");
    watcher
        .observe(&test_directory, true)
        .expect("observe directory");
    fs::write(test_directory.join("hello.txt"), b"watch me").expect("write watched file");

    let records = watcher.poll_records();
    assert_ne!(records, []);
    assert!(
        records
            .iter()
            .any(|record| { record.relative_path_components == vec!["hello.txt".to_owned()] })
    );
    watcher.unobserve(&test_directory);
    fs::write(test_directory.join("ignored.txt"), b"ignored").expect("write unwatched file");
    assert!(watcher.poll_records().is_empty());
    watcher.disconnect();

    let _ = fs::remove_dir_all(&test_directory);
}
