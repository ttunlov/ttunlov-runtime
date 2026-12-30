use super::*;

#[test]
fn converts_physical_pixels_to_logical_css_pixels() {
    let bounds = physical_to_logical_bounds(3840, 0, 2560, 1440, 2.0);
    assert_eq!(
        bounds,
        DisplayBounds {
            x: 1920.0,
            y: 0.0,
            width: 1280.0,
            height: 720.0,
        }
    );

    let fallback_bounds = physical_to_logical_bounds(100, 200, 800, 600, 0.0);
    assert_eq!(
        fallback_bounds,
        DisplayBounds {
            x: 100.0,
            y: 200.0,
            width: 800.0,
            height: 600.0,
        }
    );
}

#[test]
fn virtual_primary_display_uses_zero_safe_area_insets() {
    let display = virtual_primary_display();
    assert!(display.is_primary);
    assert_eq!(display.bounds.width, 1920.0);
    assert_eq!(display.bounds.height, 1080.0);
    assert_eq!(display.scale_factor, 1.0);
    assert_eq!(display.refresh_rate_hertz, Some(60.0));
    assert_eq!(display.safe_area_insets, SafeAreaInsets::zero());
}

#[test]
fn converts_millihertz_to_hertz() {
    assert_eq!(millihertz_to_hertz(Some(144_000)), Some(144.0));
    assert_eq!(millihertz_to_hertz(Some(59_950)), Some(59.95));
    assert_eq!(millihertz_to_hertz(None), None);
}

#[test]
fn parses_override_displays_json_and_selects_primary() {
    let raw_json = r#"[
        {
            "id": "secondary",
            "name": "Side Monitor",
            "isPrimary": false,
            "bounds": { "x": 1920, "y": 0, "width": 1280, "height": 720 },
            "scaleFactor": 1.5,
            "refreshRateHz": 120
        },
        {
            "id": "main",
            "name": "Main Monitor",
            "isPrimary": true,
            "bounds": { "x": 0, "y": 0, "width": 1920, "height": 1080 },
            "scaleFactor": 2.0,
            "refreshRateHz": 60
        }
    ]"#;
    let parsed = parse_displays_json(raw_json).expect("valid display JSON array");
    assert_eq!(parsed.len(), 2);
    let primary = select_primary_display(&parsed);
    assert_eq!(primary.identifier, "main");
    assert_eq!(primary.safe_area_insets, SafeAreaInsets::zero());
    assert_eq!(primary.work_area, primary.bounds);
}

#[test]
fn passive_observer_delivers_events_without_requiring_active_handles() {
    subscribe_display_change();

    let updated_display = DisplayDescriptor {
        identifier: "test-primary".to_owned(),
        name: Some("Test Display".to_owned()),
        is_primary: true,
        bounds: DisplayBounds {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
        },
        work_area: DisplayBounds {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
        },
        safe_area_insets: SafeAreaInsets::zero(),
        scale_factor: 2.0,
        refresh_rate_hertz: Some(60.0),
    };
    let notified = notify_display_change(vec![updated_display]);
    assert!(notified);

    let events: Vec<Value> =
        serde_json::from_str(&drain_display_events_json()).expect("valid event json");
    assert_ne!(events, [] as [Value; 0]);
    assert_eq!(
        events
            .last()
            .and_then(|event| event.get("type"))
            .and_then(Value::as_str),
        Some("display_change")
    );

    unsubscribe_display_change();
    // Reset override state so other tests see the default backend.
    lock_unpoisoned(observer_state()).override_displays = None;
}

#[test]
fn rejects_worker_thread_calls() {
    let mut registry = ttunlov_host_runtime::NativeRegistry::new();
    // SAFETY: `registry` is a valid `NativeRegistry` for this call.
    unsafe { ttunlov_register_app_display(registry.as_raw_ptr()) };
    let (_, trampoline, context) = registry
        .iter_string_rpc()
        .find(|(name, _, _)| *name == "app_display_call")
        .expect("app_display_call registered");

    let args = [b"get_displays".as_slice(), b"{}".as_slice()];
    let ptrs = [
        args[0].as_ptr().cast::<std::ffi::c_char>(),
        args[1].as_ptr().cast::<std::ffi::c_char>(),
    ];
    let lens = [args[0].len(), args[1].len()];
    let mut out_ptr: *mut std::ffi::c_char = std::ptr::null_mut();
    let mut out_len: usize = 0;
    let mut out_free: Option<ttunlov_host_runtime::registry::RpcFreeFn> = None;
    let mut out_free_ctx: *mut std::ffi::c_void = std::ptr::null_mut();

    ttunlov_host_runtime::set_is_worker_context(true);
    // SAFETY: Valid argument and output pointers for the synchronous RPC trampoline call.
    let status = unsafe {
        trampoline(
            context,
            ptrs.as_ptr(),
            lens.as_ptr(),
            args.len(),
            &raw mut out_ptr,
            &raw mut out_len,
            &raw mut out_free,
            &raw mut out_free_ctx,
        )
    };
    ttunlov_host_runtime::set_is_worker_context(false);

    assert_eq!(status, ttunlov_host_runtime::registry::RpcStatus::Ok);
    // SAFETY: Trampoline returned an owned UTF-8 buffer of length `out_len`.
    let bytes = unsafe { std::slice::from_raw_parts(out_ptr.cast::<u8>(), out_len) };
    let parsed: Value = serde_json::from_slice(bytes).expect("valid envelope json");
    if let Some(free_fn) = out_free {
        // SAFETY: Freeing the buffer allocated by the trampoline with its matching callback.
        unsafe { free_fn(out_free_ctx, out_ptr, out_len) };
    }
    assert_eq!(parsed["err"]["name"], "DisplayError");
}
