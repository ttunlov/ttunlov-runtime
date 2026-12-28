use super::*;
use serde_json::Value;
use std::time::{Duration, Instant};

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
    panic!("timed out waiting for expected UDP event; buffered: {buffered:?}");
}

#[test]
fn rejects_invalid_operation_name() {
    let response = dispatch_net_udp_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown net_udp_call operation"));
}

#[test]
fn rejects_malformed_serve_and_send_payloads() {
    let serve = parse_rpc_response(&dispatch_net_udp_rpc("serve", "{bad json"));
    assert_eq!(serve["err"]["name"], "SyntaxError");

    let (_, send_error) =
        dispatch_net_udp_binary_rpc("send", "{bad json", b"").expect_err("malformed send JSON");
    let send = parse_rpc_response(&send_error);
    assert_eq!(send["err"]["name"], "SyntaxError");
}

#[test]
fn rejects_send_on_unknown_socket_and_closes_unknown_socket_safely() {
    let (_, send_error) = dispatch_net_udp_binary_rpc(
        "send",
        &json!({
            "socketId": 999_999,
            "requestId": 1,
            "targetHostname": "127.0.0.1",
            "targetPort": 9
        })
        .to_string(),
        b"hi",
    )
    .expect_err("unknown socket should fail");
    let send = parse_rpc_response(&send_error);
    assert_eq!(send["err"]["name"], "UDPSendError");

    let close = parse_rpc_response(&dispatch_net_udp_rpc(
        "close_socket",
        &json!({ "socketId": 999_999 }).to_string(),
    ));
    assert_eq!(close["ok"]["closed"], true);
}

#[test]
fn loopback_bind_send_receive_and_close_round_trip() {
    // Arrange: bind two ephemeral UDP sockets on loopback.
    let mut buffered_events = Vec::new();
    let receiver_serve = parse_rpc_response(&dispatch_net_udp_rpc(
        "serve",
        &json!({ "requestId": 2001, "hostname": "127.0.0.1", "port": 0 }).to_string(),
    ));
    assert_eq!(receiver_serve["ok"]["scheduled"], true);
    let receiver_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "serve_result" && event["requestId"] == 2001
    });
    let receiver_id = receiver_event["socketId"]
        .as_u64()
        .expect("receiver socketId");
    let receiver_port = receiver_event["port"].as_u64().expect("receiver port");
    assert!(receiver_port > 0);

    let sender_serve = parse_rpc_response(&dispatch_net_udp_rpc(
        "serve",
        &json!({ "requestId": 2002, "hostname": "127.0.0.1", "port": 0 }).to_string(),
    ));
    assert_eq!(sender_serve["ok"]["scheduled"], true);
    let sender_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "serve_result" && event["requestId"] == 2002
    });
    let sender_id = sender_event["socketId"].as_u64().expect("sender socketId");
    let sender_port = sender_event["port"].as_u64().expect("sender port");

    // Act: send a datagram from sender to receiver.
    let payload_hex = encode_hexadecimal(b"hello udp");
    let send_response = dispatch_net_udp_binary_rpc(
        "send",
        &json!({
            "socketId": sender_id,
            "requestId": 2003,
            "targetHostname": "127.0.0.1",
            "targetPort": receiver_port
        })
        .to_string(),
        b"hello udp",
    )
    .expect("binary send should schedule");
    assert!(send_response.is_empty());

    let send_result = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "send_result" && event["requestId"] == 2003
    });
    assert_eq!(send_result["ok"], true);

    let datagram_event = wait_for_event(&mut buffered_events, |event| {
        event["type"] == "datagram" && event["socketId"] == receiver_id
    });

    // Assert: datagram bytes and remote port match, then close both sockets.
    assert_eq!(datagram_event["hex"].as_str(), Some(payload_hex.as_str()));
    assert_eq!(datagram_event["remotePort"].as_u64(), Some(sender_port));

    let close_sender = parse_rpc_response(&dispatch_net_udp_rpc(
        "close_socket",
        &json!({ "socketId": sender_id }).to_string(),
    ));
    let close_receiver = parse_rpc_response(&dispatch_net_udp_rpc(
        "close_socket",
        &json!({ "socketId": receiver_id }).to_string(),
    ));
    assert_eq!(close_sender["ok"]["closed"], true);
    assert_eq!(close_receiver["ok"]["closed"], true);
}
