//! Unified OS disk filesystem backend for `ttunlov:io/filesystem`, base directories,
//! `navigator.storage`, and the Web File System Access API.
//!
//! Exposes [`resolve_base_directory`], [`disk_handle_json`], and the C ABI initializer
//! [`ttunlov_register_io_filesystem`] registering `"io_filesystem_call"` and
//! `"io_filesystem_binary_call"`.

mod disk;
mod watcher;

use std::collections::HashMap;
use std::fs::{self, DirBuilder};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};
use ttunlov_host_runtime::{
    current_js_wake_notifier, lock_unpoisoned, resolve_application_directory,
};
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, RpcRequest, RpcResult, define_host_channel,
    encode_binary_json,
};

use disk::{
    AtomicWritableFile, DiskOpenFlags, DiskOpenOptions, OpenFileState, UnifiedFileMetadata,
    file_type_to_kind, open_disk_file, read_disk_file_range, stat_disk_path,
};
use watcher::{FilesystemWatcherBackend, create_platform_watcher};

const DEFAULT_STORAGE_QUOTA_BYTES: u64 = 1024 * 1024 * 1024;

const fn default_true() -> bool {
    true
}

/// Categories of project-scoped base directories.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BaseDirectoryKind {
    /// Persistent application data (aliased by `navigator.storage.getDirectory()`).
    Data,
    /// User-editable configuration files.
    Config,
    /// Transient application state.
    State,
    /// Evictable cache files.
    Cache,
}

impl BaseDirectoryKind {
    fn from_wire_name(name: &str) -> Result<Self, InteropError> {
        match name {
            "data" => Ok(Self::Data),
            "config" => Ok(Self::Config),
            "state" => Ok(Self::State),
            "cache" => Ok(Self::Cache),
            other => Err(InteropError::type_error(format!(
                "Invalid base directory type '{other}'"
            ))),
        }
    }

    const fn as_str(self) -> &'static str {
        match self {
            Self::Data => "data",
            Self::Config => "config",
            Self::State => "state",
            Self::Cache => "cache",
        }
    }
}

fn io_error_to_interop(error: &io::Error, context: &str) -> InteropError {
    let name = match error.kind() {
        io::ErrorKind::NotFound => "NotFoundError",
        io::ErrorKind::PermissionDenied => "NotAllowedError",
        io::ErrorKind::AlreadyExists => "AlreadyExistsError",
        io::ErrorKind::DirectoryNotEmpty => "InvalidModificationError",
        io::ErrorKind::NotADirectory | io::ErrorKind::IsADirectory => "TypeMismatchError",
        _ => "FilesystemError",
    };
    InteropError::new(name, format!("{context}: {error}"))
}

/// Resolves and ensures the project-scoped base directory for `kind` exists on disk.
///
/// # Errors
///
/// Returns an [`InteropError`] (`"FilesystemError"`) if directory lookup or creation fails.
pub fn resolve_base_directory(kind: BaseDirectoryKind) -> Result<PathBuf, InteropError> {
    let project_directory = resolve_application_directory(kind.as_str()).map_err(|error| {
        InteropError::new(
            "FilesystemError",
            format!("Failed to resolve base directory: {error}"),
        )
    })?;
    fs::create_dir_all(&project_directory).map_err(|error| {
        InteropError::new(
            "FilesystemError",
            format!("Failed to resolve base directory: {error}"),
        )
    })?;
    Ok(project_directory)
}

/// Builds a JSON handle descriptor for an OS disk path (used by `get_base_directory`).
#[must_use]
pub fn disk_handle_json(kind: &'static str, path: &Path) -> Value {
    let name = path.file_name().map_or_else(String::new, |segment| {
        segment.to_string_lossy().into_owned()
    });
    json!({
        "kind": kind,
        "name": name,
        "source": "disk",
        "path": path.to_string_lossy(),
    })
}

