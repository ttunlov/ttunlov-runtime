//! C ABI contract bridging `app_config.c`, `libhermes_bridge.a`, and `libhost_runtime.a`.

use std::ffi::{CStr, c_char, c_int, c_void};
use std::slice;

use crate::error::RuntimeError;

/// Opaque Static Hermes `SHUnit` handle emitted by `shermes`.
#[repr(C)]
pub struct ShUnit {
    _private: [u8; 0],
}

/// Function pointer returning the compiled Static Hermes application unit.
pub type ExportUnitFn = unsafe extern "C" fn() -> *mut ShUnit;

/// Capability crate registration hook invoked with the private `__native` registry.
pub type ModuleRegisterFn = unsafe extern "C" fn(native_registry: *mut c_void);

/// Optional UI main-thread loop hook populated only when a `ttunlov:app/*` module survives.
pub type UiMainLoopFn =
    unsafe extern "C" fn(argument_count: c_int, argument_values: *mut *mut c_char) -> c_int;

/// Static link table generated in `app_config.c` for dead-stripped native binaries.
///
/// Field names and layout intentionally match the C `ttunlov_app_config_t` typedef in
/// `templates/include/ttunlov_app_config.h`.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct AppConfig {
    /// Null-terminated UTF-8 `<PROJECT-ID>` string.
    pub project_id: *const c_char,
    /// Pointer to `_sh_export_app_unit`.
    pub export_unit_fn: Option<ExportUnitFn>,
    /// Pointer to the array of surviving capability registration callbacks.
    pub module_initializers: *const Option<ModuleRegisterFn>,
    /// Number of entries in `module_initializers`.
    pub module_initializer_count: usize,
    /// Optional GUI main-loop hook (`None` for headless executables).
    pub ui_main_loop_hook: Option<UiMainLoopFn>,
    /// Optional pointer to the embedded read-only VFS payload (`--embed-directory`).
    pub embedded_vfs_data: *const u8,
    /// Byte length of `embedded_vfs_data`.
    pub embedded_vfs_len: usize,
    /// Optional pointer to the embedded source map payload (`ttunlov run` / debug builds).
    pub embedded_sourcemap_data: *const u8,
    /// Byte length of `embedded_sourcemap_data`.
    pub embedded_sourcemap_len: usize,
}

/// Exact C ABI alias matching `ttunlov_app_config_t` in generated `app_config.c` files.
#[expect(
    non_camel_case_types,
    reason = "matches the exact C typedef name in templates/include/ttunlov_app_config.h"
)]
pub type ttunlov_app_config_t = AppConfig;

impl AppConfig {
    /// Returns an empty zero-initialized configuration suitable for tests and builders.
    #[must_use]
    pub const fn empty() -> Self {
        Self {
            project_id: std::ptr::null(),
            export_unit_fn: None,
            module_initializers: std::ptr::null(),
            module_initializer_count: 0,
            ui_main_loop_hook: None,
            embedded_vfs_data: std::ptr::null(),
            embedded_vfs_len: 0,
            embedded_sourcemap_data: std::ptr::null(),
            embedded_sourcemap_len: 0,
        }
    }

    /// Reads the null-terminated `project_id` field as a UTF-8 string slice.
    ///
    /// # Safety
    ///
    /// If `self.project_id` is non-null, it must point to a valid, nul-terminated C string
    /// that remains immutable for the duration of the returned borrow.
    ///
    /// # Errors
    ///
    /// Returns [`RuntimeError::InvalidProjectId`] if `project_id` is null or contains invalid
    /// UTF-8 bytes.
    pub unsafe fn project_id_str(&self) -> Result<&str, RuntimeError> {
        if self.project_id.is_null() {
            return Err(RuntimeError::InvalidProjectId);
        }
        // SAFETY: Caller guarantees `project_id` is a valid nul-terminated C string.
        let project_id_c_string = unsafe { CStr::from_ptr(self.project_id) };
        project_id_c_string
            .to_str()
            .map_err(|_| RuntimeError::InvalidProjectId)
    }

    /// Returns the `module_initializers` table as a Rust slice.
    ///
    /// # Safety
    ///
    /// If `self.module_initializer_count > 0`, `self.module_initializers` must be non-null,
    /// properly aligned, and valid for reads of `self.module_initializer_count` elements.
    ///
    /// # Errors
    ///
    /// Returns [`RuntimeError::NullInitializerTable`] if `module_initializer_count > 0`
    /// while `module_initializers` is null.
    pub unsafe fn initializers(&self) -> Result<&[Option<ModuleRegisterFn>], RuntimeError> {
        if self.module_initializer_count == 0 {
            return Ok(&[]);
        }
        if self.module_initializers.is_null() {
            return Err(RuntimeError::NullInitializerTable {
                declared_count: self.module_initializer_count,
            });
        }
        // SAFETY: Caller guarantees the pointer is valid for `module_initializer_count` reads.
        Ok(unsafe {
            slice::from_raw_parts(self.module_initializers, self.module_initializer_count)
        })
    }
}

/// Invokes every non-null capability initializer in `configuration.module_initializers` in order.
///
/// Returns the number of initializer callbacks invoked.
///
/// # Safety
///
/// - `configuration` must satisfy the preconditions of [`AppConfig::initializers`].
/// - `native_registry` must be a valid pointer expected by every callback in
///   `configuration.module_initializers`.
/// - Every non-null callback in `configuration.module_initializers` must be safe to invoke with
///   `native_registry`.
///
/// # Errors
///
/// Returns [`RuntimeError::NullRegistry`] if `native_registry` is null, or
/// [`RuntimeError::NullInitializerTable`] if the initializer table is malformed.
pub unsafe fn dispatch_module_initializers(
    configuration: &AppConfig,
    native_registry: *mut c_void,
) -> Result<usize, RuntimeError> {
    if native_registry.is_null() {
        return Err(RuntimeError::NullRegistry);
    }

    // SAFETY: Caller upholds `AppConfig::initializers` preconditions.
    let initializers = unsafe { configuration.initializers()? };
    let mut registered_count = 0;

    for initializer_callback in initializers.iter().flatten() {
        // SAFETY: Caller guarantees `initializer_callback` is safe to invoke with `native_registry`.
        unsafe { initializer_callback(native_registry) };
        registered_count += 1;
    }

    Ok(registered_count)
}

#[cfg(all(feature = "linked-app-config", not(test)))]
unsafe extern "C" {
    /// Static application configuration emitted by Stage 3 in `app_config.c`.
    pub static ttunlov_app_config: AppConfig;
}
