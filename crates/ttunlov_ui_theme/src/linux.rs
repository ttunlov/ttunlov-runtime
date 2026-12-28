//! Zero-GTK Linux `x86-64` system theme backend backed by pure-Rust `zbus` queries against
//! `org.freedesktop.portal.Settings`.

use zbus::export::ordered_stream::OrderedStreamExt;
use zbus::zvariant::OwnedValue;

use crate::{ColorScheme, ContrastPreference, SystemThemeSnapshot, normalize_rgb_tuple_to_hex};

const PORTAL_SETTINGS_INTERFACE: &str = "org.freedesktop.portal.Settings";

const APPEARANCE_NAMESPACE: &str = "org.freedesktop.appearance";
const GNOME_INTERFACE_NAMESPACE: &str = "org.gnome.desktop.interface";

const KEY_COLOR_SCHEME: &str = "color-scheme";
const KEY_CONTRAST: &str = "contrast";
const KEY_ACCENT_COLOR: &str = "accent-color";
const KEY_REDUCED_MOTION: &str = "reduced-motion";
const KEY_ENABLE_ANIMATIONS: &str = "enable-animations";

/// Synchronously reads the current Linux system theme from `org.freedesktop.portal.Settings`.
#[must_use]
pub fn query_linux_theme() -> SystemThemeSnapshot {
    ttunlov_host_runtime::linux_dbus::block_on_dbus(query_portal_theme_async()).unwrap_or_default()
}

/// Starts a passive XDG Settings Portal listener invoking `on_change` on theme updates.
pub fn start_linux_theme_observer(on_change: Box<dyn Fn(SystemThemeSnapshot) + Send + Sync>) {
    ttunlov_host_runtime::linux_dbus::spawn_dbus_observer(watch_portal_theme_async(on_change));
}

async fn connect_settings_proxy() -> Option<zbus::Proxy<'static>> {
    ttunlov_host_runtime::linux_dbus::portal_proxy(PORTAL_SETTINGS_INTERFACE)
        .await
        .ok()
}

async fn query_portal_theme_async() -> SystemThemeSnapshot {
    let Some(proxy) = connect_settings_proxy().await else {
        return SystemThemeSnapshot::default();
    };

    let mut snapshot = SystemThemeSnapshot::default();
    if let Some(value) = read_portal_setting(&proxy, APPEARANCE_NAMESPACE, KEY_COLOR_SCHEME).await {
        apply_portal_setting(
            &mut snapshot,
            APPEARANCE_NAMESPACE,
            KEY_COLOR_SCHEME,
            &value,
        );
    }
    if let Some(value) = read_portal_setting(&proxy, APPEARANCE_NAMESPACE, KEY_CONTRAST).await {
        apply_portal_setting(&mut snapshot, APPEARANCE_NAMESPACE, KEY_CONTRAST, &value);
    }
    if let Some(value) = read_portal_setting(&proxy, APPEARANCE_NAMESPACE, KEY_ACCENT_COLOR).await {
        apply_portal_setting(
            &mut snapshot,
            APPEARANCE_NAMESPACE,
            KEY_ACCENT_COLOR,
            &value,
        );
    }
    if let Some(value) = read_portal_setting(&proxy, APPEARANCE_NAMESPACE, KEY_REDUCED_MOTION).await
    {
        apply_portal_setting(
            &mut snapshot,
            APPEARANCE_NAMESPACE,
            KEY_REDUCED_MOTION,
            &value,
        );
    } else if let Some(value) =
        read_portal_setting(&proxy, GNOME_INTERFACE_NAMESPACE, KEY_ENABLE_ANIMATIONS).await
    {
        apply_portal_setting(
            &mut snapshot,
            GNOME_INTERFACE_NAMESPACE,
            KEY_ENABLE_ANIMATIONS,
            &value,
        );
    }
    snapshot
}

async fn read_portal_setting(
    proxy: &zbus::Proxy<'_>,
    namespace: &str,
    key: &str,
) -> Option<OwnedValue> {
    if let Ok(value) = proxy
        .call::<_, _, OwnedValue>("ReadOne", &(namespace, key))
        .await
    {
        return Some(value);
    }
    let nested = proxy
        .call::<_, _, OwnedValue>("Read", &(namespace, key))
        .await
        .ok()?;
    Some(nested)
}

async fn watch_portal_theme_async(on_change: Box<dyn Fn(SystemThemeSnapshot) + Send + Sync>) {
    let Some(proxy) = connect_settings_proxy().await else {
        return;
    };
    let mut current_snapshot = query_portal_theme_async().await;
    on_change(current_snapshot.clone());

    let Ok(mut signal_stream) = proxy.receive_signal("SettingChanged").await else {
        return;
    };
    while let Some(message) = signal_stream.next().await {
        let Ok((namespace, key, value)) =
            message.body().deserialize::<(String, String, OwnedValue)>()
        else {
            continue;
        };
        if apply_portal_setting(&mut current_snapshot, &namespace, &key, &value) {
            on_change(current_snapshot.clone());
        }
    }
}

fn apply_portal_setting(
    snapshot: &mut SystemThemeSnapshot,
    namespace: &str,
    key: &str,
    value: &OwnedValue,
) -> bool {
    match (namespace, key) {
        (APPEARANCE_NAMESPACE, KEY_COLOR_SCHEME) => {
            if let Ok(code) = u32::try_from(value) {
                snapshot.color_scheme = ColorScheme::from_portal_code(code);
                return true;
            }
        }
        (APPEARANCE_NAMESPACE, KEY_CONTRAST) => {
            if let Ok(code) = u32::try_from(value) {
                snapshot.contrast = ContrastPreference::from_portal_code(code);
                return true;
            }
        }
        (APPEARANCE_NAMESPACE, KEY_ACCENT_COLOR) => {
            if let Ok((red, green, blue)) = <(f64, f64, f64)>::try_from(value.clone()) {
                snapshot.accent_color = normalize_rgb_tuple_to_hex(red, green, blue);
                return true;
            }
        }
        (APPEARANCE_NAMESPACE, KEY_REDUCED_MOTION) => {
            if let Ok(code) = u32::try_from(value) {
                snapshot.reduced_motion = code == 1;
                return true;
            }
        }
        (GNOME_INTERFACE_NAMESPACE, KEY_ENABLE_ANIMATIONS) => {
            if let Ok(animations_enabled) = bool::try_from(value) {
                snapshot.reduced_motion = !animations_enabled;
                return true;
            }
        }
        _ => {}
    }
    false
}
