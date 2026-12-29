//! Standalone `CryptoEngine` orchestrating [`CryptoKeyStore`] across all W3C Web Cryptography
//! operations.

use std::fmt;

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use ttunlov_host_runtime::handle_table::HandleTable;
use ttunlov_interop::InteropError;

use crate::asymmetric::{
    ec_export, ec_generate, ec_import, ecdh_derive, ecdsa_sign, ecdsa_verify, ed25519_export,
    ed25519_generate, ed25519_import, ed25519_sign, ed25519_verify, rsa_export, rsa_generate,
    rsa_import, rsa_modulus_bits, rsa_oaep_decrypt, rsa_oaep_encrypt, rsa_pkcs1_sign,
    rsa_pkcs1_verify, rsa_pss_sign, rsa_pss_verify, x25519_derive, x25519_export, x25519_generate,
    x25519_import,
};
use crate::digest_kdf::{
    StreamingHasher, StreamingHmac, hkdf_derive, hmac_sign, hmac_verify, pbkdf2_derive,
};
use crate::encoding::{
    decode_base64url, decode_hexadecimal, encode_base64url, encode_hexadecimal, random_bytes,
};
use crate::keys::{
    CryptoKeyStore, EmptyUsagePolicy, HashAlgorithm, KeyMaterial, KeyType, NamedCurve, StoredKey,
    validate_usages,
};
use crate::symmetric::{
    aes_cbc_decrypt, aes_cbc_encrypt, aes_ctr_crypt, aes_gcm_decrypt, aes_gcm_encrypt,
    aes_kw_unwrap, aes_kw_wrap, chacha_decrypt, chacha_encrypt, validate_aes_key_bits,
};
use crate::{CryptoResult, data_error, invalid_access};

const BITS_PER_BYTE: usize = 8;
const BITS_PER_BYTE_U64: u64 = 8;
const CHACHA20_KEY_BYTE_LENGTH: usize = 32;
const CHACHA20_KEY_BIT_LENGTH: u64 = 256;
const DEFAULT_RSA_MODULUS_BIT_LENGTH: u64 = 2048;
const DEFAULT_RSA_MODULUS_BIT_LENGTH_U32: u32 = 2048;
const DEFAULT_GCM_TAG_BIT_LENGTH: usize = 128;
const DEFAULT_CTR_COUNTER_BIT_LENGTH: u32 = 64;

