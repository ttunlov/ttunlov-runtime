//! Native display metrics, safe-area insets, and passive display-change observers for
//! `ttunlov:app/display`.
//!
//! Coordinates are reported in logical CSS pixels (physical pixels divided by `scale_factor`).
//! Subscriptions to `onDisplayChange` are strictly passive and never increment the host runtime's
//! active-handle keep-alive count.

#[cfg(target_os = "linux")]
pub mod linux;

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Deserialize;
use serde_json::{Value, json};
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::{
    InteropError, JsEventQueue, RpcRequest, RpcResult, current_js_wake_notifier,
    define_host_channel,
};

/// Native wake binding invoked via `JsWakeNotifier` when display topology changes.
pub const UI_DISPLAY_WAKE_BINDING: &str = "__dispatch_app_display_event";

/// Environment variable allowing deterministic display JSON overrides during testing.
pub const TEST_DISPLAYS_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_TEST_DISPLAYS_JSON";

const DEFAULT_VIRTUAL_DISPLAY_IDENTIFIER: &str = "virtual-primary";
const DEFAULT_VIRTUAL_DISPLAY_NAME: &str = "Virtual Primary Display";
const DEFAULT_VIRTUAL_DISPLAY_WIDTH: f64 = 1920.0;
const DEFAULT_VIRTUAL_DISPLAY_HEIGHT: f64 = 1080.0;
const DEFAULT_VIRTUAL_DISPLAY_SCALE_FACTOR: f64 = 1.0;
const DEFAULT_VIRTUAL_DISPLAY_REFRESH_RATE_HERTZ: f64 = 60.0;

/// Rectangular display region expressed in logical CSS pixels.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct DisplayBounds {
    /// Left origin coordinate in logical CSS pixels.
    #[serde(default)]
    pub x: f64,
    /// Top origin coordinate in logical CSS pixels.
    #[serde(default)]
    pub y: f64,
    /// Region width in logical CSS pixels.
    pub width: f64,
    /// Region height in logical CSS pixels.
    pub height: f64,
}

impl DisplayBounds {
    /// Converts this rectangle into its JSON representation matching `ttunlov:app/display`.
    #[must_use]
    pub fn to_json(self) -> Value {
        json!({
            "x": self.x,
            "y": self.y,
            "width": self.width,
            "height": self.height,
        })
    }
}

/// Safe-area inset distances in logical CSS pixels (all zero on rectangular desktop monitors).
#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
pub struct SafeAreaInsets {
    /// Top inset distance in logical CSS pixels.
    #[serde(default)]
    pub top: f64,
    /// Right inset distance in logical CSS pixels.
    #[serde(default)]
    pub right: f64,
    /// Bottom inset distance in logical CSS pixels.
    #[serde(default)]
    pub bottom: f64,
    /// Left inset distance in logical CSS pixels.
    #[serde(default)]
    pub left: f64,
}

impl SafeAreaInsets {
    /// Returns zeroed desktop safe-area insets.
    #[must_use]
    pub const fn zero() -> Self {
        Self {
            top: 0.0,
            right: 0.0,
            bottom: 0.0,
            left: 0.0,
        }
    }

    /// Converts these insets into their JSON representation matching `ttunlov:app/display`.
    #[must_use]
    pub fn to_json(self) -> Value {
        json!({
            "top": self.top,
            "right": self.right,
            "bottom": self.bottom,
            "left": self.left,
        })
    }
}

/// Metadata and logical geometry for a physical or virtual display.
#[derive(Clone, Debug, PartialEq)]
pub struct DisplayDescriptor {
    /// Stable identifier for the display.
    pub identifier: String,
    /// Human-readable display name when exposed by the operating system.
    pub name: Option<String>,
    /// Whether this display is the system's primary monitor.
    pub is_primary: bool,
    /// Full display bounds in logical CSS pixels.
    pub bounds: DisplayBounds,
    /// Usable desktop work area in logical CSS pixels.
    pub work_area: DisplayBounds,
    /// Safe-area insets in logical CSS pixels.
    pub safe_area_insets: SafeAreaInsets,
    /// DPI scale factor (physical pixels per logical CSS pixel).
    pub scale_factor: f64,
    /// Refresh rate in Hertz when exposed by the operating system.
    pub refresh_rate_hertz: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawDisplayDescriptor {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    is_primary: Option<bool>,
    #[serde(default)]
    bounds: Option<DisplayBounds>,
    #[serde(default)]
    work_area: Option<DisplayBounds>,
    #[serde(default)]
    safe_area_insets: Option<SafeAreaInsets>,
    #[serde(default)]
    scale_factor: Option<f64>,
    #[serde(default, rename = "refreshRateHz")]
    refresh_rate_hertz: Option<f64>,
}

impl DisplayDescriptor {
    /// Converts this display descriptor into its JSON representation matching `ttunlov:app/display`.
    #[must_use]
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.identifier,
            "name": self.name,
            "isPrimary": self.is_primary,
            "bounds": self.bounds.to_json(),
            "workArea": self.work_area.to_json(),
            "safeAreaInsets": self.safe_area_insets.to_json(),
            "scaleFactor": self.scale_factor,
            "refreshRateHz": self.refresh_rate_hertz,
        })
    }
}

