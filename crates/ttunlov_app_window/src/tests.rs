use std::sync::{Arc, Mutex};

use blitz_traits::events::{
    BlitzKeyEvent, BlitzPointerEvent, BlitzPointerId, BlitzWheelDelta, BlitzWheelEvent,
    BlitzWheelPhase, BlitzWheelSource, KeyState, MouseEventButton, MouseEventButtons, Point,
    PointerCoords, PointerDetails, UiEvent, UiEventData,
};
use blitz_traits::net::{Bytes, NetHandler, NetProvider, Request};
use keyboard_types::{Code, Key, Location, Modifiers};
use ttunlov_web_blob::{BlobEntry, object_url_registry};
use url::Url;

use super::*;

struct TestNetHandler(Arc<Mutex<Result<Vec<u8>, String>>>);

impl NetHandler for TestNetHandler {
    fn bytes(self: Box<Self>, _resolved_url: String, bytes: Bytes) {
        *lock_unpoisoned(&self.0) = Ok(bytes.to_vec());
    }

    fn error(self: Box<Self>, _url: String, error: String) {
        *lock_unpoisoned(&self.0) = Err(error);
    }
}

#[test]
fn enforces_worker_thread_affinity() {
    let handle = std::thread::spawn(|| {
        let mut registry = ttunlov_host_runtime::NativeRegistry::new();
        // SAFETY: `registry` is a valid `NativeRegistry` for this call.
        unsafe { ttunlov_register_app_window(registry.as_raw_ptr()) };
        let (_, trampoline, context) = registry
            .iter_string_rpc()
            .find(|(name, _, _)| *name == "app_window_call")
            .expect("app_window_call registered");

        let args = [b"open_window".as_slice(), b"{}".as_slice()];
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
        let response = String::from_utf8_lossy(bytes).into_owned();
        if let Some(free_fn) = out_free {
            // SAFETY: Freeing the buffer allocated by the trampoline with its matching callback.
            unsafe { free_fn(out_free_ctx, out_ptr, out_len) };
        }
        response
    });
    let result = handle.join().expect("thread completes");
    assert!(result.contains("WindowError"), "got: {result}");
}

#[test]
fn blob_only_net_provider_allows_blobs_and_blocks_other_schemes() {
    let provider = sandbox::BlobOnlyNetProvider::new();
    let blob_url =
        object_url_registry().create_object_url(BlobEntry::from_static(b"ok", "text/plain"));

    let ok_slot = Arc::new(Mutex::new(Err("unset".to_owned())));
    provider.fetch(
        1,
        Request::get(Url::parse(&blob_url).expect("valid blob url")),
        Box::new(TestNetHandler(Arc::clone(&ok_slot))),
    );
    assert_eq!(*lock_unpoisoned(&ok_slot), Ok(b"ok".to_vec()));
    let _ = object_url_registry().revoke_object_url(&blob_url);

    for blocked in [
        "https://example.com/pixel.png",
        "http://example.com/a.css",
        "file:///etc/passwd",
        "data:text/plain,hello",
    ] {
        let err_slot = Arc::new(Mutex::new(Ok(Vec::new())));
        provider.fetch(
            1,
            Request::get(Url::parse(blocked).expect("valid url")),
            Box::new(TestNetHandler(Arc::clone(&err_slot))),
        );
        assert!(
            lock_unpoisoned(&err_slot).is_err(),
            "expected {blocked} to be blocked"
        );
    }
}

fn build_single_button_document(doc: &mut blitz_document::BlitzDocument) -> u64 {
    let style = doc.create_element("style", None);
    doc.set_text_content(
        style,
        "html, body { margin: 0; height: 100%; } main { display: flex; flex-direction: column; height: 100%; padding: 12px; } section { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; flex: 1; } button { min-height: 40px; }",
    )
    .expect("style text");
    doc.append_child(doc.head_node_id, style)
        .expect("append style");

    let main_node = doc.create_element("main", None);
    let section_node = doc.create_element("section", None);
    let button_node = doc.create_element("button", None);
    doc.set_text_content(button_node, "7").expect("button text");
    doc.append_child(section_node, button_node)
        .expect("append button");
    doc.append_child(main_node, section_node)
        .expect("append section");
    doc.append_child(doc.body_node_id, main_node)
        .expect("append main");
    button_node
}