#[derive(Deserialize)]
struct GenerateKeyRequest {
    algorithm: Value,
    #[serde(default)]
    extractable: bool,
    #[serde(default)]
    usages: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportKeyRequest {
    format: String,
    algorithm: Value,
    #[serde(default)]
    extractable: bool,
    #[serde(default)]
    usages: Vec<String>,
    #[serde(default)]
    key_data: String,
    jwk: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportKeyRequest {
    format: String,
    key_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CryptRequest {
    algorithm: Value,
    key_id: u64,
    #[serde(default)]
    data: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VerifyRequest {
    algorithm: Value,
    key_id: u64,
    #[serde(default)]
    signature: String,
    #[serde(default)]
    data: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeriveBitsRequest {
    algorithm: Value,
    key_id: u64,
    length: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeriveKeyRequest {
    algorithm: Value,
    derived_key_type: Value,
    key_id: u64,
    #[serde(default)]
    extractable: bool,
    #[serde(default)]
    usages: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WrapKeyRequest {
    format: String,
    key_id: u64,
    wrapping_key_id: u64,
    wrap_algorithm: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UnwrapKeyRequest {
    format: String,
    #[serde(default)]
    wrapped_key: String,
    unwrapping_key_id: u64,
    unwrap_algorithm: Value,
    unwrapped_key_algorithm: Value,
    #[serde(default)]
    extractable: bool,
    #[serde(default)]
    usages: Vec<String>,
}

fn parse_request<T: DeserializeOwned>(payload: &Value, error_message: &str) -> CryptoResult<T> {
    serde_json::from_value(payload.clone()).map_err(|_| data_error(error_message))
}

fn parse_not_supported<T: DeserializeOwned>(
    payload: &Value,
    error_message: &str,
) -> CryptoResult<T> {
    serde_json::from_value(payload.clone()).map_err(|_| InteropError::not_supported(error_message))
}

/// Standalone Web Cryptography engine owning a [`CryptoKeyStore`] and streaming hashers/HMACs.
#[allow(clippy::struct_field_names)]
#[derive(Default)]
pub struct CryptoEngine {
    key_store: CryptoKeyStore,
    hasher_store: HandleTable<StreamingHasher>,
    hmac_store: HandleTable<StreamingHmac>,
}

impl fmt::Debug for CryptoEngine {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("CryptoEngine")
            .field("key_store", &self.key_store)
            .field("live_hasher_count", &self.hasher_store.len())
            .field("live_hmac_count", &self.hmac_store.len())
            .finish()
    }
}

impl CryptoEngine {
    /// Creates a new empty [`CryptoEngine`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            key_store: CryptoKeyStore::new(),
            hasher_store: HandleTable::new(),
            hmac_store: HandleTable::new(),
        }
    }

    /// Dispatches a JSON RPC operation name and payload.
    ///
    /// # Errors
    ///
    /// Returns a spec-compliant [`InteropError`] on invalid parameters, usage violations,
    /// non-extractable exports, or cryptographic failures.
    pub fn dispatch(&self, operation: &str, payload: &Value) -> CryptoResult<Value> {
        match operation {
            "generate_key" => self.handle_generate_key(payload),
            "import_key" => self.handle_import_key(payload),
            "export_key" => self.handle_export_key(payload),
            "encrypt" => self.handle_crypt(payload, false),
            "decrypt" => self.handle_crypt(payload, true),
            "sign" => self.handle_sign(payload),
            "verify" => self.handle_verify(payload),
            "derive_bits" => self.handle_derive_bits(payload),
            "derive_key" => self.handle_derive_key(payload),
            "wrap_key" => self.handle_wrap_key(payload),
            "unwrap_key" => self.handle_unwrap_key(payload),
            "release_key" => {
                let key_id = payload
                    .get("keyId")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| data_error("Missing keyId"))?;
                Ok(json!({ "released": self.key_store.remove(key_id) }))
            }
            "hasher_create" => {
                let algorithm_value = payload
                    .get("algorithm")
                    .ok_or_else(|| InteropError::not_supported("Missing digest algorithm"))?;
                let algorithm_name = normalize_algorithm_name(algorithm_value)?;
                let streaming_hasher = if algorithm_name == "MD5" {
                    StreamingHasher::new_md5()
                } else {
                    let hash_algorithm = HashAlgorithm::parse(&algorithm_name)?;
                    StreamingHasher::new(hash_algorithm)
                };
                let hasher_identifier = self.hasher_store.insert(streaming_hasher);
                Ok(json!({ "hasherId": hasher_identifier }))
            }
            "hasher_release" => {
                let hasher_identifier = payload
                    .get("hasherId")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| data_error("Missing hasherId"))?;
                Ok(json!({
                    "released": self.hasher_store.remove(hasher_identifier).is_some()
                }))
            }
            "hmac_create" => {
                let key_identifier = payload
                    .get("keyId")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| data_error("Missing keyId"))?;
                let key = self.key_store.get(key_identifier)?;
                if key.algorithm_name != "HMAC" {
                    return Err(invalid_access("Expected HMAC key"));
                }
                let KeyMaterial::SecretBytes(key_bytes) = &key.material else {
                    return Err(invalid_access("Expected HMAC secret key"));
                };
                let hash_algorithm = parse_hash_from_algorithm(&key.algorithm_descriptor)?;
                let hmac_identifier = self
                    .hmac_store
                    .insert(StreamingHmac::new(hash_algorithm, key_bytes)?);
                Ok(json!({ "hmacId": hmac_identifier }))
            }
            "hmac_release" => {
                let hmac_identifier = payload
                    .get("hmacId")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| data_error("Missing hmacId"))?;
                Ok(json!({
                    "released": self.hmac_store.remove(hmac_identifier).is_some()
                }))
            }
            unknown => Err(InteropError::not_supported(format!(
                "Unsupported crypto op: {unknown}"
            ))),
        }
    }

    pub(crate) fn handle_hmac_create_raw_binary(
        &self,
        payload: &Value,
        key_bytes: &[u8],
    ) -> CryptoResult<Value> {
        let algorithm_value = payload
            .get("algorithm")
            .ok_or_else(|| InteropError::not_supported("Missing HMAC hash algorithm"))?;
        let algorithm_name = normalize_algorithm_name(algorithm_value)?;
        let hash_algorithm = HashAlgorithm::parse(&algorithm_name)?;
        let hmac_identifier = self
            .hmac_store
            .insert(StreamingHmac::new(hash_algorithm, key_bytes)?);
        Ok(json!({ "hmacId": hmac_identifier }))
    }

    pub(crate) fn handle_hmac_update_binary(
        &self,
        payload: &Value,
        chunk_bytes: &[u8],
    ) -> CryptoResult<Vec<u8>> {
        let hmac_identifier = payload
            .get("hmacId")
            .and_then(Value::as_u64)
            .ok_or_else(|| data_error("Missing hmacId"))?;
        self.hmac_store
            .with_entry_mut(hmac_identifier, |mac| mac.update(chunk_bytes))
            .ok_or_else(|| data_error("Unknown or finalized HMAC handle"))?;
        Ok(Vec::new())
    }

    pub(crate) fn handle_hmac_finalize_binary(&self, payload: &Value) -> CryptoResult<Vec<u8>> {
        let hmac_identifier = payload
            .get("hmacId")
            .and_then(Value::as_u64)
            .ok_or_else(|| data_error("Missing hmacId"))?;
        let mac = self
            .hmac_store
            .remove(hmac_identifier)
            .ok_or_else(|| data_error("Unknown or finalized HMAC handle"))?;
        Ok(mac.finalize())
    }

    pub(crate) fn handle_hasher_update_binary(
        &self,
        payload: &Value,
        chunk_bytes: &[u8],
    ) -> CryptoResult<Vec<u8>> {
        let hasher_identifier = payload
            .get("hasherId")
            .and_then(Value::as_u64)
            .ok_or_else(|| data_error("Missing hasherId"))?;
        self.hasher_store
            .with_entry_mut(hasher_identifier, |hasher| hasher.update(chunk_bytes))
            .ok_or_else(|| data_error("Unknown or finalized hasher handle"))?;
        Ok(Vec::new())
    }

    pub(crate) fn handle_hasher_finalize_binary(&self, payload: &Value) -> CryptoResult<Vec<u8>> {
        let hasher_identifier = payload
            .get("hasherId")
            .and_then(Value::as_u64)
            .ok_or_else(|| data_error("Missing hasherId"))?;
        let hasher = self
            .hasher_store
            .remove(hasher_identifier)
            .ok_or_else(|| data_error("Unknown or finalized hasher handle"))?;
        Ok(hasher.finalize())
    }

    pub(crate) fn handle_import_key_binary(
        &self,
        payload: &Value,
        raw_bytes: &[u8],
    ) -> CryptoResult<Value> {
        let request: ImportKeyRequest =
            parse_not_supported(payload, "Missing key format or algorithm")?;
        let key_json = self.import_key_record(
            &request.format,
            raw_bytes,
            request.jwk.as_ref(),
            &request.algorithm,
            request.extractable,
            &request.usages,
        )?;
        Ok(json!({ "key": key_json }))
    }

    pub(crate) fn handle_export_key_binary(
        &self,
        payload: &Value,
    ) -> CryptoResult<(bool, Vec<u8>)> {
        let request: ExportKeyRequest = parse_request(payload, "Missing format or keyId")?;
        let key = self.key_store.get(request.key_id)?;
        let exported = self.export_key_record(&request.format, &key)?;
        if request.format == "jwk" {
            let bytes = serde_json::to_vec(exported.get("jwk").unwrap_or(&Value::Null))
                .map_err(|error| InteropError::operation(error.to_string()))?;
            Ok((true, bytes))
        } else {
            let bytes =
                decode_hexadecimal(exported.get("bytes").and_then(Value::as_str).unwrap_or(""))?;
            Ok((false, bytes))
        }
    }

    pub(crate) fn handle_crypt_binary(
        &self,
        payload: &Value,
        input_bytes: &[u8],
        is_decrypt: bool,
    ) -> CryptoResult<Vec<u8>> {
        let request: CryptRequest = parse_request(payload, "Missing algorithm or keyId")?;
        let key = self.key_store.get(request.key_id)?;
        key.require_usage(if is_decrypt { "decrypt" } else { "encrypt" })?;
        self.crypt_bytes(&request.algorithm, &key, input_bytes, is_decrypt)
    }

    pub(crate) fn handle_sign_binary(
        &self,
        payload: &Value,
        message: &[u8],
    ) -> CryptoResult<Vec<u8>> {
        let request: CryptRequest = parse_request(payload, "Missing algorithm or keyId")?;
        let key = self.key_store.get(request.key_id)?;
        key.require_usage("sign")?;
        let algorithm_name = normalize_algorithm_name(&request.algorithm)?;
        if algorithm_name != key.algorithm_name {
            return Err(invalid_access("Algorithm mismatch"));
        }
        match (&key.material, algorithm_name.as_str()) {
            (KeyMaterial::SecretBytes(key_bytes), "HMAC") => {
                let hash = parse_hash_from_algorithm(&key.algorithm_descriptor)?;
                hmac_sign(hash, key_bytes, message)
            }
            (
                KeyMaterial::Ed25519 {
                    is_private: true,
                    key_bytes,
                },
                "ED25519",
            ) => Ok(ed25519_sign(key_bytes, message)),
            (
                KeyMaterial::Ec {
                    curve,
                    is_private: true,
                    der_bytes,
                },
                "ECDSA",
            ) => {
                let hash = parse_hash_from_algorithm(&request.algorithm)?;
                ecdsa_sign(*curve, der_bytes, hash, message)
            }
            (
                KeyMaterial::Rsa {
                    hash_algorithm,
                    is_private: true,
                    der_bytes,
                    ..
                },
                "RSASSA-PKCS1-V1_5",
            ) => rsa_pkcs1_sign(der_bytes, *hash_algorithm, message),
            (
                KeyMaterial::Rsa {
                    hash_algorithm,
                    is_private: true,
                    der_bytes,
                    ..
                },
                "RSA-PSS",
            ) => {
                let salt_len = parse_pss_salt_byte_length(&request.algorithm, *hash_algorithm);
                rsa_pss_sign(der_bytes, *hash_algorithm, salt_len, message)
            }
            _ => Err(InteropError::not_supported("Unsupported sign algorithm")),
        }
    }

    pub(crate) fn handle_verify_binary(
        &self,
        payload: &Value,
        message: &[u8],
    ) -> CryptoResult<Value> {
        let request: VerifyRequest = parse_request(payload, "Missing algorithm or keyId")?;
        let key = self.key_store.get(request.key_id)?;
        key.require_usage("verify")?;
        let algorithm_name = normalize_algorithm_name(&request.algorithm)?;
        if algorithm_name != key.algorithm_name {
            return Err(invalid_access("Algorithm mismatch"));
        }
        let signature = decode_hexadecimal(&request.signature)?;
        let is_valid = match (&key.material, algorithm_name.as_str()) {
            (KeyMaterial::SecretBytes(key_bytes), "HMAC") => {
                let hash = parse_hash_from_algorithm(&key.algorithm_descriptor)?;
                hmac_verify(hash, key_bytes, &signature, message)?
            }
            (
                KeyMaterial::Ed25519 {
                    is_private: false,
                    key_bytes,
                },
                "ED25519",
            ) => ed25519_verify(key_bytes, &signature, message)?,
            (
                KeyMaterial::Ec {
                    curve,
                    is_private: false,
                    der_bytes,
                },
                "ECDSA",
            ) => {
                let hash = parse_hash_from_algorithm(&request.algorithm)?;
                ecdsa_verify(*curve, der_bytes, hash, &signature, message)?
            }
            (
                KeyMaterial::Rsa {
                    hash_algorithm,
                    is_private: false,
                    der_bytes,
                    ..
                },
                "RSASSA-PKCS1-V1_5",
            ) => rsa_pkcs1_verify(der_bytes, *hash_algorithm, &signature, message)?,
            (
                KeyMaterial::Rsa {
                    hash_algorithm,
                    is_private: false,
                    der_bytes,
                    ..
                },
                "RSA-PSS",
            ) => {
                let salt_len = parse_pss_salt_byte_length(&request.algorithm, *hash_algorithm);
                rsa_pss_verify(der_bytes, *hash_algorithm, salt_len, &signature, message)?
            }
            _ => {
                return Err(InteropError::not_supported("Unsupported verify algorithm"));
            }
        };
        Ok(json!({ "valid": is_valid }))
    }

    pub(crate) fn handle_derive_bits_binary(&self, payload: &Value) -> CryptoResult<Vec<u8>> {
        let request: DeriveBitsRequest = parse_request(payload, "Missing algorithm or keyId")?;
        let base_key = self.key_store.get(request.key_id)?;
        base_key.require_usage("deriveBits")?;
        self.derive_raw_bits(&request.algorithm, &base_key, request.length)
    }

    pub(crate) fn handle_wrap_key_binary(&self, payload: &Value) -> CryptoResult<Vec<u8>> {
        let request: WrapKeyRequest = parse_request(payload, "Missing wrapKey parameters")?;
        let target_key = self.key_store.get(request.key_id)?;
        target_key.require_extractable()?;
        let wrapping_key = self.key_store.get(request.wrapping_key_id)?;
        wrapping_key.require_usage("wrapKey")?;

        let exported = self.export_key_record(&request.format, &target_key)?;
        let plaintext = if request.format == "jwk" {
            serde_json::to_vec(exported.get("jwk").unwrap_or(&Value::Null))
                .map_err(|error| InteropError::operation(error.to_string()))?
        } else {
            decode_hexadecimal(exported.get("bytes").and_then(Value::as_str).unwrap_or(""))?
        };
        if normalize_algorithm_name(&request.wrap_algorithm)? == "AES-KW" {
            let KeyMaterial::SecretBytes(kek) = &wrapping_key.material else {
                return Err(invalid_access("AES-KW requires secret key"));
            };
            aes_kw_wrap(kek, &plaintext)
        } else {
            self.crypt_bytes(&request.wrap_algorithm, &wrapping_key, &plaintext, false)
        }
    }

    pub(crate) fn handle_unwrap_key_binary(
        &self,
        payload: &Value,
        wrapped_bytes: &[u8],
    ) -> CryptoResult<Value> {
        let request: UnwrapKeyRequest = parse_request(payload, "Missing unwrapKey parameters")?;
        let unwrapping_key = self.key_store.get(request.unwrapping_key_id)?;
        unwrapping_key.require_usage("unwrapKey")?;

        let plaintext = if normalize_algorithm_name(&request.unwrap_algorithm)? == "AES-KW" {
            let KeyMaterial::SecretBytes(kek) = &unwrapping_key.material else {
                return Err(invalid_access("AES-KW requires secret key"));
            };
            aes_kw_unwrap(kek, wrapped_bytes)?
        } else {
            self.crypt_bytes(
                &request.unwrap_algorithm,
                &unwrapping_key,
                wrapped_bytes,
                true,
            )?
        };
        let key_json = if request.format == "jwk" {
            let jwk: Value = serde_json::from_slice(&plaintext)
                .map_err(|error| data_error(format!("Invalid unwrapped JWK: {error}")))?;
            self.import_key_record(
                "jwk",
                &[],
                Some(&jwk),
                &request.unwrapped_key_algorithm,
                request.extractable,
                &request.usages,
            )?
        } else {
            self.import_key_record(
                &request.format,
                &plaintext,
                None,
                &request.unwrapped_key_algorithm,
                request.extractable,
                &request.usages,
            )?
        };
        Ok(json!({ "key": key_json }))
    }

    fn store_secret(&self, key: StoredKey) -> Value {
        let mut handle = key.to_handle_json(0);
        let key_id = self.key_store.insert(key);
        handle["id"] = json!(key_id);
        json!({ "key": handle })
    }

    fn store_key_pair(&self, (private_key, public_key): (StoredKey, StoredKey)) -> Value {
        let mut private_handle = private_key.to_handle_json(0);
        let mut public_handle = public_key.to_handle_json(0);
        let private_id = self.key_store.insert(private_key);
        let public_id = self.key_store.insert(public_key);
        private_handle["id"] = json!(private_id);
        public_handle["id"] = json!(public_id);
        json!({
            "keyPair": {
                "privateKey": private_handle,
                "publicKey": public_handle,
            }
        })
    }

    fn handle_generate_key(&self, payload: &Value) -> CryptoResult<Value> {
        let request: GenerateKeyRequest = parse_not_supported(payload, "Missing algorithm")?;
        let algorithm_name = normalize_algorithm_name(&request.algorithm)?;
        let extractable = request.extractable;
        let usages = &request.usages;

        match algorithm_name.as_str() {
            "AES-GCM" | "AES-CBC" | "AES-CTR" | "AES-KW" | "CHACHA20-POLY1305" | "HMAC" => {
                let key =
                    generate_secret_key(&algorithm_name, &request.algorithm, extractable, usages)?;
                Ok(self.store_secret(key))
            }
            "ED25519" | "X25519" | "ECDSA" | "ECDH" | "RSASSA-PKCS1-V1_5" | "RSA-PSS"
            | "RSA-OAEP" => {
                let pair = generate_asymmetric_pair(
                    &algorithm_name,
                    &request.algorithm,
                    extractable,
                    usages,
                )?;
                Ok(self.store_key_pair(pair))
            }
            _ => Err(InteropError::not_supported(format!(
                "Unsupported generateKey algorithm: {algorithm_name}"
            ))),
        }
    }

    fn handle_import_key(&self, payload: &Value) -> CryptoResult<Value> {
        let request: ImportKeyRequest =
            parse_not_supported(payload, "Missing key format or algorithm")?;
        let raw_bytes = decode_hexadecimal(&request.key_data)?;
        self.handle_import_key_binary(payload, &raw_bytes)
    }

    fn import_key_record(
        &self,
        format: &str,
        raw_bytes: &[u8],
        jwk: Option<&Value>,
        algorithm_value: &Value,
        extractable: bool,
        usages: &[String],
    ) -> CryptoResult<Value> {
        let algorithm_name = normalize_algorithm_name(algorithm_value)?;
        let stored_key = match algorithm_name.as_str() {
            "AES-GCM" | "AES-CBC" | "AES-CTR" | "AES-KW" | "CHACHA20-POLY1305" | "HMAC"
            | "HKDF" | "PBKDF2" => import_secret_key(
                &algorithm_name,
                format,
                raw_bytes,
                jwk,
                algorithm_value,
                extractable,
                usages,
            )?,
            "ED25519" | "X25519" | "ECDSA" | "ECDH" | "RSASSA-PKCS1-V1_5" | "RSA-PSS"
            | "RSA-OAEP" => import_asymmetric_key(
                &algorithm_name,
                format,
                raw_bytes,
                jwk,
                algorithm_value,
                extractable,
                usages,
            )?,
            _ => {
                return Err(InteropError::not_supported(format!(
                    "Unsupported importKey algorithm: {algorithm_name}"
                )));
            }
        };
        let mut handle = stored_key.to_handle_json(0);
        let key_id = self.key_store.insert(stored_key);
        handle["id"] = json!(key_id);
        Ok(handle)
    }

    fn handle_export_key(&self, payload: &Value) -> CryptoResult<Value> {
        let request: ExportKeyRequest = parse_request(payload, "Missing format or keyId")?;
        let key = self.key_store.get(request.key_id)?;
        self.export_key_record(&request.format, &key)
    }

    fn export_key_record(&self, format: &str, key: &StoredKey) -> CryptoResult<Value> {
        let _ = self;
        // Enforce non-extractable key isolation before any key material leaves native storage.
        key.require_extractable()?;
        match &key.material {
            KeyMaterial::SecretBytes(bytes) => match format {
                "raw" => Ok(json!({ "bytes": encode_hexadecimal(bytes) })),
                "jwk" => Ok(json!({
                    "jwk": {
                        "kty": "oct",
                        "k": encode_base64url(bytes),
                        "alg": aes_jwk_algorithm(&key.algorithm_name, bytes.len()),
                        "ext": true,
                        "key_ops": key.usages,
                    }
                })),
                _ => Err(InteropError::not_supported(format!(
                    "Format `{format}` not supported for secret key"
                ))),
            },
            KeyMaterial::Ed25519 {
                is_private,
                key_bytes,
            } => ed25519_export(format, *is_private, key_bytes),
            KeyMaterial::X25519 {
                is_private,
                key_bytes,
            } => x25519_export(format, *is_private, key_bytes),
            KeyMaterial::Ec {
                curve,
                is_private,
                der_bytes,
            } => ec_export(format, *curve, *is_private, der_bytes),
            KeyMaterial::Rsa { .. } => rsa_export(format, &key.material),
        }
    }

    fn handle_crypt(&self, payload: &Value, is_decrypt: bool) -> CryptoResult<Value> {
        let request: CryptRequest = parse_request(payload, "Missing algorithm or keyId")?;
        let key = self.key_store.get(request.key_id)?;
        key.require_usage(if is_decrypt { "decrypt" } else { "encrypt" })?;
        let input_bytes = decode_hexadecimal(&request.data)?;
        let output = self.crypt_bytes(&request.algorithm, &key, &input_bytes, is_decrypt)?;
        Ok(json!({ "bytes": encode_hexadecimal(&output) }))
    }

    fn crypt_bytes(
        &self,
        algorithm_value: &Value,
        key: &StoredKey,
        input: &[u8],
        is_decrypt: bool,
    ) -> CryptoResult<Vec<u8>> {
        let _ = self;
        let algorithm_name = normalize_algorithm_name(algorithm_value)?;
        if algorithm_name != key.algorithm_name {
            return Err(invalid_access("Algorithm mismatch"));
        }
        match (&key.material, algorithm_name.as_str()) {
            (KeyMaterial::SecretBytes(key_bytes), "AES-GCM") => {
                let iv = decode_hex_field(algorithm_value, "iv")?;
                let aad = decode_hex_field(algorithm_value, "additionalData")?;
                let tag_bits = algorithm_value
                    .get("tagLength")
                    .and_then(Value::as_u64)
                    .and_then(|bits| usize::try_from(bits).ok())
                    .unwrap_or(DEFAULT_GCM_TAG_BIT_LENGTH);
                if is_decrypt {
                    aes_gcm_decrypt(key_bytes, &iv, &aad, tag_bits, input)
                } else {
                    aes_gcm_encrypt(key_bytes, &iv, &aad, tag_bits, input)
                }
            }
            (KeyMaterial::SecretBytes(key_bytes), "AES-CBC") => {
                let iv = decode_hex_field(algorithm_value, "iv")?;
                if is_decrypt {
                    aes_cbc_decrypt(key_bytes, &iv, input)
                } else {
                    aes_cbc_encrypt(key_bytes, &iv, input)
                }
            }
            (KeyMaterial::SecretBytes(key_bytes), "AES-CTR") => {
                let counter = decode_hex_field(algorithm_value, "counter")?;
                let counter_bits = algorithm_value
                    .get("length")
                    .and_then(Value::as_u64)
                    .and_then(|bits| u32::try_from(bits).ok())
                    .unwrap_or(DEFAULT_CTR_COUNTER_BIT_LENGTH);
                aes_ctr_crypt(key_bytes, &counter, counter_bits, input)
            }
            (KeyMaterial::SecretBytes(key_bytes), "CHACHA20-POLY1305") => {
                let iv = decode_hex_field(algorithm_value, "iv")?;
                let aad = decode_hex_field(algorithm_value, "additionalData")?;
                if is_decrypt {
                    chacha_decrypt(key_bytes, &iv, &aad, input)
                } else {
                    chacha_encrypt(key_bytes, &iv, &aad, input)
                }
            }
            (
                KeyMaterial::Rsa {
                    hash_algorithm,
                    is_private,
                    der_bytes,
                    ..
                },
                "RSA-OAEP",
            ) if *is_private == is_decrypt => {
                let label = decode_hex_field(algorithm_value, "label")?;
                if is_decrypt {
                    rsa_oaep_decrypt(der_bytes, *hash_algorithm, &label, input)
                } else {
                    rsa_oaep_encrypt(der_bytes, *hash_algorithm, &label, input)
                }
            }
            _ => Err(InteropError::not_supported(if is_decrypt {
                "Unsupported decrypt algorithm"
            } else {
                "Unsupported encrypt algorithm"
            })),
        }
    }

    fn handle_sign(&self, payload: &Value) -> CryptoResult<Value> {
        let request: CryptRequest = parse_request(payload, "Missing algorithm or keyId")?;
        let key = self.key_store.get(request.key_id)?;
        key.require_usage("sign")?;
        let algorithm_name = normalize_algorithm_name(&request.algorithm)?;
        if algorithm_name != key.algorithm_name {
            return Err(invalid_access("Algorithm mismatch"));
        }
        let message = decode_hexadecimal(&request.data)?;
        let signature = match (&key.material, algorithm_name.as_str()) {
            (KeyMaterial::SecretBytes(key_bytes), "HMAC") => {
                let hash = parse_hash_from_algorithm(&key.algorithm_descriptor)?;
                hmac_sign(hash, key_bytes, &message)?
            }
            (
                KeyMaterial::Ed25519 {
                    is_private: true,
                    key_bytes,
                },
                "ED25519",
            ) => ed25519_sign(key_bytes, &message),
            (
                KeyMaterial::Ec {
                    curve,
                    is_private: true,
                    der_bytes,
                },
                "ECDSA",
            ) => {
                let hash = parse_hash_from_algorithm(&request.algorithm)?;
                ecdsa_sign(*curve, der_bytes, hash, &message)?
            }
            (
                KeyMaterial::Rsa {
                    hash_algorithm,
                    is_private: true,
                    der_bytes,
                    ..
                },
                "RSASSA-PKCS1-V1_5",
            ) => rsa_pkcs1_sign(der_bytes, *hash_algorithm, &message)?,
            (
                KeyMaterial::Rsa {
                    hash_algorithm,
                    is_private: true,
                    der_bytes,
                    ..
                },
                "RSA-PSS",
            ) => {
                let salt_len = parse_pss_salt_byte_length(&request.algorithm, *hash_algorithm);
                rsa_pss_sign(der_bytes, *hash_algorithm, salt_len, &message)?
            }
            _ => return Err(InteropError::not_supported("Unsupported sign algorithm")),
        };
        Ok(json!({ "bytes": encode_hexadecimal(&signature) }))
    }

    fn handle_verify(&self, payload: &Value) -> CryptoResult<Value> {
        let request: VerifyRequest = parse_request(payload, "Missing algorithm or keyId")?;
        let key = self.key_store.get(request.key_id)?;
        key.require_usage("verify")?;
        let algorithm_name = normalize_algorithm_name(&request.algorithm)?;
        if algorithm_name != key.algorithm_name {
            return Err(invalid_access("Algorithm mismatch"));
        }
        let signature = decode_hexadecimal(&request.signature)?;
        let message = decode_hexadecimal(&request.data)?;
        let is_valid = match (&key.material, algorithm_name.as_str()) {
            (KeyMaterial::SecretBytes(key_bytes), "HMAC") => {
                let hash = parse_hash_from_algorithm(&key.algorithm_descriptor)?;
                hmac_verify(hash, key_bytes, &signature, &message)?
            }
            (
                KeyMaterial::Ed25519 {
                    is_private: false,
                    key_bytes,
                },
                "ED25519",
            ) => ed25519_verify(key_bytes, &signature, &message)?,
            (
                KeyMaterial::Ec {
                    curve,
                    is_private: false,
                    der_bytes,
                },
                "ECDSA",
            ) => {
                let hash = parse_hash_from_algorithm(&request.algorithm)?;
                ecdsa_verify(*curve, der_bytes, hash, &signature, &message)?
            }
            (
                KeyMaterial::Rsa {
                    hash_algorithm,
                    is_private: false,
                    der_bytes,
                    ..
                },
                "RSASSA-PKCS1-V1_5",
            ) => rsa_pkcs1_verify(der_bytes, *hash_algorithm, &signature, &message)?,
            (
                KeyMaterial::Rsa {
                    hash_algorithm,
                    is_private: false,
                    der_bytes,
                    ..
                },
                "RSA-PSS",
            ) => {
                let salt_len = parse_pss_salt_byte_length(&request.algorithm, *hash_algorithm);
                rsa_pss_verify(der_bytes, *hash_algorithm, salt_len, &signature, &message)?
            }
            _ => return Err(InteropError::not_supported("Unsupported verify algorithm")),
        };
        Ok(json!({ "valid": is_valid }))
    }

    fn handle_derive_bits(&self, payload: &Value) -> CryptoResult<Value> {
        let request: DeriveBitsRequest = parse_request(payload, "Missing algorithm or keyId")?;
        let base_key = self.key_store.get(request.key_id)?;
        base_key.require_usage("deriveBits")?;
        let derived = self.derive_raw_bits(&request.algorithm, &base_key, request.length)?;
        Ok(json!({ "bytes": encode_hexadecimal(&derived) }))
    }

    fn handle_derive_key(&self, payload: &Value) -> CryptoResult<Value> {
        let request: DeriveKeyRequest =
            parse_request(payload, "Missing algorithm, derivedKeyType, or keyId")?;
        let base_key = self.key_store.get(request.key_id)?;
        base_key.require_usage("deriveKey")?;
        let target_name = normalize_algorithm_name(&request.derived_key_type)?;
        let requested_bits = match target_name.as_str() {
            "AES-GCM" | "AES-CBC" | "AES-CTR" | "AES-KW" => request
                .derived_key_type
                .get("length")
                .and_then(Value::as_u64),
            "CHACHA20-POLY1305" => Some(CHACHA20_KEY_BIT_LENGTH),
            "HMAC" => {
                let hash = parse_hash_from_algorithm(&request.derived_key_type)?;
                Some(
                    request
                        .derived_key_type
                        .get("length")
                        .and_then(Value::as_u64)
                        .unwrap_or(hash.block_byte_length() as u64 * BITS_PER_BYTE_U64),
                )
            }
            _ => {
                return Err(InteropError::not_supported(format!(
                    "Unsupported derived key type: {target_name}"
                )));
            }
        };
        let derived_raw = self.derive_raw_bits(&request.algorithm, &base_key, requested_bits)?;
        let key_json = self.import_key_record(
            "raw",
            &derived_raw,
            None,
            &request.derived_key_type,
            request.extractable,
            &request.usages,
        )?;
        Ok(json!({ "key": key_json }))
    }

    fn derive_raw_bits(
        &self,
        algorithm_value: &Value,
        base_key: &StoredKey,
        requested_bits: Option<u64>,
    ) -> CryptoResult<Vec<u8>> {
        let algorithm_name = normalize_algorithm_name(algorithm_value)?;
        if algorithm_name != base_key.algorithm_name {
            return Err(invalid_access("Algorithm mismatch"));
        }
        match (&base_key.material, algorithm_name.as_str()) {
            (
                KeyMaterial::X25519 {
                    is_private: true,
                    key_bytes: priv_bytes,
                },
                "X25519",
            ) => {
                let pub_id = algorithm_value
                    .get("publicKeyId")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| data_error("Missing X25519 public key"))?;
                let KeyMaterial::X25519 {
                    is_private: false,
                    key_bytes: pub_bytes,
                } = self.key_store.get(pub_id)?.material
                else {
                    return Err(invalid_access("Expected X25519 public key"));
                };
                truncate_shared_secret(
                    x25519_derive(priv_bytes, &pub_bytes),
                    requested_bits,
                    "X25519 length too large",
                )
            }
            (
                KeyMaterial::Ec {
                    curve,
                    is_private: true,
                    der_bytes: priv_der,
                },
                "ECDH",
            ) => {
                let pub_id = algorithm_value
                    .get("publicKeyId")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| data_error("Missing ECDH public key"))?;
                let KeyMaterial::Ec {
                    curve: pub_curve,
                    is_private: false,
                    der_bytes: ref pub_der,
                } = self.key_store.get(pub_id)?.material
                else {
                    return Err(invalid_access("Expected ECDH public key"));
                };
                if *curve != pub_curve {
                    return Err(invalid_access("ECDH curve mismatch"));
                }
                truncate_shared_secret(
                    ecdh_derive(*curve, priv_der, pub_der)?,
                    requested_bits,
                    "ECDH length too large",
                )
            }
            (KeyMaterial::SecretBytes(ikm), "HKDF") => {
                let bits = requested_bits
                    .ok_or_else(|| InteropError::operation("HKDF requires bit length"))?;
                if !bits.is_multiple_of(BITS_PER_BYTE_U64) {
                    return Err(InteropError::operation(
                        "HKDF length must be a multiple of 8",
                    ));
                }
                hkdf_derive(
                    parse_hash_from_algorithm(algorithm_value)?,
                    ikm,
                    &decode_hex_field(algorithm_value, "salt")?,
                    &decode_hex_field(algorithm_value, "info")?,
                    usize::try_from(bits / BITS_PER_BYTE_U64).unwrap_or(0),
                )
            }
            (KeyMaterial::SecretBytes(password), "PBKDF2") => {
                let bits = requested_bits
                    .ok_or_else(|| InteropError::operation("PBKDF2 requires bit length"))?;
                if bits == 0 || !bits.is_multiple_of(BITS_PER_BYTE_U64) {
                    return Err(InteropError::operation(
                        "PBKDF2 length must be a non-zero multiple of 8",
                    ));
                }
                let iterations = algorithm_value
                    .get("iterations")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| InteropError::operation("Missing PBKDF2 iterations"))?;
                pbkdf2_derive(
                    parse_hash_from_algorithm(algorithm_value)?,
                    password,
                    &decode_hex_field(algorithm_value, "salt")?,
                    u32::try_from(iterations).unwrap_or(0),
                    usize::try_from(bits / BITS_PER_BYTE_U64).unwrap_or(0),
                )
            }
            _ => Err(InteropError::not_supported(
                "Unsupported deriveBits algorithm",
            )),
        }
    }

    fn handle_wrap_key(&self, payload: &Value) -> CryptoResult<Value> {
        let request: WrapKeyRequest = parse_request(payload, "Missing wrapKey parameters")?;
        let target_key = self.key_store.get(request.key_id)?;
        target_key.require_extractable()?;
        let wrapping_key = self.key_store.get(request.wrapping_key_id)?;
        wrapping_key.require_usage("wrapKey")?;

        let exported = self.export_key_record(&request.format, &target_key)?;
        let plaintext = if request.format == "jwk" {
            serde_json::to_vec(exported.get("jwk").unwrap_or(&Value::Null))
                .map_err(|error| InteropError::operation(error.to_string()))?
        } else {
            decode_hexadecimal(exported.get("bytes").and_then(Value::as_str).unwrap_or(""))?
        };
        let wrapped = if normalize_algorithm_name(&request.wrap_algorithm)? == "AES-KW" {
            let KeyMaterial::SecretBytes(kek) = &wrapping_key.material else {
                return Err(invalid_access("AES-KW requires secret key"));
            };
            aes_kw_wrap(kek, &plaintext)?
        } else {
            self.crypt_bytes(&request.wrap_algorithm, &wrapping_key, &plaintext, false)?
        };
        Ok(json!({ "bytes": encode_hexadecimal(&wrapped) }))
    }

    fn handle_unwrap_key(&self, payload: &Value) -> CryptoResult<Value> {
        let request: UnwrapKeyRequest = parse_request(payload, "Missing unwrapKey parameters")?;
        let wrapped_bytes = decode_hexadecimal(&request.wrapped_key)?;
        let unwrapping_key = self.key_store.get(request.unwrapping_key_id)?;
        unwrapping_key.require_usage("unwrapKey")?;

        let plaintext = if normalize_algorithm_name(&request.unwrap_algorithm)? == "AES-KW" {
            let KeyMaterial::SecretBytes(kek) = &unwrapping_key.material else {
                return Err(invalid_access("AES-KW requires secret key"));
            };
            aes_kw_unwrap(kek, &wrapped_bytes)?
        } else {
            self.crypt_bytes(
                &request.unwrap_algorithm,
                &unwrapping_key,
                &wrapped_bytes,
                true,
            )?
        };
        let key_json = if request.format == "jwk" {
            let jwk: Value = serde_json::from_slice(&plaintext)
                .map_err(|error| data_error(format!("Invalid unwrapped JWK: {error}")))?;
            self.import_key_record(
                "jwk",
                &[],
                Some(&jwk),
                &request.unwrapped_key_algorithm,
                request.extractable,
                &request.usages,
            )?
        } else {
            self.import_key_record(
                &request.format,
                &plaintext,
                None,
                &request.unwrapped_key_algorithm,
                request.extractable,
                &request.usages,
            )?
        };
        Ok(json!({ "key": key_json }))
    }
}

