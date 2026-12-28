//! Linux `x86-64` backends for `onSignal`, `onSuspend`/`onResume`, and `onMemoryWarning`.

use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use tokio::signal::unix::{SignalKind, signal as register_unix_signal};
use tokio::task::JoinHandle;
use ttunlov_host_runtime::event_loop::HostRuntimeContext;
use ttunlov_host_runtime::linux_dbus::{spawn_dbus_observer, system_connection};
use ttunlov_interop::InteropError;
use zbus::export::ordered_stream::OrderedStreamExt;

const MEMORY_PRESSURE_FILE: &str = "/proc/pressure/memory";
const MEMORY_PRESSURE_POLL_INTERVAL: Duration = Duration::from_secs(2);
const MEMORY_WARNING_AVG10_THRESHOLD: f64 = 10.0;

/// Spawns a POSIX signal listener backed by `tokio::signal::unix`.
///
/// # Errors
///
/// Returns an `UnsupportedPlatformError` if `signal_name` is unsupported on Linux or registration
/// fails.
pub fn subscribe_signal(
    runtime_context: &Arc<HostRuntimeContext>,
    signal_name: &str,
    on_signal: Arc<dyn Fn() + Send + Sync>,
) -> Result<JoinHandle<()>, InteropError> {
    let signal_kind = match signal_name {
        "SIGINT" => SignalKind::interrupt(),
        "SIGTERM" => SignalKind::terminate(),
        "SIGHUP" => SignalKind::hangup(),
        "SIGUSR1" => SignalKind::user_defined1(),
        "SIGUSR2" => SignalKind::user_defined2(),
        "SIGBREAK" => {
            return Err(InteropError::unsupported_platform(
                "SIGNAL.SIGBREAK is not supported on Linux",
            ));
        }
        other => {
            return Err(InteropError::unsupported_platform(format!(
                "Unsupported signal: {other}"
            )));
        }
    };

    // Enter the tokio runtime context so `register_unix_signal` attaches to the I/O reactor.
    let tokio_handle = runtime_context.tokio_handle();
    let _entered_guard = tokio_handle.enter();
    let mut unix_signal = register_unix_signal(signal_kind).map_err(|error| {
        InteropError::unsupported_platform(format!(
            "failed to register signal {signal_name}: {error}"
        ))
    })?;

    let join_handle = tokio_handle.spawn(async move {
        while unix_signal.recv().await.is_some() {
            on_signal();
        }
    });

    Ok(join_handle)
}

/// Starts a passive Linux suspend/resume observer on the shared D-Bus runtime watching
/// `org.freedesktop.login1.Manager` `PrepareForSleep`.
///
/// Degrades silently if the system D-Bus daemon or `systemd-logind` is unavailable.
pub fn start_power_monitor(
    on_suspend: Arc<dyn Fn() + Send + Sync>,
    on_resume: Arc<dyn Fn() + Send + Sync>,
) {
    spawn_dbus_observer(async move {
        let Ok(connection) = system_connection().await else {
            return;
        };
        let Ok(proxy) = zbus::Proxy::new(
            &connection,
            "org.freedesktop.login1",
            "/org/freedesktop/login1",
            "org.freedesktop.login1.Manager",
        )
        .await
        else {
            return;
        };
        let Ok(mut signal_stream) = proxy.receive_signal("PrepareForSleep").await else {
            return;
        };
        while let Some(message) = signal_stream.next().await {
            if let Ok(is_entering_sleep) = message.body().deserialize::<bool>() {
                if is_entering_sleep {
                    on_suspend();
                } else {
                    on_resume();
                }
            }
        }
    });
}

/// Starts a passive Linux memory-pressure monitor polling `/proc/pressure/memory` (PSI).
///
/// Degrades silently on kernels or containers where PSI files are unavailable.
pub fn start_memory_monitor(
    runtime_context: Arc<HostRuntimeContext>,
    on_memory_warning: Arc<dyn Fn() + Send + Sync>,
) -> Option<JoinHandle<()>> {
    if !Path::new(MEMORY_PRESSURE_FILE).is_file() {
        return None;
    }
    let join_handle = runtime_context.tokio_handle().spawn(async move {
        let mut is_in_warning_state = false;
        loop {
            tokio::time::sleep(MEMORY_PRESSURE_POLL_INTERVAL).await;
            let Ok(contents) = fs::read_to_string(MEMORY_PRESSURE_FILE) else {
                break;
            };
            let avg10_value = parse_psi_some_avg10(&contents);
            let is_high_pressure = avg10_value >= MEMORY_WARNING_AVG10_THRESHOLD;
            if is_high_pressure && !is_in_warning_state {
                is_in_warning_state = true;
                on_memory_warning();
            } else if !is_high_pressure {
                is_in_warning_state = false;
            }
        }
    });
    Some(join_handle)
}

fn parse_psi_some_avg10(contents: &str) -> f64 {
    for line in contents.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with("some ") {
            continue;
        }
        for field in trimmed.split_whitespace() {
            if let Some(raw_number) = field.strip_prefix("avg10=") {
                return raw_number.parse::<f64>().unwrap_or(0.0);
            }
        }
    }
    0.0
}

#[cfg(test)]
#[path = "linux_tests.rs"]
mod tests;
