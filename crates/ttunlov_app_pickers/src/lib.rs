//! Native OS file and directory pickers for `ttunlov:app/dialogs` and the Web File System Access
//! API (`showOpenFilePicker`, `showSaveFilePicker`, `showDirectoryPicker`).
//!
//! Zero GTK / `GLib` / `rfd` linkage on Linux: uses pure-Rust `zbus` to speak
//! `org.freedesktop.portal.FileChooser` and converts returned `file://` URIs
//! with `url::Url::parse`. Selected paths are returned directly as absolute path strings.

use std::collections::BTreeMap;
use std::env;
use std::path::PathBuf;

use serde::Deserialize;
use serde_json::{Value, json};
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, define_host_channel};
use url::Url;

/// Environment variable providing deterministic picker paths (`:` or newline separated)
/// or `"CANCEL"` to simulate user cancellation in headless and CI tests.
pub const PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_TEST_PICKER_PATHS";

const ERROR_KIND_DIALOG: &str = "DialogError";
const MOCK_CANCEL_SENTINEL: &str = "CANCEL";
#[cfg(target_os = "linux")]
const PORTAL_DESTINATION: &str = "org.freedesktop.portal.Desktop";
#[cfg(target_os = "linux")]
const PORTAL_FILE_CHOOSER_INTERFACE: &str = "org.freedesktop.portal.FileChooser";
#[cfg(target_os = "linux")]
const PORTAL_REQUEST_INTERFACE: &str = "org.freedesktop.portal.Request";
const PORTAL_FILTER_TYPE_GLOB: u32 = 0;
const PORTAL_FILTER_TYPE_MIME: u32 = 1;
#[cfg(target_os = "linux")]
const PORTAL_RESPONSE_SUCCESS: u32 = 0;

/// File type filter entry matching the Web File System Access `FilePickerAcceptType` dictionary.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePickerAcceptType {
    /// Optional human-readable filter label (for example, `"Markdown files"`).
    #[serde(default)]
    pub description: Option<String>,
    /// Map of MIME types to one or more file extension strings (for example, `".md"`).
    #[serde(default)]
    pub accept: BTreeMap<String, AcceptExtensions>,
}

/// Single extension string or list of extension strings inside [`FilePickerAcceptType::accept`].
#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum AcceptExtensions {
    /// Single extension string such as `".txt"`.
    Single(String),
    /// Multiple extension strings such as `[".jpg", ".jpeg"]`.
    Multiple(Vec<String>),
}

impl AcceptExtensions {
    fn as_slice(&self) -> Vec<&str> {
        match self {
            Self::Single(extension) => vec![extension.as_str()],
            Self::Multiple(extensions) => extensions.iter().map(String::as_str).collect(),
        }
    }
}

/// Starting directory hint (`WellKnownDirectory` string or serialized handle descriptor).
#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum StartInLocation {
    /// Well-known directory name (`"desktop"`, `"documents"`, `"downloads"`, etc.) or absolute path.
    WellKnown(String),
    /// Existing filesystem handle descriptor passed from JavaScript.
    Handle {
        /// OS filesystem path associated with the handle.
        #[serde(default)]
        path: String,
    },
}

/// Options dictionary for `show_open_file_picker`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFilePickerOptions {
    /// Allow selecting multiple files when `true`.
    #[serde(default)]
    pub multiple: bool,
    /// Hide the catch-all `*` filter when `true`.
    #[serde(default)]
    pub exclude_accept_all_option: bool,
    /// Optional picker filter definitions.
    #[serde(default)]
    pub types: Vec<FilePickerAcceptType>,
    /// Optional starting directory hint.
    #[serde(default)]
    pub start_in: Option<StartInLocation>,
    /// Optional logical picker identifier used by the host OS.
    #[serde(default)]
    pub id: Option<String>,
}

