//! Typed request wrapper and checked JSON field extractors for `HostChannel` RPC handlers.

use serde::de::DeserializeOwned;
use serde_json::{Map, Value};

use crate::InteropError;

/// Decoded Tier-1 `HostChannel` invocation carrying the operation name, parsed JSON payload,
/// and optional zero-copy binary input slice.
#[derive(Clone, Debug)]
pub struct RpcRequest<'a> {
    /// Operation name dispatched by the capability channel.
    pub operation: &'a str,
    /// Parsed JSON payload (defaults to an empty JSON object `{}` when the raw payload is blank).
    pub payload: Value,
    /// Optional binary input slice supplied by `callBinary` (`&[]` for JSON-only calls).
    pub bytes: &'a [u8],
}

impl<'a> RpcRequest<'a> {
    /// Parses a raw `(operation, payload_json, bytes)` invocation into an [`RpcRequest`].
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`SyntaxError`) when `payload_json` is non-empty and invalid JSON.
    pub fn parse(
        operation: &'a str,
        payload_json: &str,
        bytes: &'a [u8],
    ) -> Result<Self, InteropError> {
        let trimmed = payload_json.trim();
        let payload = if trimmed.is_empty() {
            Value::Object(Map::new())
        } else {
            serde_json::from_str(trimmed)
                .map_err(|error| InteropError::syntax_error(format!("Invalid RPC JSON: {error}")))?
        };
        Ok(Self {
            operation,
            payload,
            bytes,
        })
    }

    /// Returns a required string field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError`) if `key` is missing or not a JSON string.
    pub fn str(&self, key: &str) -> Result<&str, InteropError> {
        self.payload
            .get(key)
            .and_then(Value::as_str)
            .ok_or_else(|| InteropError::type_error(format!("Missing or invalid string `{key}`")))
    }

    /// Returns an optional string field from `payload`.
    #[must_use]
    pub fn optional_str(&self, key: &str) -> Option<&str> {
        self.payload.get(key).and_then(Value::as_str)
    }

    /// Returns a string field that may be absent, `null`, or a JSON string.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError`) if `key` is present with a non-null, non-string value.
    pub fn nullable_str(&self, key: &str) -> Result<Option<&str>, InteropError> {
        match self.payload.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(text)) => Ok(Some(text.as_str())),
            Some(_) => Err(InteropError::type_error(format!(
                "Invalid string or null field `{key}`"
            ))),
        }
    }

    /// Returns a required unsigned 8-bit integer field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError` or `RangeError`) if `key` is missing or out of range.
    pub fn u8(&self, key: &str) -> Result<u8, InteropError> {
        let raw = self.u64(key)?;
        u8::try_from(raw)
            .map_err(|_| InteropError::range_error(format!("Field `{key}` overflows u8")))
    }

    /// Returns an optional unsigned 8-bit integer field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError` or `RangeError`) if `key` is present and invalid.
    pub fn optional_u8(&self, key: &str) -> Result<Option<u8>, InteropError> {
        match self.payload.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(_) => self.u8(key).map(Some),
        }
    }

    /// Returns a required unsigned 32-bit integer field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError` or `RangeError`) if `key` is missing or out of range.
    pub fn u32(&self, key: &str) -> Result<u32, InteropError> {
        let raw = self.u64(key)?;
        u32::try_from(raw)
            .map_err(|_| InteropError::range_error(format!("Field `{key}` overflows u32")))
    }

    /// Returns an optional unsigned 32-bit integer field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError` or `RangeError`) if `key` is present and invalid.
    pub fn optional_u32(&self, key: &str) -> Result<Option<u32>, InteropError> {
        match self.payload.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(_) => self.u32(key).map(Some),
        }
    }

    /// Returns a required unsigned 64-bit integer field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError`) if `key` is missing or not a non-negative integer.
    pub fn u64(&self, key: &str) -> Result<u64, InteropError> {
        self.payload
            .get(key)
            .and_then(Value::as_u64)
            .ok_or_else(|| InteropError::type_error(format!("Missing or invalid u64 `{key}`")))
    }

    /// Returns an optional unsigned 64-bit integer field from `payload`.
    #[must_use]
    pub fn optional_u64(&self, key: &str) -> Option<u64> {
        self.payload.get(key).and_then(Value::as_u64)
    }

    /// Returns an unsigned 64-bit integer field that may be absent, `null`, or a non-negative integer.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError`) if `key` is present with a non-null, non-`u64` value.
    pub fn nullable_u64(&self, key: &str) -> Result<Option<u64>, InteropError> {
        match self.payload.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(entry) => entry
                .as_u64()
                .map(Some)
                .ok_or_else(|| InteropError::type_error(format!("Invalid u64 or null `{key}`"))),
        }
    }

    /// Returns a required signed 32-bit integer field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError` or `RangeError`) if `key` is missing or out of range.
    pub fn i32(&self, key: &str) -> Result<i32, InteropError> {
        let raw = self.i64(key)?;
        i32::try_from(raw)
            .map_err(|_| InteropError::range_error(format!("Field `{key}` overflows i32")))
    }

    /// Returns an optional signed 32-bit integer field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError` or `RangeError`) if `key` is present and invalid.
    pub fn optional_i32(&self, key: &str) -> Result<Option<i32>, InteropError> {
        match self.payload.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(_) => self.i32(key).map(Some),
        }
    }

    /// Returns a required signed 64-bit integer field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError`) if `key` is missing or not an integer.
    pub fn i64(&self, key: &str) -> Result<i64, InteropError> {
        self.payload
            .get(key)
            .and_then(Value::as_i64)
            .ok_or_else(|| InteropError::type_error(format!("Missing or invalid i64 `{key}`")))
    }

    /// Returns an optional boolean field from `payload`.
    #[must_use]
    pub fn optional_bool(&self, key: &str) -> Option<bool> {
        self.payload.get(key).and_then(Value::as_bool)
    }

    /// Returns a required 32-bit floating-point number field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError`) if `key` is missing or not a JSON number.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "JSON numbers are f64 and narrowing to f32 is intentional"
    )]
    pub fn f32(&self, key: &str) -> Result<f32, InteropError> {
        self.f64(key).map(|number| number as f32)
    }

    /// Returns a required floating-point number field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError`) if `key` is missing or not a JSON number.
    pub fn f64(&self, key: &str) -> Result<f64, InteropError> {
        self.payload
            .get(key)
            .and_then(Value::as_f64)
            .ok_or_else(|| InteropError::type_error(format!("Missing or invalid number `{key}`")))
    }

    /// Returns a required JSON array field from `payload`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError`) if `key` is missing or not a JSON array.
    pub fn array(&self, key: &str) -> Result<&[Value], InteropError> {
        self.payload
            .get(key)
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .ok_or_else(|| InteropError::type_error(format!("Missing or invalid array `{key}`")))
    }

    /// Takes `payload` out of this request and deserializes it into a typed `serde` struct without
    /// cloning.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] (`TypeError`) if deserialization fails.
    pub fn into_deserialize<T: DeserializeOwned>(&mut self) -> Result<T, InteropError> {
        serde_json::from_value(std::mem::take(&mut self.payload))
            .map_err(|error| InteropError::type_error(format!("Invalid RPC payload: {error}")))
    }

    /// Consumes this request and deserializes `payload` into a typed `serde` struct without cloning,
    /// tagging deserialization failures with `error_name`.
    ///
    /// # Errors
    ///
    /// Returns [`InteropError`] with `error_name` if deserialization fails.
    pub fn deserialize_as<T: DeserializeOwned>(
        &mut self,
        error_name: &'static str,
    ) -> Result<T, InteropError> {
        serde_json::from_value(std::mem::take(&mut self.payload))
            .map_err(|error| InteropError::new(error_name, format!("Invalid RPC payload: {error}")))
    }
}
