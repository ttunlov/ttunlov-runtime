//! Mutable OS disk filesystem handles, atomic writable streams, and file metadata helpers.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const TEMP_FILE_PREFIX: &str = ".ttunlov-tmp-";
static TEMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Active state for an atomic `FileSystemWritableFileStream`.
///
/// Writes accumulate in a sibling temporary file in the same directory so [`Self::commit`]
/// can `sync_all` and atomically `rename` it into place on `close()`.
#[derive(Debug)]
pub(crate) struct AtomicWritableFile {
    target_path: PathBuf,
    temporary_path: PathBuf,
    temporary_file: File,
    cursor_position: u64,
    is_closed: bool,
}

impl AtomicWritableFile {
    /// Opens a sibling temporary file for atomic replacement of `target_path`.
    ///
    /// When `should_keep_existing_data` is `true` and `target_path` already exists,
    /// its bytes are copied into the temporary file first.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if the temporary file cannot be created or seeded.
    pub(crate) fn open(target_path: &Path, should_keep_existing_data: bool) -> io::Result<Self> {
        let temporary_path = build_sibling_temporary_path(target_path);
        let mut temporary_file = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .open(&temporary_path)?;

        if should_keep_existing_data && target_path.exists() {
            let mut existing_file = File::open(target_path)?;
            if let Err(copy_error) = io::copy(&mut existing_file, &mut temporary_file) {
                drop(temporary_file);
                let _ = fs::remove_file(&temporary_path);
                return Err(copy_error);
            }
            if let Err(seek_error) = temporary_file.seek(SeekFrom::Start(0)) {
                drop(temporary_file);
                let _ = fs::remove_file(&temporary_path);
                return Err(seek_error);
            }
        }

        Ok(Self {
            target_path: target_path.to_path_buf(),
            temporary_path,
            temporary_file,
            cursor_position: 0,
            is_closed: false,
        })
    }

    /// Writes `payload_bytes` at the current cursor (or at `position` if specified).
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] on OS write failure.
    pub(crate) fn write_bytes(
        &mut self,
        payload_bytes: &[u8],
        position: Option<u64>,
    ) -> io::Result<u64> {
        if let Some(target_offset) = position {
            self.cursor_position = self.temporary_file.seek(SeekFrom::Start(target_offset))?;
        }
        self.temporary_file.write_all(payload_bytes)?;
        self.cursor_position = self
            .cursor_position
            .saturating_add(u64::try_from(payload_bytes.len()).unwrap_or(0));
        Ok(self.cursor_position)
    }

    /// Moves the write cursor to `position`.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] on OS seek failure.
    pub(crate) fn seek(&mut self, position: u64) -> io::Result<u64> {
        self.cursor_position = self.temporary_file.seek(SeekFrom::Start(position))?;
        Ok(self.cursor_position)
    }

    /// Resizes the staged temporary file to `new_size_bytes`.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] on OS truncate failure.
    pub(crate) fn truncate(&mut self, new_size_bytes: u64) -> io::Result<()> {
        self.temporary_file.set_len(new_size_bytes)?;
        if self.cursor_position > new_size_bytes {
            self.cursor_position = self.temporary_file.seek(SeekFrom::Start(new_size_bytes))?;
        }
        Ok(())
    }

    /// Flushes data to durable storage and atomically renames the temporary file over the target.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if syncing or renaming fails; removes the temp file on failure.
    pub(crate) fn commit(&mut self) -> io::Result<()> {
        if self.is_closed {
            return Ok(());
        }
        self.is_closed = true;
        if let Err(sync_error) = self.temporary_file.sync_all() {
            let _ = fs::remove_file(&self.temporary_path);
            return Err(sync_error);
        }
        if let Err(rename_error) = fs::rename(&self.temporary_path, &self.target_path) {
            let _ = fs::remove_file(&self.temporary_path);
            return Err(rename_error);
        }
        Ok(())
    }

    /// Discards staged writes by deleting the sibling temporary file.
    pub(crate) fn abort(&mut self) {
        if self.is_closed {
            return;
        }
        self.is_closed = true;
        let _ = fs::remove_file(&self.temporary_path);
    }
}

impl Drop for AtomicWritableFile {
    fn drop(&mut self) {
        if !self.is_closed {
            self.is_closed = true;
            let _ = fs::remove_file(&self.temporary_path);
        }
    }
}

/// Bitflag set describing file-open mode flags for [`DiskOpenOptions`].
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(crate) struct DiskOpenFlags(u8);

