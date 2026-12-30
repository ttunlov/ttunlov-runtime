//! Real upstream Blitz GPU/CPU window engine, `winit` event loop integration, and
//! `blob:`-only DOM sandbox for `ttunlov`.
//!
//! Zero GTK / zero `WebView` linkage on Linux: uses real upstream `blitz-dom`, `blitz-paint`,
//! `blitz-traits`, `anyrender_vello` (GPU `wgpu`/Vulkan/Metal/DX12), `anyrender_vello_cpu`
//! (CPU fallback), `accesskit`, and `winit` (`wayland-dlopen`, `x11`), with deterministic
//! headless execution when no display server is available or `TTUNLOV_RUNTIME_HEADLESS=1`.

pub mod blitz_document;
pub mod events;
pub mod native_loop;
pub mod sandbox;
pub mod window;

use std::ffi::{c_char, c_int, c_void};

use serde_json::{Value, json};
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, define_host_channel};

pub use window::{ColorScheme, UI_WINDOW_WAKE_BINDING, global_window_manager, wake_event_loop};

type RpcError = (&'static str, String);
type RpcDispatchResult = Result<Option<Value>, RpcError>;

#[expect(
    clippy::cast_possible_truncation,
    reason = "winit and JSON coordinates are f64 while Blitz/Vello layout uses f32"
)]
pub(crate) fn f64_to_f32(value: f64) -> f32 {
    value as f32
}

#[expect(
    clippy::cast_precision_loss,
    reason = "window pixel coordinates fit within f32 precision for UI layout"
)]
pub(crate) fn i32_to_f32(value: i32) -> f32 {
    value as f32
}

#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "viewport dimensions are clamped positive before rounding to physical pixels"
)]
pub(crate) fn f64_to_physical_u32(value: f64) -> u32 {
    value.max(0.0).round() as u32
}

/// Updates global system media preferences (`prefers-color-scheme`, `prefers-reduced-motion`),
/// pushes `ColorScheme` into every window's Blitz `BaseDocument`, and notifies live
/// `matchMedia()` subscriptions.
pub fn update_system_media_state(color_scheme: ColorScheme, prefers_reduced_motion: bool) {
    let mut manager = lock_unpoisoned(global_window_manager());
    manager.update_system_media_state(color_scheme, prefers_reduced_motion);
}

fn handle_system_media_state_bridge(is_dark: bool, prefers_reduced_motion: bool) {
    let color_scheme = if is_dark {
        ColorScheme::Dark
    } else {
        ColorScheme::Light
    };
    update_system_media_state(color_scheme, prefers_reduced_motion);
}

/// Registers component-scoped CSS (`.svelte-*`) shared across windows.
#[must_use]
pub fn register_component_css(css_text: &str) -> usize {
    let mut manager = lock_unpoisoned(global_window_manager());
    manager.register_component_css(css_text)
}

fn prepare_windows_for_hot_reload() {
    let mut manager = lock_unpoisoned(global_window_manager());
    manager.prepare_for_hot_reload();
}

fn replace_component_css_for_hot_reload(css_texts: &[String]) {
    let mut manager = lock_unpoisoned(global_window_manager());
    manager.replace_component_css(css_texts);
}

fn is_window_alive(window_id: u64) -> bool {
    let manager = lock_unpoisoned(global_window_manager());
    let window_identifier = format!("win-{window_id}");
    manager.window(&window_identifier).is_ok()
}

/// Main loop hook installed into `ApplicationConfiguration::ui_main_loop_hook`.
///
/// # Safety
///
/// `argument_count` and `argument_values` must satisfy the OS C `main` entry contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ttunlov_app_window_main_loop(
    _argument_count: c_int,
    _argument_values: *mut *mut c_char,
) -> c_int {
    let _ = global_window_manager();
    native_loop::run_native_ui_main_loop()
}