/// Options dictionary for `show_save_file_picker`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFilePickerOptions {
    /// Suggested filename pre-filled in the save dialog.
    #[serde(default)]
    pub suggested_name: Option<String>,
    /// Hide the catch-all `*` filter when `true`.
    #[serde(default)]
    pub exclude_accept_all_option: bool,
    /// Optional picker filter definitions.
    #[serde(default)]
    pub types: Vec<FilePickerAcceptType>,
    /// Optional starting directory hint.
    #[serde(default)]
    pub start_in: Option<StartInLocation>,
    /// Optional logical picker identifier used by the host OS.
    #[serde(default)]
    pub id: Option<String>,
}

/// Options dictionary for `show_directory_picker`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryPickerOptions {
    /// Requested permission mode (`"read"` or `"readwrite"`).
    #[serde(default)]
    pub mode: Option<String>,
    /// Optional starting directory hint.
    #[serde(default)]
    pub start_in: Option<StartInLocation>,
    /// Optional logical picker identifier used by the host OS.
    #[serde(default)]
    pub id: Option<String>,
}

/// XDG portal filter tuple `(label, [(filter_type, pattern), ...])`.
pub type PortalFilterEntry = (String, Vec<(u32, String)>);

/// Converts a `file://` URI returned by an OS picker portal into a local [`PathBuf`].
///
/// # Errors
///
/// Returns [`InteropError`] if `raw_uri` is malformed or does not use the `file` scheme.
pub fn file_uri_to_path(raw_uri: &str) -> Result<PathBuf, InteropError> {
    let parsed_url = Url::parse(raw_uri).map_err(|error| {
        InteropError::type_error(format!("Invalid picker URI '{raw_uri}': {error}"))
    })?;
    if parsed_url.scheme() != "file" {
        return Err(InteropError::type_error(format!(
            "Expected file:// URI from picker portal, received scheme '{}'",
            parsed_url.scheme()
        )));
    }
    parsed_url.to_file_path().map_err(|()| {
        InteropError::type_error(format!("Could not convert URI '{raw_uri}' to path"))
    })
}

/// Parses `TTUNLOV_TEST_PICKER_PATHS` into a non-empty list of paths, or returns `AbortError`
/// when set to `"CANCEL"` or empty.
///
/// Paths may be separated by newlines (`\n`) or colons (`:`).
///
/// # Errors
///
/// Returns `AbortError` on cancellation or when no non-empty path entries are present.
pub fn parse_mock_paths(raw_override: &str) -> Result<Vec<PathBuf>, InteropError> {
    let trimmed = raw_override.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case(MOCK_CANCEL_SENTINEL) {
        return Err(InteropError::abort("User cancelled file picker"));
    }

    let separator = if trimmed.contains('\n') { '\n' } else { ':' };
    let paths: Vec<PathBuf> = trimmed
        .split(separator)
        .map(str::trim)
        .filter(|segment| !segment.is_empty())
        .map(PathBuf::from)
        .collect();

    if paths.is_empty() {
        return Err(InteropError::abort("User cancelled file picker"));
    }
    Ok(paths)
}

/// Converts Web [`FilePickerAcceptType`] definitions into XDG `FileChooser` portal filter tuples.
#[must_use]
pub fn build_portal_filters(types: &[FilePickerAcceptType]) -> Vec<PortalFilterEntry> {
    let mut filters = Vec::new();
    for entry in types {
        let mut patterns = Vec::new();
        for (mime_type, extensions) in &entry.accept {
            let trimmed_mime = mime_type.trim();
            if !trimmed_mime.is_empty() {
                patterns.push((PORTAL_FILTER_TYPE_MIME, trimmed_mime.to_owned()));
            }
            for raw_extension in extensions.as_slice() {
                let normalized_extension = raw_extension.trim().trim_start_matches('.');
                if !normalized_extension.is_empty() {
                    patterns.push((PORTAL_FILTER_TYPE_GLOB, format!("*.{normalized_extension}")));
                }
            }
        }
        if !patterns.is_empty() {
            let label = entry
                .description
                .as_deref()
                .map(str::trim)
                .filter(|description| !description.is_empty())
                .unwrap_or("Supported files")
                .to_owned();
            filters.push((label, patterns));
        }
    }
    filters
}

