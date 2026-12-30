//! Asymmetric cryptography (`Ed25519`, `X25519`, `ECDSA`, `ECDH`, `RSA-*`).

use ed25519_dalek::{
    Signature as Ed25519Signature, Signer as Ed25519Signer, SigningKey as Ed25519SigningKey,
    Verifier as Ed25519Verifier, VerifyingKey as Ed25519VerifyingKey,
};
use pkcs8::{DecodePrivateKey, EncodePrivateKey};
use rand_core::OsRng;
use rsa::traits::{PrivateKeyParts, PublicKeyParts};
use rsa::{BigUint, Oaep, Pkcs1v15Sign, Pss, RsaPrivateKey, RsaPublicKey};
use serde_json::{Value, json};
use spki::{DecodePublicKey, EncodePublicKey};
use ttunlov_crypto_digest::{compute_digest, dispatch_hash};
use ttunlov_interop::InteropError;
use x25519_dalek::{PublicKey as X25519PublicKey, StaticSecret as X25519StaticSecret};

use crate::encoding::{decode_base64url, encode_base64url, encode_hexadecimal};
use crate::keys::{HashAlgorithm, KeyMaterial, NamedCurve};
use crate::{CryptoResult, data_error};

const BITS_PER_BYTE: usize = 8;
struct OkpCurveDescriptor {
    name: &'static str,
    spki_prefix: [u8; 12],
    pkcs8_prefix: [u8; 16],
}

// RFC 8410 ASN.1 DER prefixes for Ed25519 (OID 1.3.101.112) and X25519 (OID 1.3.101.110).
const ED25519_OKP: OkpCurveDescriptor = OkpCurveDescriptor {
    name: "Ed25519",
    spki_prefix: [
        0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
    ],
    pkcs8_prefix: [
        0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04,
        0x20,
    ],
};
const X25519_OKP: OkpCurveDescriptor = OkpCurveDescriptor {
    name: "X25519",
    spki_prefix: [
        0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x03, 0x21, 0x00,
    ],
    pkcs8_prefix: [
        0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04,
        0x20,
    ],
};
const OKP_KEY_BYTE_LENGTH: usize = 32;
const P521_DIGEST_BYTE_LENGTH: usize = 66;
const UNCOMPRESSED_SEC1_POINT_TAG: u8 = 0x04;
const MINIMUM_RSA_MODULUS_BIT_LENGTH: u32 = 1024;
const DEFAULT_RSA_MODULUS_BIT_LENGTH: u32 = 2048;

/// Generates an `Ed25519` `(private_seed_32, public_key_32)` pair.
#[must_use]
pub fn ed25519_generate() -> ([u8; 32], [u8; 32]) {
    let signing_key = Ed25519SigningKey::generate(&mut OsRng);
    let verifying_key = signing_key.verifying_key();
    (signing_key.to_bytes(), verifying_key.to_bytes())
}

/// Signs `message_bytes` with an `Ed25519` private seed.
#[must_use]
pub fn ed25519_sign(private_seed: &[u8; 32], message_bytes: &[u8]) -> Vec<u8> {
    let signing_key = Ed25519SigningKey::from_bytes(private_seed);
    signing_key.sign(message_bytes).to_bytes().to_vec()
}

/// Verifies an `Ed25519` signature against a 32-byte public key.
///
/// # Errors
///
/// Returns `DataError` if the public key bytes are invalid.
pub fn ed25519_verify(
    public_key_bytes: &[u8; 32],
    signature_bytes: &[u8],
    message_bytes: &[u8],
) -> CryptoResult<bool> {
    let verifying_key = Ed25519VerifyingKey::from_bytes(public_key_bytes)
        .map_err(|key_error| data_error(format!("Invalid Ed25519 public key: {key_error}")))?;
    let Ok(signature) = Ed25519Signature::from_slice(signature_bytes) else {
        return Ok(false);
    };
    Ok(verifying_key.verify(message_bytes, &signature).is_ok())
}

/// Exports an `Ed25519` key to `"raw"`, `"pkcs8"`, `"spki"`, or `"jwk"`.
///
/// # Errors
///
/// Returns `NotSupportedError` for incompatible formats or `OperationError` on encoding failure.
pub fn ed25519_export(format: &str, is_private: bool, key_bytes: &[u8; 32]) -> CryptoResult<Value> {
    if format == "spki" && !is_private {
        let _ = Ed25519VerifyingKey::from_bytes(key_bytes)
            .map_err(|decode_error| InteropError::operation(decode_error.to_string()))?;
    }
    okp_export(&ED25519_OKP, format, is_private, key_bytes, |seed| {
        Ed25519SigningKey::from_bytes(seed)
            .verifying_key()
            .to_bytes()
    })
}

