//! Shared Linux D-Bus Tokio runtime and cached session/system bus connections.
//!
//! Desktop capability crates (`ttunlov_ui_dialogs`, `ttunlov_ui_theme`, `ttunlov_ui_tray`,
//! and `ttunlov_web_navigator`) share a single background runtime and
//! cached `zbus::Connection` handles rather than spawning ephemeral Tokio runtimes and fresh
//! D-Bus handshakes per RPC call.

use std::future::Future;
use std::sync::{Mutex, OnceLock};

use crate::lock_unpoisoned;

static DBUS_RUNTIME: OnceLock<Result<tokio::runtime::Runtime, String>> = OnceLock::new();
static SESSION_CONNECTION: OnceLock<Mutex<Option<zbus::Connection>>> = OnceLock::new();
static SYSTEM_CONNECTION: OnceLock<Mutex<Option<zbus::Connection>>> = OnceLock::new();

fn dbus_runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    DBUS_RUNTIME
        .get_or_init(|| {
            tokio::runtime::Builder::new_multi_thread()
                .worker_threads(1)
                .thread_name("ttunlov-dbus")
                .enable_all()
                .build()
                .map_err(|error| format!("Failed to initialize shared D-Bus runtime: {error}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// Well-known D-Bus bus name for the XDG Desktop Portal service.
pub const PORTAL_BUS_NAME: &str = "org.freedesktop.portal.Desktop";

/// Object path for the XDG Desktop Portal desktop interface.
pub const PORTAL_OBJECT_PATH: &str = "/org/freedesktop/portal/desktop";

/// Returns a cached D-Bus session bus connection, establishing one on first use.
///
/// # Errors
/// Returns the underlying `zbus::Error` if the session bus cannot be reached.
pub async fn session_connection() -> Result<zbus::Connection, zbus::Error> {
    let slot = SESSION_CONNECTION.get_or_init(|| Mutex::new(None));
    if let Some(existing) = lock_unpoisoned(slot).clone() {
        return Ok(existing);
    }
    let connection = zbus::Connection::session().await?;
    *lock_unpoisoned(slot) = Some(connection.clone());
    Ok(connection)
}

/// Constructs a `zbus::Proxy` targeting `interface` on the cached XDG Desktop Portal connection.
///
/// # Errors
/// Returns a diagnostic message if the session bus or portal proxy cannot be created.
pub async fn portal_proxy(interface: &'static str) -> Result<zbus::Proxy<'static>, String> {
    let connection = session_connection()
        .await
        .map_err(|error| format!("Failed to connect to D-Bus session bus: {error}"))?;
    zbus::Proxy::new(&connection, PORTAL_BUS_NAME, PORTAL_OBJECT_PATH, interface)
        .await
        .map_err(|error| format!("Failed to create D-Bus proxy for `{interface}`: {error}"))
}

/// Returns a cached D-Bus system bus connection, establishing one on first use.
///
/// # Errors
/// Returns the underlying `zbus::Error` if the system bus cannot be reached.
pub async fn system_connection() -> Result<zbus::Connection, zbus::Error> {
    let slot = SYSTEM_CONNECTION.get_or_init(|| Mutex::new(None));
    if let Some(existing) = lock_unpoisoned(slot).clone() {
        return Ok(existing);
    }
    let connection = zbus::Connection::system().await?;
    *lock_unpoisoned(slot) = Some(connection.clone());
    Ok(connection)
}

/// Runs a D-Bus future to completion on the shared Linux D-Bus runtime.
///
/// # Errors
/// Returns an error string if the shared D-Bus runtime fails to initialize.
pub fn block_on_dbus<F>(future: F) -> Result<F::Output, String>
where
    F: Future,
{
    Ok(dbus_runtime()?.block_on(future))
}

/// Spawns a passive background D-Bus observer future on the shared Linux D-Bus runtime.
///
/// Running observers on the shared daemon runtime avoids spawning per-crate OS threads and
/// never keeps the host event loop alive.
pub fn spawn_dbus_observer<F>(future: F)
where
    F: Future<Output = ()> + Send + 'static,
{
    if let Ok(runtime) = dbus_runtime() {
        drop(runtime.spawn(future));
    }
}
