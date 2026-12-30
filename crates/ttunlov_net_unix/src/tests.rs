use super::*;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
#[cfg(unix)]
use ttunlov_interop::encode_hexadecimal;

static SOCKET_COUNTER: AtomicU64 = AtomicU64::new(0);
static EVENT_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn parse_rpc_response(raw: &str) -> Value {
    serde_json::from_str(raw).expect("RPC response is valid JSON")
}

fn temporary_socket_path(label: &str) -> PathBuf {
    let sequence = SOCKET_COUNTER.fetch_add(1, Ordering::Relaxed);
    let process_id = std::process::id();
    std::env::temp_dir().join(format!(
        "ttunlov-net-unix-{process_id}-{sequence}-{label}.sock"
    ))
}

#[cfg(unix)]
fn wait_for_event(buffered: &mut Vec<Value>, predicate: impl Fn(&Value) -> bool) -> Value {
    let deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < deadline {
        if let Some(position) = buffered.iter().position(&predicate) {
            return buffered.remove(position);
        }
        let drained = parse_rpc_response(&EVENT_QUEUE.drain_json_array());
        if let Some(events) = drained.as_array() {
            buffered.extend(events.iter().cloned());
        }
        if let Some(position) = buffered.iter().position(&predicate) {
            return buffered.remove(position);
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    panic!("timed out waiting for expected Unix socket event; buffered: {buffered:?}");
}

#[test]
fn register_net_unix_accepts_null_registry() {
    // SAFETY: Null registry pointer is explicitly documented as a safe no-op.
    unsafe {
        ttunlov_register_net_unix(std::ptr::null_mut());
    }
}

#[test]
fn register_net_unix_binds_both_json_and_binary_channels() {
    let mut registry = ttunlov_host_runtime::NativeRegistry::new();
    let registry_pointer = (&raw mut registry).cast::<std::ffi::c_void>();
    // SAFETY: `registry` is live and exclusively borrowed for the duration of registration.
    unsafe {
        ttunlov_register_net_unix(registry_pointer);
    }
    assert!(
        registry
            .iter_string_rpc()
            .any(|(binding_name, _, _)| binding_name == "net_unix_call")
    );
    assert!(
        registry
            .iter_binary_rpc()
            .any(|(binding_name, _, _)| binding_name == "net_unix_binary_call")
    );
}

#[test]
fn rejects_unknown_rpc_operations() {
    let json_response = dispatch_net_unix_rpc("unknown_op", "{}");
    assert!(json_response.contains("Unknown net_unix_call operation"));

    let binary_response = dispatch_net_unix_binary_rpc("unknown_op", "{}", b"");
    assert!(
        binary_response
            .expect_err("unknown binary operation")
            .1
            .contains("Unknown net_unix_binary_call operation")
    );
}

#[test]
fn drain_events_returns_events_array() {
    let _test_guard = EVENT_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let response = parse_rpc_response(&EVENT_QUEUE.drain_json_array());
    assert!(response.is_array());
}

#[cfg(unix)]
#[test]
fn rejects_empty_socket_path() {
    let serve_response = parse_rpc_response(&dispatch_net_unix_rpc(
        "serve",
        &json!({ "path": "" }).to_string(),
    ));
    assert_eq!(serve_response["err"]["name"], "TypeError");

    let connect_response = parse_rpc_response(&dispatch_net_unix_rpc(
        "connect",
        &json!({ "path": "", "requestId": 1 }).to_string(),
    ));
    assert_eq!(connect_response["err"]["name"], "TypeError");
}

#[cfg(unix)]
#[test]
fn rejects_malformed_and_unknown_handle_requests() {
    let malformed = parse_rpc_response(&dispatch_net_unix_rpc("serve", "{bad json"));
    assert_eq!(malformed["err"]["name"], "SyntaxError");

    let read_response = parse_rpc_response(&dispatch_net_unix_rpc(
        "read",
        &json!({ "connectionId": 999_999, "requestId": 1 }).to_string(),
    ));
    assert!(
        read_response["err"]["message"]
            .as_str()
            .unwrap_or("")
            .contains("closed")
    );

    let write_response = dispatch_net_unix_binary_rpc(
        "write",
        &json!({ "connectionId": 999_999, "requestId": 2 }).to_string(),
        b"hi",
    );
    assert!(
        write_response
            .expect_err("unknown connection")
            .1
            .contains("closed")
    );
}

#[cfg(unix)]
#[test]
fn connect_to_missing_socket_emits_unix_connect_error() {
    let _test_guard = EVENT_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let missing_path = temporary_socket_path("missing");
    let _ = std::fs::remove_file(&missing_path);

    let mut buffered_events = Vec::new();
    let connect_response = parse_rpc_response(&dispatch_net_unix_rpc(
        "connect",
        &json!({
            "path": missing_path.to_string_lossy(),
            "requestId": 2001
        })
        .to_string(),
    ));
    assert!(connect_response["ok"].is_object());

    let connect_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "connect_result" && event["requestId"] == 2001
    });
    assert_eq!(connect_event["error"]["name"], "UnixConnectError");
    assert!(connect_event["error"]["message"].as_str().is_some());
}

