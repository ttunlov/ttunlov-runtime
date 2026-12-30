//! Native desktop system tray and menu-bar status icons for `ttunlov:app/tray`.
//!
//! An active, undisposed tray icon acquires an [`ActiveHandleGuard`] from the current
//! [`HostRuntimeContext`] so windowless tray-resident applications stay alive with zero open
//! windows and exit cleanly once disposed. On Linux, tray icons validate PNG/ICO payloads in
//! pure Rust and register against `org.kde.StatusNotifierItem` / `org.kde.StatusNotifierWatcher`
//! via `zbus` with zero GTK, `GLib`, or `libappindicator` dependencies.

use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::{Value, json};
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, current_runtime_context};
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, RpcRequest, RpcResult,
    current_js_wake_notifier, define_host_channel, dispatch_json_channel, encode_binary_json,
};

/// Native wake binding invoked via `JsWakeNotifier` when tray click events occur.
pub const UI_TRAY_WAKE_BINDING: &str = "__dispatch_app_tray_event";

/// Environment variable enabling deterministic headless mock tray mode for automated tests.
pub const TRAY_HEADLESS_MOCK_ENV: &str = "TTUNLOV_TEST_TRAY_HEADLESS";

const ERROR_KIND_TRAY: &str = "TrayIconError";
const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const ICO_MAGIC: &[u8; 4] = b"\x00\x00\x01\x00";
const MIN_PNG_HEADER_BYTES: usize = 24;
const MIN_ICO_HEADER_BYTES: usize = 22;

static TRAY_EVENT_QUEUE: JsEventQueue = JsEventQueue::new(UI_TRAY_WAKE_BINDING);
static TRAY_EVENT_SEQUENCE: AtomicU64 = AtomicU64::new(1);
static NEXT_DBUS_TRAY_ID: AtomicU64 = AtomicU64::new(1);
static TRAY_TABLE: OnceLock<HandleTable<TrayEntry>> = OnceLock::new();

fn tray_table() -> &'static HandleTable<TrayEntry> {
    TRAY_TABLE.get_or_init(HandleTable::new)
}

/// Supported encoded tray icon container formats.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrayIconFormat {
    /// Portable Network Graphics (`.png`).
    Png,
    /// Windows icon container (`.ico`).
    Ico,
}

/// Validated PNG or ICO image payload with dimensions parsed from the container header.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DecodedTrayIcon {
    /// Image width in pixels.
    pub width: u32,
    /// Image height in pixels.
    pub height: u32,
    /// Original encoded container format (`TrayIconFormat::Png` or `TrayIconFormat::Ico`).
    pub format: TrayIconFormat,
    /// Validated encoded PNG or ICO bytes.
    pub encoded_bytes: Vec<u8>,
}

/// Validates PNG or ICO magic bytes and extracts image dimensions into a [`DecodedTrayIcon`].
///
/// # Errors
///
/// Returns a diagnostic message if `icon_bytes` is empty, truncated, or uses an unsupported format.
pub fn decode_tray_icon(icon_bytes: &[u8]) -> Result<DecodedTrayIcon, String> {
    if icon_bytes.is_empty() {
        return Err("Tray icon bytes must not be empty".to_owned());
    }
    if icon_bytes.starts_with(PNG_MAGIC) {
        if icon_bytes.len() < MIN_PNG_HEADER_BYTES || &icon_bytes[12..16] != b"IHDR" {
            return Err("Invalid or truncated PNG tray icon header".to_owned());
        }
        let width = u32::from_be_bytes([
            icon_bytes[16],
            icon_bytes[17],
            icon_bytes[18],
            icon_bytes[19],
        ]);
        let height = u32::from_be_bytes([
            icon_bytes[20],
            icon_bytes[21],
            icon_bytes[22],
            icon_bytes[23],
        ]);
        if width == 0 || height == 0 {
            return Err("PNG tray icon dimensions must be greater than zero".to_owned());
        }
        return Ok(DecodedTrayIcon {
            width,
            height,
            format: TrayIconFormat::Png,
            encoded_bytes: icon_bytes.to_vec(),
        });
    }
    if icon_bytes.starts_with(ICO_MAGIC) {
        if icon_bytes.len() < MIN_ICO_HEADER_BYTES {
            return Err("Invalid or truncated ICO tray icon header".to_owned());
        }
        let image_count = u16::from_le_bytes([icon_bytes[4], icon_bytes[5]]);
        if image_count == 0 {
            return Err("ICO tray icon must contain at least one image".to_owned());
        }
        let width = if icon_bytes[6] == 0 {
            256
        } else {
            u32::from(icon_bytes[6])
        };
        let height = if icon_bytes[7] == 0 {
            256
        } else {
            u32::from(icon_bytes[7])
        };
        return Ok(DecodedTrayIcon {
            width,
            height,
            format: TrayIconFormat::Ico,
            encoded_bytes: icon_bytes.to_vec(),
        });
    }
    Err("Unable to detect tray icon format (expected PNG or ICO)".to_owned())
}