/// Resolves an optional `startIn` hint into a concrete local directory path when available.
#[must_use]
pub fn resolve_start_in_directory(start_in: Option<&StartInLocation>) -> Option<PathBuf> {
    let location = start_in?;
    match location {
        StartInLocation::Handle { path } => resolve_directory_path(path),
        StartInLocation::WellKnown(name) => {
            resolve_well_known_directory(name).or_else(|| resolve_directory_path(name))
        }
    }
}

fn resolve_directory_path(raw_path: &str) -> Option<PathBuf> {
    let candidate = PathBuf::from(raw_path);
    if !candidate.is_absolute() {
        return None;
    }
    if candidate.is_dir() {
        Some(candidate)
    } else {
        candidate.parent().map(PathBuf::from)
    }
}

fn resolve_well_known_directory(name: &str) -> Option<PathBuf> {
    let home_directory = env::var_os("HOME").map(PathBuf::from)?;
    let (xdg_variable, fallback_segment) = match name.to_ascii_lowercase().as_str() {
        "desktop" => ("XDG_DESKTOP_DIR", "Desktop"),
        "documents" => ("XDG_DOCUMENTS_DIR", "Documents"),
        "downloads" => ("XDG_DOWNLOAD_DIR", "Downloads"),
        "music" => ("XDG_MUSIC_DIR", "Music"),
        "pictures" => ("XDG_PICTURES_DIR", "Pictures"),
        "videos" => ("XDG_VIDEOS_DIR", "Videos"),
        _ => return None,
    };

    if let Some(configured) = env::var_os(xdg_variable) {
        let candidate = PathBuf::from(configured);
        if candidate.is_absolute() {
            return Some(candidate);
        }
    }
    Some(home_directory.join(fallback_segment))
}

fn read_mock_paths_override() -> Option<Result<Vec<PathBuf>, InteropError>> {
    if !(cfg!(test) || ttunlov_host_runtime::are_dev_features_enabled()) {
        return None;
    }
    let raw_value = env::var(PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE).ok()?;
    Some(parse_mock_paths(&raw_value))
}

fn pick_single_mock_path(
    mock_result: Result<Vec<PathBuf>, InteropError>,
    cancel_message: &'static str,
) -> Result<PathBuf, InteropError> {
    mock_result?
        .into_iter()
        .next()
        .ok_or_else(|| InteropError::abort(cancel_message))
}

#[cfg(not(target_os = "linux"))]
fn open_files_native(_options: &OpenFilePickerOptions) -> Result<Vec<PathBuf>, InteropError> {
    Err(InteropError::not_supported(
        "Native file picker backend is not implemented on this platform",
    ))
}

#[cfg(not(target_os = "linux"))]
fn save_file_native(_options: &SaveFilePickerOptions) -> Result<PathBuf, InteropError> {
    Err(InteropError::not_supported(
        "Native save picker backend is not implemented on this platform",
    ))
}

#[cfg(not(target_os = "linux"))]
fn pick_directory_native(_options: &DirectoryPickerOptions) -> Result<PathBuf, InteropError> {
    Err(InteropError::not_supported(
        "Native directory picker backend is not implemented on this platform",
    ))
}

#[cfg(target_os = "linux")]
fn open_files_native(options: &OpenFilePickerOptions) -> Result<Vec<PathBuf>, InteropError> {
    let portal_filters = build_portal_filters(&options.types);
    let start_directory = resolve_start_in_directory(options.start_in.as_ref());
    let multiple = options.multiple;
    run_portal_request(move || async move {
        invoke_portal_file_chooser(PortalRequestKind::OpenFile {
            multiple,
            directory: false,
            filters: portal_filters,
            current_folder: start_directory,
        })
        .await
    })
}

#[cfg(target_os = "linux")]
fn save_file_native(options: &SaveFilePickerOptions) -> Result<PathBuf, InteropError> {
    let portal_filters = build_portal_filters(&options.types);
    let start_directory = resolve_start_in_directory(options.start_in.as_ref());
    let suggested_name = options.suggested_name.clone();
    let selected = run_portal_request(move || async move {
        invoke_portal_file_chooser(PortalRequestKind::SaveFile {
            suggested_name,
            filters: portal_filters,
            current_folder: start_directory,
        })
        .await
    })?;
    selected
        .into_iter()
        .next()
        .ok_or_else(|| InteropError::abort("User cancelled save file picker"))
}

