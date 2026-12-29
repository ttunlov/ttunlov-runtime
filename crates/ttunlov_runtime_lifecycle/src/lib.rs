//! Cross-platform process lifecycle, power, memory-pressure, and OS signal hooks
//! for `ttunlov:runtime/lifecycle`.
//!
//! Provides Linux `x86-64` implementations (`tokio::signal::unix`, `zbus` `systemd-logind`, and PSI
//! memory monitoring) and the [`ttunlov_register_runtime_lifecycle`] C ABI initializer.

#[cfg(target_os = "linux")]
pub mod linux;

use std::collections::HashMap;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

use serde_json::Value;
use tokio::task::JoinHandle;
use ttunlov_host_runtime::event_loop::{
    ActiveHandleGuard, CompletionEvent, current_runtime_context,
};
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::{InteropError, RpcRequest, RpcResult};

struct ActiveSignalSubscription {
    join_handle: JoinHandle<()>,
    _keep_alive_guard: ActiveHandleGuard,
}

static SIGNAL_SUBSCRIPTIONS: LazyLock<Mutex<HashMap<u64, ActiveSignalSubscription>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static POWER_MONITOR_STARTED: AtomicBool = AtomicBool::new(false);
static MEMORY_MONITOR_STARTED: AtomicBool = AtomicBool::new(false);

fn dispatch_lifecycle_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "beforeExit.set" => {
            let is_enabled = request.optional_bool("enabled").unwrap_or(false);
            if let Some(runtime_context) = current_runtime_context() {
                runtime_context.set_has_before_exit_hook(is_enabled);
            }
            Ok(Value::Bool(is_enabled))
        }
        "exit.set" => {
            let is_enabled = request.optional_bool("enabled").unwrap_or(false);
            if let Some(runtime_context) = current_runtime_context() {
                runtime_context.set_has_exit_hook(is_enabled);
            }
            Ok(Value::Bool(is_enabled))
        }
        "beforeExit.done" => {
            if let Some(runtime_context) = current_runtime_context() {
                runtime_context.finish_before_exit_guard();
            }
            Ok(Value::Bool(true))
        }
        "exit.now" => {
            let exit_code = request.optional_i32("code").ok().flatten().unwrap_or(0);
            let _ = std::io::stdout().flush();
            let _ = std::io::stderr().flush();
            if ttunlov_host_runtime::is_worker_context()
                && !ttunlov_host_runtime::is_forked_process()
            {
                if let Some(runtime_context) = current_runtime_context() {
                    runtime_context.request_exit(exit_code);
                }
                return Ok(Value::Bool(true));
            }
            std::process::exit(exit_code);
        }
        "signal.subscribe" => handle_signal_subscribe(request),
        "signal.unsubscribe" => Ok(Value::Bool(handle_signal_unsubscribe(request))),
        "power.start" => {
            start_power_monitor();
            Ok(Value::Bool(true))
        }
        "memory.start" => {
            start_memory_monitor();
            Ok(Value::Bool(true))
        }
        other => Err(InteropError::type_error(format!(
            "unknown lifecycle operation: {other}"
        ))),
    }
}

fn handle_signal_subscribe(request: &RpcRequest<'_>) -> RpcResult {
    if ttunlov_host_runtime::is_worker_context() && !ttunlov_host_runtime::is_forked_process() {
        return Err(InteropError::unsupported_platform(
            "onSignal() is not supported inside spawn() worker threads",
        ));
    }
    let signal_name = request
        .optional_str("signal")
        .ok_or_else(|| InteropError::type_error("signal.subscribe requires a signal string"))?;
    let subscription_id = request
        .optional_u64("id")
        .ok_or_else(|| InteropError::type_error("signal.subscribe requires a numeric id"))?;

    if !matches!(
        signal_name,
        "SIGINT" | "SIGTERM" | "SIGHUP" | "SIGUSR1" | "SIGUSR2" | "SIGBREAK"
    ) {
        return Err(InteropError::unsupported_platform(format!(
            "Unsupported signal: {signal_name}"
        )));
    }

    let runtime_context = current_runtime_context().ok_or_else(|| {
        InteropError::unsupported_platform(
            "Signal handling requires an active host runtime event loop",
        )
    })?;

    #[cfg(target_os = "linux")]
    {
        let callback_context = Arc::clone(&runtime_context);
        let on_signal = Arc::new(move || {
            callback_context.post_event(CompletionEvent::JsCallback {
                fn_name: "__dispatch_signal".to_owned(),
                arg0: subscription_id,
                release_handle_after: false,
            });
        });

        let join_handle = linux::subscribe_signal(&runtime_context, signal_name, on_signal)?;
        let keep_alive_guard = runtime_context.acquire_keep_alive_guard();
        let mut subscriptions = lock_unpoisoned(&SIGNAL_SUBSCRIPTIONS);
        subscriptions.insert(
            subscription_id,
            ActiveSignalSubscription {
                join_handle,
                _keep_alive_guard: keep_alive_guard,
            },
        );
        Ok(Value::Bool(true))
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = (runtime_context, subscription_id);
        Err(InteropError::unsupported_platform(format!(
            "Signal {signal_name} is not implemented on this target platform"
        )))
    }
}

fn handle_signal_unsubscribe(request: &RpcRequest<'_>) -> bool {
    let Some(subscription_id) = request.optional_u64("id") else {
        return false;
    };
    let removed = {
        let mut subscriptions = lock_unpoisoned(&SIGNAL_SUBSCRIPTIONS);
        subscriptions.remove(&subscription_id)
    };
    if let Some(subscription) = removed {
        subscription.join_handle.abort();
        // `_keep_alive_guard` drops here and decrements active handles.
        drop(subscription);
        return true;
    }
    false
}

fn start_power_monitor() {
    if POWER_MONITOR_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(runtime_context) = current_runtime_context() else {
        return;
    };
    #[cfg(target_os = "linux")]
    {
        let suspend_context = Arc::clone(&runtime_context);
        let resume_context = runtime_context;
        let on_suspend = Arc::new(move || {
            suspend_context.post_event(CompletionEvent::JsCallback {
                fn_name: "__dispatch_suspend".to_owned(),
                arg0: 0,
                release_handle_after: false,
            });
        });
        let on_resume = Arc::new(move || {
            resume_context.post_event(CompletionEvent::JsCallback {
                fn_name: "__dispatch_resume".to_owned(),
                arg0: 0,
                release_handle_after: false,
            });
        });
        linux::start_power_monitor(on_suspend, on_resume);
    }
}

fn start_memory_monitor() {
    if MEMORY_MONITOR_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(runtime_context) = current_runtime_context() else {
        return;
    };
    #[cfg(target_os = "linux")]
    {
        let warning_context = Arc::clone(&runtime_context);
        let on_memory_warning = Arc::new(move || {
            warning_context.post_event(CompletionEvent::JsCallback {
                fn_name: "__dispatch_memory_warning".to_owned(),
                arg0: 0,
                release_handle_after: false,
            });
        });
        let _ = linux::start_memory_monitor(&runtime_context, on_memory_warning);
    }
}

ttunlov_interop::define_host_channel! {
    register_fn = ttunlov_register_runtime_lifecycle,
    binding_name = c"runtime_lifecycle_call",
    handler = dispatch_lifecycle_rpc,
}

#[cfg(test)]
mod tests;