fn build_secret_key(
    algorithm_name: &str,
    algorithm_descriptor: Value,
    is_extractable: bool,
    requested_usages: &[String],
    allowed_usages: &[&str],
    key_bytes: Vec<u8>,
) -> CryptoResult<StoredKey> {
    let usages = validate_usages(
        requested_usages,
        allowed_usages,
        EmptyUsagePolicy::RequireNonEmpty,
    )?;
    Ok(StoredKey {
        key_type: KeyType::Secret,
        is_extractable,
        algorithm_name: algorithm_name.to_owned(),
        algorithm_descriptor,
        usages,
        material: KeyMaterial::SecretBytes(key_bytes),
    })
}

fn hmac_descriptor(hash: HashAlgorithm, bit_length: usize) -> Value {
    json!({
        "name": "HMAC",
        "hash": { "name": hash.web_name() },
        "length": bit_length,
    })
}

fn rsa_descriptor(algorithm_name: &str, modulus_bits: u32, hash: HashAlgorithm) -> Value {
    json!({
        "name": canonical_rsa_name(algorithm_name),
        "modulusLength": modulus_bits,
        "publicExponent": [1, 0, 1],
        "hash": { "name": hash.web_name() },
    })
}

fn generate_secret_key(
    algorithm_name: &str,
    algorithm_value: &Value,
    extractable: bool,
    usages: &[String],
) -> CryptoResult<StoredKey> {
    match algorithm_name {
        "AES-GCM" | "AES-CBC" | "AES-CTR" | "AES-KW" => {
            let bits = algorithm_value
                .get("length")
                .and_then(Value::as_u64)
                .ok_or_else(|| InteropError::operation("Missing AES key length"))?;
            let bit_len = usize::try_from(bits).unwrap_or(0);
            validate_aes_key_bits(bit_len)?;
            build_secret_key(
                algorithm_name,
                json!({ "name": algorithm_name, "length": bits }),
                extractable,
                usages,
                aes_allowed_usages(algorithm_name),
                random_bytes(bit_len / BITS_PER_BYTE)?,
            )
        }
        "CHACHA20-POLY1305" => build_secret_key(
            algorithm_name,
            json!({ "name": "ChaCha20-Poly1305" }),
            extractable,
            usages,
            &["encrypt", "decrypt", "wrapKey", "unwrapKey"],
            random_bytes(CHACHA20_KEY_BYTE_LENGTH)?,
        ),
        "HMAC" => {
            let hash = parse_hash_from_algorithm(algorithm_value)?;
            let bit_len = algorithm_value
                .get("length")
                .and_then(Value::as_u64)
                .map_or(hash.block_byte_length() * BITS_PER_BYTE, |bits| {
                    usize::try_from(bits).unwrap_or(0)
                });
            if bit_len == 0 || !bit_len.is_multiple_of(BITS_PER_BYTE) {
                return Err(InteropError::operation("Invalid HMAC key length"));
            }
            build_secret_key(
                algorithm_name,
                hmac_descriptor(hash, bit_len),
                extractable,
                usages,
                &["sign", "verify"],
                random_bytes(bit_len / BITS_PER_BYTE)?,
            )
        }
        _ => Err(InteropError::not_supported(format!(
            "Unsupported generateKey algorithm: {algorithm_name}"
        ))),
    }
}