/// Imports an `Ed25519` key from `"raw"`, `"pkcs8"`, `"spki"`, or `"jwk"`.
///
/// # Errors
///
/// Returns `DataError` on malformed key material or `NotSupportedError` for invalid format.
pub fn ed25519_import(
    format: &str,
    raw_bytes: &[u8],
    jwk_value: Option<&Value>,
) -> CryptoResult<(bool, [u8; 32])> {
    let (is_private, key_bytes) = match format {
        "spki" => {
            let verifying_key =
                Ed25519VerifyingKey::from_public_key_der(raw_bytes).map_err(|decode_error| {
                    data_error(format!("Invalid Ed25519 SPKI: {decode_error}"))
                })?;
            return Ok((false, verifying_key.to_bytes()));
        }
        "pkcs8" => {
            let signing_key =
                Ed25519SigningKey::from_pkcs8_der(raw_bytes).map_err(|decode_error| {
                    data_error(format!("Invalid Ed25519 PKCS#8: {decode_error}"))
                })?;
            return Ok((true, signing_key.to_bytes()));
        }
        _ => okp_import(&ED25519_OKP, format, raw_bytes, jwk_value)?,
    };
    if format == "raw" && !is_private {
        let _ = Ed25519VerifyingKey::from_bytes(&key_bytes)
            .map_err(|decode_error| data_error(decode_error.to_string()))?;
    }
    Ok((is_private, key_bytes))
}

/// Generates an `X25519` `(private_32, public_32)` pair.
#[must_use]
pub fn x25519_generate() -> ([u8; 32], [u8; 32]) {
    let private_secret = X25519StaticSecret::random_from_rng(OsRng);
    let public_key = X25519PublicKey::from(&private_secret);
    (private_secret.to_bytes(), public_key.to_bytes())
}

/// Performs `X25519` Diffie-Hellman key agreement returning the 32-byte shared secret.
#[must_use]
pub fn x25519_derive(private_key_bytes: &[u8; 32], public_key_bytes: &[u8; 32]) -> Vec<u8> {
    let private_secret = X25519StaticSecret::from(*private_key_bytes);
    let public_key = X25519PublicKey::from(*public_key_bytes);
    private_secret
        .diffie_hellman(&public_key)
        .as_bytes()
        .to_vec()
}

/// Exports an `X25519` key to `"raw"`, `"spki"`, `"pkcs8"`, or `"jwk"`.
///
/// # Errors
///
/// Returns `NotSupportedError` for incompatible formats.
pub fn x25519_export(format: &str, is_private: bool, key_bytes: &[u8; 32]) -> CryptoResult<Value> {
    okp_export(&X25519_OKP, format, is_private, key_bytes, |scalar| {
        let private_secret = X25519StaticSecret::from(*scalar);
        X25519PublicKey::from(&private_secret).to_bytes()
    })
}

/// Imports an `X25519` key from `"raw"`, `"pkcs8"`, `"spki"`, or `"jwk"`.
///
/// # Errors
///
/// Returns `DataError` on malformed input or `NotSupportedError` for invalid format.
pub fn x25519_import(
    format: &str,
    raw_bytes: &[u8],
    jwk_value: Option<&Value>,
) -> CryptoResult<(bool, [u8; 32])> {
    okp_import(&X25519_OKP, format, raw_bytes, jwk_value)
}

fn okp_export(
    curve: &OkpCurveDescriptor,
    format: &str,
    is_private: bool,
    key_bytes: &[u8; 32],
    derive_public: impl FnOnce(&[u8; 32]) -> [u8; 32],
) -> CryptoResult<Value> {
    let curve_name = curve.name;
    match (format, is_private) {
        ("raw", false) => Ok(json!({ "bytes": encode_hexadecimal(key_bytes) })),
        ("spki", false) => {
            let mut der_bytes = Vec::with_capacity(curve.spki_prefix.len() + OKP_KEY_BYTE_LENGTH);
            der_bytes.extend_from_slice(&curve.spki_prefix);
            der_bytes.extend_from_slice(key_bytes);
            Ok(json!({ "bytes": encode_hexadecimal(&der_bytes) }))
        }
        ("pkcs8", true) => {
            let mut der_bytes = Vec::with_capacity(curve.pkcs8_prefix.len() + OKP_KEY_BYTE_LENGTH);
            der_bytes.extend_from_slice(&curve.pkcs8_prefix);
            der_bytes.extend_from_slice(key_bytes);
            Ok(json!({ "bytes": encode_hexadecimal(&der_bytes) }))
        }
        ("jwk", false) => Ok(json!({
            "jwk": {
                "kty": "OKP",
                "crv": curve_name,
                "x": encode_base64url(key_bytes),
                "ext": true,
            }
        })),
        ("jwk", true) => Ok(json!({
            "jwk": {
                "kty": "OKP",
                "crv": curve_name,
                "x": encode_base64url(&derive_public(key_bytes)),
                "d": encode_base64url(key_bytes),
                "ext": true,
            }
        })),
        _ => Err(InteropError::not_supported(format!(
            "Format `{format}` not supported for {curve_name} {} key",
            if is_private { "private" } else { "public" }
        ))),
    }
}

