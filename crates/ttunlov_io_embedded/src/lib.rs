//! Zero-copy static embedded archive bridge for `ttunlov:io/embedded`.
//!
//! Registers `__native.io_embedded_archive` as a read-only external
//! `ArrayBuffer` backed directly by the linked `.rodata` VFSAR v1 blob
//! (`--embed-directory`). All VFSAR parsing and reading is performed in
//! TypeScript via `ttunlov:archives/vfsar`.

use std::ffi::c_void;

use ttunlov_host_runtime::embedded_vfs_bytes;
use ttunlov_host_runtime::registry::ttunlov_registry_register_static_buffer;

/// Registers `io_embedded_archive` on the native registry.
///
/// # Safety
///
/// `native_registry` must be a valid pointer to an initialized `ttunlov_native_registry_t`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ttunlov_register_io_embedded(native_registry: *mut c_void) {
    let archive_bytes = embedded_vfs_bytes();
    unsafe {
        let _ = ttunlov_registry_register_static_buffer(
            native_registry,
            c"io_embedded_archive".as_ptr(),
            archive_bytes.as_ptr(),
            archive_bytes.len(),
        );
    }
}

#[cfg(test)]
mod tests;
