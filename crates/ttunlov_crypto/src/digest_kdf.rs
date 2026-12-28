//! Cryptographic digests (`SHA-1`/`256`/`384`/`512`), `HMAC`, `HKDF`, and `PBKDF2`.

use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use pbkdf2::pbkdf2_hmac;
use ttunlov_interop::InteropError;

use crate::CryptoResult;
use crate::keys::HashAlgorithm;

macro_rules! dispatch_hash {
    ($hash_algorithm:expr, |$hash_type:ident| $body:expr) => {
        match $hash_algorithm {
            HashAlgorithm::Sha1 => {
                type $hash_type = sha1::Sha1;
                $body
            }
            HashAlgorithm::Sha256 => {
                type $hash_type = sha2::Sha256;
                $body
            }
            HashAlgorithm::Sha384 => {
                type $hash_type = sha2::Sha384;
                $body
            }
            HashAlgorithm::Sha512 => {
                type $hash_type = sha2::Sha512;
                $body
            }
        }
    };
}

pub(crate) use dispatch_hash;

use sha2::Digest;

/// Computes a raw hash digest using `hash_algorithm`.
#[must_use]
pub fn compute_digest(hash_algorithm: HashAlgorithm, message_bytes: &[u8]) -> Vec<u8> {
    dispatch_hash!(hash_algorithm, |Hash| Hash::digest(message_bytes).to_vec())
}

/// Computes a raw MD5 digest (legacy non-cryptographic hash, e.g. RFC 9562 UUIDv3).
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
    pub fn new(hash_algorithm: HashAlgorithm, key_bytes: &[u8]) -> CryptoResult<Self> {
        let map_error = |mac_error: hmac::digest::InvalidLength| {
            InteropError::operation(mac_error.to_string())
        };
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
) -> CryptoResult<Vec<u8>> {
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
) -> CryptoResult<bool> {
    dispatch_hash!(hash_algorithm, |Hash| {
        let mut mac = Hmac::<Hash>::new_from_slice(key_bytes)
            .map_err(|mac_error| InteropError::operation(mac_error.to_string()))?;
        mac.update(message_bytes);
        Ok(mac.verify_slice(signature_bytes).is_ok())
    })
}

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
