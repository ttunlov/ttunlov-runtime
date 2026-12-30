//! Native OS appearance and accessibility preferences for `ttunlov:app/theme`, synchronized
//! live with Blitz `stylo` `@media` query state via `ttunlov_host_runtime`.
//!
//! Subscriptions to `onSystemThemeChange` are strictly passive and never increment the host
//! runtime's active-handle keep-alive count.

#[cfg(target_os = "linux")]
pub mod linux;

use std::fs;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{Value, json};
use ttunlov_host_runtime::{lock_unpoisoned, notify_system_media_state};
use ttunlov_interop::{
    InteropError, JsEventQueue, RpcRequest, RpcResult, current_js_wake_notifier,
    define_host_channel,
};

/// Native wake binding invoked via `JsWakeNotifier` when OS theme preferences change.
pub const UI_THEME_WAKE_BINDING: &str = "__dispatch_app_theme_event";

/// Environment variable pointing to a JSON control file for deterministic live theme testing.
pub const THEME_CONTROL_FILE_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_TEST_THEME_CONTROL_PATH";

const CONTROL_FILE_POLL_INTERVAL: Duration = Duration::from_millis(100);

/// Operating system color scheme preference.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ColorScheme {
    /// Light appearance (also used as the fallback when no preference is set).
    #[default]
    Light,
    /// Dark appearance.
    Dark,
}

impl ColorScheme {
    /// Returns the string representation matching `ttunlov:app/theme`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }

    /// Parses a string value (`"dark"` or `"light"`, case-insensitive).
    #[must_use]
    pub fn from_label(label: &str) -> Option<Self> {
        if label.eq_ignore_ascii_case("dark") {
            Some(Self::Dark)
        } else if label.eq_ignore_ascii_case("light") {
            Some(Self::Light)
        } else {
            None
        }
    }

    /// Maps an XDG Settings Portal `color-scheme` integer (`1` = dark, `0`/`2` = light).
    #[must_use]
    pub const fn from_portal_code(code: u32) -> Self {
        if code == 1 { Self::Dark } else { Self::Light }
    }
}

/// Operating system contrast preference.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ContrastPreference {
    /// Standard contrast.
    #[default]
    Standard,
    /// High contrast.
    High,
}

impl ContrastPreference {
    /// Returns the string representation matching `ttunlov:app/theme`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Standard => "standard",
            Self::High => "high",
        }
    }

    /// Parses a string value (`"high"` or `"standard"`, case-insensitive).
    #[must_use]
    pub fn from_label(label: &str) -> Option<Self> {
        if label.eq_ignore_ascii_case("high") {
            Some(Self::High)
        } else if label.eq_ignore_ascii_case("standard") {
            Some(Self::Standard)
        } else {
            None
        }
    }

    /// Maps an XDG Settings Portal `contrast` integer (`1` = high, `0` = standard).
    #[must_use]
    pub const fn from_portal_code(code: u32) -> Self {
        if code == 1 {
            Self::High
        } else {
            Self::Standard
        }
    }
}

/// Snapshot of operating system appearance and accessibility preferences.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SystemThemeSnapshot {
    /// Active OS color scheme (`"light"` or `"dark"`).
    pub color_scheme: ColorScheme,
    /// Active OS contrast preference (`"standard"` or `"high"`).
    pub contrast: ContrastPreference,
    /// Whether the user has enabled reduced-motion accessibility preferences.
    pub reduced_motion: bool,
    /// Normalized lowercase `#rrggbb` accent color when exposed by the OS.
    pub accent_color: Option<String>,
}

impl SystemThemeSnapshot {
    /// Returns `true` when the active color scheme is dark.
    #[must_use]
    pub const fn is_dark(&self) -> bool {
        matches!(self.color_scheme, ColorScheme::Dark)
    }

    /// Converts this snapshot into its JSON representation matching `ttunlov:app/theme`.
    #[must_use]
    pub fn to_json(&self) -> Value {
        json!({
            "colorScheme": self.color_scheme.as_str(),
            "contrast": self.contrast.as_str(),
            "reducedMotion": self.reduced_motion,
            "accentColor": self.accent_color,
        })
    }
}

