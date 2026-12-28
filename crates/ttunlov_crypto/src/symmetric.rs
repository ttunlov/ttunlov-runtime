//! Symmetric ciphers and key wrapping (`AES-GCM`, `AES-CBC`, `AES-CTR`, `AES-KW`,
//! `ChaCha20-Poly1305`).

use aes::{Aes128, Aes192, Aes256};
use aes_gcm::aead::consts::{U12, U16};
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes128Gcm, Aes256Gcm, AesGcm, Nonce};
use aes_kw::{KekAes128, KekAes192, KekAes256};
use cbc::cipher::block_padding::Pkcs7;
use cbc::cipher::{BlockDecryptMut, BlockEncryptMut, KeyIvInit, StreamCipher};
use chacha20poly1305::{ChaCha20Poly1305, Nonce as ChaChaNonce};

use ttunlov_interop::InteropError;

use crate::CryptoResult;

type Aes192Gcm = AesGcm<Aes192, U12>;

type Aes128CbcEncryptor = cbc::Encryptor<Aes128>;
type Aes192CbcEncryptor = cbc::Encryptor<Aes192>;
type Aes256CbcEncryptor = cbc::Encryptor<Aes256>;
type Aes128CbcDecryptor = cbc::Decryptor<Aes128>;
type Aes192CbcDecryptor = cbc::Decryptor<Aes192>;
type Aes256CbcDecryptor = cbc::Decryptor<Aes256>;

type Aes128Ctr = ctr::Ctr128BE<Aes128>;
type Aes192Ctr = ctr::Ctr128BE<Aes192>;
type Aes256Ctr = ctr::Ctr128BE<Aes256>;

const BITS_PER_BYTE: usize = 8;
const AES_128_KEY_BYTE_LENGTH: usize = 16;
const AES_192_KEY_BYTE_LENGTH: usize = 24;
const AES_256_KEY_BYTE_LENGTH: usize = 32;
const AES_128_KEY_BIT_LENGTH: usize = 128;
const AES_192_KEY_BIT_LENGTH: usize = 192;
const AES_256_KEY_BIT_LENGTH: usize = 256;
const AES_BLOCK_BYTE_LENGTH: usize = 16;

const GCM_STANDARD_NONCE_BYTE_LENGTH: usize = 12;
const GCM_EXTENDED_NONCE_BYTE_LENGTH: usize = 16;
const GCM_FULL_TAG_BYTE_LENGTH: usize = 16;
const GCM_FULL_TAG_BIT_LENGTH: usize = 128;

const CTR_MINIMUM_COUNTER_BITS: u32 = 1;
const CTR_MAXIMUM_COUNTER_BITS: u32 = 128;

const AES_KEY_WRAP_MINIMUM_BYTE_LENGTH: usize = 16;
const AES_KEY_WRAP_BLOCK_BYTE_LENGTH: usize = 8;

const CHACHA20_KEY_BYTE_LENGTH: usize = 32;
const CHACHA20_NONCE_BYTE_LENGTH: usize = 12;

macro_rules! dispatch_aes_gcm {
    ($key_len:expr, $nonce_len:expr, |$cipher:ident, $nonce_size:ident| $body:expr) => {
        match $nonce_len {
            GCM_STANDARD_NONCE_BYTE_LENGTH => {
                type $nonce_size = U12;
                dispatch_aes_key_size!(
                    $key_len,
                    "AES-GCM requires 128/192/256-bit key and 12- or 16-byte IV",
                    Aes128Gcm,
                    Aes192Gcm,
                    Aes256Gcm,
                    |$cipher| $body
                )
            }
            GCM_EXTENDED_NONCE_BYTE_LENGTH => {
                type $nonce_size = U16;
                dispatch_aes_key_size!(
                    $key_len,
                    "AES-GCM requires 128/192/256-bit key and 12- or 16-byte IV",
                    AesGcm<Aes128, U16>,
                    AesGcm<Aes192, U16>,
                    AesGcm<Aes256, U16>,
                    |$cipher| $body
                )
            }
            _ => {
                return Err(InteropError::operation(
                    "AES-GCM requires 128/192/256-bit key and 12- or 16-byte IV",
                ));
            }
        }
    };
}

