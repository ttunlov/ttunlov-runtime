//! Hash algorithms, one-shot/streaming digests (`MD5`, `SHA-1`/`256`/`384`/`512`), and raw `HMAC`.

use hmac::{Hmac, Mac};
use sha2::Digest;
use ttunlov_interop::InteropError;

use crate::DigestResult;

const SHA1_DIGEST_BYTE_LENGTH: usize = 20;
const SHA256_DIGEST_BYTE_LENGTH: usize = 32;
const SHA384_DIGEST_BYTE_LENGTH: usize = 48;
const SHA512_DIGEST_BYTE_LENGTH: usize = 64;

const SMALL_HMAC_BLOCK_BYTE_LENGTH: usize = 64;
const LARGE_HMAC_BLOCK_BYTE_LENGTH: usize = 128;

/// Supported cryptographic hash algorithms.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum HashAlgorithm {
    /// SHA-1 (legacy Web Crypto compatibility).
    Sha1,
    /// SHA-256.
    Sha256,
    /// SHA-384.
    Sha384,
    /// SHA-512.
    Sha512,
}

impl HashAlgorithm {
    /// Parses a hash algorithm name case-insensitively.
    ///
    /// # Errors
    ///
    /// Returns `NotSupportedError` for unknown hash algorithm names.
    pub fn parse(algorithm_name: &str) -> DigestResult<Self> {
        match algorithm_name.to_ascii_uppercase().as_str() {
            "SHA-1" => Ok(Self::Sha1),
            "SHA-256" => Ok(Self::Sha256),
            "SHA-384" => Ok(Self::Sha384),
            "SHA-512" => Ok(Self::Sha512),
            _ => Err(InteropError::not_supported(format!(
                "Unsupported hash algorithm: {algorithm_name}"
            ))),
        }
    }

    /// Canonical Web Crypto name.
    #[must_use]
    pub const fn web_name(self) -> &'static str {
        match self {
            Self::Sha1 => "SHA-1",
            Self::Sha256 => "SHA-256",
            Self::Sha384 => "SHA-384",
            Self::Sha512 => "SHA-512",
        }
    }

    /// Output digest byte length.
    #[must_use]
    pub const fn output_byte_length(self) -> usize {
        match self {
            Self::Sha1 => SHA1_DIGEST_BYTE_LENGTH,
            Self::Sha256 => SHA256_DIGEST_BYTE_LENGTH,
            Self::Sha384 => SHA384_DIGEST_BYTE_LENGTH,
            Self::Sha512 => SHA512_DIGEST_BYTE_LENGTH,
        }
    }

    /// HMAC block byte length.
    #[must_use]
    pub const fn block_byte_length(self) -> usize {
        match self {
            Self::Sha1 | Self::Sha256 => SMALL_HMAC_BLOCK_BYTE_LENGTH,
            Self::Sha384 | Self::Sha512 => LARGE_HMAC_BLOCK_BYTE_LENGTH,
        }
    }
}

/// Dispatches a [`HashAlgorithm`] variant to its concrete `RustCrypto` digest type alias.
#[macro_export]
macro_rules! dispatch_hash {
    ($hash_algorithm:expr, |$hash_type:ident| $body:expr) => {
        match $hash_algorithm {
            $crate::HashAlgorithm::Sha1 => {
                type $hash_type = $crate::sha1::Sha1;
                $body
            }
            $crate::HashAlgorithm::Sha256 => {
                type $hash_type = $crate::sha2::Sha256;
                $body
            }
            $crate::HashAlgorithm::Sha384 => {
                type $hash_type = $crate::sha2::Sha384;
                $body
            }
            $crate::HashAlgorithm::Sha512 => {
                type $hash_type = $crate::sha2::Sha512;
                $body
            }
        }
    };
}

/// Computes a raw hash digest using `hash_algorithm`.
#[must_use]
pub fn compute_digest(hash_algorithm: HashAlgorithm, message_bytes: &[u8]) -> Vec<u8> {
    dispatch_hash!(hash_algorithm, |Hash| Hash::digest(message_bytes).to_vec())
}

/// Computes a raw MD5 digest (legacy non-cryptographic hash, e.g. RFC 9562 `UUIDv3`).
#[must_use]
pub fn compute_md5_digest(message_bytes: &[u8]) -> Vec<u8> {
    md5::Md5::digest(message_bytes).to_vec()
}

/// Incremental streaming digest state held in native Rust memory.
pub enum StreamingHasher {
    /// Incremental MD5 hasher (legacy non-cryptographic hash).
    Md5(md5::Md5),
    /// Incremental SHA-1 hasher.
    Sha1(sha1::Sha1),
    /// Incremental SHA-256 hasher.
    Sha256(sha2::Sha256),
    /// Incremental SHA-384 hasher.
    Sha384(sha2::Sha384),
    /// Incremental SHA-512 hasher.
    Sha512(sha2::Sha512),
}

impl StreamingHasher {
    /// Creates a new incremental hasher for `hash_algorithm`.
    #[must_use]
    pub fn new(hash_algorithm: HashAlgorithm) -> Self {
        match hash_algorithm {
            HashAlgorithm::Sha1 => Self::Sha1(sha1::Sha1::new()),
            HashAlgorithm::Sha256 => Self::Sha256(sha2::Sha256::new()),
            HashAlgorithm::Sha384 => Self::Sha384(sha2::Sha384::new()),
            HashAlgorithm::Sha512 => Self::Sha512(sha2::Sha512::new()),
        }
    }

