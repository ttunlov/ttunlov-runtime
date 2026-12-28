use super::*;

#[test]
fn rejects_invalid_exchange_upgrade_with_typed_error() {
    let response = dispatch_net_webtransport_rpc("upgrade", r#"{"exchangeId":999999}"#);
    assert!(response.contains("WebTransportUpgradeError"));
}

#[test]
fn rejects_unknown_rpc_operation() {
    let response = dispatch_net_webtransport_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown net_webtransport_call operation"));
}
