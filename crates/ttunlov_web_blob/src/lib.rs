//! Polymorphic `Blob`/`File` backing store and process-local `blob:ttunlov/<uuid>` object URL
//! registry for `ttunlov` runtimes.
//!
//! Exposes standalone Rust domain types ([`BlobBacking`], [`BlobEntry`], [`ObjectUrlRegistry`],
//! [`object_url_registry`]) usable directly from Rust (for example, future `fetch` and Blitz DOM
//! asset loaders) without crossing JSI, plus [`ttunlov_register_web_blob`] as a thin FFI edge
//! adapter.
//!
//! # Examples
//!
//! ```
//! use ttunlov_web_blob::{BlobEntry, ObjectUrlRegistry};
//!
//! # fn main() -> std::io::Result<()> {
//! let registry = ObjectUrlRegistry::new();
//! let entry = BlobEntry::from_static(b"hello ttunlov", "text/plain");
//! let object_url = registry.create_object_url(entry);
//! assert!(object_url.starts_with("blob:ttunlov/"));
//!
//! let resolved_entry = registry.get(&object_url).expect("object URL exists");
//! assert_eq!(resolved_entry.read_all()?, b"hello ttunlov");
//! assert!(registry.revoke_object_url(&object_url));
//! assert!(registry.get(&object_url).is_none());
//! # Ok(())
//! # }
//! ```

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use serde_json::{Value, json};
use ttunlov_host_runtime::handle_table::HandleTable;
use ttunlov_host_runtime::hex::encode_hexadecimal;
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::{
    BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel, encode_binary_json,
};

const PRINTABLE_ASCII_MINIMUM: u8 = 0x20;
const PRINTABLE_ASCII_MAXIMUM: u8 = 0x7e;

/// Underlying storage strategy for a [`BlobEntry`].
#[derive(Clone, Debug)]
pub enum BlobBacking {
    /// Owned heap byte buffer shared via `Arc<[u8]>`.
    Owned(Arc<[u8]>),
    /// Zero-copy slice into embedded static archive bytes.
    EmbeddedStatic(&'static [u8]),
    /// Lazy OS file descriptor range read only when sliced, read, or streamed.
    LazyFile {
        /// Path to the backing file on disk.
        path: PathBuf,
        /// Starting byte offset inside the file.
        offset: u64,
        /// Number of bytes available from `offset`.
        byte_length: u64,
    },
}

/// Immutable, sliceable binary payload backed by [`BlobBacking`].
#[derive(Clone, Debug)]
pub struct BlobEntry {
    backing: BlobBacking,
    view_offset_bytes: u64,
    view_byte_length: u64,
    mime_type: String,
}

impl BlobEntry {
    /// Creates a [`BlobEntry`] from owned bytes.
    #[must_use]
    pub fn from_owned(bytes: impl Into<Arc<[u8]>>, mime_type: impl Into<String>) -> Self {
        let shared_bytes: Arc<[u8]> = bytes.into();
        let byte_length = u64::try_from(shared_bytes.len()).unwrap_or(u64::MAX);
        Self {
            backing: BlobBacking::Owned(shared_bytes),
            view_offset_bytes: 0,
            view_byte_length: byte_length,
            mime_type: normalize_mime_type(&mime_type.into()),
        }
    }

    /// Creates a zero-copy [`BlobEntry`] referencing static embedded bytes.
    #[must_use]
    pub fn from_static(bytes: &'static [u8], mime_type: impl Into<String>) -> Self {
        let byte_length = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
        Self {
            backing: BlobBacking::EmbeddedStatic(bytes),
            view_offset_bytes: 0,
            view_byte_length: byte_length,
            mime_type: normalize_mime_type(&mime_type.into()),
        }
    }

    /// Creates a lazy file-backed [`BlobEntry`] without loading file bytes into memory.
    ///
    /// When `byte_length` is `None`, the file's current metadata length is inspected without
    /// reading its contents.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if file metadata cannot be queried when `byte_length` is omitted.
    pub fn from_lazy_file(
        path: impl Into<PathBuf>,
        offset_bytes: u64,
        byte_length: Option<u64>,
        mime_type: impl Into<String>,
    ) -> io::Result<Self> {
        let file_path = path.into();
        let available_byte_length = match byte_length {
            Some(explicit_byte_length) => explicit_byte_length,
            None => std::fs::metadata(&file_path)?
                .len()
                .saturating_sub(offset_bytes),
        };
        Ok(Self {
            backing: BlobBacking::LazyFile {
                path: file_path,
                offset: offset_bytes,
                byte_length: available_byte_length,
            },
            view_offset_bytes: 0,
            view_byte_length: available_byte_length,
            mime_type: normalize_mime_type(&mime_type.into()),
        })
    }

