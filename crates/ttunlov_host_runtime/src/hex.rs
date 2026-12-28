//! Lowercase hexadecimal encoding and strict decoding helpers.

use std::error::Error;
use std::fmt;

const LOWERCASE_HEX_DIGITS: &[u8; 16] = b"0123456789abcdef";

/// Error returned when decoding an invalid hexadecimal string.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum HexDecodeError {
    /// Input byte length was odd and cannot form complete byte pairs.
    OddLength {
        /// Byte length of the offending input.
        length: usize,
    },
    /// Input contained a non-hexadecimal ASCII byte at `index`.
    InvalidByte {
        /// Zero-based byte offset of the invalid character.
        index: usize,
        /// Offending raw byte value.
        byte: u8,
    },
}

impl fmt::Display for HexDecodeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::OddLength { length } => {
                write!(formatter, "hexadecimal string has odd length ({length})")
            }
            Self::InvalidByte { index, byte } => {
                write!(
                    formatter,
                    "invalid hexadecimal byte 0x{byte:02x} at index {index}"
                )
            }
        }
    }
}

impl Error for HexDecodeError {}

fn decode_hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// Encodes `bytes` as a lowercase hexadecimal string.
#[must_use]
pub fn encode_hexadecimal(bytes: &[u8]) -> String {
    let mut encoded = Vec::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        encoded.push(LOWERCASE_HEX_DIGITS[usize::from(byte >> 4)]);
        encoded.push(LOWERCASE_HEX_DIGITS[usize::from(byte & 0x0f)]);
    }
    // SAFETY: `LOWERCASE_HEX_DIGITS` contains exclusively valid ASCII bytes.
    String::from_utf8(encoded).unwrap_or_default()
}

/// Strictly decodes an ASCII hexadecimal string (upper or lower case) into raw bytes.
///
/// # Errors
///
/// Returns [`HexDecodeError::OddLength`] if `encoded.len()` is odd, or
/// [`HexDecodeError::InvalidByte`] if any byte is not in `0-9`, `a-f`, or `A-F`.
pub fn decode_hexadecimal(encoded: &str) -> Result<Vec<u8>, HexDecodeError> {
    let raw_bytes = encoded.as_bytes();
    if !raw_bytes.len().is_multiple_of(2) {
        return Err(HexDecodeError::OddLength {
            length: raw_bytes.len(),
        });
    }

    let mut decoded = Vec::with_capacity(raw_bytes.len() / 2);
    for (pair_index, pair) in raw_bytes.as_chunks::<2>().0.iter().enumerate() {
        let high_index = pair_index * 2;
        let high_nibble = decode_hex_nibble(pair[0]).ok_or(HexDecodeError::InvalidByte {
            index: high_index,
            byte: pair[0],
        })?;
        let low_nibble = decode_hex_nibble(pair[1]).ok_or(HexDecodeError::InvalidByte {
            index: high_index + 1,
            byte: pair[1],
        })?;
        decoded.push((high_nibble << 4) | low_nibble);
    }

    Ok(decoded)
}

#[cfg(test)]
#[path = "hex_tests.rs"]
mod tests;
