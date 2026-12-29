//! Navigator OS integrations and desktop `Notification` backend for `ttunlov` runtimes.
//!
//! Provides a pure-Rust, zero-GTK Linux `x86-64` backend with passive event monitoring so
//! background D-Bus observers never keep the host event loop alive. All operations degrade
//! gracefully in headless CI environments (in-process clipboard fallback, desktop AC battery
//! defaults, headless wake lock tracking, and synthetic `"show"` notification lifecycle).

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ttunlov_host_runtime::{JsEventQueue, current_js_wake_notifier, lock_unpoisoned};
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, define_host_channel};

/// Native wake binding invoked via `JsWakeNotifier` when navigator or notification events arrive.
pub const WEB_NAVIGATOR_WAKE_BINDING: &str = "__ttunlov_web_navigator_wake";

/// Environment variable overriding `navigator.onLine` for deterministic testing (`"1"`/`"true"` or `"0"`/`"false"`).
pub const ONLINE_OVERRIDE_ENVIRONMENT_VARIABLE: &str = "TTUNLOV_TEST_NAVIGATOR_ONLINE";

/// Default BCP 47 locale tag returned when no OS locale environment variable is valid.
pub const DEFAULT_LOCALE: &str = "en-US";

const DEFAULT_APPLICATION_NAME: &str = "ttunlov";
const DEFAULT_WAKE_LOCK_REASON: &str = "Screen wake lock requested";
const SYSFS_NET_DIRECTORY: &str = "/sys/class/net";
const SYSFS_POWER_SUPPLY_DIRECTORY: &str = "/sys/class/power_supply";

static NAVIGATOR_EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WEB_NAVIGATOR_WAKE_BINDING);
static GLOBAL_NAVIGATOR_SERVICE: OnceLock<NavigatorService> = OnceLock::new();

/// Error alias kept private; navigator uses `InteropError`.
fn enqueue_navigator_event(event: &NavigatorEvent) {
    if let Ok(serialized) = serde_json::to_string(event) {
        let wake_notifier = current_js_wake_notifier();
        NAVIGATOR_EVENT_QUEUE.push_serialized(wake_notifier.as_ref(), serialized, 0);
    }
}

/// Battery status snapshot matching the W3C Battery Status API.
///
/// `None` for `charging_time` or `discharging_time` serializes as JSON `null`, which the
/// JavaScript stdlib maps to `Infinity`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryStatus {
    /// `true` when the device is currently charging or running on AC power without a battery.
    pub charging: bool,
    /// Seconds until fully charged (`Some(0.0)` when full or AC-only, `None` when unknown).
    pub charging_time: Option<f64>,
    /// Seconds until empty (`None` when charging or AC-only).
    pub discharging_time: Option<f64>,
    /// Normalized battery charge level in `0.0..=1.0`.
    pub level: f64,
}

/// Normalized ordered locale preferences matching `navigator.language` and `navigator.languages`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalePreferences {
    /// Primary BCP 47 locale tag.
    pub language: String,
    /// Ordered list of preferred BCP 47 locale tags.
    pub languages: Vec<String>,
}

/// Initial navigator capability snapshot returned during JS runtime bootstrap.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NavigatorSnapshot {
    /// Number of logical CPU cores available.
    pub hardware_concurrency: usize,
    /// Current network reachability state.
    pub on_line: bool,
    /// Primary BCP 47 locale tag.
    pub language: String,
    /// Ordered preferred BCP 47 locale tags.
    pub languages: Vec<String>,
}

/// Notification presentation request passed to a [`NotificationBackend`].
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationRequest {
    /// Runtime-unique notification identifier.
    pub id: u64,
    /// Notification heading text.
    pub title: String,
    /// Notification body text.
    pub body: String,
    /// Optional icon URL or path.
    pub icon: String,
    /// Deduplication tag replacing prior notifications with the same tag.
    pub tag: String,
    /// Optional BCP 47 language tag.
    pub lang: String,
    /// Text direction hint (`"auto"`, `"ltr"`, or `"rtl"`).
    pub dir: String,
    /// Whether the notification should remain visible until dismissed by the user.
    pub require_interaction: bool,
    /// Whether sound/vibration should be suppressed.
    pub silent: Option<bool>,
}

/// Event delivered asynchronously from platform backends to the JavaScript host thread.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum NavigatorEvent {
    /// Network transitioned to online.
    Online,
    /// Network transitioned to offline.
    Offline,
    /// OS locale preferences changed.
    #[serde(rename = "languagechange")]
    LanguageChange {
        /// Updated primary BCP 47 locale tag.
        language: String,
        /// Updated ordered BCP 47 locale tags.
        languages: Vec<String>,
    },
    /// A screen wake lock sentinel was released.
    #[serde(rename = "wakelockrelease")]
    WakeLockRelease {
        /// Identifier of the released wake lock sentinel.
        id: u64,
    },
    /// Lifecycle event for an active notification.
    Notification {
        /// Runtime-unique notification identifier.
        id: u64,
        /// Event name (`"show"`, `"click"`, `"close"`, or `"error"`).
        event: String,
        /// Optional diagnostic message for `"error"` events.
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
}