define_host_channel!(
    register_fn = ttunlov_register_app_window_rpc,
    binding_name = c"app_window_call",
    handler = handle_app_window_request,
    main_thread_only = ("WindowError", "ttunlov:app/window"),
    on_register = || {
        ttunlov_host_runtime::set_window_exists_hook(Some(is_window_alive));
        ttunlov_host_runtime::set_system_media_state_hook(handle_system_media_state_bridge);
        ttunlov_host_runtime::register_reload_reset_hook(prepare_windows_for_hot_reload);
        ttunlov_host_runtime::set_css_hot_update_hook(replace_component_css_for_hot_reload);
    },
);

/// Registers `"app_window_call"` and `"app_register_component_css"` on the native registry.
///
/// # Safety
///
/// `native_registry` must be a valid pointer to a `ttunlov_host_runtime::NativeRegistry`
/// (or Hermes native registry handle).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ttunlov_register_app_window(native_registry: *mut c_void) {
    // SAFETY: Caller guarantees `native_registry` is a valid registry handle.
    unsafe {
        ttunlov_register_app_window_rpc(native_registry);
        let _ = ttunlov_host_runtime::ttunlov_registry_register_strings(
            native_registry,
            c"app_register_component_css".as_ptr(),
            Some(host_app_register_component_css),
            std::ptr::null_mut(),
        );
    }
}

unsafe extern "C" fn host_app_register_component_css(
    _context: *mut c_void,
    argument_pointers: *const *const c_char,
    argument_lengths: *const usize,
    argument_count: usize,
) {
    // SAFETY: Host bridge provides valid pointers and lengths for `argument_count` entries.
    let args = unsafe {
        ttunlov_host_runtime::decode_c_string_args(
            argument_pointers,
            argument_lengths,
            argument_count,
        )
    };
    if let Some(css_text) = args.first() {
        let _ = register_component_css(css_text);
    }
}

fn handle_app_window_request(request: &mut RpcRequest<'_>) -> RpcResult {
    let mut manager = lock_unpoisoned(global_window_manager());
    for dispatcher in [
        dispatch_window_chrome_rpc,
        dispatch_dom_tree_rpc,
        dispatch_dom_content_rpc,
        dispatch_inline_style_and_selector_rpc,
        dispatch_layout_and_sandbox_rpc,
        dispatch_media_and_events_rpc,
    ] {
        if let Some(response) = dispatcher(&mut manager, request)
            .map_err(|(kind, message)| InteropError::new(kind, message))?
        {
            return Ok(response);
        }
    }

    Err(InteropError::type_error(format!(
        "Unknown app_window_call operation '{}'",
        request.operation
    )))
}

#[cfg(test)]
pub(crate) fn dispatch_app_window_rpc(
    operation: &str,
    payload_json: &str,
) -> Result<String, RpcError> {
    let mut request =
        RpcRequest::parse(operation, payload_json, &[]).map_err(|error| type_err(error.message))?;
    handle_app_window_request(&mut request)
        .map(|value| value.to_string())
        .map_err(|error| {
            let kind = if error.name == "WindowError" {
                "WindowError"
            } else {
                "TypeError"
            };
            (kind, error.message)
        })
}

fn dispatch_window_chrome_rpc(
    manager: &mut window::WindowManager,
    request: &RpcRequest<'_>,
) -> RpcDispatchResult {
    let response = match request.operation {
        "open_window" => manager.open_window(&request.payload),
        "close_window" => {
            let _ = manager.close_window(req_str(request, "windowId")?);
            Value::Null
        }
        "set_title" => {
            req_str(request, "title")?.clone_into(&mut window_mut(manager, request)?.title);
            Value::Null
        }
        "resize" => {
            let (width, height) = (req_f32(request, "width")?, req_f32(request, "height")?);
            manager
                .resize_window(req_str(request, "windowId")?, width, height)
                .map_err(window_err)?
        }
        "move" => {
            let window_id = req_str(request, "windowId")?;
            let (x, y) = (req_f32(request, "x")?, req_f32(request, "y")?);
            let window = manager.window_mut(window_id).map_err(window_err)?;
            window.x = x;
            window.y = y;
            manager.push_event(json!({ "type": "moved", "windowId": window_id, "x": x, "y": y }));
            json!({ "x": x, "y": y })
        }
        "focus" => {
            manager
                .focus_window(req_str(request, "windowId")?)
                .map_err(window_err)?;
            Value::Null
        }
        "set_state" => {
            let state = req_str(request, "state")?;
            state.clone_into(&mut window_mut(manager, request)?.state);
            json!({ "state": state })
        }
        "set_visible" => set_window_flag(manager, request, "visible", true, |w, v| {
            w.flags.set(window::WindowFlags::VISIBLE, v);
        })?,
        "set_resizable" => set_window_flag(manager, request, "resizable", true, |w, v| {
            w.flags.set(window::WindowFlags::RESIZABLE, v);
        })?,
        "set_decorations" => set_window_flag(manager, request, "decorations", true, |w, v| {
            w.flags.set(window::WindowFlags::DECORATIONS, v);
        })?,
        "set_always_on_top" => set_window_flag(manager, request, "alwaysOnTop", false, |w, v| {
            w.flags.set(window::WindowFlags::ALWAYS_ON_TOP, v);
        })?,
        "request_attention" => {
            let critical = request.optional_bool("critical").unwrap_or(false);
            window_mut(manager, request)?.pending_attention = Some(critical);
            Value::Null
        }
        _ => return Ok(None),
    };
    Ok(Some(response))
}

