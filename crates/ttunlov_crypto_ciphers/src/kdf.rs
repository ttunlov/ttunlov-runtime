//! Key derivation functions (`HKDF` and `PBKDF2-HMAC`).

use hkdf::Hkdf;
use pbkdf2::pbkdf2_hmac;
use ttunlov_crypto_digest::{HashAlgorithm, dispatch_hash};
use ttunlov_interop::InteropError;

use crate::CryptoResult;

/// Derives `output_byte_length` bytes using `HKDF` (RFC 5869).
///
/// # Errors
///
/// Returns `OperationError` if `output_byte_length` exceeds `255 * HashLen`.
pub fn hkdf_derive(
    hash_algorithm: HashAlgorithm,
    input_key_material: &[u8],
    salt_bytes: &[u8],
    application_info: &[u8],
    output_byte_length: usize,
) -> CryptoResult<Vec<u8>> {
    let mut output_key_material = vec![0u8; output_byte_length];
    let optional_salt = (!salt_bytes.is_empty()).then_some(salt_bytes);
    let expand_outcome = dispatch_hash!(hash_algorithm, |Hash| {
        Hkdf::<Hash>::new(optional_salt, input_key_material)
            .expand(application_info, &mut output_key_material)
    });
    expand_outcome.map_err(|_| InteropError::operation("HKDF derived length too large"))?;
    Ok(output_key_material)
}

/// Derives `output_byte_length` bytes using `PBKDF2-HMAC`.
///
/// # Errors
///
/// Returns `OperationError` if `iteration_count == 0`.
pub fn pbkdf2_derive(
    hash_algorithm: HashAlgorithm,
    password_bytes: &[u8],
    salt_bytes: &[u8],
    iteration_count: u32,
    output_byte_length: usize,
) -> CryptoResult<Vec<u8>> {
    if iteration_count == 0 {
        return Err(InteropError::operation(
            "PBKDF2 iterations must be greater than zero",
        ));
    }
    let mut derived_bytes = vec![0u8; output_byte_length];
    dispatch_hash!(hash_algorithm, |Hash| {
        pbkdf2_hmac::<Hash>(
            password_bytes,
            salt_bytes,
            iteration_count,
            &mut derived_bytes,
        );
    });
    Ok(derived_bytes)
}
