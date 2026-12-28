use ttunlov_host_runtime::NativeRegistry;

#[cfg(feature = "json-channel")]
use serde_json::json;

#[cfg(feature = "json-channel")]
use crate::{
    InteropError, JsEventQueue, RpcRequest, dispatch_binary_channel, dispatch_json_channel,
    encode_binary_json, encode_json_result, format_bind_address,
};

#[cfg(feature = "json-channel")]
#[test]
fn parses_typed_rpc_request_fields_and_defaults_empty_payload() {
    let empty = RpcRequest::parse("ping", "", &[]).expect("parse empty payload");
    assert_eq!(empty.operation, "ping");
    assert!(empty.payload.is_object());

    let request = RpcRequest::parse(
        "open",
        r#"{"id":42,"title":"Main","visible":true,"scale":1.5}"#,
        b"raw",
    )
    .expect("parse payload");
    assert_eq!(request.u64("id").expect("u64"), 42);
    assert_eq!(request.str("title").expect("str"), "Main");
    assert_eq!(request.optional_bool("visible"), Some(true));
    assert!((request.f64("scale").expect("f64") - 1.5).abs() < f64::EPSILON);
    assert_eq!(request.bytes, b"raw");

    let missing = request.str("missing").expect_err("missing field");
    assert_eq!(missing.name, "TypeError");
}

#[cfg(feature = "json-channel")]
#[test]
fn encodes_canonical_json_and_binary_error_envelopes() {
    let ok_json = encode_json_result(Ok(json!({ "ready": true })));
    assert_eq!(ok_json, r#"{"ok":{"ready":true}}"#);

    let err_json = dispatch_json_channel("fail", "{}", |_| {
        Err(InteropError::unsupported_platform("Desktop only"))
    });
    assert_eq!(
        err_json,
        r#"{"err":{"name":"UnsupportedPlatformError","message":"Desktop only"}}"#
    );

    let binary_err = dispatch_binary_channel("write", "{}", b"abc", |_| {
        Err(InteropError::new("FilesystemError", "Read-only"))
    })
    .expect_err("binary error");
    assert_eq!(
        binary_err.1,
        r#"{"err":{"name":"FilesystemError","message":"Read-only"}}"#
    );

    let coded_err = InteropError::coded("BundleError", "ResolutionError", "Missing entry");
    assert_eq!(
        coded_err.to_json_envelope(),
        r#"{"err":{"name":"BundleError","code":"ResolutionError","message":"Missing entry"}}"#
    );
    let with_code = InteropError::new("TypeCheckError", "Bad config").with_code("IOError");
    assert_eq!(
        with_code.to_json_envelope(),
        r#"{"err":{"name":"TypeCheckError","code":"IOError","message":"Bad config"}}"#
    );
}

#[cfg(feature = "json-channel")]
#[test]
fn parses_extended_numeric_and_nullable_extractors() {
    let request = RpcRequest::parse(
        "configure",
        r#"{"u8Val":7,"u32Val":70000,"i32Val":-12,"i64Val":-999999,"f32Val":2.5,"optNull":null}"#,
        &[],
    )
    .expect("parse extended payload");
    assert_eq!(request.u8("u8Val").expect("u8"), 7);
    assert_eq!(request.optional_u8("missing").expect("opt u8"), None);
    assert_eq!(request.u32("u32Val").expect("u32"), 70_000);
    assert_eq!(
        request.optional_u32("u32Val").expect("opt u32"),
        Some(70_000)
    );
    assert_eq!(request.i32("i32Val").expect("i32"), -12);
    assert_eq!(request.optional_i32("i32Val").expect("opt i32"), Some(-12));
    assert_eq!(request.i64("i64Val").expect("i64"), -999_999);
    assert!((request.f32("f32Val").expect("f32") - 2.5).abs() < f32::EPSILON);
    assert_eq!(request.nullable_str("optNull").expect("nullable str"), None);
    assert_eq!(
        request.nullable_u64("u8Val").expect("nullable u64"),
        Some(7)
    );
    assert_eq!(
        request.nullable_u64("optNull").expect("nullable u64 null"),
        None
    );
}

#[cfg(feature = "json-channel")]
#[test]
fn encodes_binary_json_and_formats_bind_addresses() {
    let encoded = encode_binary_json(&json!({ "ok": 1 })).expect("encode binary json");
    assert_eq!(encoded, br#"{"ok":1}"#);
    assert_eq!(format_bind_address("127.0.0.1", 8080), "127.0.0.1:8080");
    assert_eq!(format_bind_address("::1", 8080), "[::1]:8080");
    assert_eq!(format_bind_address("[::1]", 8080), "[::1]:8080");
}

#[cfg(feature = "json-channel")]
static TEST_CHANNEL_EVENTS: JsEventQueue = JsEventQueue::new("__dispatch_test_channel_event");

#[cfg(feature = "json-channel")]
crate::define_host_channel! {
    register_fn = ttunlov_register_test_declarative_channel,
    binding_name = c"test_declarative_call",
    handler = |_request| Ok(json!({ "handled": true })),
    binary_binding_name = c"test_declarative_binary_call",
    binary_handler = |request| Ok(request.bytes.to_vec()),
    event_queue = TEST_CHANNEL_EVENTS,
    main_thread_only = ("WindowError", "test_declarative"),
    on_register = || {},
}

#[cfg(feature = "json-channel")]
#[test]
fn registers_declarative_host_channel_with_binary_binding() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry` is a valid `NativeRegistry` for this call.
    unsafe { ttunlov_register_test_declarative_channel(registry.as_raw_ptr()) };
    assert!(registry.contains("test_declarative_call"));
    assert!(registry.contains("test_declarative_binary_call"));
}

crate::define_direct_module!(
    register_fn = ttunlov_register_test_direct,
    u64_fns = [(
        c"test_direct_add",
        test_direct_add_trampoline,
        |args: &[u64]| { args.iter().copied().sum() }
    ),],
    string_fns = [(
        c"test_direct_noop",
        test_direct_noop_trampoline,
        |_args: &[&str]| {}
    ),],
);

#[test]
fn registers_tier_two_direct_primitives_without_serde() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry` is a valid `NativeRegistry` for this call.
    unsafe { ttunlov_register_test_direct(registry.as_raw_ptr()) };
    assert!(registry.contains("test_direct_add"));
    assert!(registry.contains("test_direct_noop"));
}