fn dispatch_dom_tree_rpc(
    manager: &mut window::WindowManager,
    request: &RpcRequest<'_>,
) -> RpcDispatchResult {
    let response = match request.operation {
        "create_element" => {
            let tag_name = req_str(request, "tagName")?;
            let window = window_mut(manager, request)?;
            let node_id = window
                .document
                .create_element(tag_name, request.optional_str("namespace"));
            window
                .document
                .describe_node(node_id, false)
                .unwrap_or(Value::Null)
        }
        "create_text_node" => {
            let node_id = window_mut(manager, request)?
                .document
                .create_text_node(request.optional_str("data").unwrap_or(""));
            json!({ "nodeId": node_id, "nodeType": blitz_document::TEXT_NODE })
        }
        "create_comment" => {
            let node_id = window_mut(manager, request)?
                .document
                .create_comment(request.optional_str("data").unwrap_or(""));
            json!({ "nodeId": node_id, "nodeType": blitz_document::COMMENT_NODE })
        }
        "create_document_fragment" => {
            let node_id = window_mut(manager, request)?
                .document
                .create_document_fragment();
            json!({ "nodeId": node_id, "nodeType": blitz_document::DOCUMENT_FRAGMENT_NODE })
        }
        "append_child" => {
            let (parent_id, child_id) =
                (req_u64(request, "parentId")?, req_u64(request, "childId")?);
            window_mut(manager, request)?
                .document
                .append_child(parent_id, child_id)
                .map_err(type_err)?;
            json!({ "nodeId": child_id })
        }
        "insert_before" => {
            let (parent_id, child_id) =
                (req_u64(request, "parentId")?, req_u64(request, "childId")?);
            window_mut(manager, request)?
                .document
                .insert_before(parent_id, child_id, request.optional_u64("referenceId"))
                .map_err(type_err)?;
            json!({ "nodeId": child_id })
        }
        "remove_child" => {
            let (parent_id, child_id) =
                (req_u64(request, "parentId")?, req_u64(request, "childId")?);
            window_mut(manager, request)?
                .document
                .remove_child(parent_id, child_id)
                .map_err(type_err)?;
            json!({ "nodeId": child_id })
        }
        "replace_child" => {
            let parent_id = req_u64(request, "parentId")?;
            let new_child_id = req_u64(request, "newChildId")?;
            let old_child_id = req_u64(request, "oldChildId")?;
            window_mut(manager, request)?
                .document
                .replace_child(parent_id, new_child_id, old_child_id)
                .map_err(type_err)?;
            json!({ "nodeId": old_child_id })
        }
        "clone_node" | "import_node" => {
            let node_id = req_u64(request, "nodeId")?;
            let subtree = request.optional_bool("subtree").unwrap_or(false);
            let window = window_mut(manager, request)?;
            let cloned_id = window
                .document
                .clone_node(node_id, subtree)
                .map_err(type_err)?;
            window
                .document
                .describe_node(cloned_id, true)
                .unwrap_or(Value::Null)
        }
        _ => return Ok(None),
    };
    Ok(Some(response))
}