/// Converts physical monitor coordinates and dimensions into logical CSS pixels.
///
/// Invalid or non-positive scale factors fall back to `1.0` to prevent division by zero or `NaN`.
#[must_use]
pub fn physical_to_logical_bounds(
    physical_x: i32,
    physical_y: i32,
    physical_width: u32,
    physical_height: u32,
    scale_factor: f64,
) -> DisplayBounds {
    let effective_scale_factor = normalize_scale_factor(scale_factor);
    DisplayBounds {
        x: f64::from(physical_x) / effective_scale_factor,
        y: f64::from(physical_y) / effective_scale_factor,
        width: f64::from(physical_width) / effective_scale_factor,
        height: f64::from(physical_height) / effective_scale_factor,
    }
}

/// Normalizes a raw scale factor, defaulting non-finite or non-positive values to `1.0`.
#[must_use]
pub fn normalize_scale_factor(raw_scale_factor: f64) -> f64 {
    if raw_scale_factor.is_finite() && raw_scale_factor > 0.0 {
        raw_scale_factor
    } else {
        1.0
    }
}

/// Converts millihertz refresh rates (as reported by `winit`) into Hertz.
#[must_use]
pub fn millihertz_to_hertz(refresh_rate_millihertz: Option<u32>) -> Option<f64> {
    refresh_rate_millihertz.map(|millihertz| f64::from(millihertz) / 1000.0)
}

/// Returns the deterministic virtual primary display used when no display server is available.
#[must_use]
pub fn virtual_primary_display() -> DisplayDescriptor {
    let bounds = DisplayBounds {
        x: 0.0,
        y: 0.0,
        width: DEFAULT_VIRTUAL_DISPLAY_WIDTH,
        height: DEFAULT_VIRTUAL_DISPLAY_HEIGHT,
    };
    DisplayDescriptor {
        identifier: DEFAULT_VIRTUAL_DISPLAY_IDENTIFIER.to_owned(),
        name: Some(DEFAULT_VIRTUAL_DISPLAY_NAME.to_owned()),
        is_primary: true,
        bounds,
        work_area: bounds,
        safe_area_insets: SafeAreaInsets::zero(),
        scale_factor: DEFAULT_VIRTUAL_DISPLAY_SCALE_FACTOR,
        refresh_rate_hertz: Some(DEFAULT_VIRTUAL_DISPLAY_REFRESH_RATE_HERTZ),
    }
}

/// Parses a JSON array of display objects (for example from `TTUNLOV_TEST_DISPLAYS_JSON`).
///
/// Returns `None` when the JSON is invalid, not an array, or yields no valid displays.
#[must_use]
pub fn parse_displays_json(raw_json: &str) -> Option<Vec<DisplayDescriptor>> {
    let raw_entries: Vec<RawDisplayDescriptor> = serde_json::from_str(raw_json).ok()?;
    let displays: Vec<DisplayDescriptor> = raw_entries
        .into_iter()
        .enumerate()
        .map(|(display_index, raw)| {
            let bounds = raw.bounds.unwrap_or(DisplayBounds {
                x: 0.0,
                y: 0.0,
                width: DEFAULT_VIRTUAL_DISPLAY_WIDTH,
                height: DEFAULT_VIRTUAL_DISPLAY_HEIGHT,
            });
            DisplayDescriptor {
                identifier: raw
                    .id
                    .filter(|text| !text.is_empty())
                    .unwrap_or_else(|| format!("display-{display_index}")),
                name: raw.name,
                is_primary: raw.is_primary.unwrap_or(display_index == 0),
                bounds,
                work_area: raw.work_area.unwrap_or(bounds),
                safe_area_insets: raw.safe_area_insets.unwrap_or_else(SafeAreaInsets::zero),
                scale_factor: raw.scale_factor.map_or(1.0, normalize_scale_factor),
                refresh_rate_hertz: raw.refresh_rate_hertz,
            }
        })
        .collect();
    if displays.is_empty() {
        None
    } else {
        Some(displays)
    }
}