fn dispatch_click_key_and_wheel(
    doc: &mut blitz_document::BlitzDocument,
    coords: PointerCoords,
) -> Vec<blitz_traits::events::DomEvent> {
    let pointer_down = BlitzPointerEvent {
        id: BlitzPointerId::MOUSE,
        is_primary: true,
        coords,
        button: MouseEventButton::Main,
        buttons: MouseEventButtons::Primary,
        mods: Modifiers::empty(),
        details: PointerDetails::default(),
        element: Point::default(),
        active_pointers: Arc::default(),
    };
    let mut emitted = doc.dispatch_ui_event(UiEvent::untimed(UiEventData::PointerDown(
        pointer_down.clone(),
    )));
    let pointer_up = BlitzPointerEvent {
        buttons: MouseEventButtons::empty(),
        ..pointer_down
    };
    emitted.extend(doc.dispatch_ui_event(UiEvent::untimed(UiEventData::PointerUp(pointer_up))));
    emitted.extend(
        doc.dispatch_ui_event(UiEvent::untimed(UiEventData::KeyDown(BlitzKeyEvent {
            key: Key::Character("7".to_owned()),
            code: Code::Digit7,
            modifiers: Modifiers::empty(),
            location: Location::Standard,
            is_auto_repeating: false,
            is_composing: false,
            state: KeyState::Pressed,
            text: Some("7".into()),
        }))),
    );
    emitted.extend(
        doc.dispatch_ui_event(UiEvent::untimed(UiEventData::Wheel(BlitzWheelEvent {
            delta: BlitzWheelDelta::Pixels(0.0, 12.0),
            phase: BlitzWheelPhase::Moved,
            source: BlitzWheelSource::Wheel,
            coords,
            buttons: MouseEventButtons::empty(),
            mods: Modifiers::empty(),
            element: Point::default(),
        }))),
    );
    emitted
}

#[test]
fn blitz_stylo_taffy_layout_and_event_driver_dispatch() {
    let mut manager = window::WindowManager::new();
    let snapshot = manager.open_window(&json!({
        "title": "Blitz Calc",
        "width": 280,
        "height": 360,
    }));
    let window_id = snapshot["id"].as_str().expect("window id").to_owned();

    let (button_id, emitted) = {
        let record = manager.window_mut(&window_id).expect("window record");
        let doc = &mut record.document;
        let button_node = build_single_button_document(doc);

        // Verify Stylo selector matching and computed style.
        assert_eq!(
            doc.query_selector(doc.body_node_id, "section > button"),
            Some(button_node)
        );
        let rect = doc.bounding_client_rect(button_node);
        let x = crate::f64_to_f32(rect["x"].as_f64().expect("x"));
        let y = crate::f64_to_f32(rect["y"].as_f64().expect("y"));
        let width = crate::f64_to_f32(rect["width"].as_f64().expect("width"));
        let height = crate::f64_to_f32(rect["height"].as_f64().expect("height"));
        assert!(
            width > 0.0 && height > 0.0,
            "expected real taffy rect: {rect}"
        );

        let coords = PointerCoords {
            page_x: x + width * 0.5,
            page_y: y + height * 0.5,
            screen_x: 0.0,
            screen_y: 0.0,
            client_x: x + width * 0.5,
            client_y: y + height * 0.5,
        };
        let dispatched = dispatch_click_key_and_wheel(doc, coords);
        // Verify unregistered text-node event targets resolve to their owning Element.
        let button_blitz_id = doc.blitz_id_for_js(button_node).expect("button blitz id");
        let text_child_blitz_id = doc
            .doc
            .get_node(button_blitz_id)
            .and_then(|node| node.children.first().copied())
            .expect("text child blitz id");
        assert_eq!(
            doc.resolve_js_event_target(text_child_blitz_id),
            button_node
        );

        let envelopes: Vec<Value> = dispatched
            .iter()
            .map(|event| events::dom_event_to_json(&window_id, doc, event))
            .collect();
        (button_node, envelopes)
    };

    assert!(
        emitted.iter().any(|e| e["type"] == "dom_event"
            && e["eventType"] == "pointerdown"
            && e["nodeId"] == button_id),
        "events: {emitted:?}"
    );
    assert!(
        emitted.iter().any(|e| e["type"] == "dom_event"
            && e["eventType"] == "click"
            && e["nodeId"] == button_id),
        "events: {emitted:?}"
    );
    assert!(
        emitted
            .iter()
            .any(|e| e["type"] == "dom_event" && e["eventType"] == "keydown"),
        "events: {emitted:?}"
    );
    assert!(
        emitted
            .iter()
            .any(|e| e["type"] == "dom_event" && e["eventType"] == "wheel"),
        "events: {emitted:?}"
    );
}

