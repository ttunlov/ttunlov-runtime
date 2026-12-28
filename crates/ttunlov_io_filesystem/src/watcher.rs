//! Internal filesystem watcher abstraction and Linux `inotify` backend for `FileSystemObserver`.

use std::io;
use std::path::Path;

/// Change record emitted by a [`FilesystemWatcherBackend`].
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ObservedChangeRecord {
    /// Web `FileSystemChangeType` string (`appeared`, `disappeared`, `modified`, `moved`, `errored`, `unknown`).
    pub change_type: &'static str,
    /// Root path passed to `observe()`.
    pub root_path: String,
    /// Path segments relative to `root_path`.
    pub relative_path_components: Vec<String>,
    /// Previous path segments relative to `root_path` when `change_type == "moved"`.
    pub relative_path_moved_from: Option<Vec<String>>,
    /// Entry kind of the changed path when known (`"file"` or `"directory"`).
    pub changed_kind: Option<&'static str>,
    /// Base name of the changed entry when known.
    pub changed_name: Option<String>,
    /// Full path of the changed entry when known.
    pub changed_path: Option<String>,
}

/// Platform-specific watcher backend powering `FileSystemObserver`.
pub trait FilesystemWatcherBackend: Send {
    /// Starts watching `target_path` (recursively into subdirectories when `is_recursive` is `true`).
    ///
    /// # Errors
    ///
    /// Returns an [`io::Error`] if OS watch registration fails.
    fn observe(&mut self, target_path: &Path, is_recursive: bool) -> io::Result<()>;

    /// Stops watching `target_path` if currently registered.
    fn unobserve(&mut self, target_path: &Path);

    /// Drains all currently queued change records without blocking.
    fn poll_records(&mut self) -> Vec<ObservedChangeRecord>;

    /// Releases all registered watches and OS descriptors.
    fn disconnect(&mut self);

    /// Returns the underlying OS watcher file descriptor when supported (Linux `inotify`).
    fn raw_descriptor(&self) -> Option<i32> {
        None
    }
}

/// Creates the default platform [`FilesystemWatcherBackend`].
///
/// # Errors
///
/// Returns an [`io::Error`] if initializing the platform watcher (such as Linux `inotify`) fails.
pub fn create_platform_watcher() -> io::Result<Box<dyn FilesystemWatcherBackend>> {
    #[cfg(target_os = "linux")]
    {
        LinuxInotifyWatcher::new()
            .map(|watcher| Box::new(watcher) as Box<dyn FilesystemWatcherBackend>)
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(Box::new(NoOpWatcher))
    }
}

/// No-op watcher used as a fallback on platforms without an OS backend.
#[cfg(not(target_os = "linux"))]
#[derive(Default)]
struct NoOpWatcher;

#[cfg(not(target_os = "linux"))]
impl FilesystemWatcherBackend for NoOpWatcher {
    fn observe(&mut self, _target_path: &Path, _is_recursive: bool) -> io::Result<()> {
        Ok(())
    }

    fn unobserve(&mut self, _target_path: &Path) {}

    fn poll_records(&mut self) -> Vec<ObservedChangeRecord> {
        Vec::new()
    }

    fn disconnect(&mut self) {}
}

#[cfg(target_os = "linux")]
mod linux_inotify {
    use std::collections::HashMap;
    use std::fs;
    use std::io;
    use std::mem::MaybeUninit;
    use std::os::fd::{AsRawFd, OwnedFd};
    use std::path::{Path, PathBuf};

    use rustix::fs::inotify::{
        CreateFlags, ReadFlags, Reader, WatchFlags, add_watch, init, remove_watch,
    };

    use super::{FilesystemWatcherBackend, ObservedChangeRecord};

    const EVENT_BUFFER_SIZE: usize = 16_384;

    const WATCH_MASK: WatchFlags = WatchFlags::MODIFY
        .union(WatchFlags::CLOSE_WRITE)
        .union(WatchFlags::MOVED_FROM)
        .union(WatchFlags::MOVED_TO)
        .union(WatchFlags::CREATE)
        .union(WatchFlags::DELETE)
        .union(WatchFlags::DELETE_SELF)
        .union(WatchFlags::MOVE_SELF);

    struct WatchEntry {
        root_path: PathBuf,
        watched_directory: PathBuf,
        is_root_file: bool,
        is_recursive: bool,
    }

    /// Linux `inotify`-backed [`FilesystemWatcherBackend`].
    pub(super) struct LinuxInotifyWatcher {
        inotify_descriptor: Option<OwnedFd>,
        watches_by_descriptor: HashMap<i32, WatchEntry>,
        pending_moves_by_cookie: HashMap<u32, (PathBuf, Vec<String>)>,
    }