/// Platform abstraction trait for `navigator` OS integrations.
///
/// Phase 8 will add Windows, macOS, Android, and iOS implementations alongside Linux.
pub(crate) trait NavigatorBackend: Send + Sync {
    /// Returns the number of logical CPU cores available on the host.
    fn hardware_concurrency(&self) -> usize;

    /// Returns the current network reachability state.
    fn is_online(&self) -> bool;

    /// Returns the current normalized BCP 47 locale preferences.
    fn locale_preferences(&self) -> LocalePreferences;

    /// Reads plain text from the OS clipboard or headless fallback buffer.
    fn read_clipboard_text(&self) -> Result<String, InteropError>;

    /// Writes plain text to the OS clipboard or headless fallback buffer.
    fn write_clipboard_text(&self, text: &str) -> Result<(), InteropError>;

    /// Requests a screen wake lock, returning a platform cookie when supported.
    fn acquire_screen_wake_lock(&self, application_name: &str, reason: &str) -> Option<u32>;

    /// Releases a previously acquired screen wake lock cookie.
    fn release_screen_wake_lock(&self, cookie: u32);

    /// Queries the host battery status or returns desktop AC defaults.
    fn query_battery(&self) -> BatteryStatus;

    /// Starts passive background observers that never hold active event-loop handles.
    fn start_passive_observers(&self, on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>);
}

/// Platform abstraction trait for desktop and mobile notifications.
///
/// Phase 8 will add Windows, macOS, Android, and iOS implementations alongside Linux.
pub(crate) trait NotificationBackend: Send + Sync {
    /// Presents a notification and returns a platform notification ID when supported.
    fn show_notification(
        &self,
        request: &NotificationRequest,
        on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>,
    ) -> Option<u32>;

    /// Closes a previously shown notification identified by its platform ID.
    fn close_notification(&self, platform_identifier: u32);
}

/// Returns deterministic desktop AC battery defaults (`charging: true`, `level: 1.0`,
/// `chargingTime: 0`, `dischargingTime: null` -> `Infinity` in JavaScript).
#[must_use]
pub const fn desktop_ac_battery_status() -> BatteryStatus {
    BatteryStatus {
        charging: true,
        charging_time: Some(0.0),
        discharging_time: None,
        level: 1.0,
    }
}

/// Normalizes a POSIX locale string (for example, `"en_US.UTF-8"` or `"fr_CA.utf8@euro"`)
/// into a BCP 47 language tag (for example, `"en-US"` or `"fr-CA"`).
///
/// Returns `None` for empty strings and non-regional POSIX placeholders (`"C"`, `"POSIX"`).
#[must_use]
pub fn normalize_posix_locale_to_bcp47(raw_locale: &str) -> Option<String> {
    let trimmed = raw_locale.trim();
    if trimmed.is_empty() {
        return None;
    }
    let without_modifier = trimmed.split('@').next().unwrap_or(trimmed);
    let without_encoding = without_modifier
        .split('.')
        .next()
        .unwrap_or(without_modifier);
    let candidate = without_encoding.trim();
    if candidate.is_empty()
        || candidate.eq_ignore_ascii_case("c")
        || candidate.eq_ignore_ascii_case("posix")
    {
        return None;
    }

    let replaced = candidate.replace('_', "-");
    let mut normalized_parts: Vec<String> = Vec::new();
    for (part_index, segment) in replaced.split('-').enumerate() {
        if segment.is_empty() {
            continue;
        }
        if part_index == 0 {
            normalized_parts.push(segment.to_ascii_lowercase());
        } else if segment.len() == 2 && segment.bytes().all(|byte| byte.is_ascii_alphabetic()) {
            normalized_parts.push(segment.to_ascii_uppercase());
        } else if segment.len() == 4 && segment.bytes().all(|byte| byte.is_ascii_alphabetic()) {
            let mut script_chars = segment.chars();
            let mut formatted = String::with_capacity(4);
            if let Some(first_character) = script_chars.next() {
                formatted.push(first_character.to_ascii_uppercase());
            }
            for remaining_character in script_chars {
                formatted.push(remaining_character.to_ascii_lowercase());
            }
            normalized_parts.push(formatted);
        } else {
            normalized_parts.push(segment.to_ascii_lowercase());
        }
    }

    if normalized_parts.is_empty() {
        None
    } else {
        Some(normalized_parts.join("-"))
    }
}

