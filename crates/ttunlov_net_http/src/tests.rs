use super::*;
use serde_json::Value;
use std::time::{Duration, Instant};

fn parse_rpc_response(raw: &str) -> Value {
    serde_json::from_str(raw).expect("RPC response is valid JSON")
}

fn wait_for_event(predicate: impl Fn(&Value) -> bool) -> Value {
    let deadline = Instant::now() + Duration::from_secs(3);
    let mut buffered = Vec::new();
    while Instant::now() < deadline {
        let drained = parse_rpc_response(&EVENT_QUEUE.drain_json_array());
        let events = drained.as_array().cloned().unwrap_or_default();
        for event in events {
            if predicate(&event) {
                return event;
            }
            buffered.push(event);
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    panic!("timed out waiting for expected HTTP event; saw: {buffered:?}");
}

#[test]
fn injects_alt_svc_only_when_missing() {
    let injected = build_response_headers(&[], Some(8443));
    assert_eq!(
        injected
            .get(http::header::ALT_SVC)
            .and_then(|value| value.to_str().ok()),
        Some("h3=\":8443\"; ma=86400")
    );

    let custom = vec![HttpHeaderPair {
        name: "Alt-Svc".to_owned(),
        value: "clear".to_owned(),
    }];
    let preserved = build_response_headers(&custom, Some(8443));
    assert_eq!(
        preserved
            .get(http::header::ALT_SVC)
            .and_then(|value| value.to_str().ok()),
        Some("clear")
    );
}

#[test]
fn rejects_unknown_rpc_operation() {
    let response = dispatch_net_http_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown net_http_call operation"));
}

#[test]
fn rejects_malformed_serve_and_respond_payloads() {
    let serve = parse_rpc_response(&dispatch_net_http_rpc("serve", "{bad json"));
    assert_eq!(serve["err"]["name"], "SyntaxError");

    let respond = parse_rpc_response(&dispatch_net_http_rpc("respond_start", "{bad json"));
    assert_eq!(respond["err"]["name"], "SyntaxError");
}

#[test]
fn rejects_respond_on_unknown_exchange_and_closes_unknown_server_safely() {
    let respond_start = parse_rpc_response(&dispatch_net_http_rpc(
        "respond_start",
        &json!({ "exchangeId": 999_999, "status": 200 }).to_string(),
    ));
    assert!(
        respond_start["err"]["message"]
            .as_str()
            .unwrap_or("")
            .contains("Unknown HTTP exchange handle")
    );

    let (_, respond_chunk_envelope) = dispatch_net_http_binary_rpc(
        "respond_chunk",
        &json!({ "exchangeId": 999_999 }).to_string(),
        b"hi",
    )
    .expect_err("unknown exchange handle should fail");
    let respond_chunk = parse_rpc_response(&respond_chunk_envelope);
    assert_eq!(respond_chunk["err"]["name"], "Error");

    let close_server = parse_rpc_response(&dispatch_net_http_rpc(
        "close_server",
        &json!({ "serverId": 999_999 }).to_string(),
    ));
    assert_eq!(close_server["ok"]["closed"], true);
}

#[test]
fn loopback_bind_plaintext_server_and_close_cleanly() {
    let serve_response = parse_rpc_response(&dispatch_net_http_rpc(
        "serve",
        &json!({ "requestId": 3001, "hostname": "127.0.0.1", "port": 0 }).to_string(),
    ));
    assert_eq!(serve_response["ok"]["scheduled"], true);

    let serve_event =
        wait_for_event(|event| event["type"] == "serve_result" && event["requestId"] == 3001);
    let server_id = serve_event["serverId"].as_u64().expect("serverId");
    let port = serve_event["port"].as_u64().expect("port");
    assert_eq!(serve_event["hostname"].as_str(), Some("127.0.0.1"));
    assert!(port > 0);

    let close_response = parse_rpc_response(&dispatch_net_http_rpc(
        "close_server",
        &json!({ "serverId": server_id }).to_string(),
    ));
    assert_eq!(close_response["ok"]["closed"], true);
}