impl DiskOpenFlags {
    pub(crate) const READ: Self = Self(1 << 0);
    pub(crate) const WRITE: Self = Self(1 << 1);
    pub(crate) const CREATE: Self = Self(1 << 2);
    pub(crate) const CREATE_NEW: Self = Self(1 << 3);
    pub(crate) const TRUNCATE: Self = Self(1 << 4);
    pub(crate) const APPEND: Self = Self(1 << 5);

    pub(crate) const fn contains(self, flag: Self) -> bool {
        (self.0 & flag.0) == flag.0
    }

    pub(crate) const fn insert(&mut self, flag: Self) {
        self.0 |= flag.0;
    }
}

/// Options used when opening an OS disk file for handle-based or one-shot operations.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct DiskOpenOptions {
    /// Bitmask of open mode flags.
    pub flags: DiskOpenFlags,
    /// Optional POSIX permission mode bits applied when creating the file on Unix.
    pub mode: Option<u32>,
}

/// Opens a disk [`File`] with the specified [`DiskOpenOptions`].
///
/// # Errors
///
/// Returns an [`io::Error`] if the OS cannot open or create the file.
pub(crate) fn open_disk_file(target_path: &Path, options: DiskOpenOptions) -> io::Result<File> {
    let mut open_options = OpenOptions::new();
    open_options
        .read(options.flags.contains(DiskOpenFlags::READ))
        .write(options.flags.contains(DiskOpenFlags::WRITE))
        .create(options.flags.contains(DiskOpenFlags::CREATE))
        .create_new(options.flags.contains(DiskOpenFlags::CREATE_NEW))
        .truncate(options.flags.contains(DiskOpenFlags::TRUNCATE))
        .append(options.flags.contains(DiskOpenFlags::APPEND));

    #[cfg(unix)]
    if let Some(permission_mode) = options.mode {
        use std::os::unix::fs::OpenOptionsExt;
        open_options.mode(permission_mode);
    }

    open_options.open(target_path)
}

/// Open state for a unified disk file handle shared by `openFile()` and
/// Web `FileSystemSyncAccessHandle`.
#[derive(Debug)]
pub(crate) struct OpenFileState {
    file_handle: File,
    cursor_position: u64,
}

impl OpenFileState {
    /// Opens `target_path` with explicit [`DiskOpenOptions`].
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if the file cannot be opened.
    pub(crate) fn open(target_path: &Path, options: DiskOpenOptions) -> io::Result<Self> {
        let file_handle = open_disk_file(target_path, options)?;
        Ok(Self {
            file_handle,
            cursor_position: 0,
        })
    }

    /// Reads up to `requested_byte_count` bytes starting at `offset` (or the current cursor).
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] on seek or read failure.
    pub(crate) fn read_bytes(
        &mut self,
        requested_byte_count: usize,
        offset: Option<u64>,
    ) -> io::Result<Vec<u8>> {
        let start_offset = offset.unwrap_or(self.cursor_position);
        let _ = self.file_handle.seek(SeekFrom::Start(start_offset))?;
        let mut read_buffer = vec![0u8; requested_byte_count];
        let bytes_read = self.file_handle.read(&mut read_buffer)?;
        read_buffer.truncate(bytes_read);
        self.cursor_position = start_offset.saturating_add(u64::try_from(bytes_read).unwrap_or(0));
        Ok(read_buffer)
    }

    /// Writes `payload_bytes` starting at `offset` (or the current cursor).
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] on seek or write failure.
    pub(crate) fn write_bytes(
        &mut self,
        payload_bytes: &[u8],
        offset: Option<u64>,
    ) -> io::Result<usize> {
        let start_offset = offset.unwrap_or(self.cursor_position);
        let _ = self.file_handle.seek(SeekFrom::Start(start_offset))?;
        self.file_handle.write_all(payload_bytes)?;
        self.cursor_position =
            start_offset.saturating_add(u64::try_from(payload_bytes.len()).unwrap_or(0));
        Ok(payload_bytes.len())
    }

    /// Resizes the file to `new_size_bytes`.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] on OS truncate failure.
    pub(crate) fn truncate(&mut self, new_size_bytes: u64) -> io::Result<()> {
        self.file_handle.set_len(new_size_bytes)?;
        if self.cursor_position > new_size_bytes {
            self.cursor_position = new_size_bytes;
        }
        Ok(())
    }

    /// Flushes all pending OS buffers for this file to durable storage.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if `sync_all` fails.
    pub(crate) fn sync(&mut self) -> io::Result<()> {
        self.file_handle.sync_all()
    }

    /// Reads unified metadata for the open file descriptor.
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if file metadata cannot be queried.
    pub(crate) fn stat(&self) -> io::Result<UnifiedFileMetadata> {
        let metadata = self.file_handle.metadata()?;
        Ok(metadata_from_fs(&metadata))
    }
}

