//! Cross-platform native modal message dialogs, inputs, color pickers, and file/directory pickers
//! for `ttunlov:app/dialogs` (and the Web File System Access picker shims).
//!
//! Message, text input, and color dialogs are backed by `rustydialogs` (zero GTK / `GLib` linkage
//! on Linux via `kdialog`/`zenity`, Win32 on Windows, `AppleScript` on macOS): checks parent
//! window liveness against `ttunlov_ui_window`, honors `TTUNLOV_DIALOG_MOCK_RESULT` for
//! deterministic headless testing, and rejects with `DialogError` when no display server is
//! available. File and directory pickers live in [`pickers`] and return raw absolute OS paths.

pub mod pickers;

use std::env;

use rustydialogs::{
    ColorPicker, ColorValue, MessageBox, MessageButtons, MessageIcon, MessageResult, TextInput,
    TextInputMode,
};
use serde::Deserialize;
use serde_json::json;
pub use ttunlov_host_runtime::has_display_server;
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, define_host_channel};
use ttunlov_ui_window::global_window_manager;

pub use pickers::{
    AcceptExtensions, DirectoryPickerOptions, FilePickerAcceptType, OpenFilePickerOptions,
    PICKER_MOCK_PATHS_ENVIRONMENT_VARIABLE, PortalFilterEntry, SaveFilePickerOptions,
    StartInLocation, build_portal_filters, file_uri_to_path, parse_mock_paths,
    resolve_start_in_directory,
};

/// Environment variable providing deterministic dialog results for headless and CI tests.
///
/// Supported values: `"ok"`, `"cancel"`, `"yes"`, `"no"`, `"escape"`, `"close"`,
/// or `"blitz-fallback:<result>"`.
pub const DIALOG_MOCK_RESULT_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_DIALOG_MOCK_RESULT";

/// Environment variable forcing headless UI mode (disables native display probing).
pub const HEADLESS_UI_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_HEADLESS_UI";

const BLITZ_FALLBACK_MOCK_PREFIX: &str = "blitz-fallback:";
const ERROR_KIND_DIALOG: &str = "DialogError";

fn dialog_error(message: impl Into<String>) -> InteropError {
    InteropError::new(ERROR_KIND_DIALOG, message)
}

/// Button layout preset matching `MESSAGE_DIALOG_BUTTONS` in `ttunlov:app/dialogs`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MessageDialogButtons {
    /// Single OK button.
    #[default]
    Ok,
    /// OK and Cancel buttons.
    OkCancel,
    /// Yes and No buttons.
    YesNo,
    /// Yes, No, and Cancel buttons.
    YesNoCancel,
}

/// Visual severity icon level matching `MESSAGE_DIALOG_LEVEL` in `ttunlov:app/dialogs`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MessageDialogLevel {
    /// Informational message.
    #[default]
    Info,
    /// Warning message.
    Warning,
    /// Error message.
    Error,
}

/// Dialog button result matching `MESSAGE_DIALOG_RESULT` in `ttunlov:app/dialogs`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MessageDialogResult {
    /// User accepted with OK.
    Ok,
    /// User cancelled or dismissed the dialog.
    Cancel,
    /// User accepted with Yes.
    Yes,
    /// User declined with No.
    No,
}

impl MessageDialogResult {
    /// Returns the string label matching `ttunlov:app/dialogs`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Cancel => "cancel",
            Self::Yes => "yes",
            Self::No => "no",
        }
    }

    /// Parses a result token (`"ok"`, `"cancel"`, `"yes"`, `"no"`, case-insensitive).
    #[must_use]
    pub fn from_label(label: &str) -> Option<Self> {
        if label.eq_ignore_ascii_case("ok") {
            Some(Self::Ok)
        } else if label.eq_ignore_ascii_case("cancel") {
            Some(Self::Cancel)
        } else if label.eq_ignore_ascii_case("yes") {
            Some(Self::Yes)
        } else if label.eq_ignore_ascii_case("no") {
            Some(Self::No)
        } else {
            None
        }
    }
}

/// Normalizes Escape key or window-close dismissal for a given [`MessageDialogButtons`] preset.
#[must_use]
pub const fn normalize_dismissal(buttons: MessageDialogButtons) -> MessageDialogResult {
    match buttons {
        MessageDialogButtons::Ok => MessageDialogResult::Ok,
        MessageDialogButtons::OkCancel | MessageDialogButtons::YesNoCancel => {
            MessageDialogResult::Cancel
        }
        MessageDialogButtons::YesNo => MessageDialogResult::No,
    }
}

