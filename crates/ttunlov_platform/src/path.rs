//! Native standard directory path resolution RPCs for `ttunlov:platform/path`.
//!
//! Resolves platform path separators, application-scoped directories (`data`, `config`, `state`,
//! `cache`, `temporary`), and desktop user directories (`home`, `desktop`, `documents`,
//! `downloads`, `music`, `pictures`, `videos`) without creating directories on disk.

use std::env;
use std::path::{Path, PathBuf};

#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
use directories::UserDirs;
use serde::Serialize;
use serde_json::json;
use ttunlov_host_runtime::{effective_project_identifier, resolve_application_directory};
use ttunlov_interop::{InteropError, RpcRequest, RpcResult};

/// Resolved application-scoped directory paths.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct ApplicationDirectories {
    /// Persistent application data directory path.
    pub data: String,
    /// User-editable application configuration directory path.
    pub config: String,
    /// Application state directory path.
    pub state: String,
    /// Evictable application cache directory path.
    pub cache: String,
}

/// Resolved user-scoped directory paths (`None` when unavailable on the current platform).
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct UserDirectories {
    /// User home directory path.
    pub home: Option<String>,
    /// User desktop directory path.
    pub desktop: Option<String>,
    /// User documents directory path.
    pub documents: Option<String>,
    /// User downloads directory path.
    pub downloads: Option<String>,
    /// User music directory path.
    pub music: Option<String>,
    /// User pictures directory path.
    pub pictures: Option<String>,
    /// User videos directory path.
    pub videos: Option<String>,
}

/// Complete platform path snapshot transferred to `ttunlov:platform/path` at module load.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct PlatformPathSnapshot {
    /// Operating system temporary directory path.
    pub temporary: String,
    /// Application-scoped directory paths.
    pub application: ApplicationDirectories,
    /// User-scoped directory paths.
    pub user: UserDirectories,
}

fn path_to_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn resolve_application_directories(project_id: &str) -> ApplicationDirectories {
    let fallback_root = env::temp_dir().join(project_id);
    let resolve_or_fallback = |kind: &str| {
        resolve_application_directory(kind).unwrap_or_else(|_| fallback_root.join(kind))
    };
    ApplicationDirectories {
        data: path_to_string(&resolve_or_fallback("data")),
        config: path_to_string(&resolve_or_fallback("config")),
        state: path_to_string(&resolve_or_fallback("state")),
        cache: path_to_string(&resolve_or_fallback("cache")),
    }
}

fn resolve_user_directories() -> UserDirectories {
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        UserDirectories {
            home: None,
            desktop: None,
            documents: None,
            downloads: None,
            music: None,
            pictures: None,
            videos: None,
        }
    }

    #[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
    {
        let Some(user_directories) = UserDirs::new() else {
            return UserDirectories {
                home: None,
                desktop: None,
                documents: None,
                downloads: None,
                music: None,
                pictures: None,
                videos: None,
            };
        };

        let home_path = user_directories.home_dir();
        UserDirectories {
            home: Some(path_to_string(home_path)),
            desktop: user_directories
                .desktop_dir()
                .map(path_to_string)
                .or_else(|| Some(path_to_string(&home_path.join("Desktop")))),
            documents: user_directories
                .document_dir()
                .map(path_to_string)
                .or_else(|| Some(path_to_string(&home_path.join("Documents")))),
            downloads: user_directories
                .download_dir()
                .map(path_to_string)
                .or_else(|| Some(path_to_string(&home_path.join("Downloads")))),
            music: user_directories
                .audio_dir()
                .map(path_to_string)
                .or_else(|| Some(path_to_string(&home_path.join("Music")))),
            pictures: user_directories
                .picture_dir()
                .map(path_to_string)
                .or_else(|| Some(path_to_string(&home_path.join("Pictures")))),
            videos: user_directories
                .video_dir()
                .map(path_to_string)
                .or_else(|| Some(path_to_string(&home_path.join("Videos")))),
        }
    }
}

/// Resolves the platform path snapshot for the active project identifier.
#[must_use]
pub fn snapshot_platform_paths() -> PlatformPathSnapshot {
    let project_id = effective_project_identifier();
    PlatformPathSnapshot {
        temporary: path_to_string(&env::temp_dir()),
        application: resolve_application_directories(&project_id),
        user: resolve_user_directories(),
    }
}

/// Returns the current working directory path of the host process.
///
/// # Errors
///
/// Returns a `PathError` if the current working directory cannot be determined.
pub fn current_working_directory() -> Result<PathBuf, InteropError> {
    env::current_dir().map_err(|error| {
        InteropError::new(
            "PathError",
            format!("Failed to read current working directory: {error}"),
        )
    })
}

/// Dispatches a `ttunlov:platform/path` RPC request.
///
/// # Errors
///
/// Returns an [`InteropError`] if the operation is unknown or current working directory lookup
/// fails.
pub fn dispatch_platform_path_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "snapshot" => Ok(json!(snapshot_platform_paths())),
        "current_working_directory" => {
            let cwd = current_working_directory()?;
            Ok(json!({ "path": path_to_string(&cwd) }))
        }
        unknown => Err(InteropError::type_error(format!(
            "Unknown platform_path operation '{unknown}'"
        ))),
    }
}

ttunlov_interop::define_host_channel! {
    register_fn = ttunlov_register_platform_path,
    binding_name = c"platform_path_call",
    handler = dispatch_platform_path_rpc,
}
