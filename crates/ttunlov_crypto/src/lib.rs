//! W3C Web Cryptography API (`crypto.getRandomValues`, `crypto.randomUUID`, `CryptoKey`,
//! `CryptoKeyPair`, `crypto.subtle`) powered by pure-Rust `RustCrypto` crates.
//!
//! Exposes standalone Rust domain types ([`CryptoEngine`], [`CryptoKeyStore`])
//! plus [`ttunlov_register_web_crypto`] as a thin FFI edge adapter.

pub mod asymmetric;
pub mod digest_kdf;
pub mod encoding;
pub mod engine;
pub mod keys;
pub mod symmetric;

use std::sync::OnceLock;

use serde_json::Value;
use ttunlov_interop::{
    BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel, encode_binary_json,
};

pub use engine::CryptoEngine;
pub use keys::{CryptoKeyStore, HashAlgorithm, KeyMaterial, KeyType, NamedCurve, StoredKey};

/// Result alias for `ttunlov_web_crypto` operations.
pub type CryptoResult<Output> = Result<Output, InteropError>;

pub(crate) fn data_error(message: impl Into<String>) -> InteropError {
    InteropError::dom_exception("DataError", message)
}

pub(crate) fn invalid_access(message: impl Into<String>) -> InteropError {
    InteropError::dom_exception("InvalidAccessError", message)
}

pub(crate) fn quota_exceeded(message: impl Into<String>) -> InteropError {
    InteropError::dom_exception("QuotaExceededError", message)
}

pub(crate) fn handle_crypto_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let engine = global_engine();
    match request.operation {
        "get_random_values" => {
            let length = request
                .optional_u64("length")
                .ok_or_else(|| InteropError::type_error("Missing random byte length"))?;
            let byte_length = usize::try_from(length).unwrap_or(usize::MAX);
            encoding::random_bytes(byte_length)
        }
        "digest" => {
            let algorithm_value = request
                .payload
                .get("algorithm")
                .ok_or_else(|| InteropError::not_supported("Missing digest algorithm"))?;
            let algorithm_name = match algorithm_value {
                Value::String(name) => name.as_str(),
                Value::Object(map) => map.get("name").and_then(Value::as_str).unwrap_or_default(),
                _ => "",
            };
            let normalized_name = algorithm_name.to_ascii_uppercase();
            if normalized_name == "MD5" {
                return Ok(digest_kdf::compute_md5_digest(request.bytes));
            }
            let hash_algorithm = HashAlgorithm::parse(&normalized_name)?;
            Ok(digest_kdf::compute_digest(hash_algorithm, request.bytes))
        }
        "hasher_update" => engine.handle_hasher_update_binary(&request.payload, request.bytes),
        "hasher_finalize" => engine.handle_hasher_finalize_binary(&request.payload),
        "hmac_create_raw" => {
            let response = engine.handle_hmac_create_raw_binary(&request.payload, request.bytes)?;
            encode_binary_json(&response)
        }
        "hmac_update" => engine.handle_hmac_update_binary(&request.payload, request.bytes),
        "hmac_finalize" => engine.handle_hmac_finalize_binary(&request.payload),
        "encrypt" => engine.handle_crypt_binary(&request.payload, request.bytes, false),
        "decrypt" => engine.handle_crypt_binary(&request.payload, request.bytes, true),
        "sign" => engine.handle_sign_binary(&request.payload, request.bytes),
        "verify" => {
            let response = engine.handle_verify_binary(&request.payload, request.bytes)?;
            encode_binary_json(&response)
        }
        "derive_bits" => engine.handle_derive_bits_binary(&request.payload),
        "import_key" => {
            let response = engine.handle_import_key_binary(&request.payload, request.bytes)?;
            encode_binary_json(&response)
        }
        "export_key" => {
            let (is_json, bytes) = engine.handle_export_key_binary(&request.payload)?;
            let _ = is_json;
            Ok(bytes)
        }
        "wrap_key" => engine.handle_wrap_key_binary(&request.payload),
        "unwrap_key" => {
            let response = engine.handle_unwrap_key_binary(&request.payload, request.bytes)?;
            encode_binary_json(&response)
        }
        unknown => Err(InteropError::not_supported(format!(
            "Unsupported binary crypto op: {unknown}"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_web_crypto,
    binding_name = c"web_crypto_call",
    handler = handle_crypto_rpc,
    binary_binding_name = c"web_crypto_binary_call",
    binary_handler = handle_crypto_binary_rpc,
);

fn handle_crypto_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    global_engine().dispatch(request.operation, &request.payload)
}

fn global_engine() -> &'static CryptoEngine {
    static ENGINE: OnceLock<CryptoEngine> = OnceLock::new();
    ENGINE.get_or_init(CryptoEngine::new)
}

#[cfg(test)]
mod tests;