macro_rules! dispatch_aes_key_size {
    ($key_len:expr, $error_message:expr, $aes128:ty, $aes192:ty, $aes256:ty, |$selected:ident| $body:expr) => {
        match $key_len {
            AES_128_KEY_BYTE_LENGTH => {
                type $selected = $aes128;
                $body
            }
            AES_192_KEY_BYTE_LENGTH => {
                type $selected = $aes192;
                $body
            }
            AES_256_KEY_BYTE_LENGTH => {
                type $selected = $aes256;
                $body
            }
            _ => {
                return Err(InteropError::operation($error_message));
            }
        }
    };
}

/// Validates an AES key length in bits (128, 192, or 256).
///
/// # Errors
///
/// Returns `OperationError` if `key_bit_length` is not 128, 192, or 256.
pub fn validate_aes_key_bits(key_bit_length: usize) -> CryptoResult<()> {
    match key_bit_length {
        AES_128_KEY_BIT_LENGTH | AES_192_KEY_BIT_LENGTH | AES_256_KEY_BIT_LENGTH => Ok(()),
        _ => Err(InteropError::operation(
            "AES key length must be 128, 192, or 256 bits",
        )),
    }
}

/// Encrypts using `AES-GCM` (128/192/256-bit keys, 12-byte or 16-byte nonce, optional AAD/tagLength).
///
/// # Errors
///
/// Returns `OperationError` for invalid key, initialization vector, `tag_bit_length`, or
/// encryption failure.
pub fn aes_gcm_encrypt(
    key_bytes: &[u8],
    initialization_vector: &[u8],
    additional_authenticated_data: &[u8],
    tag_bit_length: usize,
    plaintext: &[u8],
) -> CryptoResult<Vec<u8>> {
    if !matches!(tag_bit_length, 32 | 64 | 96 | 104 | 112 | 120 | 128) {
        return Err(InteropError::operation("Invalid AES-GCM tagLength"));
    }
    let aead_payload = Payload {
        msg: plaintext,
        aad: additional_authenticated_data,
    };
    let mut ciphertext = dispatch_aes_gcm!(
        key_bytes.len(),
        initialization_vector.len(),
        |SelectedCipher, SelectedNonceSize| {
            SelectedCipher::new_from_slice(key_bytes)
                .map_err(|cipher_error| InteropError::operation(cipher_error.to_string()))?
                .encrypt(
                    Nonce::<SelectedNonceSize>::from_slice(initialization_vector),
                    aead_payload,
                )
        }
    )
    .map_err(|_| InteropError::operation("AES-GCM encryption failed"))?;

    let tag_byte_length = tag_bit_length / BITS_PER_BYTE;
    if tag_byte_length < GCM_FULL_TAG_BYTE_LENGTH {
        let truncated_byte_length = ciphertext.len() - (GCM_FULL_TAG_BYTE_LENGTH - tag_byte_length);
        ciphertext.truncate(truncated_byte_length);
    }
    Ok(ciphertext)
}

/// Decrypts using `AES-GCM`.
///
/// # Errors
///
/// Returns `OperationError` on authentication failure or invalid parameters.
pub fn aes_gcm_decrypt(
    key_bytes: &[u8],
    initialization_vector: &[u8],
    additional_authenticated_data: &[u8],
    tag_bit_length: usize,
    ciphertext: &[u8],
) -> CryptoResult<Vec<u8>> {
    if tag_bit_length != GCM_FULL_TAG_BIT_LENGTH {
        return Err(InteropError::operation(
            "AES-GCM decrypt requires 128-bit tagLength",
        ));
    }
    let aead_payload = Payload {
        msg: ciphertext,
        aad: additional_authenticated_data,
    };
    dispatch_aes_gcm!(
        key_bytes.len(),
        initialization_vector.len(),
        |SelectedCipher, SelectedNonceSize| {
            SelectedCipher::new_from_slice(key_bytes)
                .map_err(|cipher_error| InteropError::operation(cipher_error.to_string()))?
                .decrypt(
                    Nonce::<SelectedNonceSize>::from_slice(initialization_vector),
                    aead_payload,
                )
        }
    )
    .map_err(|_| InteropError::operation("AES-GCM authentication failed"))
}