fn okp_import(
    curve: &OkpCurveDescriptor,
    format: &str,
    raw_bytes: &[u8],
    jwk_value: Option<&Value>,
) -> CryptoResult<(bool, [u8; 32])> {
    let curve_name = curve.name;
    match format {
        "raw" => {
            let key_bytes = parse_okp_key_bytes(raw_bytes, || {
                format!("{curve_name} raw public key must be 32 bytes")
            })?;
            Ok((false, key_bytes))
        }
        "spki" => {
            let key_bytes = decode_okp_der(raw_bytes, &curve.spki_prefix, curve_name, "SPKI")?;
            Ok((false, key_bytes))
        }
        "pkcs8" => {
            let key_bytes = decode_okp_der(raw_bytes, &curve.pkcs8_prefix, curve_name, "PKCS#8")?;
            Ok((true, key_bytes))
        }
        "jwk" => {
            let jwk_object = jwk_value.ok_or_else(|| data_error("Missing JWK object"))?;
            if let Some(private_base64) = jwk_object.get("d").and_then(Value::as_str) {
                let decoded = decode_base64url(private_base64)?;
                let key_bytes =
                    parse_okp_key_bytes(&decoded, || format!("Invalid {curve_name} JWK d"))?;
                return Ok((true, key_bytes));
            }
            let Some(public_base64) = jwk_object.get("x").and_then(Value::as_str) else {
                return Err(data_error(format!("{curve_name} JWK missing x/d")));
            };
            let decoded = decode_base64url(public_base64)?;
            let key_bytes =
                parse_okp_key_bytes(&decoded, || format!("Invalid {curve_name} JWK x"))?;
            Ok((false, key_bytes))
        }
        _ => Err(InteropError::not_supported(format!(
            "Unsupported {curve_name} import format `{format}`"
        ))),
    }
}

fn decode_okp_der(
    raw_bytes: &[u8],
    expected_prefix: &[u8],
    curve_name: &str,
    label: &str,
) -> CryptoResult<[u8; 32]> {
    if raw_bytes.len() != expected_prefix.len() + OKP_KEY_BYTE_LENGTH
        || !raw_bytes.starts_with(expected_prefix)
    {
        return Err(data_error(format!("Invalid {curve_name} {label} DER")));
    }
    parse_okp_key_bytes(&raw_bytes[expected_prefix.len()..], || {
        format!("Invalid {curve_name} {label}")
    })
}

fn parse_okp_key_bytes(
    bytes: &[u8],
    error_message: impl FnOnce() -> String,
) -> CryptoResult<[u8; 32]> {
    bytes.try_into().map_err(|_| data_error(error_message()))
}

macro_rules! dispatch_nist_curve {
    ($curve:expr, |$curve_mod:ident| $body:expr) => {
        match $curve {
            NamedCurve::P256 => {
                use p256 as $curve_mod;
                $body
            }
            NamedCurve::P384 => {
                use p384 as $curve_mod;
                $body
            }
            NamedCurve::P521 => {
                use p521 as $curve_mod;
                $body
            }
        }
    };
}

/// Generates a NIST EC `(pkcs8_der, spki_der)` pair for `P-256`, `P-384`, or `P-521`.
///
/// # Errors
///
/// Returns `OperationError` if DER encoding fails.
pub fn ec_generate(curve: NamedCurve) -> CryptoResult<(Vec<u8>, Vec<u8>)> {
    dispatch_nist_curve!(curve, |curve_mod| {
        let secret_key = curve_mod::SecretKey::random(&mut OsRng);
        let public_key = secret_key.public_key();
        let private_key_der = secret_key
            .to_pkcs8_der()
            .map_err(|encode_error| InteropError::operation(encode_error.to_string()))?
            .as_bytes()
            .to_vec();
        let public_key_der = public_key
            .to_public_key_der()
            .map_err(|encode_error| InteropError::operation(encode_error.to_string()))?
            .as_bytes()
            .to_vec();
        Ok((private_key_der, public_key_der))
    })
}

