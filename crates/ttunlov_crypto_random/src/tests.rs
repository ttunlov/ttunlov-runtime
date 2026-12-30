use ttunlov_host_runtime::NativeRegistry;
use ttunlov_interop::RpcRequest;

use crate::{
    MAXIMUM_RANDOM_BYTE_LENGTH, handle_crypto_random_binary_rpc, handle_crypto_random_rpc,
    random_bytes, random_uuid, ttunlov_register_crypto_random,
};

const SAMPLE_RANDOM_BYTE_LENGTH: usize = 32;

#[test]
fn registers_crypto_random_rpc_binding() {
    let mut native_registry = NativeRegistry::new();
    // SAFETY: `native_registry` is valid for the call duration.
    unsafe { ttunlov_register_crypto_random(native_registry.as_raw_ptr()) };
    assert!(native_registry.contains("crypto_random_call"));
}

#[test]
fn csprng_byte_length_constraints() {
    let empty_bytes = random_bytes(0).expect("zero random bytes");
    assert_eq!(empty_bytes, [] as [u8; 0]);

    let sample_bytes = random_bytes(SAMPLE_RANDOM_BYTE_LENGTH).expect("random bytes");
    assert_eq!(sample_bytes.len(), SAMPLE_RANDOM_BYTE_LENGTH);

    let maximum_bytes = random_bytes(MAXIMUM_RANDOM_BYTE_LENGTH).expect("max random bytes");
    assert_eq!(maximum_bytes.len(), MAXIMUM_RANDOM_BYTE_LENGTH);

    let quota_error = random_bytes(MAXIMUM_RANDOM_BYTE_LENGTH + 1).expect_err("quota exceeded");
    assert_eq!(quota_error.name, "QuotaExceededError");
}

#[test]
fn random_uuid_produces_lowercase_v4_format() {
    let first_uuid = random_uuid().expect("first uuid");
    let second_uuid = random_uuid().expect("second uuid");
    assert_ne!(first_uuid, second_uuid);
    assert_eq!(first_uuid.len(), 36);

    let segments: Vec<&str> = first_uuid.split('-').collect();
    assert_eq!(segments.len(), 5);
    assert_eq!(segments[0].len(), 8);
    assert_eq!(segments[1].len(), 4);
    assert_eq!(segments[2].len(), 4);
    assert_eq!(segments[3].len(), 4);
    assert_eq!(segments[4].len(), 12);
    assert!(segments[2].starts_with('4'));
    assert!(matches!(
        segments[3].as_bytes()[0],
        b'8' | b'9' | b'a' | b'b'
    ));
    assert!(
        first_uuid
            .bytes()
            .all(|byte| byte == b'-' || byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
    );
}

#[test]
fn rpc_handlers_dispatch_random_operations() {
    let mut uuid_request = RpcRequest::parse("random_uuid", "{}", &[]).expect("parse uuid request");
    let uuid_response = handle_crypto_random_rpc(&mut uuid_request).expect("random_uuid rpc");
    let uuid_text = uuid_response["uuid"].as_str().expect("uuid string");
    assert_eq!(uuid_text.len(), 36);

    let mut random_request =
        RpcRequest::parse("get_random_values", r#"{"length":16}"#, &[]).expect("parse random");
    let random_output =
        handle_crypto_random_binary_rpc(&mut random_request).expect("get_random_values rpc");
    assert_eq!(random_output.len(), 16);
}