/// Builds normalized [`LocalePreferences`] from standard POSIX environment variable values.
///
/// Precedence follows GNU gettext conventions: `LC_ALL`, `LC_MESSAGES`, `LANG`, followed by
/// colon-separated entries in `LANGUAGE`. Falls back to `["en-US"]` when no valid tag exists.
#[must_use]
pub fn parse_locale_preferences_from_values(
    lc_all: Option<&str>,
    lc_messages: Option<&str>,
    lang: Option<&str>,
    language_list: Option<&str>,
) -> LocalePreferences {
    let mut ordered_languages: Vec<String> = Vec::new();

    for candidate in [lc_all, lc_messages, lang].into_iter().flatten() {
        if let Some(normalized) = normalize_posix_locale_to_bcp47(candidate) {
            push_unique(&mut ordered_languages, normalized);
            break;
        }
    }

    if let Some(colon_list) = language_list {
        for entry in colon_list.split(':') {
            if let Some(normalized) = normalize_posix_locale_to_bcp47(entry) {
                push_unique(&mut ordered_languages, normalized);
            }
        }
    }

    if ordered_languages.is_empty() {
        ordered_languages.push(DEFAULT_LOCALE.to_owned());
    }

    let primary_language = ordered_languages[0].clone();
    LocalePreferences {
        language: primary_language,
        languages: ordered_languages,
    }
}

fn push_unique(target: &mut Vec<String>, candidate: String) {
    if !target
        .iter()
        .any(|existing| existing.eq_ignore_ascii_case(&candidate))
    {
        target.push(candidate);
    }
}

/// Parses Linux sysfs battery fields into a [`BatteryStatus`].
#[must_use]
pub fn parse_linux_battery_status(
    raw_status: Option<&str>,
    capacity_percent: Option<f64>,
    energy_now: Option<f64>,
    energy_full: Option<f64>,
    power_now: Option<f64>,
) -> BatteryStatus {
    let normalized_status = raw_status.map_or("unknown", str::trim).to_ascii_lowercase();
    let is_charging = matches!(
        normalized_status.as_str(),
        "charging" | "full" | "not charging"
    );

    let level = if let Some(percent) = capacity_percent
        && percent.is_finite()
    {
        (percent / 100.0).clamp(0.0, 1.0)
    } else if let (Some(current), Some(full)) = (energy_now, energy_full)
        && current.is_finite()
        && full.is_finite()
        && full > 0.0
    {
        (current / full).clamp(0.0, 1.0)
    } else {
        1.0
    };

    let (charging_time, discharging_time) = if normalized_status == "full"
        || level >= 1.0 && is_charging
    {
        (Some(0.0), None)
    } else if is_charging {
        let seconds_to_full = match (energy_now, energy_full, power_now) {
            (Some(current), Some(full), Some(power))
                if current.is_finite() && full.is_finite() && power.is_finite() && power > 0.0 =>
            {
                Some(((full - current).max(0.0) / power) * 3600.0)
            }
            _ => None,
        };
        (seconds_to_full, None)
    } else if normalized_status == "discharging" {
        let seconds_to_empty = match (energy_now, power_now) {
            (Some(current), Some(power))
                if current.is_finite() && power.is_finite() && power > 0.0 =>
            {
                Some((current.max(0.0) / power) * 3600.0)
            }
            _ => None,
        };
        (None, seconds_to_empty)
    } else {
        (Some(0.0), None)
    };

    BatteryStatus {
        charging: is_charging,
        charging_time,
        discharging_time,
        level,
    }
}

/// Checks whether any non-loopback interface inside `net_directory` reports `operstate == "up"`.
#[must_use]
pub fn is_sysfs_net_directory_online(net_directory: &Path) -> bool {
    let Ok(entries) = fs::read_dir(net_directory) else {
        return true;
    };
    let mut found_non_loopback_interface = false;
    for entry_result in entries {
        let Ok(entry) = entry_result else {
            continue;
        };
        let interface_name = entry.file_name();
        if interface_name == "lo" {
            continue;
        }
        found_non_loopback_interface = true;
        let operstate_path = entry.path().join("operstate");
        let Ok(raw_state) = fs::read_to_string(operstate_path) else {
            continue;
        };
        if raw_state.trim().eq_ignore_ascii_case("up") {
            return true;
        }
    }
    !found_non_loopback_interface
}

fn parse_online_override_text(raw: &str) -> Option<bool> {
    let trimmed = raw.trim();
    if trimmed.eq_ignore_ascii_case("1") || trimmed.eq_ignore_ascii_case("true") {
        Some(true)
    } else if trimmed.eq_ignore_ascii_case("0") || trimmed.eq_ignore_ascii_case("false") {
        Some(false)
    } else {
        None
    }
}

fn read_environment_locale_preferences() -> LocalePreferences {
    let lc_all = std::env::var("LC_ALL").ok();
    let lc_messages = std::env::var("LC_MESSAGES").ok();
    let lang = std::env::var("LANG").ok();
    let language_list = std::env::var("LANGUAGE").ok();
    parse_locale_preferences_from_values(
        lc_all.as_deref(),
        lc_messages.as_deref(),
        lang.as_deref(),
        language_list.as_deref(),
    )
}