    impl LinuxInotifyWatcher {
        pub(super) fn new() -> io::Result<Self> {
            let inotify_descriptor = init(CreateFlags::NONBLOCK | CreateFlags::CLOEXEC)?;
            Ok(Self {
                inotify_descriptor: Some(inotify_descriptor),
                watches_by_descriptor: HashMap::new(),
                pending_moves_by_cookie: HashMap::new(),
            })
        }

        fn register_watch_tree(
            &mut self,
            root_path: &Path,
            directory_path: &Path,
            is_recursive: bool,
        ) -> io::Result<()> {
            self.add_single_watch(root_path, directory_path, false, is_recursive)?;
            if !is_recursive {
                return Ok(());
            }
            let Ok(directory_entries) = fs::read_dir(directory_path) else {
                return Ok(());
            };
            for entry_result in directory_entries.flatten() {
                let entry_path = entry_result.path();
                if entry_path.is_dir() {
                    let _ = self.register_watch_tree(root_path, &entry_path, true);
                }
            }
            Ok(())
        }

        fn flush_pending_moves(&mut self, records: &mut Vec<ObservedChangeRecord>) {
            let pending_moves: Vec<(PathBuf, Vec<String>)> = self
                .pending_moves_by_cookie
                .drain()
                .map(|(_, entry)| entry)
                .collect();
            for (root_path, moved_from_components) in pending_moves {
                records.push(ObservedChangeRecord {
                    change_type: "disappeared",
                    root_path: root_path.to_string_lossy().into_owned(),
                    relative_path_components: moved_from_components,
                    relative_path_moved_from: None,
                    changed_kind: None,
                    changed_name: None,
                    changed_path: None,
                });
            }
        }

        fn add_single_watch(
            &mut self,
            root_path: &Path,
            target_path: &Path,
            is_root_file: bool,
            is_recursive: bool,
        ) -> io::Result<()> {
            let Some(inotify_fd) = self.inotify_descriptor.as_ref() else {
                return Err(io::Error::new(
                    io::ErrorKind::BrokenPipe,
                    "inotify descriptor is closed",
                ));
            };
            let watch_descriptor = add_watch(inotify_fd, target_path, WATCH_MASK)?;
            let watched_directory = if is_root_file {
                target_path.parent().unwrap_or(target_path).to_path_buf()
            } else {
                target_path.to_path_buf()
            };
            self.watches_by_descriptor.insert(
                watch_descriptor,
                WatchEntry {
                    root_path: root_path.to_path_buf(),
                    watched_directory,
                    is_root_file,
                    is_recursive,
                },
            );
            Ok(())
        }
    }

    impl FilesystemWatcherBackend for LinuxInotifyWatcher {
        fn observe(&mut self, target_path: &Path, is_recursive: bool) -> io::Result<()> {
            if self.inotify_descriptor.is_none() {
                return Err(io::Error::new(
                    io::ErrorKind::BrokenPipe,
                    "inotify descriptor is closed",
                ));
            }
            if !target_path.exists() {
                return Err(io::Error::new(
                    io::ErrorKind::NotFound,
                    format!("Path not found: {}", target_path.display()),
                ));
            }
            if target_path.is_dir() {
                self.register_watch_tree(target_path, target_path, is_recursive)
            } else {
                self.add_single_watch(target_path, target_path, true, false)
            }
        }

        fn unobserve(&mut self, target_path: &Path) {
            let Some(inotify_fd) = self.inotify_descriptor.as_ref() else {
                return;
            };
            let descriptors_to_remove: Vec<i32> = self
                .watches_by_descriptor
                .iter()
                .filter(|(_, entry)| entry.root_path == target_path)
                .map(|(descriptor, _)| *descriptor)
                .collect();
            for watch_descriptor in descriptors_to_remove {
                let _ = remove_watch(inotify_fd, watch_descriptor);
                self.watches_by_descriptor.remove(&watch_descriptor);
            }
            self.pending_moves_by_cookie
                .retain(|_, (source_root, _)| source_root != target_path);
        }

