use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::RpcRequest;

use super::{dispatch_concurrency_rpc, ttunlov_register_runtime_concurrency};

#[test]
fn registers_runtime_concurrency_rpc_binding() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry.as_raw_ptr()` is valid for the duration of the call.
    unsafe { ttunlov_register_runtime_concurrency(registry.as_raw_ptr()) };
    assert!(registry.contains("runtime_concurrency_call"));
}

#[test]
fn post_message_on_main_thread_returns_not_in_worker_error() {
    let mut request =
        RpcRequest::parse("child_post_to_parent", "{\"envelope\":\"{}\"}", &[]).expect("parse");
    let error = dispatch_concurrency_rpc(&mut request).expect_err("must reject on main thread");
    assert_eq!(error.name, "NotInWorkerError");
}