fn make_key_pair(
    algorithm_name: &str,
    algorithm_descriptor: Value,
    extractable: bool,
    (private_usages, public_usages): (Vec<String>, Vec<String>),
    private_material: KeyMaterial,
    public_material: KeyMaterial,
) -> (StoredKey, StoredKey) {
    (
        StoredKey {
            key_type: KeyType::Private,
            is_extractable: extractable,
            algorithm_name: algorithm_name.to_owned(),
            algorithm_descriptor: algorithm_descriptor.clone(),
            usages: private_usages,
            material: private_material,
        },
        StoredKey {
            key_type: KeyType::Public,
            is_extractable: true,
            algorithm_name: algorithm_name.to_owned(),
            algorithm_descriptor,
            usages: public_usages,
            material: public_material,
        },
    )
}

fn generate_asymmetric_pair(
    algorithm_name: &str,
    algorithm_value: &Value,
    extractable: bool,
    usages: &[String],
) -> CryptoResult<(StoredKey, StoredKey)> {
    let (private_allowed, public_allowed, missing_message) =
        asymmetric_pair_usage_policy(algorithm_name);
    let pair_usages = if public_allowed.is_empty() {
        (
            validate_usages(usages, private_allowed, EmptyUsagePolicy::RequireNonEmpty)?,
            Vec::new(),
        )
    } else {
        split_key_pair_usages(usages, private_allowed, public_allowed, missing_message)?
    };
    let (descriptor, private_material, public_material) = match algorithm_name {
        "ED25519" => {
            let (priv_b, pub_b) = ed25519_generate();
            (
                json!({ "name": "Ed25519" }),
                KeyMaterial::Ed25519 {
                    is_private: true,
                    key_bytes: priv_b,
                },
                KeyMaterial::Ed25519 {
                    is_private: false,
                    key_bytes: pub_b,
                },
            )
        }
        "X25519" => {
            let (priv_b, pub_b) = x25519_generate();
            (
                json!({ "name": "X25519" }),
                KeyMaterial::X25519 {
                    is_private: true,
                    key_bytes: priv_b,
                },
                KeyMaterial::X25519 {
                    is_private: false,
                    key_bytes: pub_b,
                },
            )
        }
        "ECDSA" | "ECDH" => {
            let curve = parse_named_curve(algorithm_value)?;
            let (priv_der, pub_der) = ec_generate(curve)?;
            (
                json!({ "name": algorithm_name, "namedCurve": curve.web_name() }),
                KeyMaterial::Ec {
                    curve,
                    is_private: true,
                    der_bytes: priv_der,
                },
                KeyMaterial::Ec {
                    curve,
                    is_private: false,
                    der_bytes: pub_der,
                },
            )
        }
        "RSASSA-PKCS1-V1_5" | "RSA-PSS" | "RSA-OAEP" => {
            let hash = parse_hash_from_algorithm(algorithm_value)?;
            let modulus_bits = u32::try_from(
                algorithm_value
                    .get("modulusLength")
                    .and_then(Value::as_u64)
                    .unwrap_or(DEFAULT_RSA_MODULUS_BIT_LENGTH),
            )
            .unwrap_or(DEFAULT_RSA_MODULUS_BIT_LENGTH_U32);
            let (priv_der, pub_der) = rsa_generate(modulus_bits)?;
            (
                rsa_descriptor(algorithm_name, modulus_bits, hash),
                KeyMaterial::Rsa {
                    hash_algorithm: hash,
                    modulus_bit_length: modulus_bits,
                    is_private: true,
                    der_bytes: priv_der,
                },
                KeyMaterial::Rsa {
                    hash_algorithm: hash,
                    modulus_bit_length: modulus_bits,
                    is_private: false,
                    der_bytes: pub_der,
                },
            )
        }
        _ => {
            return Err(InteropError::not_supported(format!(
                "Unsupported generateKey algorithm: {algorithm_name}"
            )));
        }
    };
    Ok(make_key_pair(
        algorithm_name,
        descriptor,
        extractable,
        pair_usages,
        private_material,
        public_material,
    ))
}