        fn poll_records(&mut self) -> Vec<ObservedChangeRecord> {
            let Some(inotify_fd) = self.inotify_descriptor.as_ref() else {
                return Vec::new();
            };
            let mut records = Vec::new();
            let mut event_buffer = [MaybeUninit::<u8>::uninit(); EVENT_BUFFER_SIZE];
            let mut newly_created_directories: Vec<(PathBuf, PathBuf)> = Vec::new();
            let mut reader = Reader::new(inotify_fd, &mut event_buffer);

            while let Ok(event) = reader.next() {
                let Some(watch_entry) = self.watches_by_descriptor.get(&event.wd()) else {
                    continue;
                };
                let events = event.events();
                let cookie = event.cookie();
                let entry_name = event
                    .file_name()
                    .map_or_default(|name| name.to_string_lossy().into_owned());
                let is_directory = events.contains(ReadFlags::ISDIR);
                let changed_kind = Some(if is_directory { "directory" } else { "file" });

                let (full_changed_path, relative_path_components) = if watch_entry.is_root_file {
                    (watch_entry.root_path.clone(), Vec::new())
                } else if entry_name.is_empty() {
                    (watch_entry.watched_directory.clone(), Vec::new())
                } else {
                    let full_path = watch_entry.watched_directory.join(&entry_name);
                    let components = relative_components(&watch_entry.root_path, &full_path);
                    (full_path, components)
                };

                if watch_entry.is_recursive
                    && is_directory
                    && events.intersects(ReadFlags::CREATE | ReadFlags::MOVED_TO)
                    && !entry_name.is_empty()
                {
                    newly_created_directories
                        .push((watch_entry.root_path.clone(), full_changed_path.clone()));
                }

                let root_path_string = watch_entry.root_path.to_string_lossy().into_owned();
                let changed_path_string = full_changed_path.to_string_lossy().into_owned();
                let changed_name = (!entry_name.is_empty()).then_some(entry_name);

                if events.contains(ReadFlags::MOVED_FROM) && cookie != 0 {
                    self.pending_moves_by_cookie.insert(
                        cookie,
                        (watch_entry.root_path.clone(), relative_path_components),
                    );
                    continue;
                }

                if events.contains(ReadFlags::MOVED_TO) && cookie != 0 {
                    let matched_source = self
                        .pending_moves_by_cookie
                        .remove(&cookie)
                        .filter(|(source_root, _)| *source_root == watch_entry.root_path)
                        .map(|(_, components)| components);
                    let change_type = if matched_source.is_some() {
                        "moved"
                    } else {
                        "appeared"
                    };
                    records.push(ObservedChangeRecord {
                        change_type,
                        root_path: root_path_string,
                        relative_path_components,
                        relative_path_moved_from: matched_source,
                        changed_kind,
                        changed_name,
                        changed_path: Some(changed_path_string),
                    });
                    continue;
                }

                let change_type = if events.contains(ReadFlags::CREATE) {
                    "appeared"
                } else if events.intersects(ReadFlags::DELETE | ReadFlags::DELETE_SELF) {
                    "disappeared"
                } else if events.intersects(ReadFlags::MODIFY | ReadFlags::CLOSE_WRITE) {
                    "modified"
                } else if events.contains(ReadFlags::MOVE_SELF) {
                    "moved"
                } else {
                    "unknown"
                };

                records.push(ObservedChangeRecord {
                    change_type,
                    root_path: root_path_string,
                    relative_path_components,
                    relative_path_moved_from: None,
                    changed_kind: (change_type != "disappeared")
                        .then_some(changed_kind)
                        .flatten(),
                    changed_name,
                    changed_path: (change_type != "disappeared").then_some(changed_path_string),
                });
            }

            // Flush unmatched IN_MOVED_FROM cookies as disappeared events.
            self.flush_pending_moves(&mut records);

            for (root_path, directory_path) in newly_created_directories {
                let _ = self.register_watch_tree(&root_path, &directory_path, true);
            }

            records
        }

        fn disconnect(&mut self) {
            let Some(inotify_fd) = self.inotify_descriptor.take() else {
                return;
            };
            for watch_descriptor in self.watches_by_descriptor.keys() {
                let _ = remove_watch(&inotify_fd, *watch_descriptor);
            }
            self.watches_by_descriptor.clear();
            self.pending_moves_by_cookie.clear();
        }

        fn raw_descriptor(&self) -> Option<i32> {
            self.inotify_descriptor.as_ref().map(AsRawFd::as_raw_fd)
        }
    }

    impl Drop for LinuxInotifyWatcher {
        fn drop(&mut self) {
            self.disconnect();
        }
    }

    fn relative_components(root_path: &Path, full_path: &Path) -> Vec<String> {
        let Ok(stripped) = full_path.strip_prefix(root_path) else {
            return Vec::new();
        };
        stripped
            .components()
            .map(|component| component.as_os_str().to_string_lossy().into_owned())
            .collect()
    }
}

#[cfg(target_os = "linux")]
use linux_inotify::LinuxInotifyWatcher;
