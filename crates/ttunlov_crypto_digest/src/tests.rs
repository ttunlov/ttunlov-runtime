use serde_json::json;
use ttunlov_host_runtime::NativeRegistry;
use ttunlov_host_runtime::hex::encode_hexadecimal;
use ttunlov_interop::RpcRequest;

use crate::{
    DigestEngine, HashAlgorithm, handle_crypto_digest_binary_rpc, hmac_sign, hmac_verify,
    ttunlov_register_crypto_digest,
};

const SHA384_BYTE_LENGTH: usize = 48;
const SHA512_BYTE_LENGTH: usize = 64;

fn call_digest_binary(operation: &str, meta_json: &str, input_bytes: &[u8]) -> Vec<u8> {
    let mut request = RpcRequest::parse(operation, meta_json, input_bytes).expect("parse request");
    handle_crypto_digest_binary_rpc(&mut request).expect("binary digest rpc")
}

#[test]
fn registers_crypto_digest_rpc_binding() {
    let mut native_registry = NativeRegistry::new();
    // SAFETY: `native_registry` is valid for the call duration.
    unsafe { ttunlov_register_crypto_digest(native_registry.as_raw_ptr()) };
    assert!(native_registry.contains("crypto_digest_call"));
}

#[test]
fn digest_kats_md5_sha1_sha256_sha384_sha512() {
    let md5_bytes = call_digest_binary("digest", r#"{"algorithm":"MD5"}"#, b"abc");
    assert_eq!(
        encode_hexadecimal(&md5_bytes),
        "900150983cd24fb0d6963f7d28e17f72"
    );
    let sha1_bytes = call_digest_binary("digest", r#"{"algorithm":"sha-1"}"#, b"abc");
    assert_eq!(
        encode_hexadecimal(&sha1_bytes),
        "a9993e364706816aba3e25717850c26c9cd0d89d"
    );
    let sha256_bytes = call_digest_binary("digest", r#"{"algorithm":"SHA-256"}"#, b"abc");
    assert_eq!(
        encode_hexadecimal(&sha256_bytes),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    let sha384_bytes = call_digest_binary("digest", r#"{"algorithm":"SHA-384"}"#, b"abc");
    assert_eq!(sha384_bytes.len(), SHA384_BYTE_LENGTH);
    let sha512_bytes = call_digest_binary("digest", r#"{"algorithm":"SHA-512"}"#, b"abc");
    assert_eq!(sha512_bytes.len(), SHA512_BYTE_LENGTH);
}

#[test]
fn streaming_hasher_matches_one_shot_and_disposes_cleanly() {
    let engine = DigestEngine::new();
    let hasher_identifier = engine
        .dispatch("hasher_create", &json!({ "algorithm": "sha-256" }))
        .expect("create hasher")["hasherId"]
        .as_u64()
        .expect("hasherId");

    engine
        .handle_hasher_update_binary(&json!({ "hasherId": hasher_identifier }), b"ab")
        .expect("first update");
    engine
        .handle_hasher_update_binary(&json!({ "hasherId": hasher_identifier }), b"c")
        .expect("second update");
    let digest_bytes = engine
        .handle_hasher_finalize_binary(&json!({ "hasherId": hasher_identifier }))
        .expect("finalize");
    assert_eq!(
        encode_hexadecimal(&digest_bytes),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );

    // Finalizing consumes the handle; subsequent updates or finalizes fail.
    assert!(
        engine
            .handle_hasher_update_binary(&json!({ "hasherId": hasher_identifier }), b"x")
            .is_err()
    );
    assert!(
        engine
            .handle_hasher_finalize_binary(&json!({ "hasherId": hasher_identifier }))
            .is_err()
    );

    // Disposing an active handle removes it cleanly and is idempotent.
    let second_identifier = engine
        .dispatch("hasher_create", &json!({ "algorithm": "sha-512" }))
        .expect("create second hasher")["hasherId"]
        .as_u64()
        .expect("second hasherId");
    assert_eq!(
        engine
            .dispatch("hasher_dispose", &json!({ "hasherId": second_identifier }))
            .expect("dispose")["disposed"],
        json!(true)
    );
    assert_eq!(
        engine
            .dispatch("hasher_dispose", &json!({ "hasherId": second_identifier }))
            .expect("second dispose")["disposed"],
        json!(false)
    );
}

#[test]
fn streaming_raw_hmac_round_trip_and_dispose() {
    let engine = DigestEngine::new();
    let hmac_id = engine
        .handle_hmac_create_raw_binary(&json!({ "algorithm": "SHA-256" }), b"secret-key")
        .expect("create raw hmac")["hmacId"]
        .as_u64()
        .expect("hmacId");
    engine
        .handle_hmac_update_binary(&json!({ "hmacId": hmac_id }), b"hello ")
        .expect("first hmac update");
    engine
        .handle_hmac_update_binary(&json!({ "hmacId": hmac_id }), b"world")
        .expect("second hmac update");
    let tag = engine
        .handle_hmac_finalize_binary(&json!({ "hmacId": hmac_id }))
        .expect("finalize hmac");
    assert_eq!(tag.len(), 32);

    let one_shot = hmac_sign(HashAlgorithm::Sha256, b"secret-key", b"hello world").expect("sign");
    assert_eq!(tag, one_shot);
    assert!(
        hmac_verify(HashAlgorithm::Sha256, b"secret-key", &tag, b"hello world").expect("verify")
    );

    let disposable_id = engine
        .handle_hmac_create_raw_binary(&json!({ "algorithm": "SHA-256" }), b"secret-key")
        .expect("create disposable hmac")["hmacId"]
        .as_u64()
        .expect("disposable hmacId");
    assert_eq!(
        engine
            .dispatch("hmac_dispose", &json!({ "hmacId": disposable_id }))
            .expect("dispose hmac")["disposed"],
        json!(true)
    );
    assert_eq!(
        engine
            .dispatch("hmac_dispose", &json!({ "hmacId": disposable_id }))
            .expect("second dispose hmac")["disposed"],
        json!(false)
    );
}