fn asymmetric_pair_usage_policy(
    algorithm_name: &str,
) -> (
    &'static [&'static str],
    &'static [&'static str],
    &'static str,
) {
    match algorithm_name {
        "ED25519" => (
            &["sign"],
            &["verify"],
            "Ed25519 generateKey requires `sign` usage",
        ),
        "ECDSA" => (
            &["sign"],
            &["verify"],
            "ECDSA generateKey requires `sign` usage",
        ),
        "X25519" | "ECDH" => (&["deriveBits", "deriveKey"], &[], ""),
        "RSA-OAEP" => (
            &["decrypt", "unwrapKey"],
            &["encrypt", "wrapKey"],
            "RSA generateKey requires a private key usage",
        ),
        _ => (
            &["sign"],
            &["verify"],
            "RSA generateKey requires a private key usage",
        ),
    }
}

fn import_secret_key(
    algorithm_name: &str,
    format: &str,
    raw_bytes: &[u8],
    jwk: Option<&Value>,
    algorithm_value: &Value,
    extractable: bool,
    usages: &[String],
) -> CryptoResult<StoredKey> {
    match algorithm_name {
        "AES-GCM" | "AES-CBC" | "AES-CTR" | "AES-KW" => {
            let key_bytes = import_secret_bytes(format, raw_bytes, jwk, algorithm_name)?;
            let bit_length = key_bytes.len() * BITS_PER_BYTE;
            validate_aes_key_bits(bit_length)?;
            build_secret_key(
                algorithm_name,
                json!({ "name": algorithm_name, "length": bit_length }),
                extractable,
                usages,
                aes_allowed_usages(algorithm_name),
                key_bytes,
            )
        }
        "CHACHA20-POLY1305" => {
            let key_bytes = import_secret_bytes(format, raw_bytes, jwk, algorithm_name)?;
            if key_bytes.len() != CHACHA20_KEY_BYTE_LENGTH {
                return Err(data_error("ChaCha20-Poly1305 key must be 32 bytes"));
            }
            build_secret_key(
                algorithm_name,
                json!({ "name": "ChaCha20-Poly1305" }),
                extractable,
                usages,
                &["encrypt", "decrypt", "wrapKey", "unwrapKey"],
                key_bytes,
            )
        }
        "HMAC" => {
            let hash = parse_hash_from_algorithm(algorithm_value)?;
            let key_bytes = import_secret_bytes(format, raw_bytes, jwk, algorithm_name)?;
            let bit_length = key_bytes.len() * BITS_PER_BYTE;
            build_secret_key(
                algorithm_name,
                hmac_descriptor(hash, bit_length),
                extractable,
                usages,
                &["sign", "verify"],
                key_bytes,
            )
        }
        "HKDF" | "PBKDF2" => {
            if format != "raw" {
                return Err(InteropError::not_supported(format!(
                    "{algorithm_name} only supports `raw` import"
                )));
            }
            // Web Crypto requires KDF base keys to remain non-extractable to prevent raw secret exposure.
            if extractable {
                return Err(InteropError::syntax_error(format!(
                    "{algorithm_name} keys must be non-extractable"
                )));
            }
            build_secret_key(
                algorithm_name,
                json!({ "name": algorithm_name }),
                false,
                usages,
                &["deriveBits", "deriveKey"],
                raw_bytes.to_vec(),
            )
        }
        _ => Err(InteropError::not_supported(format!(
            "Unsupported importKey algorithm: {algorithm_name}"
        ))),
    }
}