/// Signs `message_bytes` with `ECDSA` using IEEE P1363 raw `r || s` output format required by
/// the W3C Web Cryptography API.
///
/// # Errors
///
/// Returns `DataError` or `OperationError` on invalid key or signing failure.
pub fn ecdsa_sign(
    curve: NamedCurve,
    private_key_der: &[u8],
    hash_algorithm: HashAlgorithm,
    message_bytes: &[u8],
) -> CryptoResult<Vec<u8>> {
    let raw_digest = compute_digest(hash_algorithm, message_bytes);
    let digest = if curve == NamedCurve::P521 {
        pad_p521_digest(&raw_digest)
    } else {
        raw_digest
    };
    dispatch_nist_curve!(curve, |curve_mod| {
        use curve_mod::ecdsa::signature::hazmat::PrehashSigner;
        let secret_key = curve_mod::SecretKey::from_pkcs8_der(private_key_der)
            .map_err(|decode_error| data_error(decode_error.to_string()))?;
        let signer = curve_mod::ecdsa::SigningKey::from_slice(&secret_key.to_bytes())
            .map_err(|decode_error| data_error(decode_error.to_string()))?;
        let signature: curve_mod::ecdsa::Signature = signer
            .sign_prehash(&digest)
            .map_err(|sign_error| InteropError::operation(sign_error.to_string()))?;
        Ok(signature.to_bytes().to_vec())
    })
}

/// Verifies an IEEE P1363 raw `r || s` `ECDSA` signature.
///
/// # Errors
///
/// Returns `DataError` if the public key DER is invalid.
pub fn ecdsa_verify(
    curve: NamedCurve,
    public_key_der: &[u8],
    hash_algorithm: HashAlgorithm,
    signature_bytes: &[u8],
    message_bytes: &[u8],
) -> CryptoResult<bool> {
    let raw_digest = compute_digest(hash_algorithm, message_bytes);
    let digest = if curve == NamedCurve::P521 {
        pad_p521_digest(&raw_digest)
    } else {
        raw_digest
    };
    dispatch_nist_curve!(curve, |curve_mod| {
        use curve_mod::ecdsa::signature::hazmat::PrehashVerifier;
        let public_key = curve_mod::PublicKey::from_public_key_der(public_key_der)
            .map_err(|decode_error| data_error(decode_error.to_string()))?;
        let verifier = curve_mod::ecdsa::VerifyingKey::from_sec1_bytes(&public_key.to_sec1_bytes())
            .map_err(|decode_error| data_error(decode_error.to_string()))?;
        let Ok(signature) = curve_mod::ecdsa::Signature::from_slice(signature_bytes) else {
            return Ok(false);
        };
        Ok(verifier.verify_prehash(&digest, &signature).is_ok())
    })
}

/// Performs `ECDH` key agreement returning the raw shared x-coordinate bytes.
///
/// # Errors
///
/// Returns `DataError` if key decoding fails.
pub fn ecdh_derive(
    curve: NamedCurve,
    private_key_der: &[u8],
    public_key_der: &[u8],
) -> CryptoResult<Vec<u8>> {
    dispatch_nist_curve!(curve, |curve_mod| {
        let secret_key = curve_mod::SecretKey::from_pkcs8_der(private_key_der)
            .map_err(|decode_error| data_error(decode_error.to_string()))?;
        let public_key = curve_mod::PublicKey::from_public_key_der(public_key_der)
            .map_err(|decode_error| data_error(decode_error.to_string()))?;
        let shared_secret =
            curve_mod::ecdh::diffie_hellman(secret_key.to_nonzero_scalar(), public_key.as_affine());
        Ok(shared_secret.raw_secret_bytes().to_vec())
    })
}

/// Exports a NIST EC key to `"raw"`, `"pkcs8"`, `"spki"`, or `"jwk"`.
///
/// # Errors
///
/// Returns `NotSupportedError` or `OperationError` on incompatible format or encoding error.
pub fn ec_export(
    format: &str,
    curve: NamedCurve,
    is_private: bool,
    der_bytes: &[u8],
) -> CryptoResult<Value> {
    match (format, is_private) {
        ("spki", false) | ("pkcs8", true) => Ok(json!({ "bytes": encode_hexadecimal(der_bytes) })),
        ("raw", false) => {
            let sec1_point_bytes = ec_public_sec1(curve, der_bytes)?;
            Ok(json!({ "bytes": encode_hexadecimal(&sec1_point_bytes) }))
        }
        ("jwk", _) => ec_export_jwk(curve, is_private, der_bytes),
        _ => Err(InteropError::not_supported(format!(
            "Format `{format}` not supported for EC {} key",
            if is_private { "private" } else { "public" }
        ))),
    }
}

