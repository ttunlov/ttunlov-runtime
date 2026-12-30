//! Unit tests for `ttunlov_app_tray` covering PNG/ICO validation, invalid icon rejection,
//! active-handle keep-alive accounting, and click/double-click event dispatch.

use std::sync::Mutex;

use serde_json::{Value, json};
use ttunlov_host_runtime::event_loop::{HostRuntimeContext, enter_runtime_context};
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::RpcRequest;

use crate::{
    CreateTrayOptions, TRAY_HEADLESS_MOCK_ENV, TrayClickButton, TrayIconFormat, create_tray,
    decode_tray_icon, dispose_tray, drain_tray_events_json, handle_app_tray_binary_request,
    set_tray_icon, set_tray_menu, set_tray_title, set_tray_tooltip, simulate_tray_click,
};

static MOCK_ENV_LOCK: Mutex<()> = Mutex::new(());

fn with_headless_mock<T>(callback: impl FnOnce() -> T) -> T {
    let _guard = lock_unpoisoned(&MOCK_ENV_LOCK);
    // SAFETY: Serialized by `MOCK_ENV_LOCK`; restores environment variable before returning.
    unsafe {
        std::env::set_var(TRAY_HEADLESS_MOCK_ENV, "1");
    }
    let output = callback();
    // SAFETY: Serialized by `MOCK_ENV_LOCK`.
    unsafe {
        std::env::remove_var(TRAY_HEADLESS_MOCK_ENV);
    }
    output
}

fn minimal_png_bytes(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(24);
    bytes.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    bytes.extend_from_slice(&13_u32.to_be_bytes());
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes
}

fn minimal_ico_bytes(width: u8, height: u8) -> Vec<u8> {
    let mut bytes = vec![0_u8; 22];
    bytes[0..4].copy_from_slice(b"\x00\x00\x01\x00");
    bytes[4..6].copy_from_slice(&1_u16.to_le_bytes());
    bytes[6] = width;
    bytes[7] = height;
    bytes
}

#[test]
fn validates_png_and_ico_headers() {
    let png_bytes = minimal_png_bytes(2, 2);
    let decoded_png = decode_tray_icon(&png_bytes).expect("PNG must validate");
    assert_eq!(decoded_png.format, TrayIconFormat::Png);
    assert_eq!(decoded_png.width, 2);
    assert_eq!(decoded_png.height, 2);
    assert_eq!(decoded_png.encoded_bytes, png_bytes);

    let ico_bytes = minimal_ico_bytes(16, 16);
    let decoded_ico = decode_tray_icon(&ico_bytes).expect("ICO must validate");
    assert_eq!(decoded_ico.format, TrayIconFormat::Ico);
    assert_eq!(decoded_ico.width, 16);
    assert_eq!(decoded_ico.height, 16);
}

#[test]
fn rejects_empty_and_invalid_icon_bytes() {
    assert!(decode_tray_icon(&[]).is_err());
    assert!(decode_tray_icon(b"not an image").is_err());
    assert!(decode_tray_icon(b"\x89PNG\r\n\x1a\n").is_err());
    assert!(decode_tray_icon(b"\x00\x00\x01\x00").is_err());

    let mut request = RpcRequest {
        operation: "create",
        payload: json!({}),
        bytes: &[],
    };
    let error = handle_app_tray_binary_request(&mut request).expect_err("empty icon must fail");
    assert_eq!(error.name, "TrayIconError");
}

#[test]
fn holds_active_handle_until_tray_is_disposed() {
    with_headless_mock(|| {
        let runtime_context = HostRuntimeContext::new().expect("create host runtime context");
        let _guard = enter_runtime_context(runtime_context.clone());
        assert_eq!(runtime_context.active_handle_count(), 0);

        let png_bytes = minimal_png_bytes(2, 2);
        let tray_id = create_tray(CreateTrayOptions {
            icon_bytes: png_bytes.clone(),
            menu_id: None,
            show_menu_on_left_click: false,
            title: Some("Idle".to_owned()),
            tooltip: Some("Tray test".to_owned()),
        })
        .expect("create mock tray");
        assert_eq!(runtime_context.active_handle_count(), 1);

        set_tray_title(tray_id, Some("Active")).expect("set title");
        set_tray_tooltip(tray_id, Some("Running")).expect("set tooltip");
        set_tray_menu(tray_id, Some(42)).expect("set menu");
        let dimensions = set_tray_icon(tray_id, &png_bytes).expect("set icon");
        assert_eq!(dimensions, (2, 2));

        assert!(dispose_tray(tray_id));
        assert_eq!(runtime_context.active_handle_count(), 0);
        assert!(!dispose_tray(tray_id));
    });
}

#[test]
fn dispatches_click_and_double_click_events() {
    with_headless_mock(|| {
        let _ = drain_tray_events_json();
        let png_bytes = minimal_png_bytes(2, 2);
        let tray_id = create_tray(CreateTrayOptions {
            icon_bytes: png_bytes,
            menu_id: None,
            show_menu_on_left_click: false,
            title: None,
            tooltip: None,
        })
        .expect("create mock tray");

        let click_event = simulate_tray_click(tray_id, TrayClickButton::Left, 12.0, 24.0, false)
            .expect("simulate left click");
        assert_eq!(click_event["type"], "click");
        assert_eq!(click_event["button"], "left");

        let double_click_event =
            simulate_tray_click(tray_id, TrayClickButton::Right, 30.0, 40.0, true)
                .expect("simulate double click");
        assert_eq!(double_click_event["type"], "doubleClick");
        assert_eq!(double_click_event["button"], "right");

        let drained: Value = serde_json::from_str(&drain_tray_events_json()).expect("valid JSON");
        let events = drained.as_array().expect("event array");
        assert_eq!(events.len(), 2);
        assert_eq!(events[0]["x"], 12.0);
        assert_eq!(events[1]["y"], 40.0);

        let _ = dispose_tray(tray_id);
    });
}