#[cfg(unix)]
fn assert_unix_echo_round_trip(
    buffered_events: &mut Vec<serde_json::Value>,
    client_connection_id: u64,
    server_connection_id: u64,
) {
    // Client writes payload to server.
    let message = b"hello unix socket";
    let expected_hex = encode_hexadecimal(message);
    let write_outcome = dispatch_net_unix_binary_rpc(
        "write",
        &json!({
            "connectionId": client_connection_id,
            "requestId": 3002
        })
        .to_string(),
        message,
    );
    assert!(write_outcome.is_ok());

    let write_event = wait_for_event(buffered_events, |event| {
        event["type"] == "write_result" && event["requestId"] == 3002
    });
    assert!(write_event.get("error").is_none());

    // Server reads payload.
    let read_response = parse_rpc_response(&dispatch_net_unix_rpc(
        "read",
        &json!({
            "connectionId": server_connection_id,
            "requestId": 3003
        })
        .to_string(),
    ));
    assert!(read_response["ok"].is_object());

    let read_event = wait_for_event(buffered_events, |event| {
        event["type"] == "read_result" && event["requestId"] == 3003
    });
    assert_eq!(read_event["done"], false);
    assert_eq!(read_event["hex"].as_str(), Some(expected_hex.as_str()));

    // Client half-closes write side; server observes EOF.
    let shutdown_response = parse_rpc_response(&dispatch_net_unix_rpc(
        "shutdown_write",
        &json!({
            "connectionId": client_connection_id,
            "requestId": 3004
        })
        .to_string(),
    ));
    assert!(shutdown_response["ok"].is_object());

    let shutdown_event = wait_for_event(buffered_events, |event| {
        event["type"] == "write_result" && event["requestId"] == 3004
    });
    assert!(shutdown_event.get("error").is_none());

    let eof_read_response = parse_rpc_response(&dispatch_net_unix_rpc(
        "read",
        &json!({
            "connectionId": server_connection_id,
            "requestId": 3005
        })
        .to_string(),
    ));
    assert!(eof_read_response["ok"].is_object());

    let eof_event = wait_for_event(buffered_events, |event| {
        event["type"] == "read_result" && event["requestId"] == 3005
    });
    assert_eq!(eof_event["done"], true);
}

#[cfg(unix)]
#[test]
fn echo_round_trip_permissions_and_socket_cleanup() {
    let _test_guard = EVENT_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let socket_path = temporary_socket_path("echo");
    let _ = std::fs::remove_file(&socket_path);
    let socket_path_string = socket_path.to_string_lossy().into_owned();

    let mut buffered_events = Vec::new();
    let serve_response = parse_rpc_response(&dispatch_net_unix_rpc(
        "serve",
        &json!({
            "path": socket_path_string,
            "permissions": 0o600
        })
        .to_string(),
    ));
    let server_id = serve_response["ok"]["serverId"].as_u64().expect("serverId");
    assert_eq!(
        serve_response["ok"]["path"].as_str(),
        Some(socket_path_string.as_str())
    );
    assert!(socket_path.exists());

    let metadata = std::fs::metadata(&socket_path).expect("socket metadata");
    let file_mode = metadata.permissions().mode() & 0o777;
    assert_eq!(file_mode, 0o600);

    let connect_response = parse_rpc_response(&dispatch_net_unix_rpc(
        "connect",
        &json!({
            "path": socket_path_string,
            "requestId": 3001
        })
        .to_string(),
    ));
    assert!(connect_response["ok"].is_object());

    let connect_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "connect_result" && event["requestId"] == 3001
    });
    let client_connection_id = connect_event["connectionId"]
        .as_u64()
        .expect("client connectionId");
    assert_eq!(
        connect_event["path"].as_str(),
        Some(socket_path_string.as_str())
    );

    let accept_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "accept" && event["serverId"] == server_id
    });
    let server_connection_id = accept_event["connectionId"]
        .as_u64()
        .expect("server connectionId");
    assert_eq!(
        accept_event["path"].as_str(),
        Some(socket_path_string.as_str())
    );

    assert_unix_echo_round_trip(
        &mut buffered_events,
        client_connection_id,
        server_connection_id,
    );

    // Clean up connections and server; verify socket file removal.
    let close_client = parse_rpc_response(&dispatch_net_unix_rpc(
        "close_connection",
        &json!({ "connectionId": client_connection_id }).to_string(),
    ));
    assert!(close_client["ok"].is_object());

    let close_accepted = parse_rpc_response(&dispatch_net_unix_rpc(
        "close_connection",
        &json!({ "connectionId": server_connection_id }).to_string(),
    ));
    assert!(close_accepted["ok"].is_object());

    let close_server = parse_rpc_response(&dispatch_net_unix_rpc(
        "close_server",
        &json!({ "serverId": server_id }).to_string(),
    ));
    assert!(close_server["ok"].is_object());
    assert!(!socket_path.exists());
}
