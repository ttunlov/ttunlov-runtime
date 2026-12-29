use serde_json::json;
use ttunlov_host_runtime::NativeRegistry;

use ttunlov_interop::RpcRequest;

use crate::encoding::{MAXIMUM_RANDOM_BYTE_LENGTH, encode_hexadecimal, random_bytes};
use crate::{CryptoEngine, handle_crypto_binary_rpc, ttunlov_register_web_crypto};

fn call_crypto_binary(operation: &str, meta_json: &str, input_bytes: &[u8]) -> Vec<u8> {
    let mut request = RpcRequest::parse(operation, meta_json, input_bytes).expect("parse request");
    handle_crypto_binary_rpc(&mut request).expect("binary crypto rpc")
}

const SAMPLE_RANDOM_BYTE_LENGTH: usize = 32;
const SHA384_BYTE_LENGTH: usize = 48;
const SHA512_BYTE_LENGTH: usize = 64;

#[test]
fn registers_crypto_rpc_binding() {
    let mut native_registry = NativeRegistry::new();
    // SAFETY: `native_registry` is valid for the call duration.
    unsafe { ttunlov_register_web_crypto(native_registry.as_raw_ptr()) };
    assert!(native_registry.contains("web_crypto_call"));
}

#[test]
fn csprng_byte_length_constraints() {
    let sample_bytes = random_bytes(SAMPLE_RANDOM_BYTE_LENGTH).expect("random bytes");
    assert_eq!(sample_bytes.len(), SAMPLE_RANDOM_BYTE_LENGTH);
    let quota_error = random_bytes(MAXIMUM_RANDOM_BYTE_LENGTH + 1).expect_err("quota exceeded");
    assert_eq!(quota_error.name, "QuotaExceededError");
}