/// Unified file metadata shared by `disk_stat`, `file_stat`, and `embedded_stat`.
#[derive(Clone, Debug)]
pub(crate) struct UnifiedFileMetadata {
    /// Entry kind string: `"file"`, `"directory"`, `"symlink"`, or `"other"`.
    pub kind: &'static str,
    /// Size in bytes.
    pub size_bytes: u64,
    /// Last modification timestamp in milliseconds since Unix epoch, if available.
    pub modified_milliseconds: Option<u64>,
    /// Last access timestamp in milliseconds since Unix epoch, if available.
    pub accessed_milliseconds: Option<u64>,
    /// Creation timestamp in milliseconds since Unix epoch, if available.
    pub created_milliseconds: Option<u64>,
    /// Whether the entry is marked read-only.
    pub is_read_only: bool,
    /// POSIX permission mode bits on Unix, `None` elsewhere or for embedded entries.
    pub mode: Option<u32>,
}

/// Reads metadata for an OS disk path, optionally following symbolic links.
///
/// # Errors
///
/// Returns an [`io::Error`] if the path does not exist or metadata cannot be inspected.
pub(crate) fn stat_disk_path(
    path: &Path,
    follow_symlinks: bool,
) -> io::Result<UnifiedFileMetadata> {
    let metadata = if follow_symlinks {
        fs::metadata(path)?
    } else {
        fs::symlink_metadata(path)?
    };
    Ok(metadata_from_fs(&metadata))
}

/// Converts a [`fs::FileType`] to the unified wire kind string.
#[must_use]
pub(crate) fn file_type_to_kind(file_type: fs::FileType) -> &'static str {
    if file_type.is_file() {
        "file"
    } else if file_type.is_dir() {
        "directory"
    } else if file_type.is_symlink() {
        "symlink"
    } else {
        "other"
    }
}

fn metadata_from_fs(metadata: &fs::Metadata) -> UnifiedFileMetadata {
    #[cfg(unix)]
    let mode = {
        use std::os::unix::fs::PermissionsExt;
        Some(metadata.permissions().mode())
    };
    #[cfg(not(unix))]
    let mode = None;

    UnifiedFileMetadata {
        kind: file_type_to_kind(metadata.file_type()),
        size_bytes: metadata.len(),
        modified_milliseconds: system_time_to_milliseconds(metadata.modified().ok()),
        accessed_milliseconds: system_time_to_milliseconds(metadata.accessed().ok()),
        created_milliseconds: system_time_to_milliseconds(metadata.created().ok()),
        is_read_only: metadata.permissions().readonly(),
        mode,
    }
}

fn system_time_to_milliseconds(timestamp: Option<SystemTime>) -> Option<u64> {
    let duration = timestamp?.duration_since(UNIX_EPOCH).ok()?;
    Some(u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
}

/// Reads a byte range from a disk file on demand.
///
/// # Errors
///
/// Returns an [`io::Error`] if opening, seeking, or reading fails.
pub(crate) fn read_disk_file_range(
    file_path: &Path,
    start_bytes: u64,
    end_bytes: Option<u64>,
) -> io::Result<Vec<u8>> {
    let mut file_handle = File::open(file_path)?;
    let file_length = file_handle.metadata()?.len();
    let clamped_start = start_bytes.min(file_length);
    let clamped_end = end_bytes
        .unwrap_or(file_length)
        .min(file_length)
        .max(clamped_start);
    let bytes_to_read = clamped_end - clamped_start;
    if bytes_to_read == 0 {
        return Ok(Vec::new());
    }
    let _ = file_handle.seek(SeekFrom::Start(clamped_start))?;
    let mut read_buffer = Vec::with_capacity(usize::try_from(bytes_to_read).unwrap_or(0));
    let _ = file_handle
        .take(bytes_to_read)
        .read_to_end(&mut read_buffer)?;
    Ok(read_buffer)
}

fn build_sibling_temporary_path(target_path: &Path) -> PathBuf {
    let sequence_number = TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let timestamp_nanoseconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0u128, |duration| duration.as_nanos());
    let file_name = target_path
        .file_name()
        .map_or("file", |segment| segment.to_str().unwrap_or("file"));
    let temporary_name = format!(
        "{TEMP_FILE_PREFIX}{file_name}.{}.{sequence_number}.{timestamp_nanoseconds}",
        std::process::id()
    );
    match target_path.parent() {
        Some(parent_directory) if !parent_directory.as_os_str().is_empty() => {
            parent_directory.join(temporary_name)
        }
        _ => PathBuf::from(temporary_name),
    }
}