    /// Returns the backing storage variant.
    #[must_use]
    pub const fn backing(&self) -> &BlobBacking {
        &self.backing
    }

    /// Returns the byte length of this blob view.
    #[must_use]
    pub const fn len(&self) -> u64 {
        self.view_byte_length
    }

    /// Returns `true` if this blob view is empty.
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.view_byte_length == 0
    }

    /// Returns the normalized MIME media type string.
    #[must_use]
    pub fn mime_type(&self) -> &str {
        &self.mime_type
    }

    /// Returns a zero-copy sub-range view `[start_bytes, end_bytes)` clamped to this blob's length.
    #[must_use]
    pub fn slice(&self, start_bytes: u64, end_bytes: u64, content_type: Option<&str>) -> Self {
        let clamped_start = start_bytes.min(self.view_byte_length);
        let clamped_end = end_bytes.min(self.view_byte_length).max(clamped_start);
        let sliced_byte_length = clamped_end - clamped_start;
        let normalized_mime_type = content_type.map_or_else(String::new, normalize_mime_type);
        Self {
            backing: self.backing.clone(),
            view_offset_bytes: self.view_offset_bytes.saturating_add(clamped_start),
            view_byte_length: sliced_byte_length,
            mime_type: normalized_mime_type,
        }
    }

    /// Reads the byte range `[start_bytes, end_bytes)` relative to this blob view.
    ///
    /// For [`BlobBacking::LazyFile`], opens the file, seeks directly to the requested byte offset,
    /// and reads only the requested slice.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if reading a lazy file backing fails.
    pub fn read_range(&self, start_bytes: u64, end_bytes: u64) -> io::Result<Vec<u8>> {
        let clamped_start = start_bytes.min(self.view_byte_length);
        let clamped_end = end_bytes.min(self.view_byte_length).max(clamped_start);
        let requested_byte_count = clamped_end - clamped_start;
        if requested_byte_count == 0 {
            return Ok(Vec::new());
        }
        let absolute_start_offset = self.view_offset_bytes.saturating_add(clamped_start);

        match &self.backing {
            BlobBacking::Owned(shared_bytes) => Ok(slice_in_memory_bytes(
                shared_bytes,
                absolute_start_offset,
                requested_byte_count,
            )),
            BlobBacking::EmbeddedStatic(static_bytes) => Ok(slice_in_memory_bytes(
                static_bytes,
                absolute_start_offset,
                requested_byte_count,
            )),
            BlobBacking::LazyFile {
                path,
                offset,
                byte_length,
            } => read_lazy_file_slice(
                path,
                *offset,
                *byte_length,
                absolute_start_offset,
                requested_byte_count,
            ),
        }
    }

    /// Reads all bytes in this blob view.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if reading a lazy file backing fails.
    pub fn read_all(&self) -> io::Result<Vec<u8>> {
        self.read_range(0, self.view_byte_length)
    }
}

/// Process-local registry mapping `blob:ttunlov/<uuid-v4>` URLs to [`BlobEntry`] handles.
///
/// Designed so Rust subsystems (future `fetch` and Blitz DOM asset loaders) can resolve object
/// URLs directly without crossing JSI.
#[derive(Debug, Default)]
pub struct ObjectUrlRegistry {
    entries_by_url: Mutex<HashMap<String, BlobEntry>>,
}

impl ObjectUrlRegistry {
    /// Creates an empty [`ObjectUrlRegistry`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            entries_by_url: Mutex::new(HashMap::new()),
        }
    }

    /// Inserts `entry` and returns a unique `blob:ttunlov/<uuid-v4>` capability URL.
    pub fn create_object_url(&self, entry: BlobEntry) -> String {
        let object_url = format!("blob:ttunlov/{}", generate_uuid_v4());
        lock_unpoisoned(&self.entries_by_url).insert(object_url.clone(), entry);
        object_url
    }

    /// Looks up a registered [`BlobEntry`] by its `blob:ttunlov/<uuid>` URL.
    #[must_use]
    pub fn get(&self, object_url: &str) -> Option<BlobEntry> {
        lock_unpoisoned(&self.entries_by_url)
            .get(object_url)
            .cloned()
    }

    /// Revokes `object_url`, returning `true` if an entry was removed.
    #[must_use]
    pub fn revoke_object_url(&self, object_url: &str) -> bool {
        lock_unpoisoned(&self.entries_by_url)
            .remove(object_url)
            .is_some()
    }

    /// Returns the number of active object URLs.
    #[must_use]
    pub fn len(&self) -> usize {
        lock_unpoisoned(&self.entries_by_url).len()
    }

    /// Returns `true` if no object URLs are currently registered.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Returns the global process-local [`ObjectUrlRegistry`].