/// Encrypts using `AES-CBC` with PKCS#7 padding.
///
/// # Errors
///
/// Returns `OperationError` on invalid key or initialization vector lengths.
pub fn aes_cbc_encrypt(
    key_bytes: &[u8],
    initialization_vector: &[u8],
    plaintext: &[u8],
) -> CryptoResult<Vec<u8>> {
    if initialization_vector.len() != AES_BLOCK_BYTE_LENGTH {
        return Err(InteropError::operation("AES-CBC requires a 16-byte IV"));
    }
    let ciphertext = dispatch_aes_key_size!(
        key_bytes.len(),
        "AES-CBC requires 128/192/256-bit key",
        Aes128CbcEncryptor,
        Aes192CbcEncryptor,
        Aes256CbcEncryptor,
        |Encryptor| Encryptor::new_from_slices(key_bytes, initialization_vector)
            .map_err(|cipher_error| InteropError::operation(cipher_error.to_string()))?
            .encrypt_padded_vec_mut::<Pkcs7>(plaintext)
    );
    Ok(ciphertext)
}

/// Decrypts using `AES-CBC` with PKCS#7 unpadding.
///
/// # Errors
///
/// Returns `OperationError` on invalid key/IV lengths or padding failure.
pub fn aes_cbc_decrypt(
    key_bytes: &[u8],
    initialization_vector: &[u8],
    ciphertext: &[u8],
) -> CryptoResult<Vec<u8>> {
    if initialization_vector.len() != AES_BLOCK_BYTE_LENGTH {
        return Err(InteropError::operation("AES-CBC requires a 16-byte IV"));
    }
    let plaintext_outcome = dispatch_aes_key_size!(
        key_bytes.len(),
        "AES-CBC requires 128/192/256-bit key",
        Aes128CbcDecryptor,
        Aes192CbcDecryptor,
        Aes256CbcDecryptor,
        |Decryptor| Decryptor::new_from_slices(key_bytes, initialization_vector)
            .map_err(|cipher_error| InteropError::operation(cipher_error.to_string()))?
            .decrypt_padded_vec_mut::<Pkcs7>(ciphertext)
    );
    plaintext_outcome.map_err(|_| InteropError::operation("AES-CBC decryption or padding failed"))
}

/// Encrypts or decrypts using `AES-CTR` (symmetric XOR keystream).
///
/// # Errors
///
/// Returns `OperationError` on invalid key length, counter length (`!= 16`), or
/// `counter_bit_length` outside `1..=128`.
pub fn aes_ctr_crypt(
    key_bytes: &[u8],
    counter_block: &[u8],
    counter_bit_length: u32,
    input_bytes: &[u8],
) -> CryptoResult<Vec<u8>> {
    if counter_block.len() != AES_BLOCK_BYTE_LENGTH {
        return Err(InteropError::operation(
            "AES-CTR requires a 16-byte counter block",
        ));
    }
    if !(CTR_MINIMUM_COUNTER_BITS..=CTR_MAXIMUM_COUNTER_BITS).contains(&counter_bit_length) {
        return Err(InteropError::operation(
            "AES-CTR length must be between 1 and 128",
        ));
    }
    let mut output_buffer = input_bytes.to_vec();
    dispatch_aes_key_size!(
        key_bytes.len(),
        "AES-CTR requires 128/192/256-bit key",
        Aes128Ctr,
        Aes192Ctr,
        Aes256Ctr,
        |CtrCipher| CtrCipher::new_from_slices(key_bytes, counter_block)
            .map_err(|cipher_error| InteropError::operation(cipher_error.to_string()))?
            .apply_keystream(&mut output_buffer)
    );
    Ok(output_buffer)
}

