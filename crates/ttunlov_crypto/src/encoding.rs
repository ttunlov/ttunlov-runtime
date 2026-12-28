//! Hexadecimal, unpadded base64url (RFC 7515), and OS-CSPRNG utilities.

pub use ttunlov_host_runtime::hex::encode_hexadecimal;
use ttunlov_host_runtime::hex::{HexDecodeError, decode_hexadecimal as decode_runtime_hexadecimal};

use ttunlov_interop::InteropError;

use crate::{CryptoResult, data_error, quota_exceeded};

/// Maximum byte length permitted by `crypto.getRandomValues()`.
pub const MAXIMUM_RANDOM_BYTE_LENGTH: usize = 65_536;

/// Decodes a hexadecimal string into raw bytes.
///
/// # Errors
///
/// Returns [`InteropError`] (`DataError`) if the string has odd length or non-hexadecimal characters.
pub fn decode_hexadecimal(hexadecimal_text: &str) -> CryptoResult<Vec<u8>> {
    decode_runtime_hexadecimal(hexadecimal_text).map_err(|decode_error| match decode_error {
        HexDecodeError::OddLength { .. } => data_error("Invalid hex length"),
        HexDecodeError::InvalidByte { .. } => data_error("Invalid hex digit"),
    })
}

const BASE64URL_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn decode_base64url_sextet(byte: u8) -> CryptoResult<u8> {
    match byte {
        b'A'..=b'Z' => Ok(byte - b'A'),
        b'a'..=b'z' => Ok(byte - b'a' + 26),
        b'0'..=b'9' => Ok(byte - b'0' + 52),
        b'-' => Ok(62),
        b'_' => Ok(63),
        _ => Err(data_error(format!(
            "Invalid base64url value: unexpected byte 0x{byte:02x}"
        ))),
    }
}

/// Encodes `bytes` as RFC 7515 base64url without padding.
#[must_use]
pub fn encode_base64url(bytes: &[u8]) -> String {
    let encoded_capacity = (bytes.len() * 4).div_ceil(3);
    let mut encoded = String::with_capacity(encoded_capacity);
    for chunk in bytes.chunks(3) {
        let first = chunk[0];
        let second = chunk.get(1).copied().unwrap_or(0);
        let third = chunk.get(2).copied().unwrap_or(0);

        encoded.push(BASE64URL_ALPHABET[usize::from(first >> 2)] as char);
        encoded
            .push(BASE64URL_ALPHABET[usize::from(((first & 0x03) << 4) | (second >> 4))] as char);
        if chunk.len() >= 2 {
            encoded.push(
                BASE64URL_ALPHABET[usize::from(((second & 0x0f) << 2) | (third >> 6))] as char,
            );
        }
        if chunk.len() == 3 {
            encoded.push(BASE64URL_ALPHABET[usize::from(third & 0x3f)] as char);
        }
    }
    encoded
}

/// Decodes an unpadded RFC 7515 base64url string.
///
/// # Errors
///
/// Returns [`InteropError`] (`DataError`) if `encoded_text` is not valid base64url.
pub fn decode_base64url(encoded_text: &str) -> CryptoResult<Vec<u8>> {
    let encoded_bytes = encoded_text.as_bytes();
    if encoded_bytes.len() % 4 == 1 {
        return Err(data_error("Invalid base64url value: invalid length"));
    }
    let mut decoded = Vec::with_capacity((encoded_bytes.len() * 3) / 4);
    for chunk in encoded_bytes.chunks(4) {
        let sextet0 = decode_base64url_sextet(chunk[0])?;
        let sextet1 = decode_base64url_sextet(chunk[1])?;
        if chunk.len() == 2 && (sextet1 & 0x0f) != 0 {
            return Err(data_error(
                "Invalid base64url value: non-zero trailing bits",
            ));
        }
        decoded.push((sextet0 << 2) | (sextet1 >> 4));
        if let Some(&byte2) = chunk.get(2) {
            let sextet2 = decode_base64url_sextet(byte2)?;
            if chunk.len() == 3 && (sextet2 & 0x03) != 0 {
                return Err(data_error(
                    "Invalid base64url value: non-zero trailing bits",
                ));
            }
            decoded.push((sextet1 << 4) | (sextet2 >> 2));
            if let Some(&byte3) = chunk.get(3) {
                let sextet3 = decode_base64url_sextet(byte3)?;
                decoded.push((sextet2 << 6) | sextet3);
            }
        }
    }
    Ok(decoded)
}

/// Fills a new `Vec<u8>` of length `byte_length` using the OS CSPRNG.
///
/// # Errors
///
/// Returns `QuotaExceededError` if `byte_length > MAXIMUM_RANDOM_BYTE_LENGTH`, or `OperationError`
/// if the OS CSPRNG fails.
pub fn random_bytes(byte_length: usize) -> CryptoResult<Vec<u8>> {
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