#[must_use]
pub fn object_url_registry() -> &'static ObjectUrlRegistry {
    static GLOBAL_REGISTRY: OnceLock<ObjectUrlRegistry> = OnceLock::new();
    GLOBAL_REGISTRY.get_or_init(ObjectUrlRegistry::new)
}

fn dispatch_blob_value(operation: &str, payload: &Value) -> Result<Value, String> {
    match operation {
        "create_file" => handle_create_lazy_file_blob(payload),
        "slice" => handle_slice_blob(payload),
        "release" => handle_release_blob(payload),
        other_operation => dispatch_object_url_rpc(other_operation, payload),
    }
}

fn dispatch_blob_binary_value(
    operation: &str,
    payload: &Value,
    input_bytes: &[u8],
) -> BinaryRpcResult {
    match operation {
        "create" => {
            let raw_mime_type = payload
                .get("type")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let entry = BlobEntry::from_owned(input_bytes.to_vec(), raw_mime_type);
            let byte_length = entry.len();
            let normalized_mime_type = entry.mime_type().to_owned();
            let blob_handle_id = insert_blob(entry);
            let metadata = json!({
                "id": blob_handle_id,
                "size": byte_length,
                "type": normalized_mime_type,
            });
            encode_binary_json(&metadata)
        }
        "read" => {
            let blob_handle_id = payload
                .get("id")
                .and_then(Value::as_u64)
                .ok_or_else(|| InteropError::type_error("Missing blob id"))?;
            let entry = find_blob(blob_handle_id)
                .ok_or_else(|| InteropError::type_error("Blob handle not found"))?;
            entry
                .read_all()
                .map_err(|error| InteropError::type_error(format!("Failed to read blob: {error}")))
        }
        "read_range" => {
            let blob_handle_id = payload
                .get("id")
                .and_then(Value::as_u64)
                .ok_or_else(|| InteropError::type_error("Missing blob id"))?;
            let entry = find_blob(blob_handle_id)
                .ok_or_else(|| InteropError::type_error("Blob handle not found"))?;
            let start_bytes = payload.get("start").and_then(Value::as_u64).unwrap_or(0);
            let end_bytes = payload
                .get("end")
                .and_then(Value::as_u64)
                .unwrap_or(entry.len());
            entry.read_range(start_bytes, end_bytes).map_err(|error| {
                InteropError::type_error(format!("Failed to read blob range: {error}"))
            })
        }
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown binary blob op: {unknown_operation}"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_web_blob,
    binding_name = c"web_blob_call",
    handler = handle_blob_rpc,
    binary_binding_name = c"web_blob_binary_call",
    binary_handler = handle_blob_binary_rpc,
);

fn handle_blob_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    dispatch_blob_value(request.operation, &request.payload).map_err(InteropError::type_error)
}

fn handle_blob_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    dispatch_blob_binary_value(request.operation, &request.payload, request.bytes)
}

fn normalize_mime_type(raw_mime_type: &str) -> String {
    let is_printable_ascii = raw_mime_type
        .bytes()
        .all(|byte| (PRINTABLE_ASCII_MINIMUM..=PRINTABLE_ASCII_MAXIMUM).contains(&byte));
    if is_printable_ascii {
        raw_mime_type.to_ascii_lowercase()
    } else {
        String::new()
    }
}

fn slice_in_memory_bytes(
    backing_bytes: &[u8],
    absolute_start_offset: u64,
    requested_byte_count: u64,
) -> Vec<u8> {
    let backing_byte_length = backing_bytes.len();
    let start_index = usize::try_from(absolute_start_offset)
        .unwrap_or(backing_byte_length)
        .min(backing_byte_length);
    let end_index = usize::try_from(absolute_start_offset.saturating_add(requested_byte_count))
        .unwrap_or(backing_byte_length)
        .min(backing_byte_length);
    backing_bytes[start_index..end_index].to_vec()
}

fn read_lazy_file_slice(
    file_path: &Path,
    file_base_offset_bytes: u64,
    file_available_byte_length: u64,
    absolute_start_offset: u64,
    requested_byte_count: u64,
) -> io::Result<Vec<u8>> {
    let seek_offset_bytes = file_base_offset_bytes.saturating_add(absolute_start_offset);
    let remaining_byte_count = file_available_byte_length.saturating_sub(absolute_start_offset);
    let bytes_to_read = requested_byte_count.min(remaining_byte_count);
    if bytes_to_read == 0 {
        return Ok(Vec::new());
    }
    let mut file_handle = File::open(file_path)?;
    let _ = file_handle.seek(SeekFrom::Start(seek_offset_bytes))?;
    let mut read_buffer = Vec::with_capacity(usize::try_from(bytes_to_read).unwrap_or(0));
    let _ = file_handle
        .take(bytes_to_read)
        .read_to_end(&mut read_buffer)?;
    Ok(read_buffer)
}