fn read_sysfs_f64(path: &Path) -> Option<f64> {
    let content = fs::read_to_string(path).ok()?;
    content.trim().parse::<f64>().ok()
}

fn query_linux_sysfs_battery(power_supply_directory: &Path) -> BatteryStatus {
    let Ok(entries) = fs::read_dir(power_supply_directory) else {
        return desktop_ac_battery_status();
    };
    for entry_result in entries {
        let Ok(entry) = entry_result else {
            continue;
        };
        let file_name = entry.file_name();
        let name_lossy = file_name.to_string_lossy();
        if !name_lossy.starts_with("BAT") {
            continue;
        }
        let battery_path = entry.path();
        let status = fs::read_to_string(battery_path.join("status")).ok();
        let capacity = read_sysfs_f64(&battery_path.join("capacity"));
        let energy_now = read_sysfs_f64(&battery_path.join("energy_now"))
            .or_else(|| read_sysfs_f64(&battery_path.join("charge_now")));
        let energy_full = read_sysfs_f64(&battery_path.join("energy_full"))
            .or_else(|| read_sysfs_f64(&battery_path.join("charge_full")));
        let power_now = read_sysfs_f64(&battery_path.join("power_now"))
            .or_else(|| read_sysfs_f64(&battery_path.join("current_now")));
        return parse_linux_battery_status(
            status.as_deref(),
            capacity,
            energy_now,
            energy_full,
            power_now,
        );
    }
    desktop_ac_battery_status()
}

#[cfg(target_os = "linux")]
mod linux {
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    use zbus::export::ordered_stream::OrderedStreamExt;
    use zbus::zvariant::Value as ZValue;

    use crate::{
        BatteryStatus, InteropError, LocalePreferences, NavigatorBackend, NavigatorEvent,
        NotificationBackend, NotificationRequest, SYSFS_NET_DIRECTORY,
        SYSFS_POWER_SUPPLY_DIRECTORY, is_sysfs_net_directory_online, lock_unpoisoned,
        query_linux_sysfs_battery, read_environment_locale_preferences,
    };

    const SCREENSAVER_DESTINATION: &str = "org.freedesktop.ScreenSaver";
    const SCREENSAVER_OBJECT_PATH: &str = "/org/freedesktop/ScreenSaver";
    const SCREENSAVER_INTERFACE: &str = "org.freedesktop.ScreenSaver";

    const NOTIFICATIONS_DESTINATION: &str = "org.freedesktop.Notifications";
    const NOTIFICATIONS_OBJECT_PATH: &str = "/org/freedesktop/Notifications";
    const NOTIFICATIONS_INTERFACE: &str = "org.freedesktop.Notifications";

    const NETWORK_MANAGER_DESTINATION: &str = "org.freedesktop.NetworkManager";
    const NETWORK_MANAGER_OBJECT_PATH: &str = "/org/freedesktop/NetworkManager";
    const NETWORK_MANAGER_INTERFACE: &str = "org.freedesktop.NetworkManager";

    const LOCALE1_DESTINATION: &str = "org.freedesktop.locale1";
    const LOCALE1_OBJECT_PATH: &str = "/org/freedesktop/locale1";
    const PROPERTIES_INTERFACE: &str = "org.freedesktop.DBus.Properties";

    /// Pure-Rust, zero-GTK Linux navigator backend.
    pub(crate) struct LinuxNavigatorBackend {
        clipboard_fallback: Mutex<String>,
    }

    impl LinuxNavigatorBackend {
        pub(crate) const fn new() -> Self {
            Self {
                clipboard_fallback: Mutex::new(String::new()),
            }
        }
    }

    impl NavigatorBackend for LinuxNavigatorBackend {
        fn hardware_concurrency(&self) -> usize {
            std::thread::available_parallelism().map_or(1, usize::from)
        }

        fn is_online(&self) -> bool {
            is_sysfs_net_directory_online(std::path::Path::new(SYSFS_NET_DIRECTORY))
        }

        fn locale_preferences(&self) -> LocalePreferences {
            read_environment_locale_preferences()
        }

        fn read_clipboard_text(&self) -> Result<String, InteropError> {
            // In headless environments (or until a full Wayland/X11 selection owner is wired),
            // serve the in-process clipboard buffer so read/write round-trips cleanly.
            Ok(lock_unpoisoned(&self.clipboard_fallback).clone())
        }

        fn write_clipboard_text(&self, text: &str) -> Result<(), InteropError> {
            text.clone_into(&mut lock_unpoisoned(&self.clipboard_fallback));
            Ok(())
        }