#[cfg(target_os = "linux")]
fn pick_directory_native(options: &DirectoryPickerOptions) -> Result<PathBuf, InteropError> {
    let start_directory = resolve_start_in_directory(options.start_in.as_ref());
    let selected = run_portal_request(move || async move {
        invoke_portal_file_chooser(PortalRequestKind::OpenFile {
            multiple: false,
            directory: true,
            filters: Vec::new(),
            current_folder: start_directory,
        })
        .await
    })?;
    selected
        .into_iter()
        .next()
        .ok_or_else(|| InteropError::abort("User cancelled directory picker"))
}

#[cfg(target_os = "linux")]
enum PortalRequestKind {
    OpenFile {
        multiple: bool,
        directory: bool,
        filters: Vec<PortalFilterEntry>,
        current_folder: Option<PathBuf>,
    },
    SaveFile {
        suggested_name: Option<String>,
        filters: Vec<PortalFilterEntry>,
        current_folder: Option<PathBuf>,
    },
}

#[cfg(target_os = "linux")]
fn run_portal_request<F, Fut>(operation: F) -> Result<Vec<PathBuf>, InteropError>
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<Vec<PathBuf>, InteropError>>,
{
    ttunlov_host_runtime::linux_dbus::block_on_dbus(operation())
        .map_err(InteropError::not_supported)?
}

#[cfg(target_os = "linux")]
fn insert_common_portal_options(
    portal_options: &mut std::collections::HashMap<&'static str, zbus::zvariant::Value<'_>>,
    filters: Vec<PortalFilterEntry>,
    current_folder: Option<PathBuf>,
) {
    use std::os::unix::ffi::OsStrExt;
    use zbus::zvariant::Value as VariantValue;

    if !filters.is_empty() {
        portal_options.insert("filters", VariantValue::from(filters));
    }
    if let Some(folder) = current_folder {
        let mut folder_bytes = folder.as_os_str().as_bytes().to_vec();
        folder_bytes.push(0);
        portal_options.insert("current_folder", VariantValue::from(folder_bytes));
    }
}

#[cfg(target_os = "linux")]
fn build_portal_request_options<'a>(
    kind: PortalRequestKind,
) -> (
    &'static str,
    &'static str,
    std::collections::HashMap<&'static str, zbus::zvariant::Value<'a>>,
) {
    use std::collections::HashMap;
    use zbus::zvariant::Value as VariantValue;

    let mut portal_options: HashMap<&'static str, VariantValue<'a>> = HashMap::new();
    match kind {
        PortalRequestKind::OpenFile {
            multiple,
            directory,
            filters,
            current_folder,
        } => {
            if multiple {
                portal_options.insert("multiple", VariantValue::Bool(true));
            }
            if directory {
                portal_options.insert("directory", VariantValue::Bool(true));
            }
            insert_common_portal_options(&mut portal_options, filters, current_folder);
            let title = if directory {
                "Select Directory"
            } else if multiple {
                "Open Files"
            } else {
                "Open File"
            };
            ("OpenFile", title, portal_options)
        }
        PortalRequestKind::SaveFile {
            suggested_name,
            filters,
            current_folder,
        } => {
            if let Some(name) = suggested_name
                && !name.is_empty()
            {
                portal_options.insert("current_name", VariantValue::from(name));
            }
            insert_common_portal_options(&mut portal_options, filters, current_folder);
            ("SaveFile", "Save File", portal_options)
        }
    }
}