#[test]
fn digest_kats_sha1_sha256_sha384_sha512() {
    let sha1_bytes = call_crypto_binary("digest", r#"{"algorithm":"sha-1"}"#, b"abc");
    assert_eq!(
        encode_hexadecimal(&sha1_bytes),
        "a9993e364706816aba3e25717850c26c9cd0d89d"
    );
    let sha256_bytes = call_crypto_binary("digest", r#"{"algorithm":"SHA-256"}"#, b"abc");
    assert_eq!(
        encode_hexadecimal(&sha256_bytes),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    let sha384_bytes = call_crypto_binary("digest", r#"{"algorithm":"SHA-384"}"#, b"abc");
    assert_eq!(sha384_bytes.len(), SHA384_BYTE_LENGTH);
    let sha512_bytes = call_crypto_binary("digest", r#"{"algorithm":"SHA-512"}"#, b"abc");
    assert_eq!(sha512_bytes.len(), SHA512_BYTE_LENGTH);
}

#[test]
fn streaming_hasher_matches_one_shot_and_releases_cleanly() {
    let engine = CryptoEngine::new();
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

    // Releasing an active handle removes it cleanly and is idempotent.
    let second_identifier = engine
        .dispatch("hasher_create", &json!({ "algorithm": "sha-512" }))
        .expect("create second hasher")["hasherId"]
        .as_u64()
        .expect("second hasherId");
    assert_eq!(
        engine
            .dispatch("hasher_release", &json!({ "hasherId": second_identifier }))
            .expect("release")["released"],
        json!(true)
    );
    assert_eq!(
        engine
            .dispatch("hasher_release", &json!({ "hasherId": second_identifier }))
            .expect("second release")["released"],
        json!(false)
    );
}

#[test]
fn streaming_hmac_and_rsa_jwk_round_trip() {
    let engine = CryptoEngine::new();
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

    let key_pair = engine
        .dispatch(
            "generate_key",
            &json!({
                "algorithm": { "name": "RSA-OAEP", "modulusLength": 1024, "hash": "SHA-256" },
                "extractable": true,
                "usages": ["encrypt", "decrypt"]
            }),
        )
        .expect("generate rsa keypair");
    let private_id = key_pair["keyPair"]["privateKey"]["id"]
        .as_u64()
        .expect("private id");
    let public_id = key_pair["keyPair"]["publicKey"]["id"]
        .as_u64()
        .expect("public id");

    let private_jwk = engine
        .dispatch(
            "export_key",
            &json!({ "format": "jwk", "keyId": private_id }),
        )
        .expect("export private jwk")["jwk"]
        .clone();
    let public_jwk = engine
        .dispatch(
            "export_key",
            &json!({ "format": "jwk", "keyId": public_id }),
        )
        .expect("export public jwk")["jwk"]
        .clone();

    let imported_private_id = engine
        .dispatch(
            "import_key",
            &json!({
                "format": "jwk",
                "jwk": private_jwk,
                "algorithm": { "name": "RSA-OAEP", "hash": "SHA-256" },
                "extractable": false,
                "usages": ["decrypt"]
            }),
        )
        .expect("import private jwk")["key"]["id"]
        .as_u64()
        .expect("imported private id");
    let imported_public_id = engine
        .dispatch(
            "import_key",
            &json!({
                "format": "jwk",
                "jwk": public_jwk,
                "algorithm": { "name": "RSA-OAEP", "hash": "SHA-256" },
                "extractable": true,
                "usages": ["encrypt"]
            }),
        )
        .expect("import public jwk")["key"]["id"]
        .as_u64()
        .expect("imported public id");

    let ciphertext = engine
        .handle_crypt_binary(
            &json!({ "algorithm": { "name": "RSA-OAEP" }, "keyId": imported_public_id }),
            b"secret message",
            false,
        )
        .expect("rsa oaep encrypt");
    let plaintext = engine
        .handle_crypt_binary(
            &json!({ "algorithm": { "name": "RSA-OAEP" }, "keyId": imported_private_id }),
            &ciphertext,
            true,
        )
        .expect("rsa oaep decrypt");
    assert_eq!(plaintext, b"secret message");
}

#[test]
fn aes_gcm_cbc_ctr_round_trip() {
    let engine = CryptoEngine::new();
    let message_hex = encode_hexadecimal(b"hello web crypto!");
    let nonce_12_bytes_hex = encode_hexadecimal(&[1u8; 12]);
    let iv_16_bytes_hex = encode_hexadecimal(&[2u8; 16]);

    for key_bit_length in [128u64, 192, 256] {
        for algorithm_name in ["AES-GCM", "AES-CBC", "AES-CTR"] {
            let key_identifier = engine
                .dispatch(
                    "generate_key",
                    &json!({
                        "algorithm": { "name": algorithm_name, "length": key_bit_length },
                        "extractable": false,
                        "usages": ["encrypt", "decrypt"]
                    }),
                )
                .expect("generate key")["key"]["id"]
                .as_u64()
                .expect("key id");
            let algorithm_parameters = match algorithm_name {
                "AES-GCM" => json!({ "name": algorithm_name, "iv": nonce_12_bytes_hex }),
                "AES-CBC" => json!({ "name": algorithm_name, "iv": iv_16_bytes_hex }),
                _ => {
                    json!({ "name": algorithm_name, "counter": iv_16_bytes_hex, "length": 64 })
                }
            };
            let ciphertext_hex = engine
                .dispatch(
                    "encrypt",
                    &json!({
                        "algorithm": algorithm_parameters,
                        "keyId": key_identifier,
                        "data": message_hex
                    }),
                )
                .expect("encrypt")["bytes"]
                .as_str()
                .expect("ciphertext")
                .to_owned();
            let plaintext_hex = engine
                .dispatch(
                    "decrypt",
                    &json!({
                        "algorithm": algorithm_parameters,
                        "keyId": key_identifier,
                        "data": ciphertext_hex
                    }),
                )
                .expect("decrypt")["bytes"]
                .as_str()
                .expect("plaintext")
                .to_owned();
            assert_eq!(plaintext_hex, message_hex);
            let export_error = engine
                .dispatch(
                    "export_key",
                    &json!({ "format": "raw", "keyId": key_identifier }),
                )
                .expect_err("non-extractable");
            assert_eq!(export_error.name, "InvalidAccessError");
        }
    }
}

#[test]
fn aes_kw_non_extractable_wrap_invariants() {
    let engine = CryptoEngine::new();
    let wrapping_key_identifier = engine
        .dispatch(
            "generate_key",
            &json!({
                "algorithm": { "name": "AES-KW", "length": 256 },
                "extractable": false,
                "usages": ["wrapKey", "unwrapKey"]
            }),
        )
        .expect("wrapping key")["key"]["id"]
        .as_u64()
        .expect("wrapping key id");
    let data_encryption_key_identifier = engine
        .dispatch(
            "generate_key",
            &json!({
                "algorithm": { "name": "AES-GCM", "length": 256 },
                "extractable": true,
                "usages": ["encrypt", "decrypt"]
            }),
        )
        .expect("data encryption key")["key"]["id"]
        .as_u64()
        .expect("data encryption key id");
    let wrapped_key_hex = engine
        .dispatch(
            "wrap_key",
            &json!({
                "format": "raw",
                "keyId": data_encryption_key_identifier,
                "wrappingKeyId": wrapping_key_identifier,
                "wrapAlgorithm": "AES-KW"
            }),
        )
        .expect("wrap")["bytes"]
        .as_str()
        .expect("wrapped")
        .to_owned();
    let unwrapped_key_identifier = engine
        .dispatch(
            "unwrap_key",
            &json!({
                "format": "raw",
                "wrappedKey": wrapped_key_hex,
                "unwrappingKeyId": wrapping_key_identifier,
                "unwrapAlgorithm": "AES-KW",
                "unwrappedKeyAlgorithm": { "name": "AES-GCM", "length": 256 },
                "extractable": false,
                "usages": ["encrypt", "decrypt"]
            }),
        )
        .expect("unwrap")["key"]["id"]
        .as_u64()
        .expect("unwrapped id");
    let wrap_error = engine
        .dispatch(
            "wrap_key",
            &json!({
                "format": "raw",
                "keyId": unwrapped_key_identifier,
                "wrappingKeyId": wrapping_key_identifier,
                "wrapAlgorithm": "AES-KW"
            }),
        )
        .expect_err("cannot wrap non-extractable");
    assert_eq!(wrap_error.name, "InvalidAccessError");
}

#[test]
fn ed25519_and_x25519_operations() {
    let engine = CryptoEngine::new();
    let message_hex = encode_hexadecimal(b"signed message");

    let ed25519_pair = engine
        .dispatch(
            "generate_key",
            &json!({ "algorithm": "Ed25519", "extractable": true, "usages": ["sign", "verify"] }),
        )
        .expect("ed25519 pair");
    let ed25519_private_key_identifier = ed25519_pair["keyPair"]["privateKey"]["id"]
        .as_u64()
        .expect("private key id");
    let ed25519_public_key_identifier = ed25519_pair["keyPair"]["publicKey"]["id"]
        .as_u64()
        .expect("public key id");
    let signature_hex = engine
        .dispatch(
            "sign",
            &json!({
                "algorithm": "Ed25519",
                "keyId": ed25519_private_key_identifier,
                "data": message_hex
            }),
        )
        .expect("sign")["bytes"]
        .as_str()
        .expect("signature")
        .to_owned();
    assert_eq!(
        engine
            .dispatch(
                "verify",
                &json!({
                    "algorithm": "Ed25519",
                    "keyId": ed25519_public_key_identifier,
                    "signature": signature_hex,
                    "data": message_hex
                })
            )
            .expect("verify")["valid"],
        true
    );

    let alice_pair = engine
        .dispatch(
            "generate_key",
            &json!({ "algorithm": "X25519", "extractable": false, "usages": ["deriveBits"] }),
        )
        .expect("alice pair");
    let bob_pair = engine
        .dispatch(
            "generate_key",
            &json!({ "algorithm": "X25519", "extractable": false, "usages": ["deriveBits"] }),
        )
        .expect("bob pair");
    let alice_shared_secret_hex = engine
        .dispatch(
            "derive_bits",
            &json!({
                "algorithm": { "name": "X25519", "publicKeyId": bob_pair["keyPair"]["publicKey"]["id"] },
                "keyId": alice_pair["keyPair"]["privateKey"]["id"],
                "length": 256
            }),
        )
        .expect("alice shared secret")["bytes"]
        .as_str()
        .expect("alice secret")
        .to_owned();
    let bob_shared_secret_hex = engine
        .dispatch(
            "derive_bits",
            &json!({
                "algorithm": { "name": "X25519", "publicKeyId": alice_pair["keyPair"]["publicKey"]["id"] },
                "keyId": bob_pair["keyPair"]["privateKey"]["id"],
                "length": 256
            }),
        )
        .expect("bob shared secret")["bytes"]
        .as_str()
        .expect("bob secret")
        .to_owned();
    assert_eq!(alice_shared_secret_hex, bob_shared_secret_hex);
}

#[test]
fn ecdsa_curves_and_pbkdf2_kat() {
    let engine = CryptoEngine::new();
    let message_hex = encode_hexadecimal(b"signed message");

    for curve_name in ["P-256", "P-384", "P-521"] {
        let key_pair = engine
            .dispatch(
                "generate_key",
                &json!({
                    "algorithm": { "name": "ECDSA", "namedCurve": curve_name },
                    "extractable": true,
                    "usages": ["sign", "verify"]
                }),
            )
            .expect("ecdsa pair");
        let signature_hex = engine
            .dispatch(
                "sign",
                &json!({
                    "algorithm": { "name": "ECDSA", "hash": "SHA-256" },
                    "keyId": key_pair["keyPair"]["privateKey"]["id"],
                    "data": message_hex
                }),
            )
            .expect("sign")["bytes"]
            .as_str()
            .expect("signature")
            .to_owned();
        assert_eq!(
            engine
                .dispatch(
                    "verify",
                    &json!({
                        "algorithm": { "name": "ECDSA", "hash": "SHA-256" },
                        "keyId": key_pair["keyPair"]["publicKey"]["id"],
                        "signature": signature_hex,
                        "data": message_hex
                    })
                )
                .expect("verify")["valid"],
            true
        );
    }

    let password_key_identifier = engine
        .dispatch(
            "import_key",
            &json!({
                "format": "raw",
                "keyData": encode_hexadecimal(b"password"),
                "algorithm": "PBKDF2",
                "extractable": false,
                "usages": ["deriveBits"]
            }),
        )
        .expect("password key")["key"]["id"]
        .as_u64()
        .expect("password key id");
    let derived_key_response = engine
        .dispatch(
            "derive_bits",
            &json!({
                "algorithm": {
                    "name": "PBKDF2",
                    "salt": encode_hexadecimal(b"salt"),
                    "iterations": 1,
                    "hash": "SHA-256"
                },
                "keyId": password_key_identifier,
                "length": 256
            }),
        )
        .expect("pbkdf2");
    assert_eq!(
        derived_key_response["bytes"].as_str(),
        Some("120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b")
    );
}
