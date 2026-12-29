use std::sync::Arc;

use serde_json::{Value, json};
use ttunlov_host_runtime::set_sync_js_callback_hook;
use ttunlov_interop::RpcRequest;

use crate::{handle_io_ffi_binary_rpc, handle_io_ffi_rpc};

fn call_rpc(operation: &str, payload: &Value) -> Value {
    let payload_text = serde_json::to_string(payload).expect("serialize payload");
    let mut request = RpcRequest::parse(operation, &payload_text, &[]).expect("parse request");
    handle_io_ffi_rpc(&mut request).expect("rpc succeeded")
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
#[test]
fn invokes_libm_and_libc_functions_and_buffer_roundtrip() {
    let libm = call_rpc("open_library", &json!({ "path": "libm.so.6" }));
    let libm_id = libm["libraryId"].as_u64().expect("libraryId");

    let sqrt_pointer = call_rpc(
        "get_symbol_pointer",
        &json!({ "libraryId": libm_id, "name": "sqrt" }),
    );
    assert!(sqrt_pointer["pointer"].as_str().is_some());

    let sqrt_res = call_rpc(
        "call_sync",
        &json!({
            "libraryId": libm_id,
            "symbolName": "sqrt",
            "parameters": ["f64"],
            "result": "f64",
            "args": [144.0],
        }),
    );
    assert_eq!(sqrt_res["value"].as_f64(), Some(12.0));

    let hypot_res = call_rpc(
        "call_sync",
        &json!({
            "libraryId": libm_id,
            "symbolName": "hypot",
            "parameters": ["f64", "f64"],
            "result": "f64",
            "args": [3.0, 4.0],
        }),
    );
    assert_eq!(hypot_res["value"].as_f64(), Some(5.0));

    call_rpc("close_library", &json!({ "libraryId": libm_id }));

    let standard_c_library = call_rpc("open_library", &json!({ "path": "libc.so.6" }));
    let standard_c_library_id = standard_c_library["libraryId"]
        .as_u64()
        .expect("libc libraryId");

    let strlen_res = call_rpc(
        "call_sync",
        &json!({
            "libraryId": standard_c_library_id,
            "symbolName": "strlen",
            "parameters": ["cstring"],
            "result": "usize",
            "args": ["hello ttunlov"],
        }),
    );
    assert_eq!(strlen_res["value"], json!("13"));

    call_rpc(
        "close_library",
        &json!({ "libraryId": standard_c_library_id }),
    );
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
#[test]
fn allocates_reads_writes_memory_and_invokes_qsort_callback() {
    let alloc = call_rpc("allocate_memory", &json!({ "byteLength": 16 }));
    let alloc_id = alloc["allocationId"].as_u64().expect("allocationId");
    let ptr_str = alloc["pointer"].as_str().expect("pointer").to_owned();

    // Write four unsorted i32 values: [40, 10, 30, 20]
    let mut raw_bytes = Vec::with_capacity(16);
    for number in [40i32, 10, 30, 20] {
        raw_bytes.extend_from_slice(&number.to_ne_bytes());
    }
    let write_payload = serde_json::to_string(&json!({ "pointer": ptr_str })).unwrap();
    let mut write_req = RpcRequest::parse("write_bytes", &write_payload, &raw_bytes).unwrap();
    handle_io_ffi_binary_rpc(&mut write_req).expect("write_bytes");

    let cb = call_rpc(
        "create_callback",
        &json!({
            "parameters": ["pointer", "pointer"],
            "result": "i32",
        }),
    );
    let cb_id = cb["callbackId"].as_u64().expect("callbackId");
    let cb_ptr = cb["pointer"].as_str().expect("cb pointer").to_owned();

    set_sync_js_callback_hook(Some(Arc::new(|dispatcher, payload_json| {
        assert_eq!(dispatcher, "__dispatch_io_ffi_callback");
        let parsed: Value = serde_json::from_str(payload_json).expect("parse cb payload");
        let args = parsed["args"].as_array().expect("args");
        let left_ptr = args[0].as_str().unwrap().parse::<usize>().unwrap();
        let right_ptr = args[1].as_str().unwrap().parse::<usize>().unwrap();
        let left = unsafe { (left_ptr as *const i32).read_unaligned() };
        let right = unsafe { (right_ptr as *const i32).read_unaligned() };
        Ok(json!({ "ok": left - right }).to_string())
    })));

    let libc = call_rpc("open_library", &json!({ "path": "libc.so.6" }));
    let libc_id = libc["libraryId"].as_u64().expect("libc libraryId");

    call_rpc(
        "call_sync",
        &json!({
            "libraryId": libc_id,
            "symbolName": "qsort",
            "parameters": ["pointer", "usize", "usize", "pointer"],
            "result": "void",
            "args": [ptr_str, "4", "4", cb_ptr],
        }),
    );

    set_sync_js_callback_hook(None);

    let read_payload =
        serde_json::to_string(&json!({ "pointer": ptr_str, "byteLength": 16 })).unwrap();
    let mut read_req = RpcRequest::parse("read_bytes", &read_payload, &[]).unwrap();
    let sorted_bytes = handle_io_ffi_binary_rpc(&mut read_req).expect("read_bytes");
    let sorted: Vec<i32> = sorted_bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|chunk| i32::from_ne_bytes(*chunk))
        .collect();
    assert_eq!(sorted, vec![10, 20, 30, 40]);

    call_rpc("dispose_callback", &json!({ "callbackId": cb_id }));
    call_rpc("free_memory", &json!({ "allocationId": alloc_id }));
    call_rpc("close_library", &json!({ "libraryId": libc_id }));
}
