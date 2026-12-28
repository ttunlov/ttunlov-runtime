use serde_json::Value;
use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::dispatch_json_channel;

use super::{handle_web_fetch_rpc, ttunlov_register_web_fetch};

#[test]
fn registers_web_fetch_bindings() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry` is valid for the duration of the call.
    unsafe { ttunlov_register_web_fetch(registry.as_raw_ptr()) };
    assert!(registry.contains("web_fetch_call"));
    assert!(registry.contains("web_fetch_binary_call"));
}

#[test]
fn rejects_unknown_rpc_operation() {
    let raw = dispatch_json_channel("does_not_exist", "{}", handle_web_fetch_rpc);
    let response: Value = serde_json::from_str(&raw).expect("RPC response is valid JSON");
    assert!(
        response["err"]["message"]
            .as_str()
            .is_some_and(|message| message.contains("Unknown web_fetch_call operation"))
    );
}