    /// Creates a new incremental MD5 hasher.
    #[must_use]
    pub fn new_md5() -> Self {
        Self::Md5(md5::Md5::new())
    }

    /// Feeds `chunk_bytes` into the running digest state.
    pub fn update(&mut self, chunk_bytes: &[u8]) {
        match self {
            Self::Md5(state) => state.update(chunk_bytes),
            Self::Sha1(state) => state.update(chunk_bytes),
            Self::Sha256(state) => state.update(chunk_bytes),
            Self::Sha384(state) => state.update(chunk_bytes),
            Self::Sha512(state) => state.update(chunk_bytes),
        }
    }

    /// Consumes the hasher and returns the final digest bytes.
    #[must_use]
    pub fn finalize(self) -> Vec<u8> {
        match self {
            Self::Md5(state) => state.finalize().to_vec(),
            Self::Sha1(state) => state.finalize().to_vec(),
            Self::Sha256(state) => state.finalize().to_vec(),
            Self::Sha384(state) => state.finalize().to_vec(),
            Self::Sha512(state) => state.finalize().to_vec(),
        }
    }
}

/// Incremental streaming HMAC state held in native Rust memory.
pub enum StreamingHmac {
    /// Incremental HMAC-SHA-1 state.
    Sha1(Hmac<sha1::Sha1>),
    /// Incremental HMAC-SHA-256 state.
    Sha256(Hmac<sha2::Sha256>),
    /// Incremental HMAC-SHA-384 state.
    Sha384(Hmac<sha2::Sha384>),
    /// Incremental HMAC-SHA-512 state.
    Sha512(Hmac<sha2::Sha512>),
}

impl StreamingHmac {
    /// Creates a new incremental HMAC state for `hash_algorithm` and `key_bytes`.
    ///
    /// # Errors
    ///
    /// Returns `OperationError` if MAC initialization fails.
    pub fn new(hash_algorithm: HashAlgorithm, key_bytes: &[u8]) -> DigestResult<Self> {
        let map_error =
            |mac_error: hmac::digest::InvalidLength| InteropError::operation(mac_error.to_string());
        match hash_algorithm {
            HashAlgorithm::Sha1 => Ok(Self::Sha1(
                Hmac::<sha1::Sha1>::new_from_slice(key_bytes).map_err(map_error)?,
            )),
            HashAlgorithm::Sha256 => Ok(Self::Sha256(
                Hmac::<sha2::Sha256>::new_from_slice(key_bytes).map_err(map_error)?,
            )),
            HashAlgorithm::Sha384 => Ok(Self::Sha384(
                Hmac::<sha2::Sha384>::new_from_slice(key_bytes).map_err(map_error)?,
            )),
            HashAlgorithm::Sha512 => Ok(Self::Sha512(
                Hmac::<sha2::Sha512>::new_from_slice(key_bytes).map_err(map_error)?,
            )),
        }
    }

    /// Feeds `chunk_bytes` into the running HMAC state.
    pub fn update(&mut self, chunk_bytes: &[u8]) {
        match self {
            Self::Sha1(mac) => mac.update(chunk_bytes),
            Self::Sha256(mac) => mac.update(chunk_bytes),
            Self::Sha384(mac) => mac.update(chunk_bytes),
            Self::Sha512(mac) => mac.update(chunk_bytes),
        }
    }

    /// Consumes the HMAC state and returns the authentication tag bytes.
    #[must_use]
    pub fn finalize(self) -> Vec<u8> {
        match self {
            Self::Sha1(mac) => mac.finalize().into_bytes().to_vec(),
            Self::Sha256(mac) => mac.finalize().into_bytes().to_vec(),
            Self::Sha384(mac) => mac.finalize().into_bytes().to_vec(),
            Self::Sha512(mac) => mac.finalize().into_bytes().to_vec(),
        }
    }
}

/// Computes an `HMAC` tag using `hash_algorithm` and `key_bytes`.
///
/// # Errors
///
/// Returns `OperationError` if MAC initialization fails.
pub fn hmac_sign(
    hash_algorithm: HashAlgorithm,
    key_bytes: &[u8],
    message_bytes: &[u8],
) -> DigestResult<Vec<u8>> {
    dispatch_hash!(hash_algorithm, |Hash| {
        let mut mac = Hmac::<Hash>::new_from_slice(key_bytes)
            .map_err(|mac_error| InteropError::operation(mac_error.to_string()))?;
        mac.update(message_bytes);
        Ok(mac.finalize().into_bytes().to_vec())
    })
}

/// Verifies an `HMAC` tag in constant time.
///
/// # Errors
///
/// Returns `OperationError` if MAC initialization fails.
pub fn hmac_verify(
    hash_algorithm: HashAlgorithm,
    key_bytes: &[u8],
    signature_bytes: &[u8],
    message_bytes: &[u8],
) -> DigestResult<bool> {
    dispatch_hash!(hash_algorithm, |Hash| {
        let mut mac = Hmac::<Hash>::new_from_slice(key_bytes)
            .map_err(|mac_error| InteropError::operation(mac_error.to_string()))?;
        mac.update(message_bytes);
        Ok(mac.verify_slice(signature_bytes).is_ok())
    })
}