        fn acquire_screen_wake_lock(&self, application_name: &str, reason: &str) -> Option<u32> {
            let app_name = application_name.to_owned();
            let reason_text = reason.to_owned();
            ttunlov_host_runtime::linux_dbus::block_on_dbus(async move {
                let connection = ttunlov_host_runtime::linux_dbus::session_connection()
                    .await
                    .ok()?;
                let proxy = zbus::Proxy::new(
                    &connection,
                    SCREENSAVER_DESTINATION,
                    SCREENSAVER_OBJECT_PATH,
                    SCREENSAVER_INTERFACE,
                )
                .await
                .ok()?;
                proxy
                    .call::<_, _, u32>("Inhibit", &(app_name, reason_text))
                    .await
                    .ok()
            })
            .ok()
            .flatten()
        }

        fn release_screen_wake_lock(&self, cookie: u32) {
            let _ = ttunlov_host_runtime::linux_dbus::block_on_dbus(async move {
                let Ok(connection) = ttunlov_host_runtime::linux_dbus::session_connection().await
                else {
                    return;
                };
                let Ok(proxy) = zbus::Proxy::new(
                    &connection,
                    SCREENSAVER_DESTINATION,
                    SCREENSAVER_OBJECT_PATH,
                    SCREENSAVER_INTERFACE,
                )
                .await
                else {
                    return;
                };
                let _ = proxy.call::<_, _, ()>("UnInhibit", &(cookie,)).await;
            });
        }

        fn query_battery(&self) -> BatteryStatus {
            query_linux_sysfs_battery(std::path::Path::new(SYSFS_POWER_SUPPLY_DIRECTORY))
        }

        fn start_passive_observers(&self, on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>) {
            ttunlov_host_runtime::linux_dbus::spawn_dbus_observer(watch_network_manager_async(
                Arc::clone(&on_event),
            ));
            ttunlov_host_runtime::linux_dbus::spawn_dbus_observer(watch_locale1_async(on_event));
        }
    }

    async fn watch_network_manager_async(on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>) {
        let Ok(connection) = ttunlov_host_runtime::linux_dbus::system_connection().await else {
            return;
        };
        let Ok(proxy) = zbus::Proxy::new(
            &connection,
            NETWORK_MANAGER_DESTINATION,
            NETWORK_MANAGER_OBJECT_PATH,
            NETWORK_MANAGER_INTERFACE,
        )
        .await
        else {
            return;
        };
        let Ok(mut signal_stream) = proxy.receive_signal("StateChanged").await else {
            return;
        };
        let mut last_online =
            is_sysfs_net_directory_online(std::path::Path::new(SYSFS_NET_DIRECTORY));
        while let Some(_message) = signal_stream.next().await {
            let current_online =
                is_sysfs_net_directory_online(std::path::Path::new(SYSFS_NET_DIRECTORY));
            if current_online != last_online {
                last_online = current_online;
                on_event(if current_online {
                    NavigatorEvent::Online
                } else {
                    NavigatorEvent::Offline
                });
            }
        }
    }

    async fn watch_locale1_async(on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>) {
        let Ok(connection) = ttunlov_host_runtime::linux_dbus::system_connection().await else {
            return;
        };
        let Ok(proxy) = zbus::Proxy::new(
            &connection,
            LOCALE1_DESTINATION,
            LOCALE1_OBJECT_PATH,
            PROPERTIES_INTERFACE,
        )
        .await
        else {
            return;
        };
        let Ok(mut signal_stream) = proxy.receive_signal("PropertiesChanged").await else {
            return;
        };
        let mut last_preferences = read_environment_locale_preferences();
        while let Some(_message) = signal_stream.next().await {
            let current_preferences = read_environment_locale_preferences();
            if current_preferences != last_preferences {
                last_preferences = current_preferences.clone();
                on_event(NavigatorEvent::LanguageChange {
                    language: current_preferences.language,
                    languages: current_preferences.languages,
                });
            }
        }
    }

    /// Pure-Rust Linux desktop notification backend using `org.freedesktop.Notifications`.
    pub(crate) struct LinuxNotificationBackend;

    impl LinuxNotificationBackend {
        pub(crate) const fn new() -> Self {
            Self
        }
    }

    impl NotificationBackend for LinuxNotificationBackend {
        fn show_notification(
            &self,
            request: &NotificationRequest,
            on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>,
        ) -> Option<u32> {
            let request_id = request.id;
            let title = request.title.clone();
            let body = request.body.clone();
            let icon = request.icon.clone();
            let silent = request.silent.unwrap_or(false);
            let require_interaction = request.require_interaction;

            let platform_id = ttunlov_host_runtime::linux_dbus::block_on_dbus(async move {
                let connection = ttunlov_host_runtime::linux_dbus::session_connection()
                    .await
                    .ok()?;
                let proxy = zbus::Proxy::new(
                    &connection,
                    NOTIFICATIONS_DESTINATION,
                    NOTIFICATIONS_OBJECT_PATH,
                    NOTIFICATIONS_INTERFACE,
                )
                .await
                .ok()?;
                let actions: Vec<&str> = Vec::new();
                let mut hints: HashMap<&str, ZValue<'_>> = HashMap::new();
                if silent {
                    hints.insert("suppress-sound", ZValue::Bool(true));
                }
                let expire_timeout: i32 = if require_interaction { 0 } else { -1 };
                proxy
                    .call::<_, _, u32>(
                        "Notify",
                        &(
                            crate::DEFAULT_APPLICATION_NAME,
                            0u32,
                            icon.as_str(),
                            title.as_str(),
                            body.as_str(),
                            actions,
                            hints,
                            expire_timeout,
                        ),
                    )
                    .await
                    .ok()
            })
            .ok()
            .flatten();

            if platform_id.is_some() {
                on_event(NavigatorEvent::Notification {
                    id: request_id,
                    event: "show".to_owned(),
                    message: None,
                });
            }
            platform_id
        }