/// Normalizes normalized floating-point RGB channels (`0.0..=1.0`) to lowercase `#rrggbb`.
///
/// Out-of-range finite channels are clamped to `[0.0, 1.0]`. Returns `None` if any channel is `NaN`.
#[must_use]
pub fn normalize_rgb_tuple_to_hex(red: f64, green: f64, blue: f64) -> Option<String> {
    if !red.is_finite() || !green.is_finite() || !blue.is_finite() {
        return None;
    }
    let red_byte = unit_channel_to_byte(red);
    let green_byte = unit_channel_to_byte(green);
    let blue_byte = unit_channel_to_byte(blue);
    Some(format!("#{red_byte:02x}{green_byte:02x}{blue_byte:02x}"))
}

#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "channel is clamped to 0.0..=1.0 before scaling to 0..=255"
)]
fn unit_channel_to_byte(channel: f64) -> u8 {
    (channel.clamp(0.0, 1.0) * 255.0).round() as u8
}

/// Parses a JSON patch object into a [`SystemThemeSnapshot`], filling omitted fields from `base`.
///
/// Accent color hex formatting/normalization is performed on the TypeScript side.
#[must_use]
pub fn apply_theme_json_patch(base: &SystemThemeSnapshot, value: &Value) -> SystemThemeSnapshot {
    let mut updated = base.clone();
    let Some(object) = value.as_object() else {
        return updated;
    };
    if let Some(raw_scheme) = object.get("colorScheme").and_then(Value::as_str)
        && let Some(parsed_scheme) = ColorScheme::from_label(raw_scheme)
    {
        updated.color_scheme = parsed_scheme;
    }
    if let Some(raw_contrast) = object.get("contrast").and_then(Value::as_str)
        && let Some(parsed_contrast) = ContrastPreference::from_label(raw_contrast)
    {
        updated.contrast = parsed_contrast;
    }
    if let Some(reduced_motion) = object.get("reducedMotion").and_then(Value::as_bool) {
        updated.reduced_motion = reduced_motion;
    }
    if let Some(accent_value) = object.get("accentColor") {
        if accent_value.is_null() {
            updated.accent_color = None;
        } else if let Some(raw_accent) = accent_value.as_str() {
            updated.accent_color = Some(raw_accent.to_owned());
        }
    }
    updated
}

#[derive(Default)]
struct ThemeObserverState {
    is_observing: bool,
    current_theme: Option<SystemThemeSnapshot>,
}

static THEME_EVENT_QUEUE: JsEventQueue = JsEventQueue::new(UI_THEME_WAKE_BINDING);
static THEME_OBSERVER_STATE: OnceLock<Mutex<ThemeObserverState>> = OnceLock::new();
static THEME_EVENT_SEQUENCE: AtomicU64 = AtomicU64::new(1);
static THEME_OBSERVER_STARTED: AtomicBool = AtomicBool::new(false);

fn observer_state() -> &'static Mutex<ThemeObserverState> {
    THEME_OBSERVER_STATE.get_or_init(|| Mutex::new(ThemeObserverState::default()))
}

fn query_platform_theme() -> SystemThemeSnapshot {
    #[cfg(target_os = "linux")]
    {
        linux::query_linux_theme()
    }
    #[cfg(not(target_os = "linux"))]
    {
        SystemThemeSnapshot::default()
    }
}

fn start_platform_theme_observer(on_change: Box<dyn Fn(SystemThemeSnapshot) + Send + Sync>) {
    #[cfg(target_os = "linux")]
    {
        linux::start_linux_theme_observer(on_change);
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = on_change;
    }
}

fn read_control_file_theme(base: &SystemThemeSnapshot) -> Option<SystemThemeSnapshot> {
    if !(cfg!(test) || ttunlov_host_runtime::are_dev_features_enabled()) {
        return None;
    }
    let path = std::env::var(THEME_CONTROL_FILE_ENVIRONMENT_VARIABLE).ok()?;
    let contents = fs::read_to_string(path).ok()?;
    let parsed: Value = serde_json::from_str(&contents).ok()?;
    Some(apply_theme_json_patch(base, &parsed))
}

