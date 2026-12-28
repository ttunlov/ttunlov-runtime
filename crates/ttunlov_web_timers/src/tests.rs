use std::time::Duration;

use ttunlov_host_runtime::event_loop::{CompletionEvent, HostRuntimeContext};

use super::{DISPATCH_TIMER_CALLBACK, TimerRegistry};

const CANCELLED_TIMER_DELAY_MILLISECONDS: u64 = 10_000;
const SHORT_TIMER_DELAY_MILLISECONDS: u64 = 5;
const CHECK_EXIT_TIMEOUT: Duration = Duration::from_secs(1);
const TIMER_EVENT_TIMEOUT: Duration = Duration::from_secs(2);
const EXPECTED_INTERVAL_TICKS: u32 = 2;

#[test]
fn oneshot_timer_fires_and_cancellation_releases_handle_immediately() {
    let runtime_context = HostRuntimeContext::new().expect("create context");
    let completion_receiver = runtime_context.take_receiver().expect("take receiver");
    let timer_registry = TimerRegistry::new();

    let cancelled_timer_id =
        timer_registry.schedule(&runtime_context, CANCELLED_TIMER_DELAY_MILLISECONDS, false);
    assert!(cancelled_timer_id >= 1);
    assert_eq!(runtime_context.active_handle_count(), 1);
    assert!(timer_registry.cancel(cancelled_timer_id));
    assert_eq!(runtime_context.active_handle_count(), 0);
    assert_eq!(timer_registry.len(), 0);
    assert!(!timer_registry.cancel(cancelled_timer_id));

    let wake_event = completion_receiver
        .recv_timeout(CHECK_EXIT_TIMEOUT)
        .expect("CheckExit wake");
    assert!(matches!(wake_event, CompletionEvent::CheckExit));

    let fired_timer_id =
        timer_registry.schedule(&runtime_context, SHORT_TIMER_DELAY_MILLISECONDS, false);
    assert_eq!(runtime_context.active_handle_count(), 1);
    let completion_event = completion_receiver
        .recv_timeout(TIMER_EVENT_TIMEOUT)
        .expect("timer callback");
    match completion_event {
        CompletionEvent::JsCallback {
            fn_name,
            arg0,
            release_handle_after,
        } => {
            assert_eq!(fn_name, DISPATCH_TIMER_CALLBACK);
            assert_eq!(arg0, fired_timer_id);
            assert!(release_handle_after);
            assert_eq!(runtime_context.dec_active_handles(), 0);
        }
        unexpected_event => panic!("unexpected event: {unexpected_event:?}"),
    }
    assert_eq!(timer_registry.len(), 0);
}

#[test]
fn interval_timer_ticks_until_cancelled() {
    let runtime_context = HostRuntimeContext::new().expect("create context");
    let completion_receiver = runtime_context.take_receiver().expect("take receiver");
    let timer_registry = TimerRegistry::new();

    let interval_timer_id =
        timer_registry.schedule(&runtime_context, SHORT_TIMER_DELAY_MILLISECONDS, true);
    assert_eq!(runtime_context.active_handle_count(), 1);

    let mut tick_count = 0_u32;
    while tick_count < EXPECTED_INTERVAL_TICKS {
        let completion_event = completion_receiver
            .recv_timeout(TIMER_EVENT_TIMEOUT)
            .expect("interval tick");
        if let CompletionEvent::JsCallback {
            arg0,
            release_handle_after,
            ..
        } = completion_event
        {
            assert_eq!(arg0, interval_timer_id);
            assert!(!release_handle_after);
            tick_count += 1;
        }
    }

    assert!(timer_registry.cancel(interval_timer_id));
    assert_eq!(runtime_context.active_handle_count(), 0);
    assert_eq!(timer_registry.len(), 0);
}

#[test]
fn registers_timer_bindings_and_ignores_null_registry() {
    let mut registry = ttunlov_host_runtime::NativeRegistry::new();
    // SAFETY: Null pointer is explicitly documented as a no-op.
    unsafe { super::ttunlov_register_web_timers(std::ptr::null_mut()) };
    // SAFETY: `registry` is a valid `NativeRegistry`.
    unsafe { super::ttunlov_register_web_timers(registry.as_raw_ptr()) };

    assert!(registry.contains("timer_schedule"));
    assert!(registry.contains("timer_schedule_us"));
    assert!(registry.contains("timer_cancel"));
}

#[test]
fn cancelling_unknown_timer_handle_returns_false() {
    let timer_registry = TimerRegistry::new();

    assert!(!timer_registry.cancel(0));
    assert!(!timer_registry.cancel(42));
    assert!(timer_registry.is_empty());
}

#[test]
fn microsecond_schedule_dispatches_sched_callback_and_cancels() {
    let runtime_context = HostRuntimeContext::new().expect("create context");
    let completion_receiver = runtime_context.take_receiver().expect("take receiver");
    let timer_registry = TimerRegistry::new();

    let cancelled_wake_id = timer_registry.schedule_microseconds(&runtime_context, 10_000_000);
    assert!(cancelled_wake_id >= 1);
    assert_eq!(runtime_context.active_handle_count(), 1);
    assert!(timer_registry.cancel(cancelled_wake_id));
    assert_eq!(runtime_context.active_handle_count(), 0);
    let _ = completion_receiver
        .recv_timeout(CHECK_EXIT_TIMEOUT)
        .expect("CheckExit wake");

    let fired_wake_id = timer_registry.schedule_microseconds(&runtime_context, 5_000);
    let completion_event = completion_receiver
        .recv_timeout(TIMER_EVENT_TIMEOUT)
        .expect("sched callback");
    match completion_event {
        CompletionEvent::JsCallback {
            fn_name,
            arg0,
            release_handle_after,
        } => {
            assert_eq!(fn_name, super::DISPATCH_SCHEDULING_CALLBACK);
            assert_eq!(arg0, fired_wake_id);
            assert!(release_handle_after);
            assert_eq!(runtime_context.dec_active_handles(), 0);
        }
        unexpected_event => panic!("unexpected event: {unexpected_event:?}"),
    }
    assert_eq!(timer_registry.len(), 0);
}
