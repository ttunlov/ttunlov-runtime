//! Native process identity, startup arguments, working directory, scheduling priority, and POSIX
//! file mode creation mask RPCs for `ttunlov:runtime/process`.

use std::env;
#[cfg(unix)]
use std::sync::Mutex;

use serde_json::json;
use ttunlov_host_runtime::startup_arguments;
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, lock_unpoisoned};

#[cfg(unix)]
static UMASK_LOCK: Mutex<()> = Mutex::new(());

/// Returns the current operating system process identifier (`PID`).
#[must_use]
pub fn process_id() -> u32 {
    std::process::id()
}

/// Returns the parent process identifier (`PPID`), or `0` if unavailable.
#[must_use]
pub fn parent_process_id() -> u32 {
    #[cfg(unix)]
    {
        // SAFETY: `getppid` has no preconditions and always succeeds on POSIX platforms.
        let raw_ppid = unsafe { libc::getppid() };
        u32::try_from(raw_ppid).unwrap_or(0)
    }
    #[cfg(not(unix))]
    {
        0
    }
}

/// Returns the startup arguments for the current process or worker (excluding `argv[0]`).
#[must_use]
pub fn process_arguments() -> Vec<String> {
    startup_arguments()
}

/// Returns the resolved filesystem path of the currently running executable.
///
/// # Errors
///
/// Returns a `ProcessError` if the executable path cannot be determined.
pub fn executable_path() -> Result<String, InteropError> {
    env::current_exe()
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|error| {
            InteropError::new(
                "ProcessError",
                format!("Failed to determine executable path: {error}"),
            )
        })
}

/// Returns the current working directory of the host process.
///
/// # Errors
///
/// Returns a `ProcessError` if the current working directory cannot be read.
pub fn working_directory() -> Result<String, InteropError> {
    env::current_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|error| {
            InteropError::new(
                "ProcessError",
                format!("Failed to read working directory: {error}"),
            )
        })
}

/// Changes the current working directory of the host process.
///
/// # Errors
///
/// Returns a `ProcessError` if changing the working directory fails.
pub fn set_working_directory(path: &str) -> Result<(), InteropError> {
    if path.is_empty() {
        return Err(InteropError::new(
            "ProcessError",
            "Working directory path must not be empty",
        ));
    }
    env::set_current_dir(path).map_err(|error| {
        InteropError::new(
            "ProcessError",
            format!("Failed to set working directory to '{path}': {error}"),
        )
    })
}

/// Returns the scheduling priority (`nice` value) for `target_pid` (or the current process when
/// `None` or `Some(0)`).
///
/// # Errors
///
/// Returns `UnsupportedPlatformError` on mobile platforms, or `ProcessError` if the OS call fails.
pub fn process_priority(target_pid: Option<u32>) -> Result<i32, InteropError> {
    #[cfg(target_os = "linux")]
    {
        let pid = match target_pid {
            None | Some(0) => None,
            Some(raw_pid) => {
                let signed = i32::try_from(raw_pid)
                    .map_err(|_| InteropError::new("ProcessError", "Invalid process ID"))?;
                rustix::process::Pid::from_raw(signed)
            }
        };
        rustix::process::getpriority_process(pid).map_err(|error| {
            InteropError::new(
                "ProcessError",
                format!("Failed to read process priority: {error}"),
            )
        })
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = target_pid;
        Err(InteropError::new(
            "UnsupportedPlatformError",
            "getPriority() is not supported on this platform",
        ))
    }
}

/// Sets the scheduling priority (`nice` value) for `target_pid` (or the current process when
/// `None` or `Some(0)`).
///
/// # Errors
///
/// Returns `UnsupportedPlatformError` on mobile platforms, or `ProcessError` if priority is out
/// of range (`-20..=19`) or the OS call fails.
pub fn set_process_priority(priority: i32, target_pid: Option<u32>) -> Result<(), InteropError> {
    if !(-20..=19).contains(&priority) {
        return Err(InteropError::new(
            "ProcessError",
            format!("Process priority {priority} must be between -20 and 19"),
        ));
    }
    #[cfg(target_os = "linux")]
    {
        let pid = match target_pid {
            None | Some(0) => None,
            Some(raw_pid) => {
                let signed = i32::try_from(raw_pid)
                    .map_err(|_| InteropError::new("ProcessError", "Invalid process ID"))?;
                rustix::process::Pid::from_raw(signed)
            }
        };
        rustix::process::setpriority_process(pid, priority).map_err(|error| {
            InteropError::new(
                "ProcessError",
                format!("Failed to set process priority to {priority}: {error}"),
            )
        })
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = target_pid;
        Err(InteropError::new(
            "UnsupportedPlatformError",
            "setPriority() is not supported on this platform",
        ))
    }
}