fn import_asymmetric_key(
    algorithm_name: &str,
    format: &str,
    raw_bytes: &[u8],
    jwk: Option<&Value>,
    algorithm_value: &Value,
    extractable: bool,
    usages: &[String],
) -> CryptoResult<StoredKey> {
    let (is_private, descriptor, allowed, material) = match algorithm_name {
        "ED25519" => {
            let (is_private, key_bytes) = ed25519_import(format, raw_bytes, jwk)?;
            let allowed: &[&str] = if is_private { &["sign"] } else { &["verify"] };
            (
                is_private,
                json!({ "name": "Ed25519" }),
                allowed,
                KeyMaterial::Ed25519 {
                    is_private,
                    key_bytes,
                },
            )
        }
        "X25519" => {
            let (is_private, key_bytes) = x25519_import(format, raw_bytes, jwk)?;
            let allowed: &[&str] = if is_private {
                &["deriveBits", "deriveKey"]
            } else {
                &[]
            };
            (
                is_private,
                json!({ "name": "X25519" }),
                allowed,
                KeyMaterial::X25519 {
                    is_private,
                    key_bytes,
                },
            )
        }
        "ECDSA" | "ECDH" => {
            let curve = parse_named_curve(algorithm_value)?;
            let (is_private, der_bytes) = ec_import(format, curve, raw_bytes, jwk)?;
            let allowed: &[&str] = match (algorithm_name, is_private) {
                ("ECDSA", true) => &["sign"],
                ("ECDSA", false) => &["verify"],
                ("ECDH", true) => &["deriveBits", "deriveKey"],
                _ => &[],
            };
            (
                is_private,
                json!({ "name": algorithm_name, "namedCurve": curve.web_name() }),
                allowed,
                KeyMaterial::Ec {
                    curve,
                    is_private,
                    der_bytes,
                },
            )
        }
        "RSASSA-PKCS1-V1_5" | "RSA-PSS" | "RSA-OAEP" => {
            let hash = parse_hash_from_algorithm(algorithm_value)?;
            let (is_private, der_bytes) = rsa_import(format, raw_bytes, jwk)?;
            let modulus_bits = rsa_modulus_bits(is_private, &der_bytes)?;
            let allowed: &[&str] = match (algorithm_name, is_private) {
                ("RSA-OAEP", true) => &["decrypt", "unwrapKey"],
                ("RSA-OAEP", false) => &["encrypt", "wrapKey"],
                (_, true) => &["sign"],
                (_, false) => &["verify"],
            };
            (
                is_private,
                rsa_descriptor(algorithm_name, modulus_bits, hash),
                allowed,
                KeyMaterial::Rsa {
                    hash_algorithm: hash,
                    modulus_bit_length: modulus_bits,
                    is_private,
                    der_bytes,
                },
            )
        }
        _ => {
            return Err(InteropError::not_supported(format!(
                "Unsupported importKey algorithm: {algorithm_name}"
            )));
        }
    };
    build_asymmetric_key(
        is_private,
        extractable,
        algorithm_name.to_owned(),
        descriptor,
        usages,
        allowed,
        material,
    )
}