fn blob_store() -> &'static HandleTable<BlobEntry> {
    static GLOBAL_BLOB_STORE: OnceLock<HandleTable<BlobEntry>> = OnceLock::new();
    GLOBAL_BLOB_STORE.get_or_init(HandleTable::new)
}

fn insert_blob(entry: BlobEntry) -> u64 {
    blob_store().insert(entry)
}

fn find_blob(blob_handle_id: u64) -> Option<BlobEntry> {
    blob_store().get_cloned(blob_handle_id)
}

fn handle_release_blob(payload: &Value) -> Result<Value, String> {
    let blob_handle_id = payload
        .get("id")
        .and_then(Value::as_u64)
        .ok_or_else(|| "Missing blob id".to_owned())?;
    let released = blob_store().remove(blob_handle_id).is_some();
    Ok(json!({ "released": released }))
}

fn generate_uuid_v4() -> String {
    let mut random_bytes = [0u8; 16];
    getrandom::getrandom(&mut random_bytes).expect("OS CSPRNG failure");
    random_bytes[6] = (random_bytes[6] & 0x0f) | 0x40;
    random_bytes[8] = (random_bytes[8] & 0x3f) | 0x80;
    let hexadecimal = encode_hexadecimal(&random_bytes);
    format!(
        "{}-{}-{}-{}-{}",
        &hexadecimal[0..8],
        &hexadecimal[8..12],
        &hexadecimal[12..16],
        &hexadecimal[16..20],
        &hexadecimal[20..32]
    )
}

fn handle_create_lazy_file_blob(payload: &Value) -> Result<Value, String> {
    let file_path = payload
        .get("path")
        .and_then(Value::as_str)
        .ok_or_else(|| "Missing path".to_owned())?;
    let offset_bytes = payload.get("offset").and_then(Value::as_u64).unwrap_or(0);
    let explicit_byte_length = payload.get("len").and_then(Value::as_u64);
    let raw_mime_type = payload
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let entry =
        BlobEntry::from_lazy_file(file_path, offset_bytes, explicit_byte_length, raw_mime_type)
            .map_err(|error| format!("Failed to open lazy file blob: {error}"))?;
    let byte_length = entry.len();
    let normalized_mime_type = entry.mime_type().to_owned();
    let blob_handle_id = insert_blob(entry);
    Ok(json!({ "id": blob_handle_id, "size": byte_length, "type": normalized_mime_type }))
}

fn handle_slice_blob(payload: &Value) -> Result<Value, String> {
    let blob_handle_id = payload
        .get("id")
        .and_then(Value::as_u64)
        .ok_or_else(|| "Missing blob id".to_owned())?;
    let source_entry =
        find_blob(blob_handle_id).ok_or_else(|| "Blob handle not found".to_owned())?;
    let start_bytes = payload.get("start").and_then(Value::as_u64).unwrap_or(0);
    let end_bytes = payload
        .get("end")
        .and_then(Value::as_u64)
        .unwrap_or(source_entry.len());
    let content_type = payload.get("type").and_then(Value::as_str);
    let sliced_entry = source_entry.slice(start_bytes, end_bytes, content_type);
    let sliced_byte_length = sliced_entry.len();
    let normalized_mime_type = sliced_entry.mime_type().to_owned();
    let sliced_handle_id = insert_blob(sliced_entry);
    Ok(json!({
        "id": sliced_handle_id,
        "size": sliced_byte_length,
        "type": normalized_mime_type,
    }))
}

fn dispatch_object_url_rpc(operation: &str, payload: &Value) -> Result<Value, String> {
    match operation {
        "create_object_url" => {
            let blob_handle_id = payload
                .get("id")
                .and_then(Value::as_u64)
                .ok_or_else(|| "Missing blob id".to_owned())?;
            let entry =
                find_blob(blob_handle_id).ok_or_else(|| "Blob handle not found".to_owned())?;
            let object_url = object_url_registry().create_object_url(entry);
            Ok(json!({ "url": object_url }))
        }
        "revoke_object_url" => {
            let object_url = payload
                .get("url")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let is_revoked = object_url_registry().revoke_object_url(object_url);
            Ok(json!({ "revoked": is_revoked }))
        }
        unknown_operation => Err(format!("Unknown blob op: {unknown_operation}")),
    }
}

#[cfg(test)]
mod tests;