#[cfg(target_os = "linux")]
async fn invoke_portal_file_chooser(kind: PortalRequestKind) -> Result<Vec<PathBuf>, InteropError> {
    use std::collections::HashMap;
    use zbus::export::ordered_stream::OrderedStreamExt;
    use zbus::zvariant::{OwnedObjectPath, OwnedValue};

    let chooser_proxy =
        ttunlov_host_runtime::linux_dbus::portal_proxy(PORTAL_FILE_CHOOSER_INTERFACE)
            .await
            .map_err(InteropError::not_supported)?;

    let (method_name, dialog_title, portal_options) = build_portal_request_options(kind);

    let request_path: OwnedObjectPath = chooser_proxy
        .call(method_name, &("", dialog_title, portal_options))
        .await
        .map_err(|error| {
            InteropError::not_supported(format!("FileChooser.{method_name} failed: {error}"))
        })?;

    let request_proxy = zbus::Proxy::new(
        chooser_proxy.connection(),
        PORTAL_DESTINATION,
        request_path,
        PORTAL_REQUEST_INTERFACE,
    )
    .await
    .map_err(|error| {
        InteropError::not_supported(format!("Portal Request proxy creation failed: {error}"))
    })?;

    let mut response_stream = request_proxy
        .receive_signal("Response")
        .await
        .map_err(|error| {
            InteropError::not_supported(format!("Portal Response subscription failed: {error}"))
        })?;

    let Some(message) = response_stream.next().await else {
        return Err(InteropError::abort(
            "File picker portal closed without response",
        ));
    };

    let (response_code, results): (u32, HashMap<String, OwnedValue>) =
        message.body().deserialize().map_err(|error| {
            InteropError::type_error(format!("Invalid portal response body: {error}"))
        })?;

    if response_code != PORTAL_RESPONSE_SUCCESS {
        return Err(InteropError::abort("User cancelled file picker"));
    }

    let Some(uris_value) = results.get("uris") else {
        return Err(InteropError::abort("No paths selected in file picker"));
    };
    let uri_strings: Vec<String> = uris_value
        .clone()
        .try_into()
        .map_err(|error| InteropError::type_error(format!("Invalid portal URI list: {error}")))?;

    let mut resolved_paths = Vec::with_capacity(uri_strings.len());
    for raw_uri in uri_strings {
        resolved_paths.push(file_uri_to_path(&raw_uri)?);
    }
    if resolved_paths.is_empty() {
        return Err(InteropError::abort("No paths selected in file picker"));
    }
    Ok(resolved_paths)
}

fn handle_show_open_file_picker(options: &OpenFilePickerOptions) -> Result<Value, InteropError> {
    let selected_paths = match read_mock_paths_override() {
        Some(mock_result) => mock_result?,
        None => open_files_native(options)?,
    };
    let limited_paths: Vec<String> = if options.multiple {
        selected_paths
            .into_iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect()
    } else {
        selected_paths
            .into_iter()
            .take(1)
            .map(|path| path.to_string_lossy().into_owned())
            .collect()
    };
    Ok(json!({ "paths": limited_paths }))
}

fn handle_show_save_file_picker(options: &SaveFilePickerOptions) -> Result<Value, InteropError> {
    let selected_path = match read_mock_paths_override() {
        Some(mock_result) => pick_single_mock_path(mock_result, "User cancelled save file picker")?,
        None => save_file_native(options)?,
    };
    Ok(json!({ "path": selected_path.to_string_lossy() }))
}

fn handle_show_directory_picker(options: &DirectoryPickerOptions) -> Result<Value, InteropError> {
    let selected_path = match read_mock_paths_override() {
        Some(mock_result) => pick_single_mock_path(mock_result, "User cancelled directory picker")?,
        None => pick_directory_native(options)?,
    };
    Ok(json!({ "path": selected_path.to_string_lossy() }))
}

fn handle_app_pickers_request(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "show_open_file_picker" => {
            let options: OpenFilePickerOptions = request.deserialize_as("TypeError")?;
            handle_show_open_file_picker(&options)
        }
        "show_save_file_picker" => {
            let options: SaveFilePickerOptions = request.deserialize_as("TypeError")?;
            handle_show_save_file_picker(&options)
        }
        "show_directory_picker" => {
            let options: DirectoryPickerOptions = request.deserialize_as("TypeError")?;
            handle_show_directory_picker(&options)
        }
        unknown => Err(InteropError::new(
            ERROR_KIND_DIALOG,
            format!("Unknown app_pickers_call operation '{unknown}'"),
        )),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_app_pickers,
    binding_name = c"app_pickers_call",
    handler = handle_app_pickers_request,
    main_thread_only = (ERROR_KIND_DIALOG, "ttunlov:app/dialogs"),
);

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
