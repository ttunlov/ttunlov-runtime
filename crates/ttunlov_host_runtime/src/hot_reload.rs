//! Dynamic `SHUnit` shared-library loading and dev IPC control loop for `ttunlov run --hot-reload`.

use std::fs;
use std::path::{Path, PathBuf};

use crate::abi::{AppConfig, ExportUnitFn};
#[cfg(feature = "event-loop")]
use std::io::{BufRead, BufReader};
#[cfg(feature = "event-loop")]
use std::sync::{Arc, Condvar, Mutex, Weak};
#[cfg(feature = "event-loop")]
use std::time::Duration;

#[cfg(feature = "event-loop")]
use crate::event_loop::HostRuntimeContext;
#[cfg(feature = "event-loop")]
use crate::{dispatch_css_hot_update, lock_unpoisoned, wake_ui_loop_hook};

/// Environment variable pointing to a dynamically compiled `app_unit_<gen>.so` shared library.
pub const HOT_UNIT_PATH_ENV: &str = "TTUNLOV_HOT_UNIT_PATH";

/// Environment variable pointing to the `bundle.js.map` matching [`HOT_UNIT_PATH_ENV`].
pub const HOT_SOURCEMAP_PATH_ENV: &str = "TTUNLOV_HOT_SOURCEMAP_PATH";

/// Environment variable pointing to the dev IPC Unix domain socket for in-process hot reloads.
pub const HOT_CONTROL_SOCKET_ENV: &str = "TTUNLOV_HOT_CONTROL_SOCKET_PATH";

/// Parsed command received from `ttunlov CLI` over the hot-reload control socket.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum HotControlCommand {
    /// Load and boot a freshly compiled `SHUnit` shared library.
    Reload {
        /// Path to the newly compiled `app_unit_<gen>.so` library.
        unit_path: PathBuf,
        /// Optional path to the updated `bundle.js.map` file.
        sourcemap_path: Option<PathBuf>,
    },
    /// Replace component CSS stylesheets in-place without restarting the JS runtime.
    CssUpdate {
        /// Complete list of active component CSS stylesheet texts.
        css_texts: Vec<String>,
    },
    /// Terminate the dev host process cleanly.
    Shutdown,
}

/// Parses a single line from the hot-reload control protocol.
///
/// Protocol lines are tab-separated:
/// - `RELOAD\t<unit_path>[\t<sourcemap_path>]`
/// - `CSS[\t<hex_utf8_css>...]`
/// - `SHUTDOWN`
#[must_use]
pub fn parse_control_line(line: &str) -> Option<HotControlCommand> {
    let trimmed = line.trim_end_matches(['\r', '\n']);
    if trimmed.is_empty() {
        return None;
    }
    if trimmed == "SHUTDOWN" {
        return Some(HotControlCommand::Shutdown);
    }
    let mut parts = trimmed.split('\t');
    let command = parts.next()?;
    match command {
        "RELOAD" => {
            let unit_path = parts.next().filter(|value| !value.is_empty())?;
            let sourcemap_path = parts
                .next()
                .filter(|value| !value.is_empty())
                .map(PathBuf::from);
            Some(HotControlCommand::Reload {
                unit_path: PathBuf::from(unit_path),
                sourcemap_path,
            })
        }
        "CSS" => {
            let mut css_texts = Vec::new();
            for encoded in parts {
                if encoded.is_empty() {
                    continue;
                }
                let decoded_bytes = crate::hex::decode_hexadecimal(encoded).ok()?;
                let css_text = String::from_utf8(decoded_bytes).ok()?;
                css_texts.push(css_text);
            }
            Some(HotControlCommand::CssUpdate { css_texts })
        }
        _ => None,
    }
}

/// Dynamically loaded Static Hermes `SHUnit` shared library and optional source map bytes.
pub struct LoadedHotUnit {
    #[cfg(unix)]
    library_handle: *mut std::ffi::c_void,
    export_unit_fn: ExportUnitFn,
    sourcemap_bytes: Option<Vec<u8>>,
}

#[cfg(unix)]
mod unix_dl {
    use std::ffi::{CStr, CString, c_char, c_int, c_void};
    use std::path::Path;

    use crate::abi::ExportUnitFn;

    const RTLD_NOW: c_int = 2;

    unsafe extern "C" {
        fn dlopen(filename: *const c_char, flags: c_int) -> *mut c_void;
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
        fn dlclose(handle: *mut c_void) -> c_int;
        fn dlerror() -> *const c_char;
    }

