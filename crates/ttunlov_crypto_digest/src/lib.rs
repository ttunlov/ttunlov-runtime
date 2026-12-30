//! Pure-Rust cryptographic digest and raw-key HMAC engine backing `ttunlov:crypto/digest`,
//! raw `HMAC`, and `crypto.subtle.digest`.
//!
//! Re-exports [`HashAlgorithm`], [`compute_digest`], [`compute_md5_digest`],
//! [`StreamingHasher`], [`StreamingHmac`], [`hmac_sign`], [`hmac_verify`], and
//! [`dispatch_hash!`] so `ttunlov_crypto_ciphers` reuses them without duplication.

pub mod digest;
pub mod engine;

use std::sync::OnceLock;

use ttunlov_interop::{
    BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel, encode_binary_json,
};

#[doc(hidden)]
pub use sha1;
#[doc(hidden)]
pub use sha2;

pub use digest::{
    HashAlgorithm, StreamingHasher, StreamingHmac, compute_digest, compute_md5_digest, hmac_sign,
    hmac_verify,
};
pub use engine::DigestEngine;

/// Result alias for `ttunlov_crypto_digest` operations.
pub type DigestResult<Output> = Result<Output, InteropError>;

pub(crate) fn handle_crypto_digest_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    global_engine().dispatch(request.operation, &request.payload)
}

pub(crate) fn handle_crypto_digest_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let engine = global_engine();
    match request.operation {
        "digest" => engine.handle_digest_binary(&request.payload, request.bytes),
        "hasher_update" => engine.handle_hasher_update_binary(&request.payload, request.bytes),
        "hasher_finalize" => engine.handle_hasher_finalize_binary(&request.payload),
        "hmac_create_raw" => {
            let response = engine.handle_hmac_create_raw_binary(&request.payload, request.bytes)?;
            encode_binary_json(&response)
        }
        "hmac_update" => engine.handle_hmac_update_binary(&request.payload, request.bytes),
        "hmac_finalize" => engine.handle_hmac_finalize_binary(&request.payload),
        unknown => Err(InteropError::not_supported(format!(
            "Unsupported binary crypto digest op: {unknown}"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_crypto_digest,
    binding_name = c"crypto_digest_call",
    handler = handle_crypto_digest_rpc,
    binary_binding_name = c"crypto_digest_binary_call",
    binary_handler = handle_crypto_digest_binary_rpc,
);

fn global_engine() -> &'static DigestEngine {
    static ENGINE: OnceLock<DigestEngine> = OnceLock::new();
    ENGINE.get_or_init(DigestEngine::new)
}

#[cfg(test)]
mod tests;
