use std::collections::BTreeSet;

use super::wrap_boot_bundle_with_offsets;
use crate::capabilities::CapabilityId;

#[test]
fn emits_standard_ui_window_bridge_and_css_helper_only_when_live() {
    let live = BTreeSet::from([CapabilityId::UiWindow]);
    let bundle = wrap_boot_bundle_with_offsets("void 0;", &live);

    assert!(bundle.code.contains("const __ttunlov_ui_window_bridge = {"));
    assert!(
        bundle
            .code
            .contains("return __native.ui_window_call(operation, payloadJson);")
    );
    assert!(
        bundle
            .code
            .contains("__native.__dispatch_ui_window_event = handler;")
    );
    assert!(
        bundle
            .code
            .contains("globalThis.__ttunlov_register_component_css = function (cssText)")
    );
    assert!(!bundle.code.contains("__ttunlov_net_tcp_bridge"));
    assert!(!bundle.code.contains("__ttunlov_runtime_process_bridge"));
}

#[test]
fn emits_custom_and_extended_bridges_without_unrelated_bridges() {
    let live = BTreeSet::from([
        CapabilityId::RuntimeProcess,
        CapabilityId::RuntimeLifecycle,
        CapabilityId::NetTcp,
        CapabilityId::NetWebSocket,
        CapabilityId::WebWebSocket,
    ]);
    let bundle = wrap_boot_bundle_with_offsets("void 0;", &live);

    assert!(
        bundle
            .code
            .contains("const __ttunlov_runtime_process_bridge = {")
    );
    assert!(
        bundle
            .code
            .contains("const __ttunlov_runtime_lifecycle_bridge = {")
    );
    assert!(bundle.code.contains("setMemoryWarningDispatcher:"));
    assert!(bundle.code.contains("const __ttunlov_net_tcp_bridge = {"));
    assert!(
        bundle
            .code
            .contains("const __ttunlov_net_websocket_bridge = {")
    );
    assert!(bundle.code.contains("attachServerSocket:"));
    assert!(bundle.code.contains("dispatchEvents:"));

    let shim_pos = bundle
        .code
        .find("__ttunlov_ws_runtime = installWebSocket(__native);")
        .expect("websocket shim should be emitted");
    let bridge_pos = bundle
        .code
        .find("const __ttunlov_net_websocket_bridge = {")
        .expect("websocket bridge should be emitted");
    assert!(bridge_pos < shim_pos);
}

#[test]
fn empty_live_capabilities_emits_no_bridges() {
    let live = BTreeSet::new();
    let bundle = wrap_boot_bundle_with_offsets("const answer = 42;", &live);

    assert!(!bundle.code.contains("_bridge = {"));
    assert!(!bundle.code.contains("__ttunlov_runtime_process_bridge"));
    assert!(!bundle.code.contains("__ttunlov_register_component_css"));
}