/// Mouse button identifier for tray click and double-click events.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrayClickButton {
    /// Primary (left) mouse button.
    Left,
    /// Secondary (right) mouse button.
    Right,
    /// Middle mouse button.
    Middle,
}

impl TrayClickButton {
    /// Parses a button label (`"left"`, `"right"`, or `"middle"`).
    #[must_use]
    pub fn from_label(label: &str) -> Option<Self> {
        match label {
            "left" => Some(Self::Left),
            "right" => Some(Self::Right),
            "middle" => Some(Self::Middle),
            _ => None,
        }
    }

    /// Returns the string representation matching `ttunlov:app/tray`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Right => "right",
            Self::Middle => "middle",
        }
    }
}

/// Stored state snapshot for an active tray icon.
#[derive(Clone, Debug)]
pub struct TraySnapshot {
    /// Decoded RGBA8 tray icon image.
    pub icon: DecodedTrayIcon,
    /// Optional attached menu identifier from `ttunlov:app/menu`.
    pub menu_id: Option<u64>,
    /// Whether left-clicking automatically opens the attached menu.
    pub show_menu_on_left_click: bool,
    /// Optional menu-bar text title.
    pub title: Option<String>,
    /// Optional hover tooltip text.
    pub tooltip: Option<String>,
}

fn register_platform_tray(dbus_tray_id: u64) -> Result<(), String> {
    if is_headless_mock_enabled() {
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        register_status_notifier_item(dbus_tray_id)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = dbus_tray_id;
        Err("No desktop system tray host is available".to_owned())
    }
}

#[cfg(target_os = "linux")]
fn register_status_notifier_item(tray_id: u64) -> Result<(), String> {
    ttunlov_host_runtime::linux_dbus::block_on_dbus(async move {
        let connection = ttunlov_host_runtime::linux_dbus::session_connection()
            .await
            .map_err(|error| {
                format!("No desktop system tray host (session D-Bus unavailable): {error}")
            })?;
        let watcher_proxy = zbus::Proxy::new(
            &connection,
            "org.kde.StatusNotifierWatcher",
            "/StatusNotifierWatcher",
            "org.kde.StatusNotifierWatcher",
        )
        .await
        .map_err(|error| {
            format!("No desktop system tray host (StatusNotifierWatcher unavailable): {error}")
        })?;
        let is_host_registered: bool = watcher_proxy
            .get_property("IsStatusNotifierHostRegistered")
            .await
            .map_err(|error| {
                format!("No desktop system tray host (org.kde.StatusNotifierWatcher unreachable): {error}")
            })?;
        if !is_host_registered {
            return Err("No desktop system tray host is registered on the session bus".to_owned());
        }
        let service_name = format!(
            "org.kde.StatusNotifierItem-{}-{tray_id}",
            std::process::id()
        );
        watcher_proxy
            .call::<_, _, ()>("RegisterStatusNotifierItem", &(service_name.as_str(),))
            .await
            .map_err(|error| format!("Failed to register StatusNotifierItem: {error}"))?;
        Ok(())
    })?
}

fn is_headless_mock_enabled() -> bool {
    (cfg!(test) || ttunlov_host_runtime::are_dev_features_enabled())
        && std::env::var(TRAY_HEADLESS_MOCK_ENV).is_ok_and(|value| value == "1")
}

/// Options used to create a tray icon via [`create_tray`].
#[derive(Clone, Debug)]
pub struct CreateTrayOptions {
    /// Raw encoded PNG or ICO bytes.
    pub icon_bytes: Vec<u8>,
    /// Optional attached menu identifier.
    pub menu_id: Option<u64>,
    /// Whether left-clicking opens the attached menu.
    pub show_menu_on_left_click: bool,
    /// Optional title text.
    pub title: Option<String>,
    /// Optional tooltip text.
    pub tooltip: Option<String>,
}

