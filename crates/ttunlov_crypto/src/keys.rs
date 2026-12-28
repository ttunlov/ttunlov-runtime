//! Opaque native `CryptoKey` storage and metadata.

use std::fmt;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ttunlov_host_runtime::handle_table::HandleTable;
use zeroize::Zeroize;

use ttunlov_interop::InteropError;

use crate::{CryptoResult, data_error, invalid_access};

const SHA1_DIGEST_BYTE_LENGTH: usize = 20;
const SHA256_DIGEST_BYTE_LENGTH: usize = 32;
const SHA384_DIGEST_BYTE_LENGTH: usize = 48;
const SHA512_DIGEST_BYTE_LENGTH: usize = 64;

const SMALL_HMAC_BLOCK_BYTE_LENGTH: usize = 64;
const LARGE_HMAC_BLOCK_BYTE_LENGTH: usize = 128;

const P256_COORDINATE_BYTE_LENGTH: usize = 32;
const P384_COORDINATE_BYTE_LENGTH: usize = 48;
const P521_COORDINATE_BYTE_LENGTH: usize = 66;

/// Web Crypto key classification (`"secret"`, `"public"`, `"private"`).
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KeyType {
    /// Symmetric or KDF secret key.
    Secret,
    /// Asymmetric public key.
    Public,
    /// Asymmetric private key.
    Private,
}

/// Supported hash algorithms.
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
    pub fn parse(algorithm_name: &str) -> CryptoResult<Self> {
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

/// Supported NIST elliptic curves.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum NamedCurve {
    /// NIST P-256 (`secp256r1`).
    P256,
    /// NIST P-384 (`secp384r1`).
    P384,
    /// NIST P-521 (`secp521r1`).
    P521,
}

impl NamedCurve {
    /// Parses a named curve identifier.
    ///
    /// # Errors
    ///
    /// Returns `NotSupportedError` for unknown curve names.
    pub fn parse(curve_name: &str) -> CryptoResult<Self> {
        match curve_name {
            "P-256" => Ok(Self::P256),
            "P-384" => Ok(Self::P384),
            "P-521" => Ok(Self::P521),
            _ => Err(InteropError::not_supported(format!(
                "Unsupported named curve: {curve_name}"
            ))),
        }
    }

    /// Canonical Web Crypto name.
    #[must_use]
    pub const fn web_name(self) -> &'static str {
        match self {
            Self::P256 => "P-256",
            Self::P384 => "P-384",
            Self::P521 => "P-521",
        }
    }

    /// Coordinate byte length.
    #[must_use]
    pub const fn coordinate_byte_length(self) -> usize {
        match self {
            Self::P256 => P256_COORDINATE_BYTE_LENGTH,
            Self::P384 => P384_COORDINATE_BYTE_LENGTH,
            Self::P521 => P521_COORDINATE_BYTE_LENGTH,
        }
    }
}

/// Whether `validate_usages` permits an empty usage slice.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EmptyUsagePolicy {
    /// Empty usages are permitted (for example, public keys with no required operations).
    AllowEmpty,
    /// At least one valid usage must be specified.
    RequireNonEmpty,
}

/// Raw key material held exclusively inside native Rust memory.
#[derive(Clone, Debug)]
pub enum KeyMaterial {
    /// Symmetric or KDF raw bytes (zeroized on drop).
    SecretBytes(Vec<u8>),
    /// Ed25519 private seed (32 bytes) or public key (32 bytes).
    Ed25519 {
        /// Whether this holds a private key seed or a public key.
        is_private: bool,
        /// Raw 32-byte seed (private) or 32-byte compressed point (public).
        key_bytes: [u8; 32],
    },
    /// X25519 private scalar or public point (32 bytes).
    X25519 {
        /// Whether this holds a private scalar or a public point.
        is_private: bool,
        /// Raw 32-byte key material.
        key_bytes: [u8; 32],
    },
    /// NIST EC key stored as PKCS#8 DER (private) or SPKI DER (public).
    Ec {
        /// Elliptic curve.
        curve: NamedCurve,
        /// Whether this is a private key (`pkcs8` DER) or public key (`spki` DER).
        is_private: bool,
        /// DER-encoded key bytes.
        der_bytes: Vec<u8>,
    },
    /// RSA key stored as PKCS#8 DER (private) or SPKI DER (public).
    Rsa {
        /// Hash algorithm bound to the key.
        hash_algorithm: HashAlgorithm,
        /// Modulus length in bits.
        modulus_bit_length: u32,
        /// Whether this is a private key (`pkcs8` DER) or public key (`spki` DER).
        is_private: bool,
        /// DER-encoded key bytes.
        der_bytes: Vec<u8>,
    },
}