    pub(super) fn load_unit_symbol(path: &Path) -> Result<(*mut c_void, ExportUnitFn), String> {
        let path_cstring = CString::new(path.to_string_lossy().as_bytes())
            .map_err(|_| format!("Hot unit path contains interior NUL: {}", path.display()))?;
        // SAFETY: `path_cstring` is a valid NUL-terminated C string.
        let handle = unsafe { dlopen(path_cstring.as_ptr(), RTLD_NOW) };
        if handle.is_null() {
            return Err(format!(
                "dlopen({}) failed: {}",
                path.display(),
                last_dlerror()
            ));
        }

        // SAFETY: `handle` is a valid library handle returned by `dlopen`.
        let symbol = unsafe { dlsym(handle, c"sh_export_app_unit".as_ptr()) };
        if symbol.is_null() {
            let error = last_dlerror();
            // SAFETY: `handle` is valid and will not be used again.
            unsafe {
                let _ = dlclose(handle);
            }
            return Err(format!(
                "dlsym(sh_export_app_unit) in {} failed: {error}",
                path.display()
            ));
        }

        // SAFETY: `sh_export_app_unit` is emitted by `shermes -emit-c -exported-unit=app_unit`
        // with the exact `ExportUnitFn` C ABI signature.
        let export_fn: ExportUnitFn = unsafe { std::mem::transmute(symbol) };
        Ok((handle, export_fn))
    }

    pub(super) fn close_library(handle: *mut c_void) {
        if !handle.is_null() {
            // SAFETY: `handle` was returned by `dlopen` and is closed once on `Drop`.
            unsafe {
                let _ = dlclose(handle);
            }
        }
    }

    fn last_dlerror() -> String {
        // SAFETY: `dlerror` returns either null or a valid NUL-terminated C string.
        let pointer = unsafe { dlerror() };
        if pointer.is_null() {
            return "unknown dynamic loader error".to_owned();
        }
        // SAFETY: `pointer` is non-null and NUL-terminated.
        unsafe { CStr::from_ptr(pointer) }
            .to_string_lossy()
            .into_owned()
    }
}

impl LoadedHotUnit {
    /// Loads `sh_export_app_unit` from `unit_path` and optionally reads `sourcemap_path`.
    ///
    /// # Errors
    ///
    /// Returns a diagnostic message if loading the shared library or symbol fails.
    pub fn load(unit_path: &Path, sourcemap_path: Option<&Path>) -> Result<Self, String> {
        #[cfg(unix)]
        {
            let (library_handle, export_unit_fn) = unix_dl::load_unit_symbol(unit_path)?;
            let sourcemap_bytes = sourcemap_path.and_then(|path| fs::read(path).ok());
            Ok(Self {
                library_handle,
                export_unit_fn,
                sourcemap_bytes,
            })
        }
        #[cfg(not(unix))]
        {
            let _ = (unit_path, sourcemap_path);
            Err("dynamic hot-reload unit loading is only supported on Unix hosts".to_owned())
        }
    }

    /// Returns a copy of `base` with `export_unit_fn` and optional source map overridden by
    /// this loaded unit.
    ///
    /// The returned [`AppConfig`] borrows from `self` and must not outlive `self`.
    #[must_use]
    pub fn apply_to_config(&self, base: &AppConfig) -> AppConfig {
        let mut updated = *base;
        updated.export_unit_fn = Some(self.export_unit_fn);
        if let Some(bytes) = &self.sourcemap_bytes {
            updated.embedded_sourcemap_data = bytes.as_ptr();
            updated.embedded_sourcemap_len = bytes.len();
        }
        updated
    }
}

impl Drop for LoadedHotUnit {
    fn drop(&mut self) {
        #[cfg(unix)]
        unix_dl::close_library(self.library_handle);
    }
}

/// Pending action delivered by the background hot-reload IPC reader thread.
#[cfg(feature = "event-loop")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PendingHotAction {
    /// Tear down the current JS runtime and boot the replacement `SHUnit`.
    Reload {
        /// Path to the replacement `.so` unit.
        unit_path: PathBuf,
        /// Optional path to the replacement source map.
        sourcemap_path: Option<PathBuf>,
    },
    /// Shut down the host process cleanly.
    Shutdown,
}

#[cfg(feature = "event-loop")]
#[derive(Default)]
struct HotControlState {
    pending_action: Option<PendingHotAction>,
    active_runtime: Option<Weak<HostRuntimeContext>>,
}

/// Manages the dev IPC control connection between `ttunlov CLI` and a persistent GUI host.
#[cfg(feature = "event-loop")]
pub struct HotReloadController {
    state: Arc<(Mutex<HotControlState>, Condvar)>,
}

