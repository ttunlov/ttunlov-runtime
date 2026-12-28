use super::*;

#[test]
fn rejects_unknown_rpc_operation() {
    let response = dispatch_web_websocket_rpc("unknown_op", "{}");
    assert!(response.contains("Unknown web_websocket_call operation"));
}