struct TrayEntry {
    snapshot: TraySnapshot,
    /// Keeps the owning `HostRuntimeContext` event loop alive until this tray is disposed.
    _active_handle_guard: Option<ActiveHandleGuard>,
}

/// Validates the icon, registers a tray icon with the platform host (or deterministic mock when
/// `TTUNLOV_TEST_TRAY_HEADLESS=1`), and acquires an [`ActiveHandleGuard`] if a
/// [`HostRuntimeContext`] is active on the calling thread.
///
/// # Errors
///
/// Returns a diagnostic message if the icon bytes are invalid or no tray host is available.
pub fn create_tray(options: CreateTrayOptions) -> Result<u64, String> {
    let decoded_icon = decode_tray_icon(&options.icon_bytes)?;
    let snapshot = TraySnapshot {
        icon: decoded_icon,
        menu_id: options.menu_id,
        show_menu_on_left_click: options.show_menu_on_left_click,
        title: options.title,
        tooltip: options.tooltip,
    };

    let dbus_tray_id = NEXT_DBUS_TRAY_ID.fetch_add(1, Ordering::Relaxed);
    register_platform_tray(dbus_tray_id)?;
    let active_handle_guard =
        current_runtime_context().map(|runtime_context| runtime_context.acquire_keep_alive_guard());

    let tray_id = tray_table().insert(TrayEntry {
        snapshot,
        _active_handle_guard: active_handle_guard,
    });
    Ok(tray_id)
}

/// Removes the tray icon identified by `tray_id` and releases its [`ActiveHandleGuard`] so the
/// host event loop may exit if idle.
#[must_use]
pub fn dispose_tray(tray_id: u64) -> bool {
    tray_table().remove(tray_id).is_some()
}

/// Replaces the icon image of an active tray icon with validated PNG or ICO bytes.
///
/// # Errors
///
/// Returns a diagnostic message if `tray_id` does not exist or `icon_bytes` fails to decode.
pub fn set_tray_icon(tray_id: u64, icon_bytes: &[u8]) -> Result<(u32, u32), String> {
    let decoded_icon = decode_tray_icon(icon_bytes)?;
    let dimensions = (decoded_icon.width, decoded_icon.height);
    tray_table()
        .with_entry_mut(tray_id, |entry| {
            entry.snapshot.icon = decoded_icon;
        })
        .ok_or_else(|| format!("Tray icon {tray_id} does not exist or has been disposed"))?;
    Ok(dimensions)
}

/// Attaches or detaches a menu identifier on an active tray icon.
///
/// # Errors
///
/// Returns a diagnostic message if `tray_id` does not exist.
pub fn set_tray_menu(tray_id: u64, menu_id: Option<u64>) -> Result<(), String> {
    tray_table()
        .with_entry_mut(tray_id, |entry| {
            entry.snapshot.menu_id = menu_id;
        })
        .ok_or_else(|| format!("Tray icon {tray_id} does not exist or has been disposed"))
}

/// Updates or clears the text title displayed beside an active tray icon.
///
/// # Errors
///
/// Returns a diagnostic message if `tray_id` does not exist.
pub fn set_tray_title(tray_id: u64, title: Option<&str>) -> Result<(), String> {
    tray_table()
        .with_entry_mut(tray_id, |entry| {
            entry.snapshot.title = title.map(str::to_owned);
        })
        .ok_or_else(|| format!("Tray icon {tray_id} does not exist or has been disposed"))
}

/// Updates or clears the hover tooltip displayed for an active tray icon.
///
/// # Errors
///
/// Returns a diagnostic message if `tray_id` does not exist.
pub fn set_tray_tooltip(tray_id: u64, tooltip: Option<&str>) -> Result<(), String> {
    tray_table()
        .with_entry_mut(tray_id, |entry| {
            entry.snapshot.tooltip = tooltip.map(str::to_owned);
        })
        .ok_or_else(|| format!("Tray icon {tray_id} does not exist or has been disposed"))
}

