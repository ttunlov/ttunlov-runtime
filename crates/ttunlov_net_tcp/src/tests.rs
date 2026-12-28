use super::*;
use std::time::{Duration, Instant};
use ttunlov_interop::encode_hexadecimal;

fn parse_rpc_response(raw: &str) -> Value {
    serde_json::from_str(raw).expect("RPC response is valid JSON")
}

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
    panic!("timed out waiting for expected TCP event; buffered: {buffered:?}");
}

#[test]
fn parse_client_tls_option_accepts_bool_and_object() {
    assert!(parse_client_tls_option(None).expect("none").is_none());
    assert!(
        parse_client_tls_option(Some(Value::Bool(false)))
            .expect("false")
            .is_none()
    );
    assert!(
        parse_client_tls_option(Some(Value::Bool(true)))
            .expect("true")
            .is_some()
    );
    let parsed = parse_client_tls_option(Some(json!({ "serverName": "localhost" })))
        .expect("object")
        .expect("some");
    assert_eq!(parsed.server_name.as_deref(), Some("localhost"));
}

#[test]
fn rejects_unknown_rpc_operation() {
    let response = dispatch_net_tcp_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown net_tcp_call operation"));
}

#[test]
fn rejects_malformed_serve_and_connect_payloads() {
    let serve = parse_rpc_response(&dispatch_net_tcp_rpc("serve", "{bad json"));
    assert_eq!(serve["err"]["name"], "SyntaxError");

    let connect = parse_rpc_response(&dispatch_net_tcp_rpc("connect", "{bad json"));
    assert_eq!(connect["err"]["name"], "SyntaxError");
}

#[test]
fn rejects_read_and_write_on_unknown_connection_handle() {
    let read_response = parse_rpc_response(&dispatch_net_tcp_rpc(
        "read_chunk",
        &json!({ "connectionId": 999_999, "requestId": 1 }).to_string(),
    ));
    assert!(
        read_response["err"]["message"]
            .as_str()
            .unwrap_or("")
            .contains("closed")
    );

    let write_response = dispatch_net_tcp_binary_rpc(
        "write_chunk",
        &json!({ "connectionId": 999_999, "requestId": 2 }).to_string(),
        b"hi",
    );
    assert!(
        write_response
            .expect_err("unknown connection")
            .1
            .contains("closed")
    );

    let close_connection = parse_rpc_response(&dispatch_net_tcp_rpc(
        "close_connection",
        &json!({ "connectionId": 999_999 }).to_string(),
    ));
    assert_eq!(close_connection["ok"]["closed"], true);

    let close_server = parse_rpc_response(&dispatch_net_tcp_rpc(
        "close_server",
        &json!({ "serverId": 999_999 }).to_string(),
    ));
    assert_eq!(close_server["ok"]["closed"], true);
}

#[test]
fn loopback_bind_connect_write_read_and_close_round_trip() {
    // Arrange: bind ephemeral loopback server.
    let mut buffered_events = Vec::new();
    let serve_response = parse_rpc_response(&dispatch_net_tcp_rpc(
        "serve",
        &json!({ "requestId": 1001, "hostname": "127.0.0.1", "port": 0 }).to_string(),
    ));
    assert_eq!(serve_response["ok"]["scheduled"], true);

    let serve_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "serve_result" && event["requestId"] == 1001
    });
    let server_id = serve_event["serverId"].as_u64().expect("serverId");
    let port = serve_event["port"].as_u64().expect("port");
    assert!(port > 0);

    // Act: connect client, accept server-side connection, write payload, read it back.
    let connect_response = parse_rpc_response(&dispatch_net_tcp_rpc(
        "connect",
        &json!({ "requestId": 1002, "hostname": "127.0.0.1", "port": port }).to_string(),
    ));
    assert_eq!(connect_response["ok"]["scheduled"], true);

    let connect_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "connect_result" && event["requestId"] == 1002
    });
    let client_id = connect_event["connectionId"]
        .as_u64()
        .expect("client connectionId");

    let accept_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "connection_accepted" && event["serverId"] == server_id
    });
    let accepted_id = accept_event["connectionId"]
        .as_u64()
        .expect("accepted connectionId");

    let payload_hex = encode_hexadecimal(b"hello tcp");
    let write_response = dispatch_net_tcp_binary_rpc(
        "write_chunk",
        &json!({ "connectionId": client_id, "requestId": 1003 }).to_string(),
        b"hello tcp",
    );
    assert!(write_response.is_ok());
    let write_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "write_result" && event["requestId"] == 1003
    });
    assert_eq!(write_event["ok"], true);

    let read_response = parse_rpc_response(&dispatch_net_tcp_rpc(
        "read_chunk",
        &json!({ "connectionId": accepted_id, "requestId": 1004 }).to_string(),
    ));
    assert_eq!(read_response["ok"]["scheduled"], true);
    let read_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "read_result" && event["requestId"] == 1004
    });

    // Assert: payload matches and handles close cleanly.
    assert_eq!(read_event["done"], false);
    assert_eq!(read_event["hex"].as_str(), Some(payload_hex.as_str()));

    let _ = dispatch_net_tcp_rpc(
        "close_connection",
        &json!({ "connectionId": client_id }).to_string(),
    );
    let _ = dispatch_net_tcp_rpc(
        "close_connection",
        &json!({ "connectionId": accepted_id }).to_string(),
    );
    let close_server = parse_rpc_response(&dispatch_net_tcp_rpc(
        "close_server",
        &json!({ "serverId": server_id }).to_string(),
    ));
    assert_eq!(close_server["ok"]["closed"], true);
}