/// Wraps a key using RFC 3394 `AES-KW`.
///
/// # Errors
///
/// Returns `OperationError` if `key_encryption_key` is invalid or `plaintext` length is not a
/// multiple of 8 bytes.
pub fn aes_kw_wrap(key_encryption_key: &[u8], plaintext: &[u8]) -> CryptoResult<Vec<u8>> {
    if plaintext.len() < AES_KEY_WRAP_MINIMUM_BYTE_LENGTH
        || !plaintext
            .len()
            .is_multiple_of(AES_KEY_WRAP_BLOCK_BYTE_LENGTH)
    {
        return Err(InteropError::operation(
            "AES-KW input must be at least 16 bytes and a multiple of 8",
        ));
    }
    let wrapped_outcome = dispatch_aes_key_size!(
        key_encryption_key.len(),
        "AES-KW requires 128/192/256-bit key",
        KekAes128,
        KekAes192,
        KekAes256,
        |KekCipher| KekCipher::try_from(key_encryption_key)
            .map_err(|_| {
                InteropError::operation(format!(
                    "Invalid AES-{}-KW key",
                    key_encryption_key.len() * BITS_PER_BYTE
                ))
            })?
            .wrap_vec(plaintext)
    );
    wrapped_outcome
        .map_err(|wrap_error| InteropError::operation(format!("AES-KW wrap failed: {wrap_error}")))
}

/// Unwraps a key using RFC 3394 `AES-KW`.
///
/// # Errors
///
/// Returns `OperationError` if integrity check fails or lengths are invalid.
pub fn aes_kw_unwrap(key_encryption_key: &[u8], wrapped_key: &[u8]) -> CryptoResult<Vec<u8>> {
    let unwrapped_outcome = dispatch_aes_key_size!(
        key_encryption_key.len(),
        "AES-KW requires 128/192/256-bit key",
        KekAes128,
        KekAes192,
        KekAes256,
        |KekCipher| KekCipher::try_from(key_encryption_key)
            .map_err(|_| {
                InteropError::operation(format!(
                    "Invalid AES-{}-KW key",
                    key_encryption_key.len() * BITS_PER_BYTE
                ))
            })?
            .unwrap_vec(wrapped_key)
    );
    unwrapped_outcome.map_err(|_| InteropError::operation("AES-KW unwrap integrity check failed"))
}

/// Encrypts using `ChaCha20-Poly1305` (256-bit key, 12-byte nonce, optional AAD).
///
/// # Errors
///
/// Returns `OperationError` on invalid key/IV length or encryption failure.
pub fn chacha_encrypt(
    key_bytes: &[u8],
    initialization_vector: &[u8],
    additional_authenticated_data: &[u8],
    plaintext: &[u8],
) -> CryptoResult<Vec<u8>> {
    if key_bytes.len() != CHACHA20_KEY_BYTE_LENGTH
        || initialization_vector.len() != CHACHA20_NONCE_BYTE_LENGTH
    {
        return Err(InteropError::operation(
            "ChaCha20-Poly1305 requires a 32-byte key and 12-byte IV",
        ));
    }
    ChaCha20Poly1305::new_from_slice(key_bytes)
        .map_err(|cipher_error| InteropError::operation(cipher_error.to_string()))?
        .encrypt(
            ChaChaNonce::from_slice(initialization_vector),
            Payload {
                msg: plaintext,
                aad: additional_authenticated_data,
            },
        )
        .map_err(|_| InteropError::operation("ChaCha20-Poly1305 encryption failed"))
}

/// Decrypts using `ChaCha20-Poly1305`.
///
/// # Errors
///
/// Returns `OperationError` on invalid key/IV length or authentication failure.
pub fn chacha_decrypt(
    key_bytes: &[u8],
    initialization_vector: &[u8],
    additional_authenticated_data: &[u8],
    ciphertext: &[u8],
) -> CryptoResult<Vec<u8>> {
    if key_bytes.len() != CHACHA20_KEY_BYTE_LENGTH
        || initialization_vector.len() != CHACHA20_NONCE_BYTE_LENGTH
    {
        return Err(InteropError::operation(
            "ChaCha20-Poly1305 requires a 32-byte key and 12-byte IV",
        ));
    }
    ChaCha20Poly1305::new_from_slice(key_bytes)
        .map_err(|cipher_error| InteropError::operation(cipher_error.to_string()))?
        .decrypt(
            ChaChaNonce::from_slice(initialization_vector),
            Payload {
                msg: ciphertext,
                aad: additional_authenticated_data,
            },
        )
        .map_err(|_| InteropError::operation("ChaCha20-Poly1305 authentication failed"))
}
