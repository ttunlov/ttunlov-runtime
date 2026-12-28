//! Canonical error model for Rust ↔ JS `HostChannel` RPCs.

use std::borrow::Cow;
use std::fmt;

use ttunlov_host_runtime::escape_json_string;

/// Canonical error returned by any Tier-1 `HostChannel` RPC handler.
///
/// Always serializes with `"name"` as the discriminator key
/// (`{"err":{"name":"...","code"?:"...","message":"..."}}`)
/// for both JSON RPC and binary RPC responses.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InteropError {
    /// JavaScript error constructor or `DOMException` name (for example `"TypeError"`,
    /// `"WindowError"`, `"FilesystemError"`, `"UnsupportedPlatformError"`, or `"NotFoundError"`).
    pub name: Cow<'static, str>,
    /// Optional machine-readable error code (for example `"IOError"`, `"ResolutionError"`).
    pub code: Option<Cow<'static, str>>,
    /// Human-readable diagnostic message.
    pub message: String,
}

impl InteropError {
    /// Creates an [`InteropError`] with an explicit error name and message.
    #[must_use]
    pub fn new(name: impl Into<Cow<'static, str>>, message: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            code: None,
            message: message.into(),
        }
    }

    /// Creates an [`InteropError`] with an explicit error name, machine-readable code, and message.
    #[must_use]
    pub fn coded(
        name: impl Into<Cow<'static, str>>,
        code: impl Into<Cow<'static, str>>,
        message: impl Into<String>,
    ) -> Self {
        Self {
            name: name.into(),
            code: Some(code.into()),
            message: message.into(),
        }
    }

    /// Attaches a machine-readable error code to this [`InteropError`].
    #[must_use]
    pub fn with_code(mut self, code: impl Into<Cow<'static, str>>) -> Self {
        self.code = Some(code.into());
        self
    }

    /// Creates a JavaScript `TypeError`.
    #[must_use]
    pub fn type_error(message: impl Into<String>) -> Self {
        Self::new("TypeError", message)
    }

    /// Creates a JavaScript `RangeError`.
    #[must_use]
    pub fn range_error(message: impl Into<String>) -> Self {
        Self::new("RangeError", message)
    }

    /// Creates a JavaScript `SyntaxError`.
    #[must_use]
    pub fn syntax_error(message: impl Into<String>) -> Self {
        Self::new("SyntaxError", message)
    }

    /// Creates a Web `DOMException` with `name` (for example `"NotFoundError"`, `"AbortError"`,
    /// `"InvalidStateError"`, or `"NotAllowedError"`).
    #[must_use]
    pub fn dom_exception(name: impl Into<Cow<'static, str>>, message: impl Into<String>) -> Self {
        Self::new(name, message)
    }

    /// Creates a Web `InvalidStateError` `DOMException`.
    #[must_use]
    pub fn invalid_state(message: impl Into<String>) -> Self {
        Self::dom_exception("InvalidStateError", message)
    }

    /// Creates a Web `AbortError` `DOMException`.
    #[must_use]
    pub fn abort(message: impl Into<String>) -> Self {
        Self::dom_exception("AbortError", message)
    }

    /// Creates a Web `DataCloneError` `DOMException`.
    #[must_use]
    pub fn data_clone(message: impl Into<String>) -> Self {
        Self::dom_exception("DataCloneError", message)
    }

    /// Creates a Web `NotSupportedError` `DOMException`.
    #[must_use]
    pub fn not_supported(message: impl Into<String>) -> Self {
        Self::dom_exception("NotSupportedError", message)
    }

    /// Creates a `ttunlov:shared/errors` `UnsupportedPlatformError`.
    #[must_use]
    pub fn unsupported_platform(message: impl Into<String>) -> Self {
        Self::new("UnsupportedPlatformError", message)
    }

    /// Creates a generic `"OperationError"`.
    #[must_use]
    pub fn operation(message: impl Into<String>) -> Self {
        Self::new("OperationError", message)
    }

    /// Encodes this error as the canonical wire envelope:
    /// `{"err":{"name":"<escaped_name>","code"?:"<escaped_code>","message":"<escaped_message>"}}`.
    #[must_use]
    pub fn to_json_envelope(&self) -> String {
        let escaped_name = escape_json_string(self.name.as_ref());
        let escaped_message = escape_json_string(&self.message);
        if let Some(code) = &self.code {
            let escaped_code = escape_json_string(code.as_ref());
            format!(
                "{{\"err\":{{\"name\":\"{escaped_name}\",\"code\":\"{escaped_code}\",\"message\":\"{escaped_message}\"}}}}"
            )
        } else {
            format!("{{\"err\":{{\"name\":\"{escaped_name}\",\"message\":\"{escaped_message}\"}}}}")
        }
    }
}

impl fmt::Display for InteropError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.name, self.message)
    }
}

impl std::error::Error for InteropError {}