/// Request payload for `show_message_dialog`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageDialogRequest {
    /// Dialog title text.
    pub title: String,
    /// Primary message body text.
    pub message: String,
    /// Optional secondary detail text.
    #[serde(default)]
    pub detail: Option<String>,
    /// Visual severity level.
    #[serde(default)]
    pub level: MessageDialogLevel,
    /// Button layout preset.
    #[serde(default)]
    pub buttons: MessageDialogButtons,
    /// Optional parent `Window` identifier to attach the modal dialog to.
    #[serde(default)]
    pub parent_window_id: Option<String>,
}

/// Text input mode matching `ttunlov:app/dialogs`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DialogTextInputMode {
    /// Single-line text entry.
    #[default]
    SingleLine,
    /// Multi-line text entry.
    MultiLine,
    /// Masked password entry.
    Password,
}

/// Request payload for `show_text_input`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextInputRequest {
    /// Dialog title text.
    pub title: String,
    /// Prompt message text.
    pub message: String,
    /// Optional initial input value.
    #[serde(default)]
    pub value: String,
    /// Input mode (`singleLine`, `multiLine`, or `password`).
    #[serde(default)]
    pub mode: DialogTextInputMode,
    /// Optional parent `Window` identifier.
    #[serde(default)]
    pub parent_window_id: Option<String>,
}

/// Request payload for `show_color_picker`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorPickerRequest {
    /// Dialog title text.
    pub title: String,
    /// Initial red channel (`0..=255`).
    #[serde(default)]
    pub red: u8,
    /// Initial green channel (`0..=255`).
    #[serde(default)]
    pub green: u8,
    /// Initial blue channel (`0..=255`).
    #[serde(default)]
    pub blue: u8,
    /// Optional parent `Window` identifier.
    #[serde(default)]
    pub parent_window_id: Option<String>,
}

/// Outcome returned when a modal message dialog is presented.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MessageDialogPresentation {
    /// Normalized user button choice.
    pub result: MessageDialogResult,
    /// Backend that presented the dialog (`"mock"`, `"rustydialogs"`, or `"blitz-fallback"`).
    pub backend: &'static str,
}

/// Validates that `parent_window_id`, when provided, refers to an active (non-disposed) window.
///
/// # Errors
///
/// Returns an [`InteropError`] with name `"DialogError"` if the window identifier is unknown or
/// already closed.
pub fn validate_parent_window(parent_window_id: Option<&str>) -> Result<(), InteropError> {
    let Some(window_id) = parent_window_id else {
        return Ok(());
    };
    let manager = lock_unpoisoned(global_window_manager());
    if manager.window(window_id).is_err() {
        return Err(dialog_error(format!(
            "Parent window '{window_id}' is disposed or does not exist"
        )));
    }
    Ok(())
}

/// Parses `TTUNLOV_DIALOG_MOCK_RESULT`, handling Escape/close normalization and
/// `"blitz-fallback:<result>"` overrides.
///
/// # Errors
///
/// Returns an [`InteropError`] with name `"DialogError"` if the mock token is unrecognized.
pub fn parse_mock_result(
    raw_value: &str,
    buttons: MessageDialogButtons,
) -> Result<MessageDialogPresentation, InteropError> {
    let trimmed = raw_value.trim();
    let (backend, token) = if let Some(rest) = trimmed.strip_prefix(BLITZ_FALLBACK_MOCK_PREFIX) {
        ("blitz-fallback", rest.trim())
    } else {
        ("mock", trimmed)
    };

    let result = if token.eq_ignore_ascii_case("escape") || token.eq_ignore_ascii_case("close") {
        normalize_dismissal(buttons)
    } else {
        MessageDialogResult::from_label(token)
            .ok_or_else(|| dialog_error(format!("Invalid mock dialog result '{raw_value}'")))?
    };

    Ok(MessageDialogPresentation { result, backend })
}

fn ensure_display_server_available() -> Result<(), InteropError> {
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        return Err(InteropError::new(
            "UnsupportedPlatformError",
            "ttunlov:app/dialogs is only supported on linux, macos, and windows",
        ));
    }
    #[cfg(target_os = "linux")]
    if !has_display_server() {
        return Err(dialog_error(
            "No display server available for native dialog",
        ));
    }
    #[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
    Ok(())
}