/// Imports a NIST EC key from `"raw"`, `"pkcs8"`, `"spki"`, or `"jwk"`.
///
/// # Errors
///
/// Returns `DataError` or `NotSupportedError` on invalid input or format.
pub fn ec_import(
    format: &str,
    curve: NamedCurve,
    raw_bytes: &[u8],
    jwk_value: Option<&Value>,
) -> CryptoResult<(bool, Vec<u8>)> {
    match format {
        "pkcs8" => Ok((true, raw_bytes.to_vec())),
        "spki" => {
            let _ = ec_public_sec1(curve, raw_bytes)?;
            Ok((false, raw_bytes.to_vec()))
        }
        "raw" => dispatch_nist_curve!(curve, |curve_mod| {
            let public_key = curve_mod::PublicKey::from_sec1_bytes(raw_bytes)
                .map_err(|decode_error| data_error(decode_error.to_string()))?;
            let der_document = public_key
                .to_public_key_der()
                .map_err(|encode_error| data_error(encode_error.to_string()))?;
            Ok((false, der_document.as_bytes().to_vec()))
        }),
        "jwk" => ec_import_jwk(curve, jwk_value),
        _ => Err(InteropError::not_supported(format!(
            "Unsupported EC import format `{format}`"
        ))),
    }
}

/// Generates an RSA `(pkcs8_der, spki_der)` key pair.
///
/// # Errors
///
/// Returns `OperationError` if key generation or DER encoding fails.
pub fn rsa_generate(modulus_bit_length: u32) -> CryptoResult<(Vec<u8>, Vec<u8>)> {
    if modulus_bit_length < MINIMUM_RSA_MODULUS_BIT_LENGTH {
        return Err(InteropError::operation(
            "RSA modulusLength must be at least 1024 bits",
        ));
    }
    let private_key = RsaPrivateKey::new(&mut OsRng, modulus_bit_length as usize).map_err(
        |key_generation_error| {
            InteropError::operation(format!("RSA keygen failed: {key_generation_error}"))
        },
    )?;
    let public_key = RsaPublicKey::from(&private_key);
    let private_key_der = private_key
        .to_pkcs8_der()
        .map_err(|encode_error| InteropError::operation(encode_error.to_string()))?
        .as_bytes()
        .to_vec();
    let public_key_der = public_key
        .to_public_key_der()
        .map_err(|encode_error| InteropError::operation(encode_error.to_string()))?
        .as_bytes()
        .to_vec();
    Ok((private_key_der, public_key_der))
}

/// Signs using `RSASSA-PKCS1-v1_5`.
///
/// # Errors
///
/// Returns `DataError` or `OperationError` on failure.
pub fn rsa_pkcs1_sign(
    private_key_der: &[u8],
    hash_algorithm: HashAlgorithm,
    message_bytes: &[u8],
) -> CryptoResult<Vec<u8>> {
    let private_key = RsaPrivateKey::from_pkcs8_der(private_key_der)
        .map_err(|decode_error| data_error(decode_error.to_string()))?;
    let digest = compute_digest(hash_algorithm, message_bytes);
    let padding_scheme = dispatch_hash!(hash_algorithm, |Hash| Pkcs1v15Sign::new::<Hash>());
    private_key
        .sign(padding_scheme, &digest)
        .map_err(|sign_error| InteropError::operation(sign_error.to_string()))
}

/// Verifies using `RSASSA-PKCS1-v1_5`.
///
/// # Errors
///
/// Returns `DataError` on invalid public key DER.
pub fn rsa_pkcs1_verify(
    public_key_der: &[u8],
    hash_algorithm: HashAlgorithm,
    signature_bytes: &[u8],
    message_bytes: &[u8],
) -> CryptoResult<bool> {
    let public_key = RsaPublicKey::from_public_key_der(public_key_der)
        .map_err(|decode_error| data_error(decode_error.to_string()))?;
    let digest = compute_digest(hash_algorithm, message_bytes);
    let padding_scheme = dispatch_hash!(hash_algorithm, |Hash| Pkcs1v15Sign::new::<Hash>());
    Ok(public_key
        .verify(padding_scheme, &digest, signature_bytes)
        .is_ok())
}

/// Signs using `RSA-PSS`.
///
/// # Errors
///
/// Returns `DataError` or `OperationError` on failure.
pub fn rsa_pss_sign(
    private_key_der: &[u8],
    hash_algorithm: HashAlgorithm,
    salt_byte_length: usize,
    message_bytes: &[u8],
) -> CryptoResult<Vec<u8>> {
    let private_key = RsaPrivateKey::from_pkcs8_der(private_key_der)
        .map_err(|decode_error| data_error(decode_error.to_string()))?;
    let digest = compute_digest(hash_algorithm, message_bytes);
    let padding_scheme = dispatch_hash!(hash_algorithm, |Hash| Pss::new_with_salt::<Hash>(
        salt_byte_length
    ));
    private_key
        .sign_with_rng(&mut OsRng, padding_scheme, &digest)
        .map_err(|sign_error| InteropError::operation(sign_error.to_string()))
}

