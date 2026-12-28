use std::time::Duration;

use super::{
    CompletionEvent, HostRuntimeContext, WakeHandleMap, current_runtime_context,
    enter_runtime_context,
};

#[test]
fn active_handles_wake_main_thread_when_zero() {
    let runtime_context = HostRuntimeContext::new().expect("create tokio context");
    let event_receiver = runtime_context.take_receiver().expect("take receiver once");
    assert!(runtime_context.take_receiver().is_none());

    assert_eq!(runtime_context.inc_active_handles(), 1);
    assert_eq!(runtime_context.active_handle_count(), 1);

    let background_handle = runtime_context.tokio_handle();
    let background_context = std::sync::Arc::clone(&runtime_context);
    background_handle.spawn(async move {
        tokio::time::sleep(Duration::from_millis(5)).await;
        background_context.post_event(CompletionEvent::JsCallback {
            fn_name: "__dispatch_timer".to_owned(),
            arg0: 42,
            release_handle_after: true,
        });
    });

    let first_event = event_receiver
        .recv_timeout(Duration::from_secs(2))
        .expect("receive event");
    match first_event {
        CompletionEvent::JsCallback {
            fn_name,
            arg0,
            release_handle_after,
        } => {
            assert_eq!(fn_name, "__dispatch_timer");
            assert_eq!(arg0, 42);
            assert!(release_handle_after);
            assert_eq!(runtime_context.dec_active_handles(), 0);
        }
        other => panic!("unexpected event: {other:?}"),
    }

    let wake_event = event_receiver
        .recv_timeout(Duration::from_secs(2))
        .expect("receive CheckExit");
    assert!(matches!(wake_event, CompletionEvent::CheckExit));
}

#[test]
fn enter_runtime_context_restores_previous_on_drop() {
    assert!(current_runtime_context().is_none());
    let runtime_context = HostRuntimeContext::new().expect("create context");
    {
        let _guard = enter_runtime_context(runtime_context);
        assert!(current_runtime_context().is_some());
    }
    assert!(current_runtime_context().is_none());
}

#[test]
fn wake_handle_map_removes_oneshot_entry_upon_firing() {
    let runtime_context = HostRuntimeContext::new().expect("create context");
    let event_receiver = runtime_context.take_receiver().expect("take receiver");
    let wake_handles = WakeHandleMap::new();

    let handle_id =
        wake_handles.schedule_oneshot(&runtime_context, Duration::ZERO, "__dispatch_test", true);
    assert_eq!(runtime_context.active_handle_count(), 1);

    let event = event_receiver
        .recv_timeout(Duration::from_secs(2))
        .expect("wake event");
    assert!(matches!(
        event,
        CompletionEvent::JsCallback {
            arg0,
            release_handle_after: true,
            ..
        } if arg0 == handle_id
    ));
    assert_eq!(wake_handles.len(), 0);
    assert!(wake_handles.is_empty());
    assert_eq!(runtime_context.dec_active_handles(), 0);
}

#[test]
fn post_event_invokes_registered_ui_wake_hook() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    static WAKE_CALL_COUNT: AtomicUsize = AtomicUsize::new(0);
    fn test_wake() {
        WAKE_CALL_COUNT.fetch_add(1, Ordering::SeqCst);
    }

    let before_count = WAKE_CALL_COUNT.load(Ordering::SeqCst);
    crate::set_ui_loop_hooks(None, Some(test_wake));
    let runtime_context = HostRuntimeContext::new().expect("create context");
    runtime_context.post_event(CompletionEvent::CheckExit);
    crate::set_ui_loop_hooks(None, None);

    assert!(WAKE_CALL_COUNT.load(Ordering::SeqCst) > before_count);
}