        fn close_notification(&self, platform_identifier: u32) {
            let _ = ttunlov_host_runtime::linux_dbus::block_on_dbus(async move {
                let Ok(connection) = ttunlov_host_runtime::linux_dbus::session_connection().await
                else {
                    return;
                };
                let Ok(proxy) = zbus::Proxy::new(
                    &connection,
                    NOTIFICATIONS_DESTINATION,
                    NOTIFICATIONS_OBJECT_PATH,
                    NOTIFICATIONS_INTERFACE,
                )
                .await
                else {
                    return;
                };
                let _ = proxy
                    .call::<_, _, ()>("CloseNotification", &(platform_identifier,))
                    .await;
            });
        }
    }
}

#[cfg(not(target_os = "linux"))]
mod fallback {
    use std::sync::{Arc, Mutex};

    use crate::{
        BatteryStatus, InteropError, LocalePreferences, NavigatorBackend, NavigatorEvent,
        NotificationBackend, NotificationRequest, desktop_ac_battery_status, lock_unpoisoned,
        read_environment_locale_preferences,
    };

    pub(crate) struct FallbackNavigatorBackend {
        clipboard_buffer: Mutex<String>,
    }

    impl FallbackNavigatorBackend {
        pub(crate) const fn new() -> Self {
            Self {
                clipboard_buffer: Mutex::new(String::new()),
            }
        }
    }

    impl NavigatorBackend for FallbackNavigatorBackend {
        fn hardware_concurrency(&self) -> usize {
            std::thread::available_parallelism().map_or(1, usize::from)
        }

        fn is_online(&self) -> bool {
            true
        }

        fn locale_preferences(&self) -> LocalePreferences {
            read_environment_locale_preferences()
        }

        fn read_clipboard_text(&self) -> Result<String, InteropError> {
            Ok(lock_unpoisoned(&self.clipboard_buffer).clone())
        }

        fn write_clipboard_text(&self, text: &str) -> Result<(), InteropError> {
            *lock_unpoisoned(&self.clipboard_buffer) = text.to_owned();
            Ok(())
        }

        fn acquire_screen_wake_lock(&self, _application_name: &str, _reason: &str) -> Option<u32> {
            None
        }

        fn release_screen_wake_lock(&self, _cookie: u32) {}

        fn query_battery(&self) -> BatteryStatus {
            desktop_ac_battery_status()
        }

        fn start_passive_observers(&self, _on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>) {}
    }

    pub(crate) struct FallbackNotificationBackend;

    impl FallbackNotificationBackend {
        pub(crate) const fn new() -> Self {
            Self
        }
    }

    impl NotificationBackend for FallbackNotificationBackend {
        fn show_notification(
            &self,
            _request: &NotificationRequest,
            _on_event: Arc<dyn Fn(NavigatorEvent) + Send + Sync>,
        ) -> Option<u32> {
            None
        }

        fn close_notification(&self, _platform_identifier: u32) {}
    }
}

struct ActiveWakeLock {
    platform_cookie: Option<u32>,
}

struct ActiveNotification {
    tag: String,
    platform_identifier: Option<u32>,
}

struct ServiceState {
    online_override: Option<bool>,
    locale_override: Option<LocalePreferences>,
    active_wake_locks: BTreeMap<u64, ActiveWakeLock>,
    active_notifications: BTreeMap<u64, ActiveNotification>,
}

/// Thread-safe coordinator backing `globalThis.navigator` and `globalThis.Notification`.
pub(crate) struct NavigatorService {
    backend: Box<dyn NavigatorBackend>,
    notifications: Box<dyn NotificationBackend>,
    next_identifier: AtomicU64,
    state: Mutex<ServiceState>,
}

