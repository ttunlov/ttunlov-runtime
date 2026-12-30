use serde_json::Value;
use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::RpcRequest;

use super::{dispatch_concurrency_processes_rpc, ttunlov_register_concurrency_processes};

#[test]
fn registers_concurrency_processes_rpc_binding() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry.as_raw_ptr()` is valid for the duration of the call.
    unsafe { ttunlov_register_concurrency_processes(registry.as_raw_ptr()) };
    assert!(registry.contains("concurrency_processes_call"));
}

#[test]
fn is_worker_reports_false_on_main_thread() {
    let mut request = RpcRequest::parse("is_worker", "{}", &[]).expect("parse");
    let response =
        dispatch_concurrency_processes_rpc(&mut request).expect("is_worker must succeed on main");
    assert_eq!(response, Value::Bool(false));
}

#[test]
fn post_message_on_main_thread_returns_not_in_worker_error() {
    let mut request =
        RpcRequest::parse("child_post_to_parent", "{\"envelope\":\"{}\"}", &[]).expect("parse");
    let error =
        dispatch_concurrency_processes_rpc(&mut request).expect_err("must reject on main thread");
    assert_eq!(error.name, "NotInWorkerError");
}