#[derive(Deserialize)]
struct PathPayload {
    path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiskStatPayload {
    path: String,
    #[serde(default = "default_true")]
    follow_symlinks: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetPermissionsPayload {
    path: String,
    mode: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateSymbolicLinkPayload {
    target_path: String,
    link_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateDirectoryPayload {
    path: String,
    #[serde(default)]
    recursive: bool,
    mode: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemovePayload {
    path: String,
    #[serde(default)]
    recursive: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SourceAndDestinationPayload {
    from_path: String,
    to_path: String,
}

#[derive(Deserialize)]
struct ReadRangePayload {
    path: String,
    #[serde(default)]
    start: u64,
    end: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenOptionsPayload {
    path: String,
    read: Option<bool>,
    write: Option<bool>,
    create: Option<bool>,
    create_new: Option<bool>,
    truncate: Option<bool>,
    append: Option<bool>,
    mode: Option<u32>,
}

impl OpenOptionsPayload {
    fn to_open_options(&self) -> DiskOpenOptions {
        let mut flags = DiskOpenFlags::default();
        if self.read.unwrap_or(false) {
            flags.insert(DiskOpenFlags::READ);
        }
        if self.write.unwrap_or(false) {
            flags.insert(DiskOpenFlags::WRITE);
        }
        if self.create.unwrap_or(false) {
            flags.insert(DiskOpenFlags::CREATE);
        }
        if self.create_new.unwrap_or(false) {
            flags.insert(DiskOpenFlags::CREATE_NEW);
        }
        if self.truncate.unwrap_or(false) {
            flags.insert(DiskOpenFlags::TRUNCATE);
        }
        if self.append.unwrap_or(false) {
            flags.insert(DiskOpenFlags::APPEND);
        }
        DiskOpenOptions {
            flags,
            mode: self.mode,
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileIdPayload {
    file_id: u64,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileReadPayload {
    file_id: u64,
    offset: Option<u64>,
    byte_length: usize,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileWritePayload {
    file_id: u64,
    offset: Option<u64>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileTruncatePayload {
    file_id: u64,
    size: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WritableOpenPayload {
    path: String,
    #[serde(default)]
    keep_existing_data: bool,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriterIdPayload {
    writer_id: u64,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WritableSeekPayload {
    writer_id: u64,
    position: u64,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WritableTruncatePayload {
    writer_id: u64,
    size: u64,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ObserverIdPayload {
    observer_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ObserverObservePayload {
    observer_id: u64,
    path: String,
    #[serde(default)]
    recursive: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ObserverUnobservePayload {
    observer_id: u64,
    path: String,
}

struct ObserverWakeHandle {
    stop_flag: AtomicBool,
    wake_state: Mutex<bool>,
    wake_condvar: Condvar,
    join_handle: Mutex<Option<JoinHandle<()>>>,
}

impl ObserverWakeHandle {
    const fn new() -> Self {
        Self {
            stop_flag: AtomicBool::new(false),
            wake_state: Mutex::new(false),
            wake_condvar: Condvar::new(),
            join_handle: Mutex::new(None),
        }
    }

    fn clear_wake_in_flight(&self) {
        *lock_unpoisoned(&self.wake_state) = false;
        self.wake_condvar.notify_one();
    }

    fn stop_and_join(&self) {
        self.stop_flag.store(true, Ordering::Release);
        *lock_unpoisoned(&self.wake_state) = false;
        self.wake_condvar.notify_all();
        if let Some(handle) = lock_unpoisoned(&self.join_handle).take() {
            let _ = handle.join();
        }
    }
}

struct FilesystemState {
    writers: HandleTable<AtomicWritableFile>,
    open_files: HandleTable<OpenFileState>,
    observers: HandleTable<Box<dyn FilesystemWatcherBackend>>,
    observer_wakes: Mutex<HashMap<u64, Arc<ObserverWakeHandle>>>,
}

fn filesystem_state() -> &'static FilesystemState {
    static GLOBAL_STATE: OnceLock<FilesystemState> = OnceLock::new();
    GLOBAL_STATE.get_or_init(|| FilesystemState {
        writers: HandleTable::new(),
        open_files: HandleTable::new(),
        observers: HandleTable::new(),
        observer_wakes: Mutex::new(HashMap::new()),
    })
}

fn metadata_to_json(metadata: &UnifiedFileMetadata) -> Value {
    json!({
        "kind": metadata.kind,
        "sizeBytes": metadata.size_bytes,
        "modifiedMilliseconds": metadata.modified_milliseconds,
        "accessedMilliseconds": metadata.accessed_milliseconds,
        "createdMilliseconds": metadata.created_milliseconds,
        "isReadOnly": metadata.is_read_only,
        "mode": metadata.mode,
    })
}

/// Dispatches an `io_filesystem_call` `HostChannel` RPC request.
///
/// # Errors
///
/// Returns an [`InteropError`] for invalid arguments or OS lookup/creation/I/O failures.
pub fn dispatch_io_filesystem_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        // Base directory and navigator.storage operations
        "get_base_directory" => {
            let raw_type = request.optional_str("type").unwrap_or("data");
            let kind = BaseDirectoryKind::from_wire_name(raw_type)?;
            let directory_path = resolve_base_directory(kind)?;
            Ok(disk_handle_json("directory", &directory_path))
        }
        "storage_estimate" => {
            let usage_bytes = resolve_base_directory(BaseDirectoryKind::Data)
                .map_or(0, |directory_path| {
                    compute_directory_usage_bytes(&directory_path)
                });
            Ok(json!({
                "quota": DEFAULT_STORAGE_QUOTA_BYTES,
                "usage": usage_bytes,
            }))
        }
        "storage_persist" | "storage_persisted" => Ok(json!({ "persisted": true })),

        // Disk metadata & path operations
        "disk_stat" => handle_disk_stat(&request.into_deserialize()?),
        "disk_exists" => Ok(handle_disk_exists(&request.into_deserialize()?)),
        "disk_real_path" => handle_disk_real_path(&request.into_deserialize()?),
        "disk_set_permissions" => handle_disk_set_permissions(&request.into_deserialize()?),
        "disk_create_symbolic_link" => {
            handle_disk_create_symbolic_link(&request.into_deserialize()?)
        }
        "disk_read_symbolic_link" => handle_disk_read_symbolic_link(&request.into_deserialize()?),
        "disk_create_directory" => handle_disk_create_directory(&request.into_deserialize()?),
        "disk_read_directory" => handle_disk_read_directory(&request.into_deserialize()?),
        "disk_remove" => handle_disk_remove(&request.into_deserialize()?),
        "disk_rename" => handle_disk_rename(&request.into_deserialize()?),
        "disk_copy_file" => handle_disk_copy_file(&request.into_deserialize()?),

        // Open file handle operations
        "file_open" => handle_file_open(&request.into_deserialize()?),
        "file_truncate" => handle_file_truncate(request.into_deserialize()?),
        "file_sync" => handle_file_sync(request.into_deserialize()?),
        "file_stat" => handle_file_stat(request.into_deserialize()?),
        "file_close" => handle_file_close(request.into_deserialize()?),

        // Atomic writable stream operations
        "writable_open" => handle_writable_open(&request.into_deserialize()?),
        "writable_seek" => handle_writable_seek(request.into_deserialize()?),
        "writable_truncate" => handle_writable_truncate(request.into_deserialize()?),
        "writable_close" => handle_writable_close(request.into_deserialize()?),
        "writable_abort" => {
            handle_writable_abort(request.into_deserialize()?);
            Ok(json!({}))
        }

        // Filesystem watcher operations
        "observer_create" => handle_observer_create(),
        "observer_observe" => handle_observer_observe(&request.into_deserialize()?),
        "observer_unobserve" => handle_observer_unobserve(&request.into_deserialize()?),
        "observer_disconnect" => {
            handle_observer_disconnect(request.into_deserialize()?);
            Ok(json!({}))
        }
        "observer_take_records" => Ok(handle_observer_take_records(request.into_deserialize()?)),

        unknown => Err(InteropError::type_error(format!(
            "Unknown io_filesystem operation '{unknown}'"
        ))),
    }
}

/// Dispatches an `io_filesystem_binary_call` `HostChannel` binary RPC request.
///
/// Write operations return JSON `{ "bytesWritten": n }` via [`encode_binary_json`].
/// Read operations return the raw bytes read.
///
/// # Errors
///
/// Returns an [`InteropError`] for invalid arguments, closed handles, or OS I/O failures.
pub fn dispatch_io_filesystem_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let input_bytes = request.bytes;
    match request.operation {
        "disk_read_range" | "read_bytes" => {
            let payload: ReadRangePayload = request.into_deserialize()?;
            read_disk_file_range(Path::new(&payload.path), payload.start, payload.end)
                .map_err(|error| io_error_to_interop(&error, "Failed to read file"))
        }
        "disk_write_bytes" | "write_bytes" => {
            let payload: OpenOptionsPayload = request.into_deserialize()?;
            let mut options = payload.to_open_options();
            if !options.flags.contains(DiskOpenFlags::APPEND) {
                options.flags.insert(DiskOpenFlags::WRITE);
            }
            let mut file = open_disk_file(Path::new(&payload.path), options)
                .map_err(|error| io_error_to_interop(&error, "Failed to open file for writing"))?;
            file.write_all(input_bytes)
                .map_err(|error| io_error_to_interop(&error, "Failed to write file"))?;
            encode_binary_json(&json!({ "bytesWritten": input_bytes.len() }))
        }
        "file_read" => {
            let payload: FileReadPayload = request.into_deserialize()?;
            let outcome = filesystem_state()
                .open_files
                .with_entry_mut(payload.file_id, |file_state| {
                    file_state.read_bytes(payload.byte_length, payload.offset)
                })
                .ok_or_else(|| InteropError::new("InvalidStateError", "File handle is closed"))?;
            outcome.map_err(|error| io_error_to_interop(&error, "File read failed"))
        }
        "file_write" => {
            let payload: FileWritePayload = request.into_deserialize()?;
            let outcome = filesystem_state()
                .open_files
                .with_entry_mut(payload.file_id, |file_state| {
                    file_state.write_bytes(input_bytes, payload.offset)
                })
                .ok_or_else(|| InteropError::new("InvalidStateError", "File handle is closed"))?;
            let bytes_written =
                outcome.map_err(|error| io_error_to_interop(&error, "File write failed"))?;
            encode_binary_json(&json!({ "bytesWritten": bytes_written }))
        }
        "writable_write" | "writer_write" => {
            let payload: WriterIdPayload = request.into_deserialize()?;
            let outcome = filesystem_state()
                .writers
                .with_entry_mut(payload.writer_id, |writer| {
                    writer.write_bytes(input_bytes, None)
                })
                .ok_or_else(|| {
                    InteropError::new("InvalidStateError", "Writable file stream is closed")
                })?;
            outcome.map_err(|error| io_error_to_interop(&error, "Writable write failed"))?;
            encode_binary_json(&json!({ "bytesWritten": input_bytes.len() }))
        }
        unknown => Err(InteropError::type_error(format!(
            "Unknown io_filesystem binary operation '{unknown}'"
        ))),
    }
}

fn reset_filesystem_observers_for_hot_reload() {
    let wake_handles: Vec<Arc<ObserverWakeHandle>> =
        lock_unpoisoned(&filesystem_state().observer_wakes)
            .drain()
            .map(|(_, handle)| handle)
            .collect();
    for wake_handle in wake_handles {
        wake_handle.stop_and_join();
    }
    for mut observer in filesystem_state().observers.drain_values() {
        observer.disconnect();
    }
}

define_host_channel! {
    register_fn = ttunlov_register_io_filesystem,
    binding_name = c"io_filesystem_call",
    handler = dispatch_io_filesystem_rpc,
    binary_binding_name = c"io_filesystem_binary_call",
    binary_handler = dispatch_io_filesystem_binary_rpc,
    on_register = || ttunlov_host_runtime::register_reload_reset_hook(
        reset_filesystem_observers_for_hot_reload,
    ),
}

fn compute_directory_usage_bytes(directory_path: &Path) -> u64 {
    let mut total_bytes = 0u64;
    let Ok(entries) = fs::read_dir(directory_path) else {
        return 0;
    };
    for entry in entries.flatten() {
        let entry_path = entry.path();
        let Ok(metadata) = fs::symlink_metadata(&entry_path) else {
            continue;
        };
        if metadata.is_file() {
            total_bytes = total_bytes.saturating_add(metadata.len());
        } else if metadata.is_dir() {
            total_bytes = total_bytes.saturating_add(compute_directory_usage_bytes(&entry_path));
        }
    }
    total_bytes
}

fn handle_disk_stat(payload: &DiskStatPayload) -> RpcResult {
    let metadata = stat_disk_path(Path::new(&payload.path), payload.follow_symlinks)
        .map_err(|error| io_error_to_interop(&error, "Failed to read file metadata"))?;
    Ok(metadata_to_json(&metadata))
}

fn handle_disk_exists(payload: &PathPayload) -> Value {
    let exists = Path::new(&payload.path).try_exists().unwrap_or(false);
    json!({ "exists": exists })
}

fn handle_disk_real_path(payload: &PathPayload) -> RpcResult {
    let canonical_path = canonicalize_path(Path::new(&payload.path)).map_err(|error| {
        io_error_to_interop(
            &error,
            &format!("Failed to canonicalize path '{}'", payload.path),
        )
    })?;
    Ok(json!({ "path": canonical_path.to_string_lossy() }))
}

#[cfg(unix)]
fn canonicalize_path(path: &Path) -> io::Result<PathBuf> {
    use std::ffi::{CStr, CString, OsString, c_char};
    use std::os::unix::ffi::{OsStrExt, OsStringExt};

    // Pass an explicit buffer instead of `NULL` so unversioned glibc
    // `realpath@GLIBC_2.2.5` stubs in the Linux export template do not fail with `EINVAL`.
    const PATH_BUFFER_CAPACITY: usize = 4096;

    unsafe extern "C" {
        fn realpath(path: *const c_char, resolved_path: *mut c_char) -> *mut c_char;
    }

    let c_path = CString::new(path.as_os_str().as_bytes()).map_err(|_| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "Path contains interior NUL byte",
        )
    })?;
    let mut resolved_buffer = vec![0u8; PATH_BUFFER_CAPACITY];
    // SAFETY: `c_path` is NUL-terminated and `resolved_buffer` holds `PATH_BUFFER_CAPACITY` writable bytes.
    let result_pointer = unsafe { realpath(c_path.as_ptr(), resolved_buffer.as_mut_ptr().cast()) };
    if result_pointer.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: `realpath` wrote a NUL-terminated path into `resolved_buffer`.
    let resolved_c_string = unsafe { CStr::from_ptr(result_pointer) };
    Ok(PathBuf::from(OsString::from_vec(
        resolved_c_string.to_bytes().to_vec(),
    )))
}

#[cfg(not(unix))]
fn canonicalize_path(path: &Path) -> io::Result<PathBuf> {
    fs::canonicalize(path)
}

fn handle_disk_set_permissions(payload: &SetPermissionsPayload) -> RpcResult {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&payload.path, fs::Permissions::from_mode(payload.mode))
            .map_err(|error| io_error_to_interop(&error, "Failed to set permissions"))?;
        Ok(json!({}))
    }
    #[cfg(not(unix))]
    {
        let _ = payload;
        Err(InteropError::unsupported_platform(
            "Setting POSIX permission mode bits is not supported on this platform",
        ))
    }
}

fn handle_disk_create_symbolic_link(payload: &CreateSymbolicLinkPayload) -> RpcResult {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&payload.target_path, &payload.link_path)
            .map_err(|error| io_error_to_interop(&error, "Failed to create symbolic link"))?;
        Ok(json!({}))
    }
    #[cfg(not(unix))]
    {
        let _ = payload;
        Err(InteropError::unsupported_platform(
            "Creating symbolic links is not supported on this platform",
        ))
    }
}

fn handle_disk_read_symbolic_link(payload: &PathPayload) -> RpcResult {
    let target_path = fs::read_link(&payload.path)
        .map_err(|error| io_error_to_interop(&error, "Failed to read symbolic link"))?;
    Ok(json!({ "targetPath": target_path.to_string_lossy() }))
}

fn handle_disk_create_directory(payload: &CreateDirectoryPayload) -> RpcResult {
    let mut builder = DirBuilder::new();
    builder.recursive(payload.recursive);
    #[cfg(unix)]
    if let Some(permission_mode) = payload.mode {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(permission_mode);
    }
    builder
        .create(&payload.path)
        .map_err(|error| io_error_to_interop(&error, "Failed to create directory"))?;
    Ok(json!({}))
}

fn handle_disk_read_directory(payload: &PathPayload) -> RpcResult {
    let directory_entries = fs::read_dir(&payload.path)
        .map_err(|error| io_error_to_interop(&error, "Failed to read directory"))?;
    let mut entries = Vec::new();
    for entry_result in directory_entries {
        let dir_entry = entry_result
            .map_err(|error| io_error_to_interop(&error, "Failed to read directory entry"))?;
        let entry_path = dir_entry.path();
        let file_type = match dir_entry.file_type() {
            Ok(known_type) => known_type,
            Err(_) => fs::symlink_metadata(&entry_path)
                .map_err(|error| {
                    io_error_to_interop(&error, "Failed to inspect directory entry type")
                })?
                .file_type(),
        };
        let name = dir_entry.file_name().to_string_lossy().into_owned();
        entries.push(json!({
            "name": name,
            "path": entry_path.to_string_lossy(),
            "kind": file_type_to_kind(file_type),
        }));
    }
    entries.sort_by(|left, right| {
        left.get("name")
            .and_then(Value::as_str)
            .cmp(&right.get("name").and_then(Value::as_str))
    });
    Ok(json!({ "entries": entries }))
}

fn handle_disk_remove(payload: &RemovePayload) -> RpcResult {
    let target_path = Path::new(&payload.path);
    let metadata = fs::symlink_metadata(target_path)
        .map_err(|error| io_error_to_interop(&error, "Failed to inspect entry"))?;
    if metadata.is_dir() {
        if payload.recursive {
            fs::remove_dir_all(target_path).map_err(|error| {
                io_error_to_interop(&error, "Failed to remove directory recursively")
            })?;
        } else {
            fs::remove_dir(target_path).map_err(|error| {
                if error.kind() == io::ErrorKind::DirectoryNotEmpty {
                    InteropError::new(
                        "InvalidModificationError",
                        "Cannot remove non-empty directory without recursive: true",
                    )
                } else {
                    io_error_to_interop(&error, "Failed to remove directory")
                }
            })?;
        }
    } else {
        fs::remove_file(target_path)
            .map_err(|error| io_error_to_interop(&error, "Failed to remove file"))?;
    }
    Ok(json!({}))
}

fn handle_disk_rename(payload: &SourceAndDestinationPayload) -> RpcResult {
    fs::rename(&payload.from_path, &payload.to_path)
        .map_err(|error| io_error_to_interop(&error, "Failed to rename entry"))?;
    Ok(json!({}))
}

fn handle_disk_copy_file(payload: &SourceAndDestinationPayload) -> RpcResult {
    let _ = fs::copy(&payload.from_path, &payload.to_path)
        .map_err(|error| io_error_to_interop(&error, "Failed to copy file"))?;
    Ok(json!({}))
}

fn handle_file_open(payload: &OpenOptionsPayload) -> RpcResult {
    let state = OpenFileState::open(Path::new(&payload.path), payload.to_open_options())
        .map_err(|error| io_error_to_interop(&error, "Failed to open file"))?;
    let file_id = filesystem_state().open_files.insert(state);
    Ok(json!({ "fileId": file_id }))
}

fn handle_file_truncate(payload: FileTruncatePayload) -> RpcResult {
    let outcome = filesystem_state()
        .open_files
        .with_entry_mut(payload.file_id, |file_state| {
            file_state.truncate(payload.size)
        })
        .ok_or_else(|| InteropError::new("InvalidStateError", "File handle is closed"))?;
    outcome.map_err(|error| io_error_to_interop(&error, "File truncate failed"))?;
    Ok(json!({}))
}

fn handle_file_sync(payload: FileIdPayload) -> RpcResult {
    let outcome = filesystem_state()
        .open_files
        .with_entry_mut(payload.file_id, OpenFileState::sync)
        .ok_or_else(|| InteropError::new("InvalidStateError", "File handle is closed"))?;
    outcome.map_err(|error| io_error_to_interop(&error, "File sync failed"))?;
    Ok(json!({}))
}

fn handle_file_stat(payload: FileIdPayload) -> RpcResult {
    let outcome = filesystem_state()
        .open_files
        .with_entry(payload.file_id, OpenFileState::stat)
        .ok_or_else(|| InteropError::new("InvalidStateError", "File handle is closed"))?;
    let metadata = outcome.map_err(|error| io_error_to_interop(&error, "File stat failed"))?;
    Ok(metadata_to_json(&metadata))
}

fn handle_file_close(payload: FileIdPayload) -> RpcResult {
    let removed = filesystem_state().open_files.remove(payload.file_id);
    if removed.is_none() {
        return Err(InteropError::new(
            "InvalidStateError",
            "File handle is already closed",
        ));
    }
    Ok(json!({}))
}

fn handle_writable_open(payload: &WritableOpenPayload) -> RpcResult {
    let writer = AtomicWritableFile::open(Path::new(&payload.path), payload.keep_existing_data)
        .map_err(|error| io_error_to_interop(&error, "Failed to open writable file"))?;
    let writer_id = filesystem_state().writers.insert(writer);
    Ok(json!({ "writerId": writer_id }))
}

fn handle_writable_seek(payload: WritableSeekPayload) -> RpcResult {
    let outcome = filesystem_state()
        .writers
        .with_entry_mut(payload.writer_id, |writer| writer.seek(payload.position))
        .ok_or_else(|| InteropError::new("InvalidStateError", "Writable file stream is closed"))?;
    let new_position = outcome.map_err(|error| io_error_to_interop(&error, "Seek failed"))?;
    Ok(json!({ "position": new_position }))
}

fn handle_writable_truncate(payload: WritableTruncatePayload) -> RpcResult {
    let outcome = filesystem_state()
        .writers
        .with_entry_mut(payload.writer_id, |writer| writer.truncate(payload.size))
        .ok_or_else(|| InteropError::new("InvalidStateError", "Writable file stream is closed"))?;
    outcome.map_err(|error| io_error_to_interop(&error, "Truncate failed"))?;
    Ok(json!({ "size": payload.size }))
}

fn handle_writable_close(payload: WriterIdPayload) -> RpcResult {
    let mut writer = filesystem_state()
        .writers
        .remove(payload.writer_id)
        .ok_or_else(|| {
            InteropError::new(
                "InvalidStateError",
                "Writable file stream is already closed",
            )
        })?;
    writer
        .commit()
        .map_err(|error| io_error_to_interop(&error, "Failed to commit file"))?;
    Ok(json!({}))
}

fn handle_writable_abort(payload: WriterIdPayload) {
    if let Some(mut writer) = filesystem_state().writers.remove(payload.writer_id) {
        writer.abort();
    }
}

fn handle_observer_create() -> RpcResult {
    let watcher = create_platform_watcher()
        .map_err(|error| io_error_to_interop(&error, "Failed to create filesystem observer"))?;
    let observer_id = filesystem_state().observers.insert(watcher);
    Ok(json!({ "observerId": observer_id }))
}

fn handle_observer_observe(payload: &ObserverObservePayload) -> RpcResult {
    let outcome = filesystem_state()
        .observers
        .with_entry_mut(payload.observer_id, |observer| {
            observer
                .observe(Path::new(&payload.path), payload.recursive)
                .map(|()| {
                    #[cfg(target_os = "linux")]
                    {
                        observer.raw_descriptor()
                    }
                    #[cfg(not(target_os = "linux"))]
                    {
                        None::<i32>
                    }
                })
        })
        .ok_or_else(|| {
            InteropError::new("InvalidStateError", "FileSystemObserver is disconnected")
        })?;
    let raw_descriptor =
        outcome.map_err(|error| io_error_to_interop(&error, "Failed to observe path"))?;
    #[cfg(target_os = "linux")]
    if let Some(descriptor) = raw_descriptor {
        ensure_observer_wake_thread(payload.observer_id, descriptor);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = raw_descriptor;
    Ok(json!({}))
}

fn handle_observer_unobserve(payload: &ObserverUnobservePayload) -> RpcResult {
    let existed = filesystem_state()
        .observers
        .with_entry_mut(payload.observer_id, |observer| {
            observer.unobserve(Path::new(&payload.path));
        })
        .is_some();
    if !existed {
        return Err(InteropError::new(
            "InvalidStateError",
            "FileSystemObserver is disconnected",
        ));
    }
    Ok(json!({}))
}

#[cfg(target_os = "linux")]
fn ensure_observer_wake_thread(observer_id: u64, raw_descriptor: i32) {
    use std::os::fd::BorrowedFd;

    use rustix::event::{PollFd, PollFlags, Timespec, poll};

    const POLL_TIMEOUT: Timespec = Timespec {
        tv_sec: 0,
        tv_nsec: 50_000_000,
    };

    let Some(notifier) = current_js_wake_notifier() else {
        return;
    };
    let wake_handle = {
        let mut wakes = lock_unpoisoned(&filesystem_state().observer_wakes);
        if wakes.contains_key(&observer_id) {
            return;
        }
        let handle = Arc::new(ObserverWakeHandle::new());
        wakes.insert(observer_id, Arc::clone(&handle));
        handle
    };

    let thread_wake_handle = Arc::clone(&wake_handle);
    let join_handle = std::thread::Builder::new()
        .name(format!("ttunlov-fs-watch-{observer_id}"))
        .spawn(move || {
            while !thread_wake_handle.stop_flag.load(Ordering::Acquire) {
                // SAFETY: `raw_descriptor` belongs to the observer's `OwnedFd`, and
                // `handle_observer_disconnect` joins this thread before dropping the observer.
                let borrowed_fd = unsafe { BorrowedFd::borrow_raw(raw_descriptor) };
                let mut poll_fds = [PollFd::new(&borrowed_fd, PollFlags::IN)];
                if let Ok(ready) = poll(&mut poll_fds, Some(&POLL_TIMEOUT))
                    && ready > 0
                    && poll_fds[0].revents().contains(PollFlags::IN)
                {
                    let mut guard = lock_unpoisoned(&thread_wake_handle.wake_state);
                    let should_notify = !*guard;
                    if should_notify {
                        *guard = true;
                    }
                    drop(guard);
                    if should_notify {
                        notifier("__ttunlov_filesystem_observer_wake", observer_id);
                    }
                    let guard = lock_unpoisoned(&thread_wake_handle.wake_state);
                    if *guard && !thread_wake_handle.stop_flag.load(Ordering::Acquire) {
                        let _ = thread_wake_handle
                            .wake_condvar
                            .wait_timeout(guard, Duration::from_millis(50));
                    }
                }
            }
        });
    if let Ok(handle) = join_handle {
        *lock_unpoisoned(&wake_handle.join_handle) = Some(handle);
    }
}

fn handle_observer_take_records(payload: ObserverIdPayload) -> Value {
    let Some(records) =
        filesystem_state()
            .observers
            .with_entry_mut(payload.observer_id, |observer| {
                observer
                    .poll_records()
                    .into_iter()
                    .map(|record| {
                        json!({
                            "type": record.change_type,
                            "rootPath": record.root_path,
                            "relativePathComponents": record.relative_path_components,
                            "relativePathMovedFrom": record.relative_path_moved_from,
                            "changedKind": record.changed_kind,
                            "changedName": record.changed_name,
                            "changedPath": record.changed_path,
                        })
                    })
                    .collect::<Vec<Value>>()
            })
    else {
        return json!({ "records": [] });
    };
    if let Some(wake_handle) = lock_unpoisoned(&filesystem_state().observer_wakes)
        .get(&payload.observer_id)
        .cloned()
    {
        wake_handle.clear_wake_in_flight();
    }
    json!({ "records": records })
}

fn handle_observer_disconnect(payload: ObserverIdPayload) {
    // Join the poll thread BEFORE removing/dropping the observer so its `OwnedFd` stays valid.
    if let Some(wake_handle) =
        lock_unpoisoned(&filesystem_state().observer_wakes).remove(&payload.observer_id)
    {
        wake_handle.stop_and_join();
    }
    if let Some(mut observer) = filesystem_state().observers.remove(payload.observer_id) {
        observer.disconnect();
    }
}

#[cfg(test)]
mod tests;
