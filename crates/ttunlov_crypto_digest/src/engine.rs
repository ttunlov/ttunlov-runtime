//! Lightweight `DigestEngine` managing streaming hashers and raw-key HMAC handles.

use std::fmt;

use serde_json::{Value, json};
use ttunlov_host_runtime::handle_table::HandleTable;
use ttunlov_interop::InteropError;

use crate::DigestResult;
use crate::digest::{
    HashAlgorithm, StreamingHasher, StreamingHmac, compute_digest, compute_md5_digest,
};

fn data_error(message: impl Into<String>) -> InteropError {
    InteropError::dom_exception("DataError", message)
}

fn normalize_algorithm_name(algorithm_value: &Value) -> DigestResult<String> {
    algorithm_value
        .as_str()
        .or_else(|| algorithm_value.get("name").and_then(Value::as_str))
        .map(str::to_ascii_uppercase)
        .ok_or_else(|| InteropError::not_supported("Missing algorithm name"))
}

/// Stateful digest and raw-key HMAC engine backed by native handle tables.
#[derive(Default)]
pub struct DigestEngine {
    hashers: HandleTable<StreamingHasher>,
    hmacs: HandleTable<StreamingHmac>,
}

impl fmt::Debug for DigestEngine {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("DigestEngine")
            .field("live_hasher_count", &self.hashers.len())
            .field("live_hmac_count", &self.hmacs.len())
            .finish()
    }
}

impl DigestEngine {
    /// Creates a new empty [`DigestEngine`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            hashers: HandleTable::new(),
            hmacs: HandleTable::new(),
        }
    }

    /// Dispatches a JSON RPC operation for streaming hasher creation and handle disposal.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] for missing/invalid handle IDs or unsupported algorithms/ops.
    pub fn dispatch(&self, operation: &str, payload: &Value) -> DigestResult<Value> {
        match operation {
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
                let hasher_identifier = self.hashers.insert(streaming_hasher);
                Ok(json!({ "hasherId": hasher_identifier }))
            }
            "hasher_dispose" => {
                let hasher_identifier = payload
                    .get("hasherId")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| data_error("Missing hasherId"))?;
                Ok(json!({
                    "disposed": self.hashers.remove(hasher_identifier).is_some()
                }))
            }
            "hmac_dispose" => {
                let hmac_identifier = payload
                    .get("hmacId")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| data_error("Missing hmacId"))?;
                Ok(json!({
                    "disposed": self.hmacs.remove(hmac_identifier).is_some()
                }))
            }
            unknown => Err(InteropError::not_supported(format!(
                "Unsupported crypto digest op: {unknown}"
            ))),
        }
    }

    pub(crate) fn handle_digest_binary(
        &self,
        payload: &Value,
        input_bytes: &[u8],
    ) -> DigestResult<Vec<u8>> {
        let _ = self;
        let algorithm_value = payload
            .get("algorithm")
            .ok_or_else(|| InteropError::not_supported("Missing digest algorithm"))?;
        let algorithm_name = normalize_algorithm_name(algorithm_value)?;
        if algorithm_name == "MD5" {
            return Ok(compute_md5_digest(input_bytes));
        }
        let hash_algorithm = HashAlgorithm::parse(&algorithm_name)?;
        Ok(compute_digest(hash_algorithm, input_bytes))
    }

    pub(crate) fn handle_hasher_update_binary(
        &self,
        payload: &Value,
        chunk_bytes: &[u8],
    ) -> DigestResult<Vec<u8>> {
        let hasher_identifier = payload
            .get("hasherId")
            .and_then(Value::as_u64)
            .ok_or_else(|| data_error("Missing hasherId"))?;
        self.hashers
            .with_entry_mut(hasher_identifier, |hasher| hasher.update(chunk_bytes))
            .ok_or_else(|| data_error("Unknown or finalized hasher handle"))?;
        Ok(Vec::new())
    }

    pub(crate) fn handle_hasher_finalize_binary(&self, payload: &Value) -> DigestResult<Vec<u8>> {
        let hasher_identifier = payload
            .get("hasherId")
            .and_then(Value::as_u64)
            .ok_or_else(|| data_error("Missing hasherId"))?;
        let hasher = self
            .hashers
            .remove(hasher_identifier)
            .ok_or_else(|| data_error("Unknown or finalized hasher handle"))?;
        Ok(hasher.finalize())
    }

    pub(crate) fn handle_hmac_create_raw_binary(
        &self,
        payload: &Value,
        key_bytes: &[u8],
    ) -> DigestResult<Value> {
        let algorithm_value = payload
            .get("algorithm")
            .ok_or_else(|| InteropError::not_supported("Missing HMAC hash algorithm"))?;
        let algorithm_name = normalize_algorithm_name(algorithm_value)?;
        let hash_algorithm = HashAlgorithm::parse(&algorithm_name)?;
        let hmac_identifier = self
            .hmacs
            .insert(StreamingHmac::new(hash_algorithm, key_bytes)?);
        Ok(json!({ "hmacId": hmac_identifier }))
    }

    pub(crate) fn handle_hmac_update_binary(
        &self,
        payload: &Value,
        chunk_bytes: &[u8],
    ) -> DigestResult<Vec<u8>> {
        let hmac_identifier = payload
            .get("hmacId")
            .and_then(Value::as_u64)
            .ok_or_else(|| data_error("Missing hmacId"))?;
        self.hmacs
            .with_entry_mut(hmac_identifier, |mac| mac.update(chunk_bytes))
            .ok_or_else(|| data_error("Unknown or finalized HMAC handle"))?;
        Ok(Vec::new())
    }

    pub(crate) fn handle_hmac_finalize_binary(&self, payload: &Value) -> DigestResult<Vec<u8>> {
        let hmac_identifier = payload
            .get("hmacId")
            .and_then(Value::as_u64)
            .ok_or_else(|| data_error("Missing hmacId"))?;
        let mac = self
            .hmacs
            .remove(hmac_identifier)
            .ok_or_else(|| data_error("Unknown or finalized HMAC handle"))?;
        Ok(mac.finalize())
    }
}