/// Verifies using `RSA-PSS`.
///
/// # Errors
///
/// Returns `DataError` on invalid public key DER.
pub fn rsa_pss_verify(
    public_key_der: &[u8],
    hash_algorithm: HashAlgorithm,
    salt_byte_length: usize,
    signature_bytes: &[u8],
    message_bytes: &[u8],
) -> CryptoResult<bool> {
    let public_key = RsaPublicKey::from_public_key_der(public_key_der)
        .map_err(|decode_error| data_error(decode_error.to_string()))?;
    let digest = compute_digest(hash_algorithm, message_bytes);
    let padding_scheme = dispatch_hash!(hash_algorithm, |Hash| Pss::new_with_salt::<Hash>(
        salt_byte_length
    ));
    Ok(public_key
        .verify(padding_scheme, &digest, signature_bytes)
        .is_ok())
}

/// Encrypts using `RSA-OAEP`.
///
/// # Errors
///
/// Returns `DataError` or `OperationError` on failure.
pub fn rsa_oaep_encrypt(
    public_key_der: &[u8],
    hash_algorithm: HashAlgorithm,
    label_bytes: &[u8],
    plaintext: &[u8],
) -> CryptoResult<Vec<u8>> {
    let public_key = RsaPublicKey::from_public_key_der(public_key_der)
        .map_err(|decode_error| data_error(decode_error.to_string()))?;
    let label_text = String::from_utf8_lossy(label_bytes).into_owned();
    let padding = dispatch_hash!(hash_algorithm, |Hash| Oaep::new_with_label::<Hash, _>(
        label_text
    ));
    public_key
        .encrypt(&mut OsRng, padding, plaintext)
        .map_err(|encrypt_error| InteropError::operation(encrypt_error.to_string()))
}

/// Decrypts using `RSA-OAEP`.
///
/// # Errors
///
/// Returns `DataError` or `OperationError` on failure.
pub fn rsa_oaep_decrypt(
    private_key_der: &[u8],
    hash_algorithm: HashAlgorithm,
    label_bytes: &[u8],
    ciphertext: &[u8],
) -> CryptoResult<Vec<u8>> {
    let private_key = RsaPrivateKey::from_pkcs8_der(private_key_der)
        .map_err(|decode_error| data_error(decode_error.to_string()))?;
    let label_text = String::from_utf8_lossy(label_bytes).into_owned();
    let padding = dispatch_hash!(hash_algorithm, |Hash| Oaep::new_with_label::<Hash, _>(
        label_text
    ));
    private_key
        .decrypt(padding, ciphertext)
        .map_err(|decrypt_error| InteropError::operation(decrypt_error.to_string()))
}

/// Extracts modulus bit length from an RSA DER key.
///
/// # Errors
///
/// Returns `DataError` if DER parsing fails.
pub fn rsa_modulus_bits(is_private: bool, der_bytes: &[u8]) -> CryptoResult<u32> {
    let modulus_byte_length = if is_private {
        RsaPrivateKey::from_pkcs8_der(der_bytes)
            .map_err(|decode_error| data_error(decode_error.to_string()))?
            .size()
    } else {
        RsaPublicKey::from_public_key_der(der_bytes)
            .map_err(|decode_error| data_error(decode_error.to_string()))?
            .size()
    };
    Ok(
        u32::try_from(modulus_byte_length.saturating_mul(BITS_PER_BYTE))
            .unwrap_or(DEFAULT_RSA_MODULUS_BIT_LENGTH),
    )
}

/// Imports an RSA key from `"pkcs8"`, `"spki"`, or `"jwk"`.
///
/// # Errors
///
/// Returns `DataError` on malformed key material or `NotSupportedError` for invalid format.
pub fn rsa_import(
    format: &str,
    raw_bytes: &[u8],
    jwk_value: Option<&Value>,
) -> CryptoResult<(bool, Vec<u8>)> {
    match format {
        "pkcs8" => Ok((true, raw_bytes.to_vec())),
        "spki" => Ok((false, raw_bytes.to_vec())),
        "jwk" => rsa_import_jwk(jwk_value),
        _ => Err(InteropError::not_supported("Unsupported RSA import format")),
    }
}

fn decode_jwk_biguint(jwk_object: &Value, field_name: &str) -> CryptoResult<BigUint> {
    let encoded = jwk_object
        .get(field_name)
        .and_then(Value::as_str)
        .ok_or_else(|| data_error(format!("RSA JWK missing `{field_name}`")))?;
    let bytes = decode_base64url(encoded)?;
    Ok(BigUint::from_bytes_be(&bytes))
}