fn build_calculator_document(doc: &mut blitz_document::BlitzDocument) -> Vec<(&'static str, u64)> {
    let keypad_keys = [
        "7", "8", "9", "/", "4", "5", "6", "*", "1", "2", "3", "-", "C", "0", "=", "+",
    ];
    let stylesheet = "
html,
body {
  margin: 0;
  height: 100%;
}

main {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  padding: 12px;
  box-sizing: border-box;
}

output {
  display: block;
  text-align: right;
}

section {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  flex: 1;
}

button:hover {
  background-color: #cccccc;
}
";

    let style_el = doc.create_element("style", None);
    doc.set_text_content(style_el, stylesheet).expect("style");
    doc.append_child(doc.head_node_id, style_el)
        .expect("append style");

    let main_el = doc.create_element("main", None);
    let display_el = doc.create_element("output", None);
    let keypad_el = doc.create_element("section", None);

    let mut button_ids = Vec::new();
    for key in keypad_keys {
        let btn = doc.create_element("button", None);
        let _ = doc.set_attribute(btn, "type", "button").expect("type attr");
        doc.set_text_content(btn, key).expect("btn text");
        doc.append_child(keypad_el, btn).expect("append btn");
        button_ids.push((key, btn));
    }
    doc.append_child(main_el, display_el)
        .expect("append output");
    doc.append_child(main_el, keypad_el).expect("append keypad");
    doc.append_child(doc.body_node_id, main_el)
        .expect("append main");
    doc.set_text_content(display_el, "0").expect("display 0");
    button_ids
}

fn dispatch_hover_and_click(
    doc: &mut blitz_document::BlitzDocument,
    input_state: &mut events::WindowInputState,
    window_id: &str,
    key: &str,
    button_js_id: u64,
    scale_factor: f64,
    timestamp: blitz_traits::time::Timestamp,
) {
    use winit::dpi::PhysicalPosition;
    use winit::event::{ButtonSource, ElementState, MouseButton, PointerSource, WindowEvent};

    let rect = doc.bounding_client_rect(button_js_id);
    let bx = rect["x"].as_f64().expect("bx");
    let by = rect["y"].as_f64().expect("by");
    let bw = rect["width"].as_f64().expect("bw");
    let bh = rect["height"].as_f64().expect("bh");
    assert!(
        bw > 20.0 && bh > 20.0,
        "button {key} had degenerate rect: {rect}"
    );

    let physical_x = (bx + bw * 0.5) * scale_factor;
    let physical_y = (by + bh * 0.5) * scale_factor;
    let position = PhysicalPosition::new(physical_x, physical_y);
    let pointer_move_event = WindowEvent::PointerMoved {
        device_id: None,
        position,
        primary: true,
        source: PointerSource::Mouse,
    };
    let pointer_press_event = WindowEvent::PointerButton {
        device_id: None,
        state: ElementState::Pressed,
        position,
        primary: true,
        button: ButtonSource::Mouse(MouseButton::Left),
        is_macos_activation_click: false,
    };
    let pointer_release_event = WindowEvent::PointerButton {
        device_id: None,
        state: ElementState::Released,
        position,
        primary: true,
        button: ButtonSource::Mouse(MouseButton::Left),
        is_macos_activation_click: false,
    };

    let unhovered_background = doc
        .computed_style(button_js_id)
        .get("background-color")
        .cloned()
        .unwrap_or_default();

    let mut all_emitted = Vec::new();
    let hover_ui_event = input_state
        .translate_window_event(&pointer_move_event, scale_factor, timestamp)
        .expect("hover ui event");
    doc.resolve_now();
    all_emitted.extend(doc.dispatch_ui_event(hover_ui_event));
    doc.resolve_now();

    let hovered_background = doc
        .computed_style(button_js_id)
        .get("background-color")
        .cloned()
        .unwrap_or_default();
    assert_ne!(
        unhovered_background, hovered_background,
        "button '{key}' did not change background-color on :hover (remained {unhovered_background})"
    );

    for window_event in [&pointer_press_event, &pointer_release_event] {
        let translated_ui_event = input_state
            .translate_window_event(window_event, scale_factor, timestamp)
            .expect("ui event");
        doc.resolve_now();
        all_emitted.extend(doc.dispatch_ui_event(translated_ui_event));
    }
    let json_events: Vec<Value> = all_emitted
        .iter()
        .map(|ev| events::dom_event_to_json(window_id, doc, ev))
        .collect();
    assert!(
        json_events
            .iter()
            .any(|e| e["eventType"] == "click" && e["nodeId"] == button_js_id),
        "clicking button '{key}' at ({physical_x}, {physical_y}) rect={rect} failed to target button {button_js_id}: {json_events:?}"
    );
}