/// Queues a synthetic click or double-click event for `tray_id` onto [`TRAY_EVENT_QUEUE`].
///
/// # Errors
///
/// Returns a diagnostic message if `tray_id` does not exist or has been disposed.
pub fn simulate_tray_click(
    tray_id: u64,
    button: TrayClickButton,
    x: f64,
    y: f64,
    is_double_click: bool,
) -> Result<Value, String> {
    if tray_table().with_entry(tray_id, |_| ()).is_none() {
        return Err(format!(
            "Tray icon {tray_id} does not exist or has been disposed"
        ));
    }
    let event_type = if is_double_click {
        "doubleClick"
    } else {
        "click"
    };
    let event_payload = json!({
        "type": event_type,
        "trayId": tray_id,
        "button": button.as_str(),
        "x": x,
        "y": y,
    });
    let sequence = TRAY_EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let wake_notifier = current_js_wake_notifier();
    TRAY_EVENT_QUEUE.push_serialized(wake_notifier.as_ref(), event_payload.to_string(), sequence);
    Ok(event_payload)
}

/// Drains all queued tray click events as a JSON array string (`"[]"` when empty).
#[must_use]
pub fn drain_tray_events_json() -> String {
    TRAY_EVENT_QUEUE.drain_json_array()
}

define_host_channel!(
    register_fn = ttunlov_register_app_tray,
    binding_name = c"app_tray_call",
    handler = handle_app_tray_request,
    binary_binding_name = c"app_tray_binary_call",
    binary_handler = handle_app_tray_binary_request,
    event_queue = &TRAY_EVENT_QUEUE,
    main_thread_only = (ERROR_KIND_TRAY, "ttunlov:app/tray"),
);

/// Dispatches an `"app_tray_call"` RPC operation and returns the serialized JSON envelope string.
#[must_use]
pub fn dispatch_app_tray_rpc(operation: &str, payload_json: &str) -> String {
    dispatch_json_channel(operation, payload_json, handle_app_tray_request)
}

fn handle_app_tray_binary_request(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let icon_bytes = request.bytes;
    let response = match request.operation {
        "create" => {
            let menu_id = request.nullable_u64("menuId")?;
            let show_menu_on_left_click = request
                .optional_bool("showMenuOnLeftClick")
                .unwrap_or(false);
            let title = request.nullable_str("title")?.map(str::to_owned);
            let tooltip = request.nullable_str("tooltip")?.map(str::to_owned);
            let tray_id = create_tray(CreateTrayOptions {
                icon_bytes: icon_bytes.to_vec(),
                menu_id,
                show_menu_on_left_click,
                title,
                tooltip,
            })
            .map_err(|error| InteropError::new(ERROR_KIND_TRAY, error))?;
            json!({ "trayId": tray_id })
        }
        "setIcon" | "set_icon" => {
            let tray_id = request.u64("trayId")?;
            let (width, height) = set_tray_icon(tray_id, icon_bytes)
                .map_err(|error| InteropError::new(ERROR_KIND_TRAY, error))?;
            json!({ "width": width, "height": height })
        }
        other => {
            return Err(InteropError::type_error(format!(
                "Unknown app_tray_binary_call operation '{other}'"
            )));
        }
    };

    encode_binary_json(&response)
}

fn handle_app_tray_request(request: &mut RpcRequest<'_>) -> RpcResult {
    let response = match request.operation {
        "dispose" => {
            let tray_id = request.u64("trayId")?;
            json!({ "disposed": dispose_tray(tray_id) })
        }
        "setMenu" => {
            let tray_id = request.u64("trayId")?;
            let menu_id = request.nullable_u64("menuId")?;
            set_tray_menu(tray_id, menu_id)
                .map_err(|error| InteropError::new(ERROR_KIND_TRAY, error))?;
            json!({ "menuId": menu_id })
        }
        "setTitle" => {
            let tray_id = request.u64("trayId")?;
            let title = request.nullable_str("title")?.map(str::to_owned);
            set_tray_title(tray_id, title.as_deref())
                .map_err(|error| InteropError::new(ERROR_KIND_TRAY, error))?;
            json!({ "title": title })
        }
        "setTooltip" => {
            let tray_id = request.u64("trayId")?;
            let tooltip = request.nullable_str("tooltip")?.map(str::to_owned);
            set_tray_tooltip(tray_id, tooltip.as_deref())
                .map_err(|error| InteropError::new(ERROR_KIND_TRAY, error))?;
            json!({ "tooltip": tooltip })
        }
        other => {
            return Err(InteropError::type_error(format!(
                "Unknown app_tray_call operation '{other}'"
            )));
        }
    };

    Ok(response)
}

#[cfg(test)]
mod tests;