fn aes_allowed_usages(algorithm_name: &str) -> &'static [&'static str] {
    if algorithm_name == "AES-KW" {
        &["wrapKey", "unwrapKey"]
    } else {
        &["encrypt", "decrypt", "wrapKey", "unwrapKey"]
    }
}

fn split_key_pair_usages(
    requested: &[String],
    private_allowed: &[&str],
    public_allowed: &[&str],
    missing_private_message: &str,
) -> CryptoResult<(Vec<String>, Vec<String>)> {
    let mut combined = private_allowed.to_vec();
    combined.extend_from_slice(public_allowed);
    let validated = validate_usages(requested, &combined, EmptyUsagePolicy::RequireNonEmpty)?;
    let private_usages: Vec<String> = validated
        .iter()
        .filter(|usage| private_allowed.contains(&usage.as_str()))
        .cloned()
        .collect();
    let public_usages: Vec<String> = validated
        .iter()
        .filter(|usage| public_allowed.contains(&usage.as_str()))
        .cloned()
        .collect();
    if private_usages.is_empty() {
        return Err(InteropError::syntax_error(missing_private_message));
    }
    Ok((private_usages, public_usages))
}

fn import_secret_bytes(
    format: &str,
    raw_bytes: &[u8],
    jwk: Option<&Value>,
    algorithm_name: &str,
) -> CryptoResult<Vec<u8>> {
    match format {
        "raw" => Ok(raw_bytes.to_vec()),
        "jwk" => {
            let key_base64 = jwk
                .and_then(|object| object.get("k"))
                .and_then(Value::as_str)
                .ok_or_else(|| data_error(format!("{algorithm_name} JWK missing `k`")))?;
            decode_base64url(key_base64)
        }
        _ => Err(InteropError::not_supported(format!(
            "Format `{format}` not supported for {algorithm_name}"
        ))),
    }
}