fn dispatch_dom_content_rpc(
    manager: &mut window::WindowManager,
    request: &RpcRequest<'_>,
) -> RpcDispatchResult {
    let response = match request.operation {
        "set_attribute" => {
            let (node_id, name) = (req_u64(request, "nodeId")?, req_str(request, "name")?);
            let value = request.optional_str("value").unwrap_or("");
            match window_mut(manager, request)?
                .document
                .set_attribute(node_id, name, value)
                .map_err(type_err)?
            {
                Some(entry) => json!({ "blocked": true, "reason": entry.reason }),
                None => json!({ "blocked": false }),
            }
        }
        "get_attribute" => {
            let (node_id, name) = (req_u64(request, "nodeId")?, req_str(request, "name")?);
            json!({ "value": window_ref(manager, request)?.document.get_attribute(node_id, name) })
        }
        "remove_attribute" => {
            let (node_id, name) = (req_u64(request, "nodeId")?, req_str(request, "name")?);
            window_mut(manager, request)?
                .document
                .remove_attribute(node_id, name)
                .map_err(type_err)?;
            Value::Null
        }
        "set_text_content" => {
            let node_id = req_u64(request, "nodeId")?;
            window_mut(manager, request)?
                .document
                .set_text_content(node_id, request.optional_str("text").unwrap_or(""))
                .map_err(type_err)?;
            Value::Null
        }
        "get_text_content" => {
            let node_id = req_u64(request, "nodeId")?;
            json!({ "text": window_ref(manager, request)?.document.get_text_content(node_id) })
        }
        "set_inner_html" => {
            let node_id = req_u64(request, "nodeId")?;
            let window = window_mut(manager, request)?;
            let (child_ids, blocked_count) = window
                .document
                .set_inner_html(node_id, request.optional_str("html").unwrap_or(""))
                .map_err(type_err)?;
            let children: Vec<Value> = child_ids
                .into_iter()
                .filter_map(|id| window.document.describe_node(id, true))
                .collect();
            json!({ "children": children, "blockedCount": blocked_count })
        }
        "get_inner_html" => {
            let node_id = req_u64(request, "nodeId")?;
            json!({ "html": window_ref(manager, request)?.document.get_inner_html(node_id) })
        }
        _ => return Ok(None),
    };
    Ok(Some(response))
}

fn dispatch_inline_style_and_selector_rpc(
    manager: &mut window::WindowManager,
    request: &RpcRequest<'_>,
) -> RpcDispatchResult {
    let response = match request.operation {
        "set_inline_style" => {
            let node_id = req_u64(request, "nodeId")?;
            let property = req_str(request, "property")?;
            let value = request.optional_str("value").unwrap_or("");
            let priority = request.optional_str("priority").unwrap_or("");
            window_mut(manager, request)?
                .document
                .set_inline_style(node_id, property, value, priority)
                .map_err(type_err)?;
            Value::Null
        }
        "remove_inline_style" => {
            let node_id = req_u64(request, "nodeId")?;
            let property = req_str(request, "property")?;
            let previous = window_mut(manager, request)?
                .document
                .remove_inline_style(node_id, property)
                .map_err(type_err)?;
            json!({ "previous": previous })
        }
        "get_inline_style" => {
            let node_id = req_u64(request, "nodeId")?;
            let declarations: Vec<Value> = window_ref(manager, request)?
                .document
                .inline_styles(node_id)
                .into_iter()
                .map(|decl| json!({ "name": decl.name, "value": decl.value, "priority": decl.priority }))
                .collect();
            json!({ "declarations": declarations })
        }
        "query_selector" => {
            let selector = req_str(request, "selector")?;
            let window = window_ref(manager, request)?;
            let root_id = request
                .optional_u64("rootId")
                .unwrap_or(window.document.document_node_id);
            json!({ "nodeId": window.document.query_selector(root_id, selector) })
        }
        "query_selector_all" => {
            let selector = req_str(request, "selector")?;
            let window = window_ref(manager, request)?;
            let root_id = request
                .optional_u64("rootId")
                .unwrap_or(window.document.document_node_id);
            json!({ "nodeIds": window.document.query_selector_all(root_id, selector) })
        }
        "get_element_by_id" => {
            let id = req_str(request, "id")?;
            json!({ "nodeId": window_ref(manager, request)?.document.get_element_by_id(id) })
        }
        "matches" => {
            let (node_id, selector) = (req_u64(request, "nodeId")?, req_str(request, "selector")?);
            json!({ "matches": window_ref(manager, request)?.document.matches_selector(node_id, selector) })
        }
        "closest" => {
            let (node_id, selector) = (req_u64(request, "nodeId")?, req_str(request, "selector")?);
            json!({ "nodeId": window_ref(manager, request)?.document.closest(node_id, selector) })
        }
        _ => return Ok(None),
    };
    Ok(Some(response))
}