fn rsa_import_jwk(jwk_value: Option<&Value>) -> CryptoResult<(bool, Vec<u8>)> {
    let jwk_object = jwk_value.ok_or_else(|| data_error("Missing JWK object"))?;
    let modulus = decode_jwk_biguint(jwk_object, "n")?;
    let public_exponent = decode_jwk_biguint(jwk_object, "e")?;
    if jwk_object.get("d").and_then(Value::as_str).is_some() {
        let private_exponent = decode_jwk_biguint(jwk_object, "d")?;
        let first_prime = decode_jwk_biguint(jwk_object, "p")?;
        let second_prime = decode_jwk_biguint(jwk_object, "q")?;
        let private_key = RsaPrivateKey::from_components(
            modulus,
            public_exponent,
            private_exponent,
            vec![first_prime, second_prime],
        )
        .map_err(|key_error| data_error(format!("Invalid RSA private JWK: {key_error}")))?;
        let der_document = private_key
            .to_pkcs8_der()
            .map_err(|encode_error| data_error(encode_error.to_string()))?;
        return Ok((true, der_document.as_bytes().to_vec()));
    }
    let public_key = RsaPublicKey::new(modulus, public_exponent)
        .map_err(|key_error| data_error(format!("Invalid RSA public JWK: {key_error}")))?;
    let der_document = public_key
        .to_public_key_der()
        .map_err(|encode_error| data_error(encode_error.to_string()))?;
    Ok((false, der_document.as_bytes().to_vec()))
}

/// Exports an RSA key to `"pkcs8"`, `"spki"`, or `"jwk"`.
///
/// # Errors
///
/// Returns `NotSupportedError` or `OperationError` on incompatible format or encoding error.
pub fn rsa_export(format: &str, key_material: &KeyMaterial) -> CryptoResult<Value> {
    let KeyMaterial::Rsa {
        is_private,
        der_bytes,
        ..
    } = key_material
    else {
        return Err(InteropError::operation("Expected RSA key material"));
    };
    match (format, *is_private) {
        ("spki", false) | ("pkcs8", true) => Ok(json!({ "bytes": encode_hexadecimal(der_bytes) })),
        ("jwk", false) => {
            let public_key = RsaPublicKey::from_public_key_der(der_bytes)
                .map_err(|decode_error| InteropError::operation(decode_error.to_string()))?;
            Ok(json!({
                "jwk": {
                    "kty": "RSA",
                    "n": encode_base64url(&public_key.n().to_bytes_be()),
                    "e": encode_base64url(&public_key.e().to_bytes_be()),
                    "ext": true,
                }
            }))
        }
        ("jwk", true) => {
            let mut private_key = RsaPrivateKey::from_pkcs8_der(der_bytes)
                .map_err(|decode_error| InteropError::operation(decode_error.to_string()))?;
            let _ = private_key.precompute();
            let primes = private_key.primes();
            let mut jwk_map = serde_json::Map::new();
            jwk_map.insert("kty".to_owned(), json!("RSA"));
            jwk_map.insert(
                "n".to_owned(),
                json!(encode_base64url(&private_key.n().to_bytes_be())),
            );
            jwk_map.insert(
                "e".to_owned(),
                json!(encode_base64url(&private_key.e().to_bytes_be())),
            );
            jwk_map.insert(
                "d".to_owned(),
                json!(encode_base64url(&private_key.d().to_bytes_be())),
            );
            if primes.len() >= 2 {
                jwk_map.insert(
                    "p".to_owned(),
                    json!(encode_base64url(&primes[0].to_bytes_be())),
                );
                jwk_map.insert(
                    "q".to_owned(),
                    json!(encode_base64url(&primes[1].to_bytes_be())),
                );
            }
            if let Some(dp) = private_key.dp() {
                jwk_map.insert("dp".to_owned(), json!(encode_base64url(&dp.to_bytes_be())));
            }
            if let Some(dq) = private_key.dq() {
                jwk_map.insert("dq".to_owned(), json!(encode_base64url(&dq.to_bytes_be())));
            }
            if let Some(qi) = private_key.crt_coefficient() {
                jwk_map.insert("qi".to_owned(), json!(encode_base64url(&qi.to_bytes_be())));
            }
            jwk_map.insert("ext".to_owned(), json!(true));
            Ok(json!({ "jwk": Value::Object(jwk_map) }))
        }
        _ => Err(InteropError::not_supported(format!(
            "Format `{format}` not supported for RSA {} key",
            if *is_private { "private" } else { "public" }
        ))),
    }
}