fn build_asymmetric_key(
    is_private: bool,
    is_extractable: bool,
    algorithm_name: String,
    algorithm_descriptor: Value,
    requested_usages: &[String],
    allowed_usages: &[&str],
    material: KeyMaterial,
) -> CryptoResult<StoredKey> {
    let empty_policy = if is_private {
        EmptyUsagePolicy::RequireNonEmpty
    } else {
        EmptyUsagePolicy::AllowEmpty
    };
    let usages = validate_usages(requested_usages, allowed_usages, empty_policy)?;
    Ok(StoredKey {
        key_type: if is_private {
            KeyType::Private
        } else {
            KeyType::Public
        },
        is_extractable,
        algorithm_name,
        algorithm_descriptor,
        usages,
        material,
    })
}

fn truncate_shared_secret(
    mut secret: Vec<u8>,
    requested_bits: Option<u64>,
    overflow_message: &str,
) -> CryptoResult<Vec<u8>> {
    if let Some(bit_len) = requested_bits {
        let byte_len = usize::try_from(bit_len / BITS_PER_BYTE_U64).unwrap_or(secret.len());
        if byte_len > secret.len() {
            return Err(InteropError::operation(overflow_message));
        }
        secret.truncate(byte_len);
    }
    Ok(secret)
}

fn parse_named_curve(algorithm_value: &Value) -> CryptoResult<NamedCurve> {
    let curve_name = algorithm_value
        .get("namedCurve")
        .and_then(Value::as_str)
        .ok_or_else(|| InteropError::not_supported("Missing namedCurve"))?;
    NamedCurve::parse(curve_name)
}

fn normalize_algorithm_name(algorithm_value: &Value) -> CryptoResult<String> {
    algorithm_value
        .as_str()
        .or_else(|| algorithm_value.get("name").and_then(Value::as_str))
        .map(str::to_ascii_uppercase)
        .ok_or_else(|| InteropError::not_supported("Missing algorithm name"))
}

fn canonical_rsa_name(normalized_name: &str) -> &'static str {
    match normalized_name {
        "RSASSA-PKCS1-V1_5" => "RSASSA-PKCS1-v1_5",
        "RSA-PSS" => "RSA-PSS",
        _ => "RSA-OAEP",
    }
}

fn parse_hash_from_algorithm(algorithm_value: &Value) -> CryptoResult<HashAlgorithm> {
    let hash_value = algorithm_value
        .get("hash")
        .ok_or_else(|| InteropError::not_supported("Missing hash algorithm"))?;
    let hash_name = hash_value
        .as_str()
        .or_else(|| hash_value.get("name").and_then(Value::as_str))
        .ok_or_else(|| InteropError::not_supported("Invalid hash algorithm"))?;
    HashAlgorithm::parse(hash_name)
}

fn parse_pss_salt_byte_length(algorithm_value: &Value, hash_algorithm: HashAlgorithm) -> usize {
    let default_len = hash_algorithm.output_byte_length();
    algorithm_value
        .get("saltLength")
        .and_then(Value::as_u64)
        .and_then(|len| usize::try_from(len).ok())
        .unwrap_or(default_len)
}

fn decode_hex_field(container: &Value, field_name: &str) -> CryptoResult<Vec<u8>> {
    container
        .get(field_name)
        .and_then(Value::as_str)
        .map_or_else(|| Ok(Vec::new()), decode_hexadecimal)
}

fn aes_jwk_algorithm(algorithm_name: &str, key_byte_length: usize) -> String {
    let Some(suffix) = algorithm_name.strip_prefix("AES-") else {
        return "oct".to_owned();
    };
    let bits = key_byte_length * BITS_PER_BYTE;
    if matches!(bits, 128 | 192 | 256) && matches!(suffix, "GCM" | "CBC" | "CTR" | "KW") {
        format!("A{bits}{suffix}")
    } else {
        "oct".to_owned()
    }
}