#[cfg(all(unix, any(target_os = "macos", target_os = "ios")))]
fn mode_to_u32(mode: libc::mode_t) -> u32 {
    u32::from(mode)
}

#[cfg(all(unix, not(any(target_os = "macos", target_os = "ios"))))]
fn mode_to_u32(mode: libc::mode_t) -> u32 {
    mode
}

/// Returns the current POSIX file mode creation mask (`umask`) without modifying it.
///
/// # Errors
///
/// Returns `UnsupportedPlatformError` on non-POSIX platforms.
pub fn get_umask() -> Result<u32, InteropError> {
    #[cfg(unix)]
    {
        let _guard = lock_unpoisoned(&UMASK_LOCK);
        // SAFETY: `umask` is safe to call under `UMASK_LOCK` to read and immediately restore.
        let current = unsafe {
            let previous = libc::umask(0);
            libc::umask(previous);
            previous
        };
        Ok(mode_to_u32(current))
    }
    #[cfg(not(unix))]
    {
        Err(InteropError::new(
            "UnsupportedPlatformError",
            "getUmask() is only supported on Linux and macOS",
        ))
    }
}

/// Sets the POSIX file mode creation mask (`umask`) and returns the previous mask.
///
/// # Errors
///
/// Returns `UnsupportedPlatformError` on non-POSIX platforms, or `ProcessError` if `mask` exceeds
/// `0o777`.
pub fn set_umask(mask: u32) -> Result<u32, InteropError> {
    if mask > 0o777 {
        return Err(InteropError::new(
            "ProcessError",
            format!("Invalid umask 0o{mask:o}: must be between 0o000 and 0o777"),
        ));
    }
    #[cfg(unix)]
    {
        let _guard = lock_unpoisoned(&UMASK_LOCK);
        let mode = libc::mode_t::try_from(mask)
            .map_err(|_| InteropError::new("ProcessError", "Invalid umask mode"))?;
        // SAFETY: `umask` is synchronized by `UMASK_LOCK` and `mode` is validated `<= 0o777`.
        let previous = unsafe { libc::umask(mode) };
        Ok(mode_to_u32(previous))
    }
    #[cfg(not(unix))]
    {
        Err(InteropError::new(
            "UnsupportedPlatformError",
            "setUmask() is only supported on Linux and macOS",
        ))
    }
}

/// Dispatches a `ttunlov:runtime/process` RPC request.
///
/// # Errors
///
/// Returns an [`InteropError`] if the operation is unknown, arguments are invalid, or the OS call
/// fails.
pub fn dispatch_runtime_process_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "get_pid" => Ok(json!({ "pid": process_id() })),
        "get_ppid" => Ok(json!({ "ppid": parent_process_id() })),
        "get_arguments" => Ok(json!({ "arguments": process_arguments() })),
        "get_executable_path" => Ok(json!({ "path": executable_path()? })),
        "get_working_directory" => Ok(json!({ "path": working_directory()? })),
        "set_working_directory" => {
            let path = request.str("path")?;
            set_working_directory(path)?;
            Ok(json!({}))
        }
        "get_priority" => {
            let pid = request.optional_u32("pid")?;
            Ok(json!({ "priority": process_priority(pid)? }))
        }
        "set_priority" => {
            let priority = request.i32("priority")?;
            let pid = request.optional_u32("pid")?;
            set_process_priority(priority, pid)?;
            Ok(json!({}))
        }
        "get_umask" => Ok(json!({ "mask": get_umask()? })),
        "set_umask" => {
            let mask = request.u32("mask")?;
            Ok(json!({ "previous": set_umask(mask)? }))
        }
        unknown => Err(InteropError::type_error(format!(
            "Unknown runtime_process operation '{unknown}'"
        ))),
    }
}

ttunlov_interop::define_host_channel! {
    register_fn = ttunlov_register_runtime_process,
    binding_name = c"runtime_process_call",
    handler = dispatch_runtime_process_rpc,
}

#[cfg(test)]
mod tests;