#[test]
fn calculator_dom_exact_layout_hover_and_mouse_click() {
    let mut manager = window::WindowManager::new();
    let snapshot = manager.open_window(&json!({
        "title": "Calculator",
        "width": 280,
        "height": 360,
    }));
    let window_id = snapshot["id"].as_str().expect("window id").to_owned();

    let record = manager.window_mut(&window_id).expect("window record");
    let doc = &mut record.document;
    let button_ids = build_calculator_document(doc);

    // Test at HiDPI scale 1.5x (420x540 physical)
    doc.set_viewport(280.0, 360.0, 1.5, blitz_traits::shell::ColorScheme::Light);
    doc.resolve_now();

    let mut input_state = events::WindowInputState::default();
    let ts = blitz_traits::time::Timestamp::from_duration(std::time::Duration::from_millis(10));

    for (key, btn_js_id) in &button_ids {
        dispatch_hover_and_click(doc, &mut input_state, &window_id, key, *btn_js_id, 1.5, ts);
    }
}

#[test]
fn supports_multi_window_isolation_close_veto_and_media_updates() {
    let win_a: Value = serde_json::from_str(
        &dispatch_app_window_rpc("open_window", r#"{"title":"A","width":800,"height":600}"#)
            .expect("open A"),
    )
    .expect("json");
    let win_b: Value = serde_json::from_str(
        &dispatch_app_window_rpc("open_window", r#"{"title":"B","width":640,"height":480}"#)
            .expect("open B"),
    )
    .expect("json");

    let id_a = win_a["id"].as_str().expect("id A");
    let id_b = win_b["id"].as_str().expect("id B");
    assert_ne!(id_a, id_b);

    let mq: Value = serde_json::from_str(
        &dispatch_app_window_rpc(
            "match_media",
            &json!({"windowId": id_a, "query": "(prefers-color-scheme: dark)"}).to_string(),
        )
        .expect("matchMedia"),
    )
    .expect("json");
    assert_eq!(mq["matches"], false);

    update_system_media_state(ColorScheme::Dark, true);
    let events: Value =
        serde_json::from_str(&dispatch_app_window_rpc("drain_events", "{}").expect("drain_events"))
            .expect("json");
    assert!(
        events
            .as_array()
            .expect("array")
            .iter()
            .any(|e| e["type"] == "media_query_change" && e["matches"] == true)
    );

    {
        let mut manager = lock_unpoisoned(global_window_manager());
        manager.request_close(id_a).expect("request_close");
    }
    let close_events: Value =
        serde_json::from_str(&dispatch_app_window_rpc("drain_events", "{}").expect("drain_events"))
            .expect("json");
    assert!(
        close_events
            .as_array()
            .expect("array")
            .iter()
            .any(|e| e["type"] == "close_requested" && e["windowId"] == id_a)
    );

    let _ = dispatch_app_window_rpc("close_window", &json!({"windowId": id_a}).to_string())
        .expect("close A");
    let _ = dispatch_app_window_rpc("close_window", &json!({"windowId": id_b}).to_string())
        .expect("close B");
}