fn handle_show_message_dialog(
    request: &MessageDialogRequest,
) -> Result<MessageDialogPresentation, InteropError> {
    validate_parent_window(request.parent_window_id.as_deref())?;

    if let Ok(mock_value) = env::var(DIALOG_MOCK_RESULT_ENVIRONMENT_VARIABLE) {
        return parse_mock_result(&mock_value, request.buttons);
    }

    ensure_display_server_available()?;

    let body = match request.detail.as_deref() {
        Some(detail) if !detail.is_empty() => format!("{}\n\n{detail}", request.message),
        _ => request.message.clone(),
    };

    let icon = match request.level {
        MessageDialogLevel::Info => MessageIcon::Info,
        MessageDialogLevel::Warning => MessageIcon::Warning,
        MessageDialogLevel::Error => MessageIcon::Error,
    };

    let buttons = match request.buttons {
        MessageDialogButtons::Ok => MessageButtons::Ok,
        MessageDialogButtons::OkCancel => MessageButtons::OkCancel,
        MessageDialogButtons::YesNo => MessageButtons::YesNo,
        MessageDialogButtons::YesNoCancel => MessageButtons::YesNoCancel,
    };

    let raw_result = MessageBox {
        title: &request.title,
        message: &body,
        icon,
        buttons,
        owner: None,
    }
    .show();

    let result = match raw_result {
        Some(MessageResult::Ok) => MessageDialogResult::Ok,
        Some(MessageResult::Cancel) => MessageDialogResult::Cancel,
        Some(MessageResult::Yes) => MessageDialogResult::Yes,
        Some(MessageResult::No) => MessageDialogResult::No,
        None => normalize_dismissal(request.buttons),
    };

    Ok(MessageDialogPresentation {
        result,
        backend: "rustydialogs",
    })
}

fn handle_show_text_input(request: &TextInputRequest) -> Result<Option<String>, InteropError> {
    validate_parent_window(request.parent_window_id.as_deref())?;
    ensure_display_server_available()?;

    let mode = match request.mode {
        DialogTextInputMode::SingleLine => TextInputMode::SingleLine,
        DialogTextInputMode::MultiLine => TextInputMode::MultiLine,
        DialogTextInputMode::Password => TextInputMode::Password,
    };

    Ok(TextInput {
        title: &request.title,
        message: &request.message,
        value: &request.value,
        mode,
        owner: None,
    }
    .show())
}

fn handle_show_color_picker(
    request: &ColorPickerRequest,
) -> Result<Option<ColorValue>, InteropError> {
    validate_parent_window(request.parent_window_id.as_deref())?;
    ensure_display_server_available()?;

    Ok(ColorPicker {
        title: &request.title,
        value: ColorValue {
            red: request.red,
            green: request.green,
            blue: request.blue,
        },
        owner: None,
    }
    .show())
}

fn handle_ui_dialogs_request(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "show_message_dialog" => {
            #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
            {
                return Err(InteropError::new(
                    "UnsupportedPlatformError",
                    "ttunlov:app/dialogs is only supported on linux, macos, and windows",
                ));
            }
            let dialog_request: MessageDialogRequest = request
                .into_deserialize()
                .map_err(|error| dialog_error(error.message))?;
            let presentation = handle_show_message_dialog(&dialog_request)?;
            Ok(json!({
                "result": presentation.result.as_str(),
                "backend": presentation.backend,
            }))
        }
        "show_text_input" => {
            let input_request: TextInputRequest = request
                .into_deserialize()
                .map_err(|error| dialog_error(error.message))?;
            let value = handle_show_text_input(&input_request)?;
            Ok(json!({
                "value": value,
                "backend": "rustydialogs",
            }))
        }
        "show_color_picker" => {
            let picker_request: ColorPickerRequest = request
                .into_deserialize()
                .map_err(|error| dialog_error(error.message))?;
            let color = handle_show_color_picker(&picker_request)?;
            let color_json = color.map(|rgb| {
                json!({
                    "red": rgb.red,
                    "green": rgb.green,
                    "blue": rgb.blue,
                })
            });
            Ok(json!({
                "color": color_json,
                "backend": "rustydialogs",
            }))
        }
        "show_open_file_picker" => {
            let options: OpenFilePickerOptions = request.deserialize_as("TypeError")?;
            pickers::handle_show_open_file_picker(&options)
        }
        "show_save_file_picker" => {
            let options: SaveFilePickerOptions = request.deserialize_as("TypeError")?;
            pickers::handle_show_save_file_picker(&options)
        }
        "show_directory_picker" => {
            let options: DirectoryPickerOptions = request.deserialize_as("TypeError")?;
            pickers::handle_show_directory_picker(&options)
        }
        unknown => Err(dialog_error(format!(
            "Unknown ui_dialogs_call operation '{unknown}'"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_ui_dialogs,
    binding_name = c"ui_dialogs_call",
    handler = handle_ui_dialogs_request,
    main_thread_only = (ERROR_KIND_DIALOG, "ttunlov:app/dialogs"),
);

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
