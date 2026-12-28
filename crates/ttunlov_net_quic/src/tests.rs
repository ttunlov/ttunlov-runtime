use super::*;
use serde_json::Value;

fn parse_rpc_response(raw: &str) -> Value {
    serde_json::from_str(raw).expect("RPC response is valid JSON")
}

#[test]
fn rejects_invalid_operation_name() {
    let response = dispatch_net_quic_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown net_quic_call operation"));
}

#[test]
fn rejects_malformed_serve_and_connect_payloads() {
    let serve = parse_rpc_response(&dispatch_net_quic_rpc("serve", "{bad json"));
    assert_eq!(serve["err"]["name"], "SyntaxError");

    let connect = parse_rpc_response(&dispatch_net_quic_rpc("connect", "{bad json"));
    assert_eq!(connect["err"]["name"], "SyntaxError");
}

#[test]
fn rejects_operations_on_unknown_connection_and_closes_safely() {
    let (_, send_datagram_error) = dispatch_net_quic_binary_rpc(
        "send_datagram",
        &json!({ "connectionId": 999_999, "requestId": 1 }).to_string(),
        b"hi",
    )
    .expect_err("unknown connection should fail");
    let send_datagram = parse_rpc_response(&send_datagram_error);
    assert_eq!(send_datagram["err"]["name"], "QUICStreamError");

    let read_datagram = parse_rpc_response(&dispatch_net_quic_rpc(
        "read_datagram",
        &json!({ "connectionId": 999_999, "requestId": 2 }).to_string(),
    ));
    assert_eq!(read_datagram["err"]["name"], "QUICStreamError");

    let close_connection = parse_rpc_response(&dispatch_net_quic_rpc(
        "close_connection",
        &json!({ "connectionId": 999_999 }).to_string(),
    ));
    assert_eq!(close_connection["ok"]["closed"], true);

    let close_server = parse_rpc_response(&dispatch_net_quic_rpc(
        "close_server",
        &json!({ "serverId": 999_999 }).to_string(),
    ));
    assert_eq!(close_server["ok"]["closed"], true);
}

#[test]
fn rejects_invalid_tls_pem_and_alpn_config_for_quic() {
    let serve = parse_rpc_response(&dispatch_net_quic_rpc(
        "serve",
        &json!({
            "requestId": 10,
            "hostname": "127.0.0.1",
            "port": 0,
            "tls": {
                "certPEM": "not-a-valid-pem",
                "keyPEM": "not-a-valid-key",
                "alpnProtocols": ["h3"]
            }
        })
        .to_string(),
    ));
    assert_eq!(serve["err"]["name"], "TLSError");

    let connect = parse_rpc_response(&dispatch_net_quic_rpc(
        "connect",
        &json!({
            "requestId": 11,
            "hostname": "127.0.0.1",
            "port": 443,
            "tls": {
                "alpnProtocols": ["h3"],
                "caCertsPEM": ["not-a-valid-ca-pem"]
            }
        })
        .to_string(),
    ));
    assert_eq!(connect["err"]["name"], "TLSError");
}
