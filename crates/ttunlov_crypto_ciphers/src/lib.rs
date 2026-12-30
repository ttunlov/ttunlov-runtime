//! Keys, symmetric/asymmetric ciphers, digital signatures, key agreement, KDFs, and keyed HMAC
//! powering `ttunlov:crypto/{symmetric-encryption,asymmetric-encryption,signature,exchange,key-derivation,message-authentication}`
//! and `crypto.subtle`.
//!
//! Exposes standalone Rust domain types ([`CryptoEngine`], [`CryptoKeyStore`]) plus
//! [`ttunlov_register_crypto_ciphers`] as a thin FFI edge adapter.

pub mod asymmetric;
pub mod encoding;
pub mod engine;
pub mod kdf;
pub mod keys;
pub mod symmetric;

use std::sync::OnceLock;

use ttunlov_interop::{
    BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel, encode_binary_json,
};

pub use engine::CryptoEngine;
pub use keys::{CryptoKeyStore, HashAlgorithm, KeyMaterial, KeyType, NamedCurve, StoredKey};

/// Result alias for `ttunlov_crypto_ciphers` operations.
pub type CryptoResult<Output> = Result<Output, InteropError>;

pub(crate) fn data_error(message: impl Into<String>) -> InteropError {
    InteropError::dom_exception("DataError", message)
}

pub(crate) fn invalid_access(message: impl Into<String>) -> InteropError {
    InteropError::dom_exception("InvalidAccessError", message)
}

pub(crate) fn handle_crypto_ciphers_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let engine = global_engine();
    match request.operation {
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
            let (_is_json, bytes) = engine.handle_export_key_binary(&request.payload)?;
            Ok(bytes)
        }
        "wrap_key" => engine.handle_wrap_key_binary(&request.payload),
        "unwrap_key" => {
            let response = engine.handle_unwrap_key_binary(&request.payload, request.bytes)?;
            encode_binary_json(&response)
        }
        unknown => Err(InteropError::not_supported(format!(
            "Unsupported binary crypto ciphers op: {unknown}"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_crypto_ciphers,
    binding_name = c"crypto_ciphers_call",
    handler = handle_crypto_ciphers_rpc,
    binary_binding_name = c"crypto_ciphers_binary_call",
    binary_handler = handle_crypto_ciphers_binary_rpc,
);

fn handle_crypto_ciphers_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    global_engine().dispatch(request.operation, &request.payload)
}

fn global_engine() -> &'static CryptoEngine {
    static ENGINE: OnceLock<CryptoEngine> = OnceLock::new();
    ENGINE.get_or_init(CryptoEngine::new)
}

#[cfg(test)]
mod tests;