impl NavigatorService {
    fn new(
        backend: Box<dyn NavigatorBackend>,
        notifications: Box<dyn NotificationBackend>,
    ) -> Self {
        let env_online_override =
            if cfg!(test) || ttunlov_host_runtime::are_dev_features_enabled() {
                std::env::var(ONLINE_OVERRIDE_ENVIRONMENT_VARIABLE)
                    .ok()
                    .and_then(|value| parse_online_override_text(&value))
            } else {
                None
            };
        Self {
            backend,
            notifications,
            next_identifier: AtomicU64::new(1),
            state: Mutex::new(ServiceState {
                online_override: env_online_override,
                locale_override: None,
                active_wake_locks: BTreeMap::new(),
                active_notifications: BTreeMap::new(),
            }),
        }
    }

    fn allocate_identifier(&self) -> u64 {
        self.next_identifier.fetch_add(1, Ordering::Relaxed)
    }

    fn emit_event(event: &NavigatorEvent) {
        enqueue_navigator_event(event);
    }

    fn is_online(&self) -> bool {
        if let Some(overridden) = lock_unpoisoned(&self.state).online_override {
            return overridden;
        }
        self.backend.is_online()
    }

    fn locale_preferences(&self) -> LocalePreferences {
        if let Some(overridden) = lock_unpoisoned(&self.state).locale_override.clone() {
            return overridden;
        }
        self.backend.locale_preferences()
    }

    fn snapshot(&self) -> NavigatorSnapshot {
        let locale = self.locale_preferences();
        NavigatorSnapshot {
            hardware_concurrency: self.backend.hardware_concurrency(),
            on_line: self.is_online(),
            language: locale.language,
            languages: locale.languages,
        }
    }

    #[cfg(test)]
    fn set_online_override(&self, online_override: Option<bool>) -> bool {
        let previous_online = self.is_online();
        {
            let mut state = lock_unpoisoned(&self.state);
            state.online_override = online_override;
        }
        let next_online = self.is_online();
        if next_online != previous_online {
            Self::emit_event(&if next_online {
                NavigatorEvent::Online
            } else {
                NavigatorEvent::Offline
            });
        }
        next_online
    }

    #[cfg(test)]
    fn set_locale_override(&self, locale: LocalePreferences) {
        {
            let mut state = lock_unpoisoned(&self.state);
            state.locale_override = Some(locale.clone());
        }
        Self::emit_event(&NavigatorEvent::LanguageChange {
            language: locale.language,
            languages: locale.languages,
        });
    }

    fn acquire_wake_lock(&self) -> u64 {
        let lock_identifier = self.allocate_identifier();
        let platform_cookie = self
            .backend
            .acquire_screen_wake_lock(DEFAULT_APPLICATION_NAME, DEFAULT_WAKE_LOCK_REASON);
        lock_unpoisoned(&self.state)
            .active_wake_locks
            .insert(lock_identifier, ActiveWakeLock { platform_cookie });
        lock_identifier
    }

    fn release_wake_lock(&self, lock_identifier: u64) -> bool {
        let removed = lock_unpoisoned(&self.state)
            .active_wake_locks
            .remove(&lock_identifier);
        let Some(entry) = removed else {
            return false;
        };
        if let Some(cookie) = entry.platform_cookie {
            self.backend.release_screen_wake_lock(cookie);
        }
        Self::emit_event(&NavigatorEvent::WakeLockRelease {
            id: lock_identifier,
        });
        true
    }

    fn show_notification(&self, mut request: NotificationRequest) -> u64 {
        let notification_identifier = self.allocate_identifier();
        request.id = notification_identifier;

        // Replace any active notification sharing a non-empty tag.
        let replaced_identifiers: Vec<(u64, Option<u32>)> = if request.tag.is_empty() {
            Vec::new()
        } else {
            let mut state = lock_unpoisoned(&self.state);
            let matching_keys: Vec<u64> = state
                .active_notifications
                .iter()
                .filter(|(_, entry)| entry.tag == request.tag)
                .map(|(key, _)| *key)
                .collect();
            matching_keys
                .into_iter()
                .filter_map(|key| {
                    state
                        .active_notifications
                        .remove(&key)
                        .map(|entry| (key, entry.platform_identifier))
                })
                .collect()
        };
        for (replaced_id, platform_id) in replaced_identifiers {
            if let Some(cookie) = platform_id {
                self.notifications.close_notification(cookie);
            }
            Self::emit_event(&NavigatorEvent::Notification {
                id: replaced_id,
                event: "close".to_owned(),
                message: None,
            });
        }

        let emitted_show = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let emitted_show_flag = Arc::clone(&emitted_show);
        let platform_identifier = self.notifications.show_notification(
            &request,
            Arc::new(move |event| {
                if matches!(
                    event,
                    NavigatorEvent::Notification { ref event, .. } if event == "show"
                ) {
                    emitted_show_flag.store(true, Ordering::Relaxed);
                }
                enqueue_navigator_event(&event);
            }),
        );

        lock_unpoisoned(&self.state).active_notifications.insert(
            notification_identifier,
            ActiveNotification {
                tag: request.tag,
                platform_identifier,
            },
        );

        if !emitted_show.load(Ordering::Relaxed) {
            Self::emit_event(&NavigatorEvent::Notification {
                id: notification_identifier,
                event: "show".to_owned(),
                message: None,
            });
        }

        notification_identifier
    }

