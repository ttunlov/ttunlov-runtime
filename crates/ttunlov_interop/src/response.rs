//! Response types and canonical wire encoders for `HostChannel` RPC handlers.

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use ttunlov_host_runtime::registry::RpcStatus;
use ttunlov_host_runtime::{format_json_rpc_ok, invoke_sync_js_callback};

use crate::{InteropError, RpcRequest};

/// Return type for Tier-1 JSON `HostChannel` RPC handlers.
pub type RpcResult = Result<Value, InteropError>;

/// Return type for Tier-1 binary `HostChannel` RPC handlers.
pub type BinaryRpcResult = Result<Vec<u8>, InteropError>;

/// Executes a typed JSON `HostChannel` handler and encodes its result as a canonical JSON envelope.
#[must_use]
pub fn dispatch_json_channel<F>(operation: &str, payload_json: &str, handler: F) -> String
where
    F: FnOnce(&mut RpcRequest<'_>) -> RpcResult,
{
    let result = RpcRequest::parse(operation, payload_json, &[])
        .and_then(|mut request| handler(&mut request));
    encode_json_result(result)
}

/// Executes a typed binary `HostChannel` handler and encodes errors as canonical JSON error
/// envelopes paired with [`RpcStatus::ErrError`].
///
/// # Errors
///
/// Returns `(RpcStatus::ErrError, error.to_json_envelope())` when parsing or `handler` fails.
pub fn dispatch_binary_channel<F>(
    operation: &str,
    meta_json: &str,
    input_bytes: &[u8],
    handler: F,
) -> Result<Vec<u8>, (RpcStatus, String)>
where
    F: FnOnce(&mut RpcRequest<'_>) -> BinaryRpcResult,
{
    let result = RpcRequest::parse(operation, meta_json, input_bytes)
        .and_then(|mut request| handler(&mut request));
    result.map_err(|error| (RpcStatus::ErrError, error.to_json_envelope()))
}

/// Encodes an [`RpcResult`] into a canonical `{"ok":...}` or `{"err":{"name":...,"code"?:...,"message":...}}`
/// JSON envelope string.
#[must_use]
pub fn encode_json_result(result: RpcResult) -> String {
    match result {
        Ok(value) => match serde_json::to_string(&value) {
            Ok(serialized) => format_json_rpc_ok(&serialized),
            Err(error) => {
                InteropError::operation(format!("Failed to serialize RPC response: {error}"))
                    .to_json_envelope()
            }
        },
        Err(error) => error.to_json_envelope(),
    }
}

/// Serializes `value` as UTF-8 JSON bytes for a Tier-1 binary `HostChannel` response.
///
/// # Errors
///
/// Returns [`InteropError`] (`OperationError`) if `value` fails to serialize.
pub fn encode_binary_json<T: Serialize>(value: &T) -> BinaryRpcResult {
    serde_json::to_vec(value).map_err(|error| {
        InteropError::operation(format!("Failed to serialize JSON bytes: {error}"))
    })
}

/// Synchronously invokes a JS callback dispatcher registered on `__native.<dispatcher>` with
/// canonical `{"ok":...}` / `{"err":{"name":...,"code"?:...,"message":...}}` envelopes.
///
/// # Errors
///
/// Returns [`InteropError`] if serialization, JS dispatch, envelope parsing, or the JS callback
/// itself fails.
pub fn invoke_sync_callback<Out: DeserializeOwned>(
    dispatcher: &str,
    payload: &impl Serialize,
) -> Result<Out, InteropError> {
    let serialized_payload = serde_json::to_string(payload).map_err(|error| {
        InteropError::operation(format!("Failed to serialize callback payload: {error}"))
    })?;
    let raw_response = invoke_sync_js_callback(dispatcher, &serialized_payload)
        .map_err(InteropError::operation)?;
    let mut envelope: Value = serde_json::from_str(&raw_response).map_err(|error| {
        InteropError::operation(format!("Invalid callback response envelope: {error}"))
    })?;
    if let Some(err_value) = envelope.get("err") {
        let name = err_value
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("OperationError")
            .to_owned();
        let message = err_value
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("JavaScript callback failed")
            .to_owned();
        let mut interop_error = InteropError::new(name, message);
        if let Some(code) = err_value.get("code").and_then(Value::as_str) {
            interop_error = interop_error.with_code(code.to_owned());
        }
        return Err(interop_error);
    }
    let ok_value = envelope
        .as_object_mut()
        .and_then(|map| map.remove("ok"))
        .unwrap_or(Value::Null);
    serde_json::from_value(ok_value).map_err(|error| {
        InteropError::operation(format!("Invalid callback response payload: {error}"))
    })
}

/// Formats `(hostname, port)` as a socket bind address, bracketing bare IPv6 literals.
#[must_use]
pub fn format_bind_address(hostname: &str, port: u16) -> String {
    if hostname.contains(':') && !hostname.starts_with('[') {
        format!("[{hostname}]:{port}")
    } else {
        format!("{hostname}:{port}")
    }
}
