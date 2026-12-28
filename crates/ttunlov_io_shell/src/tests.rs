use serde_json::json;
use ttunlov_interop::RpcRequest;

use crate::handle_io_shell_rpc;

#[test]
fn is_tty_handles_valid_and_invalid_stream_names() {
    for stream in ["stdin", "stdout", "stderr"] {
        let mut request = RpcRequest {
            operation: "is_tty",
            payload: json!({ "stream": stream }),
            bytes: &[],
        };
        let response = handle_io_shell_rpc(&mut request).expect("is_tty must succeed");
        assert!(response["isTTY"].is_boolean());
    }

    let mut invalid_request = RpcRequest {
        operation: "is_tty",
        payload: json!({ "stream": "invalid" }),
        bytes: &[],
    };
    let invalid = handle_io_shell_rpc(&mut invalid_request).expect_err("invalid stream must fail");
    assert_eq!(invalid.name, "TypeError");
}

#[test]
fn spawn_rejects_empty_and_missing_commands() {
    let mut empty_request = RpcRequest {
        operation: "spawn",
        payload: json!({ "command": "" }),
        bytes: &[],
    };
    let empty_error = handle_io_shell_rpc(&mut empty_request).expect_err("empty command must fail");
    assert_eq!(empty_error.name, "ShellError");

    let mut missing_request = RpcRequest {
        operation: "spawn",
        payload: json!({ "command": "/definitely/missing/ttunlov-binary" }),
        bytes: &[],
    };
    let missing_error =
        handle_io_shell_rpc(&mut missing_request).expect_err("missing binary must fail");
    assert_eq!(missing_error.name, "ShellError");
}

#[test]
fn rejects_unknown_operation() {
    let mut request = RpcRequest {
        operation: "unknown_op",
        payload: json!({}),
        bytes: &[],
    };
    let error = handle_io_shell_rpc(&mut request).expect_err("unknown operation must fail");
    assert_eq!(error.name, "TypeError");
}