fn ensure_background_observer_started() {
    if THEME_OBSERVER_STARTED.swap(true, Ordering::AcqRel) {
        return;
    }

    if (cfg!(test) || ttunlov_host_runtime::are_dev_features_enabled())
        && let Ok(control_file_path) = std::env::var(THEME_CONTROL_FILE_ENVIRONMENT_VARIABLE)
        && !control_file_path.is_empty()
    {
        spawn_control_file_watcher(control_file_path);
        return;
    }

    start_platform_theme_observer(Box::new(|updated_theme| {
        let _ = apply_system_theme_update(&updated_theme);
    }));
}

fn spawn_control_file_watcher(control_file_path: String) {
    let _ = std::thread::Builder::new()
        .name("ttunlov-theme-control-file".to_owned())
        .spawn(move || {
            let mut last_contents = fs::read_to_string(&control_file_path).ok();
            loop {
                std::thread::sleep(CONTROL_FILE_POLL_INTERVAL);
                let current_contents = fs::read_to_string(&control_file_path).ok();
                if current_contents == last_contents {
                    continue;
                }
                last_contents.clone_from(&current_contents);
                if let Some(raw_json) = current_contents
                    && let Ok(parsed) = serde_json::from_str::<Value>(&raw_json)
                {
                    let base = lock_unpoisoned(observer_state())
                        .current_theme
                        .clone()
                        .unwrap_or_default();
                    let next_theme = apply_theme_json_patch(&base, &parsed);
                    let _ = apply_system_theme_update(&next_theme);
                }
            }
        });
}

/// Synchronously reads the current OS theme and synchronizes Blitz `stylo` media state.
#[must_use]
pub fn get_system_theme() -> SystemThemeSnapshot {
    let current = {
        let cached = lock_unpoisoned(observer_state()).current_theme.clone();
        let base = cached.clone().unwrap_or_else(query_platform_theme);
        let resolved = read_control_file_theme(&base).unwrap_or(base);
        lock_unpoisoned(observer_state()).current_theme = Some(resolved.clone());
        resolved
    };
    notify_system_media_state(current.is_dark(), current.reduced_motion);
    current
}

/// Enables the passive system-theme change observer without incrementing host active handles.
pub fn subscribe_theme_change() {
    ensure_background_observer_started();
    lock_unpoisoned(observer_state()).is_observing = true;
}

/// Disables the passive system-theme change observer.
pub fn unsubscribe_theme_change() {
    lock_unpoisoned(observer_state()).is_observing = false;
}

/// Drains all queued system-theme change events as a JSON array string (`"[]"` when empty).
#[must_use]
pub fn drain_theme_events_json() -> String {
    THEME_EVENT_QUEUE.drain_json_array()
}

/// Updates the cached theme, propagates `(is_dark, reduced_motion)` into Blitz `stylo`,
/// queues change events for passive subscribers, and wakes the JS runtime.
pub fn apply_system_theme_update(updated_theme: &SystemThemeSnapshot) -> bool {
    let is_observing = {
        let mut state = lock_unpoisoned(observer_state());
        state.current_theme = Some(updated_theme.clone());
        state.is_observing
    };

    notify_system_media_state(updated_theme.is_dark(), updated_theme.reduced_motion);

    if is_observing {
        let sequence = THEME_EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let event_payload = json!({
            "type": "theme_change",
            "theme": updated_theme.to_json(),
        });
        let wake_notifier = current_js_wake_notifier();
        THEME_EVENT_QUEUE.push_serialized(
            wake_notifier.as_ref(),
            event_payload.to_string(),
            sequence,
        );
    }
    is_observing
}

define_host_channel!(
    register_fn = ttunlov_register_app_theme,
    binding_name = c"app_theme_call",
    handler = handle_app_theme_request,
    event_queue = &THEME_EVENT_QUEUE,
    main_thread_only = ("ThemeError", "ttunlov:app/theme"),
);

fn handle_app_theme_request(request: &mut RpcRequest<'_>) -> RpcResult {
    let response = match request.operation {
        "get_system_theme" => get_system_theme().to_json(),
        "subscribe_theme_change" => {
            subscribe_theme_change();
            json!({ "subscribed": true })
        }
        "unsubscribe_theme_change" => {
            unsubscribe_theme_change();
            json!({ "subscribed": false })
        }
        other => {
            return Err(InteropError::type_error(format!(
                "Unknown app_theme_call operation '{other}'"
            )));
        }
    };

    Ok(response)
}

#[cfg(test)]
mod tests;
