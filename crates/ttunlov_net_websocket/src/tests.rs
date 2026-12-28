use super::*;

#[test]
fn rejects_invalid_exchange_upgrade_with_typed_error() {
    let response = dispatch_net_websocket_rpc(
        "upgrade",
        r#"{"exchangeId":999999,"acceptKey":"s3pPLMBiTxaQ9kYGzzhZRbK+xOo="}"#,
    );
    assert!(response.contains("WebSocketUpgradeError"));
}

#[test]
fn rejects_unknown_rpc_operation() {
    let response = dispatch_net_websocket_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown net_websocket_call operation"));
}

#[test]
fn requires_non_empty_explicit_accept_key() {
    assert_eq!(
        require_websocket_accept_key(Some("  s3pPLMBiTxaQ9kYGzzhZRbK+xOo=  "))
            .expect("valid accept key"),
        "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
    );
    assert!(require_websocket_accept_key(Some("   ")).is_err());
    assert!(require_websocket_accept_key(None).is_err());
}
