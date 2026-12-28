//! Macrotask timers capability crate (`setTimeout`, `clearTimeout`, `setInterval`,
//! `clearInterval`, `queueMicrotask`) backed by `ttunlov_host_runtime`'s background
//! `tokio` reactor and deterministic active-handle refcounting.
//!
//! # Examples
//!
//! ```
//! use ttunlov_host_runtime::NativeRegistry;
//! use ttunlov_web_timers::ttunlov_register_web_timers;
//!
//! let mut registry = NativeRegistry::new();
//! // SAFETY: `registry` is a valid `NativeRegistry` for the duration of registration.
//! unsafe { ttunlov_register_web_timers(registry.as_raw_ptr()) };
//! assert!(registry.contains("timer_schedule"));
//! assert!(registry.contains("timer_schedule_us"));
//! assert!(registry.contains("timer_cancel"));
//! ```

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use ttunlov_host_runtime::event_loop::{
    HostRuntimeContext, WakeHandleMap, current_runtime_context,
};

const DISPATCH_TIMER_CALLBACK: &str = "__dispatch_timer";
const DISPATCH_SCHEDULING_CALLBACK: &str = "__dispatch_sched";
const REPEATING_FLAG_ARGUMENT_INDEX: usize = 1;

/// Manages active `setTimeout` and `setInterval` tasks backed by `tokio::time`.
#[derive(Default)]
pub struct TimerRegistry {
    handles: WakeHandleMap,
}

impl TimerRegistry {
    /// Creates an empty [`TimerRegistry`] with timer IDs starting at `1`.
    #[must_use]
    pub fn new() -> Self {
        Self {
            handles: WakeHandleMap::new(),
        }
    }

    /// Returns the number of currently tracked timer handles.
    #[must_use]
    pub fn len(&self) -> usize {
        self.handles.len()
    }

    /// Returns `true` when no timer handles are currently tracked.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.handles.is_empty()
    }

    /// Schedules a one-shot (`is_repeating == false`) or repeating (`is_repeating == true`)
    /// timer on `runtime_context`'s background `tokio` runtime and increments its active-handle
    /// count.
    ///
    /// Returns a positive timer ID (`>= 1`).
    pub fn schedule(
        &self,
        runtime_context: &Arc<HostRuntimeContext>,
        delay_milliseconds: u64,
        is_repeating: bool,
    ) -> u64 {
        let delay = Duration::from_millis(delay_milliseconds);
        if is_repeating {
            self.handles
                .schedule_repeating(runtime_context, delay, DISPATCH_TIMER_CALLBACK)
        } else {
            self.handles
                .schedule_oneshot(runtime_context, delay, DISPATCH_TIMER_CALLBACK, false)
        }
    }

    /// Schedules a single-shot macrotask wakeup after `delay_microseconds` microseconds on
    /// `runtime_context`'s background `tokio` runtime for `scheduler` / `requestAnimationFrame`
    /// / `requestIdleCallback` with microsecond precision and deterministic active-handle
    /// accounting.
    ///
    /// Returns a positive handle ID (`>= 1`).
    pub fn schedule_microseconds(
        &self,
        runtime_context: &Arc<HostRuntimeContext>,
        delay_microseconds: u64,
    ) -> u64 {
        self.handles.schedule_oneshot(
            runtime_context,
            Duration::from_micros(delay_microseconds),
            DISPATCH_SCHEDULING_CALLBACK,
            true,
        )
    }

    /// Cancels a pending or repeating timer by `timer_id`, aborting its `tokio` task and
    /// immediately releasing its active handle if not already released.
    ///
    /// Returns `true` if a live timer was cancelled, or `false` if `timer_id` was unknown or
    /// already finished.
    pub fn cancel(&self, timer_id: u64) -> bool {
        self.handles.cancel(timer_id)
    }

    /// Cancels all active timers (used during in-process hot reload).
    pub fn cancel_all(&self) {
        self.handles.cancel_all();
    }
}

fn reset_timers_for_hot_reload() {
    global_timer_registry().cancel_all();
}

fn global_timer_registry() -> &'static TimerRegistry {
    static TIMER_REGISTRY: OnceLock<TimerRegistry> = OnceLock::new();
    TIMER_REGISTRY.get_or_init(TimerRegistry::new)
}

fn handle_timer_schedule(arguments: &[u64]) -> u64 {
    let Some(runtime_context) = current_runtime_context() else {
        return 0;
    };
    let delay_milliseconds = arguments.first().copied().unwrap_or(0);
    let is_repeating = arguments
        .get(REPEATING_FLAG_ARGUMENT_INDEX)
        .copied()
        .unwrap_or(0)
        != 0;
    global_timer_registry().schedule(&runtime_context, delay_milliseconds, is_repeating)
}

fn handle_timer_schedule_microseconds(arguments: &[u64]) -> u64 {
    let Some(runtime_context) = current_runtime_context() else {
        return 0;
    };
    let delay_microseconds = arguments.first().copied().unwrap_or(0);
    global_timer_registry().schedule_microseconds(&runtime_context, delay_microseconds)
}

fn handle_timer_cancel(arguments: &[u64]) -> u64 {
    let Some(&timer_id) = arguments.first() else {
        return 0;
    };
    u64::from(global_timer_registry().cancel(timer_id))
}

ttunlov_interop::define_direct_module!(
    register_fn = ttunlov_register_web_timers,
    on_register = || ttunlov_host_runtime::register_reload_reset_hook(reset_timers_for_hot_reload),
    u64_fns = [
        (
            c"timer_schedule",
            host_timer_schedule,
            handle_timer_schedule
        ),
        (
            c"timer_schedule_us",
            host_timer_schedule_microseconds,
            handle_timer_schedule_microseconds
        ),
        (c"timer_cancel", host_timer_cancel, handle_timer_cancel),
    ],
);

#[cfg(test)]
mod tests;