impl Drop for KeyMaterial {
    fn drop(&mut self) {
        // Always overwrite native secret material on drop so key bytes do not linger in heap memory.
        match self {
            Self::SecretBytes(secret_bytes)
            | Self::Ec {
                der_bytes: secret_bytes,
                ..
            }
            | Self::Rsa {
                der_bytes: secret_bytes,
                ..
            } => {
                secret_bytes.zeroize();
            }
            Self::Ed25519 { key_bytes, .. } | Self::X25519 { key_bytes, .. } => {
                key_bytes.zeroize();
            }
        }
    }
}

/// Complete key record stored behind an opaque `u64` handle.
#[derive(Clone, Debug)]
pub struct StoredKey {
    /// Key classification (`secret`, `public`, `private`).
    pub key_type: KeyType,
    /// Whether `exportKey` / `wrapKey` may read this key's material.
    pub is_extractable: bool,
    /// Normalized Web Crypto algorithm name (for example, `"AES-GCM"`).
    pub algorithm_name: String,
    /// Web Crypto `KeyAlgorithm` JSON descriptor exposed on JS `CryptoKey.algorithm`.
    pub algorithm_descriptor: Value,
    /// Permitted `KeyUsage` strings.
    pub usages: Vec<String>,
    /// Native-only key bytes.
    pub material: KeyMaterial,
}

impl StoredKey {
    /// Returns `true` if `usage` is permitted on this key.
    #[must_use]
    pub fn has_usage(&self, usage: &str) -> bool {
        self.usages.iter().any(|permitted| permitted == usage)
    }

    /// Checks that `usage` is permitted, returning `InvalidAccessError` otherwise.
    ///
    /// # Errors
    ///
    /// Returns `InvalidAccessError` if `usage` is absent from `self.usages`.
    pub fn require_usage(&self, usage: &str) -> CryptoResult<()> {
        if self.has_usage(usage) {
            return Ok(());
        }
        Err(invalid_access(format!(
            "Key does not permit usage `{usage}`"
        )))
    }

    /// Checks that `self.is_extractable` is `true`, returning `InvalidAccessError` otherwise.
    ///
    /// # Errors
    ///
    /// Returns `InvalidAccessError` if this key is non-extractable.
    pub fn require_extractable(&self) -> CryptoResult<()> {
        if self.is_extractable {
            return Ok(());
        }
        Err(invalid_access("Key is not extractable"))
    }

    /// Returns the JS-visible opaque handle metadata (never includes raw key bytes).
    #[must_use]
    pub fn to_handle_json(&self, key_identifier: u64) -> Value {
        serde_json::json!({
            "id": key_identifier,
            "type": self.key_type,
            "extractable": self.is_extractable,
            "algorithm": self.algorithm_descriptor,
            "usages": self.usages,
        })
    }
}

/// Thread-safe opaque `CryptoKey` store.
pub struct CryptoKeyStore {
    entries: HandleTable<StoredKey>,
}

impl fmt::Debug for CryptoKeyStore {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("CryptoKeyStore")
            .field("live_key_count", &self.entries.len())
            .finish()
    }
}

impl Default for CryptoKeyStore {
    fn default() -> Self {
        Self::new()
    }
}

impl CryptoKeyStore {
    /// Creates an empty [`CryptoKeyStore`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            entries: HandleTable::new(),
        }
    }

    /// Stores `key` and returns its opaque handle identifier.
    pub fn insert(&self, key: StoredKey) -> u64 {
        self.entries.insert(key)
    }

    /// Retrieves a cloned [`StoredKey`] by handle identifier.
    ///
    /// # Errors
    ///
    /// Returns `DataError` if `key_identifier` does not correspond to a live key.
    pub fn get(&self, key_identifier: u64) -> CryptoResult<StoredKey> {
        self.entries
            .get_cloned(key_identifier)
            .ok_or_else(|| data_error("Unknown CryptoKey handle"))
    }

    /// Removes and drops (zeroizing) a key by handle identifier.
    pub fn remove(&self, key_identifier: u64) -> bool {
        self.entries.remove(key_identifier).is_some()
    }
}

/// Validates and deduplicates requested `KeyUsage` strings against `allowed_usages`.
///
/// # Errors
///
/// Returns `SyntaxError` if an unknown/disallowed usage is present or when `empty_policy`
/// is [`EmptyUsagePolicy::RequireNonEmpty`] and `requested_usages` is empty.
pub fn validate_usages(
    requested_usages: &[String],
    allowed_usages: &[&str],
    empty_policy: EmptyUsagePolicy,
) -> CryptoResult<Vec<String>> {
    if empty_policy == EmptyUsagePolicy::RequireNonEmpty && requested_usages.is_empty() {
        return Err(InteropError::syntax_error(
            "Usages cannot be empty for this key",
        ));
    }
    let mut deduplicated_usages = Vec::with_capacity(requested_usages.len());
    for usage in requested_usages {
        if !allowed_usages.contains(&usage.as_str()) {
            return Err(InteropError::syntax_error(format!(
                "Invalid key usage `{usage}`"
            )));
        }
        if !deduplicated_usages.contains(usage) {
            deduplicated_usages.push(usage.clone());
        }
    }
    Ok(deduplicated_usages)
}
