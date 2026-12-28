use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::dispatch_json_channel;

use super::{dispatch_lifecycle_rpc, ttunlov_register_runtime_lifecycle};

#[test]
fn registers_runtime_lifecycle_rpc_binding() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry.as_raw_ptr()` is valid for the duration of the call.
    unsafe { ttunlov_register_runtime_lifecycle(registry.as_raw_ptr()) };
    assert!(registry.contains("runtime_lifecycle_call"));
}

#[test]
fn rejects_unknown_signal_with_unsupported_platform_error() {
    let response = dispatch_json_channel(
        "signal.subscribe",
        "{\"signal\":\"SIGUNKNOWN\",\"id\":1}",
        dispatch_lifecycle_rpc,
    );
    assert!(response.contains("\"name\":\"UnsupportedPlatformError\""));
}
