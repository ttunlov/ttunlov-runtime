//! Native process environment variable RPCs for `ttunlov:platform/environment`.
//!
//! Reads fall through to the host process environment (`std::env::var` / `std::env::vars`), while
//! mutations are stored in a thread-safe process-local overlay so concurrent Tokio and UI threads
//! never race on C `setenv` / `unsetenv`.

use std::collections::BTreeMap;
use std::env;
use std::sync::{OnceLock, RwLock};

use serde_json::{Map, Value, json};
use ttunlov_interop::{InteropError, RpcRequest, RpcResult};

/// Thread-safe overlay storing `Some(value)` for set variables and `None` for removed variables.
#[derive(Debug, Default)]
pub struct EnvironmentOverlay {
    overrides: RwLock<BTreeMap<String, Option<String>>>,
}

impl EnvironmentOverlay {
    /// Creates an empty environment overlay.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            overrides: RwLock::new(BTreeMap::new()),
        }
    }

    /// Reads an environment variable by name, checking local overrides before `std::env::var`.
    ///
    /// # Errors
    ///
    /// Returns an `EnvironmentError` if `variable_name` is empty or contains `=` or NUL.
    pub fn get(&self, variable_name: &str) -> Result<Option<String>, InteropError> {
        validate_variable_name(variable_name)?;
        let guard = self
            .overrides
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(entry) = guard.get(variable_name) {
            return Ok(entry.clone());
        }
        drop(guard);
        Ok(env::var(variable_name).ok())
    }

    /// Returns `true` if the environment variable is currently set.
    ///
    /// # Errors
    ///
    /// Returns an `EnvironmentError` if `variable_name` is empty or contains `=` or NUL.
    pub fn has(&self, variable_name: &str) -> Result<bool, InteropError> {
        Ok(self.get(variable_name)?.is_some())
    }

    /// Sets an environment variable in the process-local overlay.
    ///
    /// # Errors
    ///
    /// Returns an `EnvironmentError` if `variable_name` is invalid or `variable_value` contains NUL.
    pub fn set(&self, variable_name: &str, variable_value: &str) -> Result<(), InteropError> {
        validate_variable_name(variable_name)?;
        validate_variable_value(variable_value)?;
        let mut guard = self
            .overrides
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.insert(variable_name.to_owned(), Some(variable_value.to_owned()));
        Ok(())
    }

    /// Removes an environment variable in the process-local overlay, returning `true` if it was set.
    ///
    /// # Errors
    ///
    /// Returns an `EnvironmentError` if `variable_name` is empty or contains `=` or NUL.
    pub fn remove(&self, variable_name: &str) -> Result<bool, InteropError> {
        validate_variable_name(variable_name)?;
        let mut guard = self
            .overrides
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let existed = match guard.get(variable_name) {
            Some(entry) => entry.is_some(),
            None => env::var_os(variable_name).is_some(),
        };
        guard.insert(variable_name.to_owned(), None);
        Ok(existed)
    }

    /// Collects a sorted snapshot of all live environment variables with local overrides applied.
    #[must_use]
    pub fn snapshot(&self) -> BTreeMap<String, String> {
        let mut resolved: BTreeMap<String, String> = env::vars().collect();
        let guard = self
            .overrides
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        for (variable_name, override_value) in guard.iter() {
            match override_value {
                Some(variable_value) => {
                    resolved.insert(variable_name.clone(), variable_value.clone());
                }
                None => {
                    resolved.remove(variable_name);
                }
            }
        }
        resolved
    }
}

fn global_environment_overlay() -> &'static EnvironmentOverlay {
    static OVERLAY: OnceLock<EnvironmentOverlay> = OnceLock::new();
    OVERLAY.get_or_init(EnvironmentOverlay::new)
}

/// Returns a sorted snapshot of the live host environment merged with `ttunlov:platform/environment`
/// overrides.
#[must_use]
pub fn global_environment_snapshot() -> BTreeMap<String, String> {
    global_environment_overlay().snapshot()
}

fn validate_variable_name(variable_name: &str) -> Result<(), InteropError> {
    if variable_name.is_empty() {
        return Err(InteropError::new(
            "EnvironmentError",
            "Environment variable name must not be empty",
        ));
    }
    if variable_name.contains('=') || variable_name.contains('\0') {
        return Err(InteropError::new(
            "EnvironmentError",
            format!("Invalid environment variable name '{variable_name}'"),
        ));
    }
    Ok(())
}

fn validate_variable_value(variable_value: &str) -> Result<(), InteropError> {
    if variable_value.contains('\0') {
        return Err(InteropError::new(
            "EnvironmentError",
            "Environment variable value must not contain NUL bytes",
        ));
    }
    Ok(())
}

/// Dispatches a `ttunlov:platform/environment` RPC against a specific [`EnvironmentOverlay`].
///
/// # Errors
///
/// Returns an [`InteropError`] if the operation is unknown, required fields are missing, or
/// variable names or values are invalid.
pub fn dispatch_platform_environment_rpc_with(
    overlay: &EnvironmentOverlay,
    request: &mut RpcRequest<'_>,
) -> RpcResult {
    match request.operation {
        "get" => {
            let variable_name = request.str("name")?;
            let variable_value = overlay.get(variable_name)?;
            Ok(json!({ "value": variable_value }))
        }
        "set" => {
            let variable_name = request.str("name")?;
            let variable_value = request.str("value")?;
            overlay.set(variable_name, variable_value)?;
            Ok(json!({}))
        }
        "remove" => {
            let variable_name = request.str("name")?;
            let removed = overlay.remove(variable_name)?;
            Ok(json!({ "removed": removed }))
        }
        "to_object" => {
            let mut object = Map::new();
            for (variable_name, variable_value) in overlay.snapshot() {
                object.insert(variable_name, Value::String(variable_value));
            }
            Ok(json!({ "variables": Value::Object(object) }))
        }
        unknown => Err(InteropError::type_error(format!(
            "Unknown platform_environment operation '{unknown}'"
        ))),
    }
}

/// Dispatches a `ttunlov:platform/environment` RPC against the global process overlay.
///
/// # Errors
///
/// Returns an [`InteropError`] if the operation is unknown, required fields are missing, or
/// variable names or values are invalid.
pub fn dispatch_platform_environment_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    dispatch_platform_environment_rpc_with(global_environment_overlay(), request)
}

ttunlov_interop::define_host_channel! {
    register_fn = ttunlov_register_platform_environment,
    binding_name = c"platform_environment_call",
    handler = dispatch_platform_environment_rpc,
}
