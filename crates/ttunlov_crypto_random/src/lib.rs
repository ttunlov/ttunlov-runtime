//! Pure-Rust OS CSPRNG engine backing `ttunlov:crypto/random`, `ttunlov:random/csprng`,
//! `ttunlov:identifiers/*`, `crypto.getRandomValues`, and `crypto.randomUUID`.
//!
//! Exposes [`random_bytes`] and [`random_uuid`] for direct Rust reuse alongside
//! [`ttunlov_register_crypto_random`] as a thin FFI edge adapter.

use serde_json::json;
use ttunlov_host_runtime::hex::encode_hexadecimal;
use ttunlov_interop::{
    BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel,
};

/// Maximum byte length permitted by `crypto.getRandomValues()`.
pub const MAXIMUM_RANDOM_BYTE_LENGTH: usize = 65_536;

const UUID_BYTE_LENGTH: usize = 16;

fn quota_exceeded(message: impl Into<String>) -> InteropError {
    InteropError::dom_exception("QuotaExceededError", message)
}

/// Fills a new `Vec<u8>` of length `byte_length` using the OS CSPRNG.
///
/// # Errors
///
/// Returns `QuotaExceededError` if `byte_length > MAXIMUM_RANDOM_BYTE_LENGTH`, or `OperationError`
/// if the OS CSPRNG fails.
pub fn random_bytes(byte_length: usize) -> Result<Vec<u8>, InteropError> {
    if byte_length > MAXIMUM_RANDOM_BYTE_LENGTH {
        return Err(quota_exceeded(format!(
            "Requested {byte_length} random bytes exceeds maximum of {MAXIMUM_RANDOM_BYTE_LENGTH}"
        )));
    }
    let mut random_buffer = vec![0u8; byte_length];
    if byte_length > 0 {
        getrandom::getrandom(&mut random_buffer).map_err(|random_error| {
            InteropError::operation(format!("OS CSPRNG failure: {random_error}"))
        })?;
    }
    Ok(random_buffer)
}

/// Generates a lowercase RFC 9562 version-4 UUID string using the OS CSPRNG.
///
/// # Errors
///
/// Returns `OperationError` if the OS CSPRNG fails.
pub fn random_uuid() -> Result<String, InteropError> {
    let mut uuid_bytes = random_bytes(UUID_BYTE_LENGTH)?;
    // Stamp RFC 9562 version 4 (`0100xxxx`) and variant (`10xxxxxx`) bits.
    uuid_bytes[6] = (uuid_bytes[6] & 0x0f) | 0x40;
    uuid_bytes[8] = (uuid_bytes[8] & 0x3f) | 0x80;
    let hexadecimal = encode_hexadecimal(&uuid_bytes);
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &hexadecimal[0..8],
        &hexadecimal[8..12],
        &hexadecimal[12..16],
        &hexadecimal[16..20],
        &hexadecimal[20..32],
    ))
}

pub(crate) fn handle_crypto_random_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "random_uuid" => Ok(json!({ "uuid": random_uuid()? })),
        unknown => Err(InteropError::not_supported(format!(
            "Unsupported crypto random op: {unknown}"
        ))),
    }
}

pub(crate) fn handle_crypto_random_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    match request.operation {
        "get_random_values" => {
            let length = request
                .optional_u64("length")
                .ok_or_else(|| InteropError::type_error("Missing random byte length"))?;
            let byte_length = usize::try_from(length).unwrap_or(usize::MAX);
            random_bytes(byte_length)
        }
        unknown => Err(InteropError::not_supported(format!(
            "Unsupported binary crypto random op: {unknown}"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_crypto_random,
    binding_name = c"crypto_random_call",
    handler = handle_crypto_random_rpc,
    binary_binding_name = c"crypto_random_binary_call",
    binary_handler = handle_crypto_random_binary_rpc,
);

#[cfg(test)]
mod tests;