fn select_primary_display(displays: &[DisplayDescriptor]) -> DisplayDescriptor {
    displays
        .iter()
        .find(|display| display.is_primary)
        .or_else(|| displays.first())
        .cloned()
        .unwrap_or_else(virtual_primary_display)
}

fn displays_to_json_array(displays: &[DisplayDescriptor]) -> Value {
    Value::Array(displays.iter().map(DisplayDescriptor::to_json).collect())
}

fn read_environment_override_displays() -> Option<Vec<DisplayDescriptor>> {
    if !(cfg!(test) || ttunlov_host_runtime::are_dev_features_enabled()) {
        return None;
    }
    let raw_json = std::env::var(TEST_DISPLAYS_ENVIRONMENT_VARIABLE).ok()?;
    parse_displays_json(&raw_json)
}

#[derive(Default)]
struct DisplayObserverState {
    is_observing: bool,
    override_displays: Option<Vec<DisplayDescriptor>>,
}

static DISPLAY_EVENT_QUEUE: JsEventQueue = JsEventQueue::new(UI_DISPLAY_WAKE_BINDING);
static DISPLAY_OBSERVER_STATE: OnceLock<Mutex<DisplayObserverState>> = OnceLock::new();
static DISPLAY_EVENT_SEQUENCE: AtomicU64 = AtomicU64::new(1);

fn observer_state() -> &'static Mutex<DisplayObserverState> {
    DISPLAY_OBSERVER_STATE.get_or_init(|| Mutex::new(DisplayObserverState::default()))
}

fn query_platform_displays() -> Vec<DisplayDescriptor> {
    #[cfg(target_os = "linux")]
    {
        linux::query_linux_displays()
    }
    #[cfg(not(target_os = "linux"))]
    {
        vec![virtual_primary_display()]
    }
}

/// Queries all currently connected displays using the active platform backend or test override.
#[must_use]
pub fn get_displays() -> Vec<DisplayDescriptor> {
    if let Some(displays) = lock_unpoisoned(observer_state()).override_displays.clone() {
        return displays;
    }
    if let Some(displays) = read_environment_override_displays() {
        return displays;
    }
    let displays = query_platform_displays();
    if displays.is_empty() {
        vec![virtual_primary_display()]
    } else {
        displays
    }
}

/// Returns the primary display from [`get_displays`].
#[must_use]
pub fn get_primary_display() -> DisplayDescriptor {
    let displays = get_displays();
    select_primary_display(&displays)
}

/// Enables the passive display-change observer without incrementing host active handles.
pub fn subscribe_display_change() {
    lock_unpoisoned(observer_state()).is_observing = true;
}

/// Disables the passive display-change observer.
pub fn unsubscribe_display_change() {
    lock_unpoisoned(observer_state()).is_observing = false;
}

/// Drains all queued display-change events as a JSON array string (`"[]"` when empty).
#[must_use]
pub fn drain_display_events_json() -> String {
    DISPLAY_EVENT_QUEUE.drain_json_array()
}

/// Pushes a display-change notification to passive subscribers and wakes the JS runtime.
pub fn notify_display_change(displays: Vec<DisplayDescriptor>) -> bool {
    let normalized_displays = if displays.is_empty() {
        vec![virtual_primary_display()]
    } else {
        displays
    };
    let is_observing = {
        let mut state = lock_unpoisoned(observer_state());
        state.override_displays = Some(normalized_displays.clone());
        state.is_observing
    };
    if is_observing {
        let sequence = DISPLAY_EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let event_payload = json!({
            "type": "display_change",
            "displays": displays_to_json_array(&normalized_displays),
        });
        let wake_notifier = current_js_wake_notifier();
        DISPLAY_EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            event_payload.to_string(),
            sequence,
        );
    }
    is_observing
}

define_host_channel!(
    register_fn = ttunlov_register_app_display,
    binding_name = c"app_display_call",
    handler = handle_app_display_request,
    event_queue = &DISPLAY_EVENT_QUEUE,
    main_thread_only = ("DisplayError", "ttunlov:app/display"),
);

fn handle_app_display_request(request: &mut RpcRequest<'_>) -> RpcResult {
    let response = match request.operation {
        "get_displays" => displays_to_json_array(&get_displays()),
        "get_primary_display" => get_primary_display().to_json(),
        "subscribe_display_change" => {
            subscribe_display_change();
            json!({ "subscribed": true })
        }
        "unsubscribe_display_change" => {
            unsubscribe_display_change();
            json!({ "subscribed": false })
        }
        other => {
            return Err(InteropError::type_error(format!(
                "Unknown app_display_call operation '{other}'"
            )));
        }
    };

    Ok(response)
}

#[cfg(test)]
mod tests;
