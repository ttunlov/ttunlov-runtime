use std::sync::Mutex;

use super::*;

static LAST_MEDIA_STATE: OnceLock<Mutex<Vec<(bool, bool)>>> = OnceLock::new();

fn record_media_state(is_dark: bool, prefers_reduced_motion: bool) {
    let storage = LAST_MEDIA_STATE.get_or_init(|| Mutex::new(Vec::new()));
    lock_unpoisoned(storage).push((is_dark, prefers_reduced_motion));
}

#[test]
fn normalizes_accent_colors_to_lowercase_rrggbb() {
    assert_eq!(
        normalize_rgb_tuple_to_hex(0.0, 0.5, 1.0),
        Some("#0080ff".to_owned())
    );
    assert_eq!(
        normalize_rgb_tuple_to_hex(1.5, -0.2, 0.0),
        Some("#ff0000".to_owned())
    );
    assert_eq!(normalize_rgb_tuple_to_hex(f64::NAN, 0.0, 0.0), None);
}

#[test]
fn parses_xdg_portal_codes_and_json_patches() {
    assert_eq!(ColorScheme::from_portal_code(0), ColorScheme::Light);
    assert_eq!(ColorScheme::from_portal_code(1), ColorScheme::Dark);
    assert_eq!(ColorScheme::from_portal_code(2), ColorScheme::Light);
    assert_eq!(
        ContrastPreference::from_portal_code(0),
        ContrastPreference::Standard
    );
    assert_eq!(
        ContrastPreference::from_portal_code(1),
        ContrastPreference::High
    );

    let patched = apply_theme_json_patch(
        &SystemThemeSnapshot::default(),
        &json!({
            "colorScheme": "dark",
            "contrast": "high",
            "reducedMotion": true,
            "accentColor": "#AA55FF",
        }),
    );
    assert_eq!(patched.color_scheme, ColorScheme::Dark);
    assert_eq!(patched.contrast, ContrastPreference::High);
    assert!(patched.reduced_motion);
    assert_eq!(patched.accent_color.as_deref(), Some("#AA55FF"));
}

#[test]
fn propagates_theme_updates_to_host_runtime_hook_and_passive_subscribers() {
    ttunlov_host_runtime::set_system_media_state_hook(record_media_state);
    subscribe_theme_change();

    let dark_reduced = SystemThemeSnapshot {
        color_scheme: ColorScheme::Dark,
        contrast: ContrastPreference::Standard,
        reduced_motion: true,
        accent_color: Some("#112233".to_owned()),
    };
    let notified = apply_system_theme_update(&dark_reduced);
    assert!(notified);

    let recorded = lock_unpoisoned(LAST_MEDIA_STATE.get_or_init(|| Mutex::new(Vec::new())));
    assert!(recorded.contains(&(true, true)));
    drop(recorded);

    let events: Vec<Value> =
        serde_json::from_str(&drain_theme_events_json()).expect("valid event json");
    assert_ne!(events, [] as [Value; 0]);
    assert_eq!(
        events
            .last()
            .and_then(|event| event.get("theme"))
            .and_then(|theme| theme.get("colorScheme"))
            .and_then(Value::as_str),
        Some("dark")
    );

    unsubscribe_theme_change();
    // Reset cached theme state.
    lock_unpoisoned(observer_state()).current_theme = None;
}

#[test]
fn rejects_worker_thread_calls() {
    let mut registry = ttunlov_host_runtime::NativeRegistry::new();
    // SAFETY: `registry` is a valid `NativeRegistry` for this call.
    unsafe { ttunlov_register_app_theme(registry.as_raw_ptr()) };
    let (_, trampoline, context) = registry
        .iter_string_rpc()
        .find(|(name, _, _)| *name == "app_theme_call")
        .expect("app_theme_call registered");

    let args = [b"get_system_theme".as_slice(), b"{}".as_slice()];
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
    assert_eq!(parsed["err"]["name"], "ThemeError");
}