#[cfg(feature = "event-loop")]
impl HotReloadController {
    /// Connects to the Unix domain socket at `socket_path` and spawns a reader thread.
    ///
    /// # Errors
    ///
    /// Returns a diagnostic message if connecting to the control socket fails.
    #[cfg(unix)]
    pub fn connect(socket_path: &Path) -> Result<Self, String> {
        use std::os::unix::net::UnixStream;

        let stream = UnixStream::connect(socket_path).map_err(|error| {
            format!(
                "failed to connect to hot-reload control socket `{}`: {error}",
                socket_path.display()
            )
        })?;
        let state = Arc::new((Mutex::new(HotControlState::default()), Condvar::new()));
        let reader_state = Arc::clone(&state);

        std::thread::Builder::new()
            .name("ttunlov-hot-ipc".to_owned())
            .spawn(move || {
                let mut reader = BufReader::new(stream);
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => {
                            deliver_action(&reader_state, &PendingHotAction::Shutdown);
                            break;
                        }
                        Ok(_) => match parse_control_line(&line) {
                            Some(HotControlCommand::Reload {
                                unit_path,
                                sourcemap_path,
                            }) => {
                                deliver_action(
                                    &reader_state,
                                    &PendingHotAction::Reload {
                                        unit_path,
                                        sourcemap_path,
                                    },
                                );
                            }
                            Some(HotControlCommand::CssUpdate { css_texts }) => {
                                dispatch_css_hot_update(&css_texts);
                                wake_ui_loop_hook();
                            }
                            Some(HotControlCommand::Shutdown) => {
                                deliver_action(&reader_state, &PendingHotAction::Shutdown);
                                break;
                            }
                            None => {}
                        },
                    }
                }
            })
            .map_err(|error| format!("failed to spawn hot-reload IPC reader thread: {error}"))?;

        Ok(Self { state })
    }

    /// Connects to the control socket (unsupported on non-Unix hosts).
    ///
    /// # Errors
    ///
    /// Always returns an error on non-Unix hosts.
    #[cfg(not(unix))]
    pub fn connect(_socket_path: &Path) -> Result<Self, String> {
        Err("hot-reload control socket is only supported on Unix hosts".to_owned())
    }

    /// Registers the currently active [`HostRuntimeContext`] so incoming reload/shutdown
    /// commands can interrupt its event loop immediately.
    pub fn set_active_runtime(&self, runtime_context: Option<&Arc<HostRuntimeContext>>) {
        let mut guard = lock_unpoisoned(&self.state.0);
        guard.active_runtime = runtime_context.map(Arc::downgrade);
        if let Some(pending) = &guard.pending_action
            && let Some(active) = runtime_context
        {
            match pending {
                PendingHotAction::Reload { .. } => active.request_hot_reload(),
                PendingHotAction::Shutdown => active.request_exit(0),
            }
            wake_ui_loop_hook();
        }
    }

    /// Takes the next pending reload or shutdown action if one has already arrived.
    #[must_use]
    pub fn take_pending_action(&self) -> Option<PendingHotAction> {
        lock_unpoisoned(&self.state.0).pending_action.take()
    }

    /// Waits for the next reload or shutdown action, pumping the native UI event loop while
    /// waiting so OS windows remain responsive after a runtime error.
    #[must_use]
    pub fn wait_for_next_action(&self) -> PendingHotAction {
        loop {
            if let Some(action) = self.take_pending_action() {
                return action;
            }
            if let Some(pump_function) = crate::current_ui_loop_pump_fn() {
                if !pump_function(Some(Duration::from_millis(16))) {
                    return PendingHotAction::Shutdown;
                }
            } else {
                let guard = lock_unpoisoned(&self.state.0);
                if guard.pending_action.is_some() {
                    continue;
                }
                let _ = self
                    .state
                    .1
                    .wait_timeout(guard, Duration::from_millis(50))
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
            }
        }
    }
}

#[cfg(feature = "event-loop")]
fn deliver_action(state: &Arc<(Mutex<HotControlState>, Condvar)>, action: &PendingHotAction) {
    let active_runtime = {
        let mut guard = lock_unpoisoned(&state.0);
        guard.pending_action = Some(action.clone());
        guard.active_runtime.as_ref().and_then(Weak::upgrade)
    };
    state.1.notify_all();
    if let Some(runtime_context) = active_runtime {
        match action {
            PendingHotAction::Reload { .. } => runtime_context.request_hot_reload(),
            PendingHotAction::Shutdown => runtime_context.request_exit(0),
        }
    }
    wake_ui_loop_hook();
}

#[cfg(test)]
#[path = "hot_reload_tests.rs"]
mod tests;
