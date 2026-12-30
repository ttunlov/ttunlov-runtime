//! Zero-copy static embedded archive and sidecar `.vfsar` random-access bridge
//! for `ttunlov:io/embedded`.
//!
//! Registers `__native.io_embedded_archive` as a read-only external
//! `ArrayBuffer` backed directly by the linked `.rodata` VFSAR v1 blob
//! (`--embed-directory`), plus `__native.io_embedded_call` and
//! `__native.io_embedded_binary_call` for positioned reads against a sidecar
//! `.vfsar` archive (`--embed-as-sidecar`). All VFSAR parsing and reading is
//! performed in TypeScript via `ttunlov:archives/vfsar`.

use std::ffi::{OsString, c_void};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde_json::json;
use ttunlov_host_runtime::embedded_vfs_bytes;
use ttunlov_host_runtime::registry::ttunlov_registry_register_static_buffer;
use ttunlov_interop::{BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel};

/// Known executable filename extensions stripped when deriving a sidecar `.vfsar` path.
const EXECUTABLE_EXTENSIONS: &[&str] = &[".exe", ".bin", ".elf", ".out"];

struct SidecarArchive {
    file: File,
    byte_length: u64,
}

impl SidecarArchive {
    fn open(path: &Path) -> Result<Self, InteropError> {
        let file = File::open(path).map_err(|error| {
            InteropError::new(
                "NotFoundError",
                format!(
                    "Sidecar embedded archive '{}' could not be opened: {error}",
                    path.display()
                ),
            )
        })?;
        let byte_length = file
            .metadata()
            .map_err(|error| {
                InteropError::operation(format!(
                    "Failed to stat sidecar embedded archive '{}': {error}",
                    path.display()
                ))
            })?
            .len();
        Ok(Self { file, byte_length })
    }

    fn read_at(&self, offset: u64, length: usize) -> Result<Vec<u8>, InteropError> {
        if length == 0 || offset >= self.byte_length {
            return Ok(Vec::new());
        }
        let available = self.byte_length - offset;
        let target_length = usize::try_from(available.min(length as u64)).unwrap_or(0);
        let mut buffer = vec![0u8; target_length];
        let mut total_read = 0;

        while total_read < target_length {
            let current_offset = offset.checked_add(total_read as u64).ok_or_else(|| {
                InteropError::range_error("Sidecar embedded archive read offset overflow")
            })?;
            let bytes_read = read_file_at(&self.file, &mut buffer[total_read..], current_offset)
                .map_err(|error| {
                    InteropError::operation(format!(
                        "Failed to read sidecar embedded archive at offset {current_offset}: {error}"
                    ))
                })?;
            if bytes_read == 0 {
                break;
            }
            total_read += bytes_read;
        }

        buffer.truncate(total_read);
        Ok(buffer)
    }
}

#[cfg(unix)]
fn read_file_at(file: &File, buffer: &mut [u8], offset: u64) -> std::io::Result<usize> {
    use std::os::unix::fs::FileExt;
    file.read_at(buffer, offset)
}

#[cfg(windows)]
fn read_file_at(file: &File, buffer: &mut [u8], offset: u64) -> std::io::Result<usize> {
    use std::os::windows::fs::FileExt;
    file.seek_read(buffer, offset)
}

#[cfg(not(any(unix, windows)))]
fn read_file_at(file: &File, buffer: &mut [u8], offset: u64) -> std::io::Result<usize> {
    use std::io::{Read, Seek, SeekFrom};
    let mut handle = file.try_clone()?;
    handle.seek(SeekFrom::Start(offset))?;
    handle.read(buffer)
}

/// Derives the sidecar `.vfsar` path for `executable_path`, stripping known
/// executable extensions (`.exe`, `.bin`, `.elf`, `.out`) case-insensitively
/// while preserving dotted application identifiers such as `com.example.app`.
#[must_use]
pub fn sidecar_archive_path_for_executable(executable_path: &Path) -> PathBuf {
    let stripped = match executable_path.file_name().and_then(|name| name.to_str()) {
        Some(file_name) => {
            let lowercase = file_name.to_ascii_lowercase();
            let matching_extension = EXECUTABLE_EXTENSIONS.iter().find(|extension| {
                lowercase.len() > extension.len() && lowercase.ends_with(*extension)
            });
            match matching_extension {
                Some(extension) => {
                    let base_name = &file_name[..file_name.len() - extension.len()];
                    executable_path.with_file_name(base_name)
                }
                None => executable_path.to_path_buf(),
            }
        }
        None => executable_path.to_path_buf(),
    };
    let mut output: OsString = stripped.into_os_string();
    output.push(".vfsar");
    PathBuf::from(output)
}

fn sidecar_archive() -> Result<&'static SidecarArchive, InteropError> {
    static SIDECAR: OnceLock<Result<SidecarArchive, (String, String)>> = OnceLock::new();
    let cached = SIDECAR.get_or_init(|| {
        let executable_path = std::env::current_exe().map_err(|error| {
            (
                "OperationError".to_owned(),
                format!("Failed to resolve current executable path: {error}"),
            )
        })?;
        let sidecar_path = sidecar_archive_path_for_executable(&executable_path);
        SidecarArchive::open(&sidecar_path)
            .map_err(|error| (error.name.into_owned(), error.message))
    });
    match cached {
        Ok(archive) => Ok(archive),
        Err((name, message)) => Err(InteropError::new(name.clone(), message.clone())),
    }
}

pub(crate) fn handle_io_embedded_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "sidecar_size" => {
            let archive = sidecar_archive()?;
            Ok(json!({ "byteLength": archive.byte_length }))
        }
        unknown => Err(InteropError::not_supported(format!(
            "Unsupported io_embedded operation: {unknown}"
        ))),
    }
}

pub(crate) fn handle_io_embedded_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    match request.operation {
        "sidecar_read_at" => {
            let offset = request
                .optional_u64("offset")
                .ok_or_else(|| InteropError::type_error("Missing sidecar read offset"))?;
            let length = request
                .optional_u64("length")
                .ok_or_else(|| InteropError::type_error("Missing sidecar read length"))?;
            let byte_length = usize::try_from(length).map_err(|_| {
                InteropError::range_error("Sidecar read length exceeds platform limits")
            })?;
            sidecar_archive()?.read_at(offset, byte_length)
        }
        unknown => Err(InteropError::not_supported(format!(
            "Unsupported binary io_embedded operation: {unknown}"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_io_embedded_channel,
    binding_name = c"io_embedded_call",
    handler = handle_io_embedded_rpc,
    binary_binding_name = c"io_embedded_binary_call",
    binary_handler = handle_io_embedded_binary_rpc,
);

/// Registers `io_embedded_archive`, `io_embedded_call`, and
/// `io_embedded_binary_call` on the native registry.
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
        ttunlov_register_io_embedded_channel(native_registry);
    }
}

#[cfg(test)]
mod tests;