    fn close_notification(&self, notification_identifier: u64) -> bool {
        let removed = lock_unpoisoned(&self.state)
            .active_notifications
            .remove(&notification_identifier);
        let Some(entry) = removed else {
            return false;
        };
        if let Some(platform_identifier) = entry.platform_identifier {
            self.notifications.close_notification(platform_identifier);
        }
        Self::emit_event(&NavigatorEvent::Notification {
            id: notification_identifier,
            event: "close".to_owned(),
            message: None,
        });
        true
    }
}

fn global_service() -> &'static NavigatorService {
    GLOBAL_NAVIGATOR_SERVICE.get_or_init(|| {
        #[cfg(target_os = "linux")]
        let service = NavigatorService::new(
            Box::new(linux::LinuxNavigatorBackend::new()),
            Box::new(linux::LinuxNotificationBackend::new()),
        );
        #[cfg(not(target_os = "linux"))]
        let service = NavigatorService::new(
            Box::new(fallback::FallbackNavigatorBackend::new()),
            Box::new(fallback::FallbackNotificationBackend::new()),
        );
        service.backend.start_passive_observers(Arc::new(|event| {
            enqueue_navigator_event(&event);
        }));
        service
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClipboardWritePayload {
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct IdentifierPayload {
    id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NotificationShowPayload {
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    icon: String,
    #[serde(default)]
    tag: String,
    #[serde(default)]
    lang: String,
    #[serde(default = "default_notification_direction")]
    dir: String,
    #[serde(default)]
    require_interaction: bool,
    #[serde(default)]
    silent: Option<bool>,
}

fn default_notification_direction() -> String {
    "auto".to_owned()
}

fn decode_rpc_payload<Payload: for<'de> Deserialize<'de>>(
    payload: Value,
) -> Result<Payload, InteropError> {
    serde_json::from_value(payload)
        .map_err(|error| InteropError::type_error(format!("Invalid navigator payload: {error}")))
}

#[cfg(test)]
fn dispatch_navigator_operation(
    service: &NavigatorService,
    operation: &str,
    payload_json: &str,
) -> Result<Value, InteropError> {
    let input = if payload_json.trim().is_empty() {
        "{}"
    } else {
        payload_json
    };
    let payload: Value = serde_json::from_str(input)
        .map_err(|error| InteropError::type_error(format!("Invalid navigator payload: {error}")))?;
    dispatch_navigator_value(service, operation, payload)
}

fn dispatch_navigator_value(
    service: &NavigatorService,
    operation: &str,
    payload: Value,
) -> Result<Value, InteropError> {
    match operation {
        "snapshot" => serde_json::to_value(service.snapshot())
            .map_err(|error| InteropError::operation(error.to_string())),
        "clipboard_read_text" => {
            let text = service.backend.read_clipboard_text()?;
            Ok(json!({ "text": text }))
        }
        "clipboard_write_text" => {
            let parsed: ClipboardWritePayload = decode_rpc_payload(payload)?;
            service.backend.write_clipboard_text(&parsed.text)?;
            Ok(Value::Null)
        }
        "wake_lock_request" => {
            let id = service.acquire_wake_lock();
            Ok(json!({ "id": id, "type": "screen" }))
        }
        "wake_lock_release" => {
            let parsed: IdentifierPayload = decode_rpc_payload(payload)?;
            let _ = service.release_wake_lock(parsed.id);
            Ok(Value::Null)
        }
        "get_battery" => serde_json::to_value(service.backend.query_battery())
            .map_err(|error| InteropError::operation(error.to_string())),
        "notification_show" => {
            let parsed: NotificationShowPayload = decode_rpc_payload(payload)?;
            let id = service.show_notification(NotificationRequest {
                id: 0,
                title: parsed.title,
                body: parsed.body,
                icon: parsed.icon,
                tag: parsed.tag,
                lang: parsed.lang,
                dir: parsed.dir,
                require_interaction: parsed.require_interaction,
                silent: parsed.silent,
            });
            Ok(json!({ "id": id }))
        }
        "notification_close" => {
            let parsed: IdentifierPayload = decode_rpc_payload(payload)?;
            let _ = service.close_notification(parsed.id);
            Ok(Value::Null)
        }
        unknown => Err(InteropError::type_error(format!(
            "Unknown web_navigator operation '{unknown}'"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_web_navigator,
    binding_name = c"web_navigator_call",
    handler = handle_web_navigator_rpc,
    event_queue = NAVIGATOR_EVENT_QUEUE,
);

fn handle_web_navigator_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    let payload = std::mem::take(&mut request.payload);
    dispatch_navigator_value(global_service(), request.operation, payload)
}

#[cfg(test)]
mod tests;