fn pad_p521_digest(digest: &[u8]) -> Vec<u8> {
    // RustCrypto's `p521` prehash API expects a 66-byte buffer; left-pad shorter digests with zeros
    // to match NIST FIPS 186-5 bit-truncation/extension semantics for ECDSA on P-521.
    if digest.len() >= P521_DIGEST_BYTE_LENGTH {
        return digest.to_vec();
    }
    let mut padded_digest = vec![0u8; P521_DIGEST_BYTE_LENGTH];
    let copy_start_index = P521_DIGEST_BYTE_LENGTH - digest.len();
    padded_digest[copy_start_index..].copy_from_slice(digest);
    padded_digest
}

fn ec_public_sec1(curve: NamedCurve, spki_der: &[u8]) -> CryptoResult<Vec<u8>> {
    dispatch_nist_curve!(curve, |curve_mod| {
        let public_key = curve_mod::PublicKey::from_public_key_der(spki_der)
            .map_err(|decode_error| InteropError::operation(decode_error.to_string()))?;
        Ok(public_key.to_sec1_bytes().to_vec())
    })
}

fn ec_export_jwk(curve: NamedCurve, is_private: bool, der_bytes: &[u8]) -> CryptoResult<Value> {
    let coordinate_byte_length = curve.coordinate_byte_length();
    let (sec1_point_bytes, optional_private_scalar) = if is_private {
        dispatch_nist_curve!(curve, |curve_mod| {
            let secret_key = curve_mod::SecretKey::from_pkcs8_der(der_bytes)
                .map_err(|decode_error| InteropError::operation(decode_error.to_string()))?;
            (
                secret_key.public_key().to_sec1_bytes().to_vec(),
                Some(secret_key.to_bytes().to_vec()),
            )
        })
    } else {
        (ec_public_sec1(curve, der_bytes)?, None)
    };

    if sec1_point_bytes.len() != 1 + 2 * coordinate_byte_length
        || sec1_point_bytes[0] != UNCOMPRESSED_SEC1_POINT_TAG
    {
        return Err(InteropError::operation(
            "Expected uncompressed SEC1 EC point",
        ));
    }
    let mut jwk_map = serde_json::Map::new();
    jwk_map.insert("kty".to_owned(), json!("EC"));
    jwk_map.insert("crv".to_owned(), json!(curve.web_name()));
    jwk_map.insert(
        "x".to_owned(),
        json!(encode_base64url(
            &sec1_point_bytes[1..=coordinate_byte_length]
        )),
    );
    jwk_map.insert(
        "y".to_owned(),
        json!(encode_base64url(
            &sec1_point_bytes[1 + coordinate_byte_length..]
        )),
    );
    if let Some(private_scalar_bytes) = optional_private_scalar {
        jwk_map.insert(
            "d".to_owned(),
            json!(encode_base64url(&private_scalar_bytes)),
        );
    }
    jwk_map.insert("ext".to_owned(), json!(true));
    Ok(json!({ "jwk": Value::Object(jwk_map) }))
}

fn ec_import_jwk(curve: NamedCurve, jwk_value: Option<&Value>) -> CryptoResult<(bool, Vec<u8>)> {
    let jwk_object = jwk_value.ok_or_else(|| data_error("Missing JWK object"))?;
    if let Some(private_scalar_base64) = jwk_object.get("d").and_then(Value::as_str) {
        let private_scalar_bytes = decode_base64url(private_scalar_base64)?;
        let der_bytes = dispatch_nist_curve!(curve, |curve_mod| {
            curve_mod::SecretKey::from_slice(&private_scalar_bytes)
                .map_err(|decode_error| data_error(decode_error.to_string()))?
                .to_pkcs8_der()
                .map_err(|encode_error| data_error(encode_error.to_string()))?
                .as_bytes()
                .to_vec()
        });
        return Ok((true, der_bytes));
    }

    let x_coordinate_base64 = jwk_object
        .get("x")
        .and_then(Value::as_str)
        .ok_or_else(|| data_error("EC JWK missing x"))?;
    let y_coordinate_base64 = jwk_object
        .get("y")
        .and_then(Value::as_str)
        .ok_or_else(|| data_error("EC JWK missing y"))?;
    let x_coordinate_bytes = decode_base64url(x_coordinate_base64)?;
    let y_coordinate_bytes = decode_base64url(y_coordinate_base64)?;
    let mut sec1_point_bytes =
        Vec::with_capacity(1 + x_coordinate_bytes.len() + y_coordinate_bytes.len());
    sec1_point_bytes.push(UNCOMPRESSED_SEC1_POINT_TAG);
    sec1_point_bytes.extend_from_slice(&x_coordinate_bytes);
    sec1_point_bytes.extend_from_slice(&y_coordinate_bytes);
    ec_import("raw", curve, &sec1_point_bytes, None)
}