fn dispatch_layout_and_sandbox_rpc(
    manager: &mut window::WindowManager,
    request: &RpcRequest<'_>,
) -> RpcDispatchResult {
    let response = match request.operation {
        "get_bounding_client_rect" => manager
            .bounding_client_rect(req_str(request, "windowId")?, req_u64(request, "nodeId")?)
            .map_err(window_err)?,
        "get_computed_style" => {
            let node_id = req_u64(request, "nodeId")?;
            json!({ "properties": window_mut(manager, request)?.document.computed_style(node_id) })
        }
        "get_svg_total_length" => {
            let node_id = req_u64(request, "nodeId")?;
            json!({ "length": window_ref(manager, request)?.document.svg_total_length(node_id).unwrap_or(0.0) })
        }
        _ => return Ok(None),
    };
    Ok(Some(response))
}

fn dispatch_media_and_events_rpc(
    manager: &mut window::WindowManager,
    request: &RpcRequest<'_>,
) -> RpcDispatchResult {
    let response = match request.operation {
        "match_media" => {
            let query = req_str(request, "query")?;
            let system = manager.system_media_state();
            let window = window_mut(manager, request)?;
            let matches = window.evaluate_media_query(query, system);
            let query_id = window.next_media_query_id;
            window.next_media_query_id += 1;
            window.media_queries.insert(
                query_id,
                window::MediaQuerySubscription {
                    query_id,
                    media: query.to_owned(),
                    last_matches: matches,
                },
            );
            json!({ "queryId": query_id, "media": query, "matches": matches })
        }
        "drain_events" => Value::Array(manager.drain_events()),
        _ => return Ok(None),
    };
    Ok(Some(response))
}

fn set_window_flag(
    manager: &mut window::WindowManager,
    request: &RpcRequest<'_>,
    field: &str,
    default: bool,
    apply: impl FnOnce(&mut window::WindowStateRecord, bool),
) -> Result<Value, RpcError> {
    let flag = request.optional_bool(field).unwrap_or(default);
    apply(window_mut(manager, request)?, flag);
    Ok(json!({ field: flag }))
}

fn type_err(message: String) -> RpcError {
    ("TypeError", message)
}

fn window_err(message: String) -> RpcError {
    ("WindowError", message)
}

fn window_ref<'a>(
    manager: &'a window::WindowManager,
    request: &RpcRequest<'_>,
) -> Result<&'a window::WindowStateRecord, RpcError> {
    manager
        .window(req_str(request, "windowId")?)
        .map_err(window_err)
}

fn window_mut<'a>(
    manager: &'a mut window::WindowManager,
    request: &RpcRequest<'_>,
) -> Result<&'a mut window::WindowStateRecord, RpcError> {
    manager
        .window_mut(req_str(request, "windowId")?)
        .map_err(window_err)
}

fn req_str<'a>(request: &'a RpcRequest<'_>, field: &str) -> Result<&'a str, RpcError> {
    request.str(field).map_err(|error| type_err(error.message))
}

fn req_u64(request: &RpcRequest<'_>, field: &str) -> Result<u64, RpcError> {
    request.u64(field).map_err(|error| type_err(error.message))
}

fn req_f32(request: &RpcRequest<'_>, field: &str) -> Result<f32, RpcError> {
    request.f32(field).map_err(|error| type_err(error.message))
}

#[cfg(test)]
mod tests;
