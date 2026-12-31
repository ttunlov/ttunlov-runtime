//! Error types returned by `ttunlov_host_runtime` initialization and dispatch.

use std::error::Error;
use std::fmt;

use crate::bridge::BridgeStatus;

/// Errors produced while validating, initializing, or running a [`crate::AppConfig`].
#[derive(Clone, Debug, Eq, PartialEq)]
#[non_exhaustive]
pub enum RuntimeError {
    /// `module_initializer_count` was non-zero while `module_initializers` was null.
    NullInitializerTable {
        /// Number of initializer entries declared in `AppConfig`.
        declared_count: usize,
    },
    /// `project_id` was null or not valid UTF-8.
    InvalidProjectId,
    /// `export_unit_fn` was null when starting the application unit.
    MissingExportUnit,
    /// The registry pointer passed across the C ABI was null.
    NullRegistry,
    /// A requested native binding was not found in the registry.
    UnknownBinding {
        /// Name of the missing binding.
        name: String,
    },
    /// A binding name contained an interior nul byte and could not be passed to C.
    InvalidBindingName {
        /// Binding name containing an interior nul byte.
        name: String,
    },
    /// `ttunlov_hermes_runtime_create` returned a null runtime handle.
    RuntimeCreateFailed,
    /// `ttunlov_hermes_native_registry` returned a null registry handle.
    MissingNativeRegistry,
    /// Embedded or external JSON source map could not be parsed.
    InvalidSourceMap {
        /// Underlying parser error detail.
        message: String,
    },
    /// Background multi-threaded `tokio` reactor failed to initialize.
    TokioInitFailed {
        /// Underlying OS/tokio initialization error text.
        detail: String,
    },
    /// A `libhermes_bridge.a` C ABI call returned a non-OK status code.
    BridgeFailure {
        /// Name of the bridge operation that failed.
        operation: &'static str,
        /// Status code returned by `libhermes_bridge.a`.
        status: BridgeStatus,
        /// Optional diagnostic message from `ttunlov_hermes_last_error`.
        detail: String,
    },
}

impl fmt::Display for RuntimeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NullInitializerTable { declared_count } => write!(
                formatter,
                "module_initializers pointer is null with {declared_count} declared entries"
            ),
            Self::InvalidProjectId => {
                formatter.write_str("project_id pointer is null or invalid utf-8")
            }
            Self::MissingExportUnit => formatter.write_str("export_unit_fn pointer is null"),
            Self::NullRegistry => formatter.write_str("native_registry pointer is null"),
            Self::UnknownBinding { name } => {
                write!(formatter, "native binding `{name}` is not registered")
            }
            Self::InvalidBindingName { name } => {
                write!(
                    formatter,
                    "native binding name `{name}` contains an interior nul"
                )
            }
            Self::RuntimeCreateFailed => {
                formatter.write_str("failed to create static hermes runtime")
            }
            Self::MissingNativeRegistry => {
                formatter.write_str("hermes runtime returned a null native registry")
            }
            Self::InvalidSourceMap { message } => {
                write!(formatter, "invalid source map: {message}")
            }
            Self::TokioInitFailed { detail } => {
                write!(
                    formatter,
                    "failed to initialize background tokio runtime: {detail}"
                )
            }
            Self::BridgeFailure {
                operation,
                status,
                detail,
            } => {
                if *status == BridgeStatus::ErrJsException && !detail.is_empty() {
                    formatter.write_str(detail)
                } else if detail.is_empty() {
                    write!(
                        formatter,
                        "hermes bridge `{operation}` failed with {status:?}"
                    )
                } else {
                    write!(
                        formatter,
                        "hermes bridge `{operation}` failed with {status:?}: {detail}"
                    )
                }
            }
        }
    }
}

impl Error for RuntimeError {}
