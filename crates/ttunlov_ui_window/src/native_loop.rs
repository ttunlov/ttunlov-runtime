//! Real `winit` main-thread event loop and Blitz `anyrender_vello` (GPU) /
//! `anyrender_vello_cpu` (CPU fallback) presenter for desktop Linux (Wayland + X11, zero GTK).
//!
//! Automatically falls back to the headless event loop when `TTUNLOV_HEADLESS_UI=1` or when
//! no display server (`WAYLAND_DISPLAY` / `DISPLAY`) is available.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use anyrender::{WindowHandle, WindowRenderer};
use anyrender_vello::VelloWindowRenderer;
use blitz_traits::shell::ShellProvider;
use blitz_traits::time::Timestamp;
use serde_json::json;
use ttunlov_host_runtime::lock_unpoisoned;
use winit::application::ApplicationHandler;
use winit::cursor::{Cursor, CursorIcon};
use winit::dpi::{LogicalPosition, LogicalSize};
use winit::event::WindowEvent;
use winit::event_loop::pump_events::PumpStatus;
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop, EventLoopProxy};
use winit::window::{
    ImeCapabilities, ImeEnableRequest, ImeRequest, ImeRequestData, UserAttentionType, Window,
    WindowAttributes, WindowId as WinitWindowId, WindowLevel,
};

use crate::events::{WindowInputState, dom_event_to_json};
use crate::window::{ColorScheme, global_window_manager, should_use_headless_mode};

enum WindowShellEvent {
    RequestRedraw { doc_id: usize },
    CloseWindow { window_id: WinitWindowId },
}

#[derive(Clone)]
struct WindowShellProxy {
    winit_proxy: EventLoopProxy,
    sender: Sender<WindowShellEvent>,
}

impl WindowShellProxy {
    fn new(winit_proxy: EventLoopProxy) -> (Self, Receiver<WindowShellEvent>) {
        let (sender, receiver) = channel();
        (
            Self {
                winit_proxy,
                sender,
            },
            receiver,
        )
    }

    fn wake_up(&self) {
        self.winit_proxy.wake_up();
    }

    fn send_event(&self, event: WindowShellEvent) {
        let _ = self.sender.send(event);
        self.wake_up();
    }
}

struct WindowShellProvider {
    window: Arc<dyn Window>,
    proxy: WindowShellProxy,
    doc_id: usize,
}

impl WindowShellProvider {
    fn new(window: Arc<dyn Window>, proxy: WindowShellProxy, doc_id: usize) -> Self {
        Self {
            window,
            proxy,
            doc_id,
        }
    }
}

impl ShellProvider for WindowShellProvider {
    fn request_redraw(&self) {
        self.proxy.send_event(WindowShellEvent::RequestRedraw {
            doc_id: self.doc_id,
        });
    }

    fn set_cursor(&self, icon: Option<CursorIcon>) {
        if let Some(icon) = icon {
            self.window.set_cursor_visible(true);
            self.window.set_cursor(Cursor::Icon(icon));
        } else {
            self.window.set_cursor(Cursor::Icon(CursorIcon::Default));
            self.window.set_cursor_visible(false);
        }
    }

    fn set_window_title(&self, title: String) {
        self.window.set_title(&title);
    }

    fn set_ime_enabled(&self, is_enabled: bool) {
        if is_enabled {
            if let Some(enable_request) =
                ImeEnableRequest::new(ImeCapabilities::new(), ImeRequestData::default())
            {
                let _ = self
                    .window
                    .request_ime_update(ImeRequest::Enable(enable_request));
            }
        } else {
            let _ = self.window.request_ime_update(ImeRequest::Disable);
        }
    }

    fn set_ime_cursor_area(&self, x: f32, y: f32, width: f32, height: f32) {
        let _ = self.window.request_ime_update(ImeRequest::Update(
            ImeRequestData::default().with_cursor_area(
                LogicalPosition::new(x, y).into(),
                LogicalSize::new(width, height).into(),
            ),
        ));
    }

    fn request_window_close(&self) {
        self.proxy.send_event(WindowShellEvent::CloseWindow {
            window_id: self.window.id(),
        });
    }

    fn set_window_minimized(&self, minimized: bool) {
        self.window.set_minimized(minimized);
    }

    fn set_window_maximized(&self, maximized: bool) {
        self.window.set_maximized(maximized);
    }

    fn is_window_maximized(&self) -> bool {
        self.window.is_maximized()
    }

    fn set_window_decorations(&self, decorations: bool) {
        self.window.set_decorations(decorations);
    }

    fn drag_window(&self) {
        let _ = self.window.drag_window();
    }
}

static SHELL_PROXY: OnceLock<Mutex<Option<WindowShellProxy>>> = OnceLock::new();

fn shell_proxy_slot() -> &'static Mutex<Option<WindowShellProxy>> {
    SHELL_PROXY.get_or_init(|| Mutex::new(None))
}

thread_local! {
    static WINIT_EVENT_LOOP: RefCell<Option<EventLoop>> = const { RefCell::new(None) };
    static NATIVE_APP: RefCell<Option<NativeApp>> = const { RefCell::new(None) };
}

/// GPU-accelerated `vello`/`wgpu` Vulkan window renderer.
struct ActiveWindowRenderer(Box<VelloWindowRenderer>);

impl ActiveWindowRenderer {
    fn create(window: Arc<dyn Window>, width: u32, height: u32) -> Option<Self> {
        let handle: Arc<dyn WindowHandle> = Arc::new(window);
        let mut gpu = VelloWindowRenderer::new();
        gpu.resume(handle, width, height, || {});
        if gpu.complete_resume() && gpu.is_active() {
            return Some(Self(Box::new(gpu)));
        }
        None
    }

    fn set_size(&mut self, width: u32, height: u32) {
        self.0.set_size(width, height);
    }

    fn paint_document(&mut self, doc: &mut blitz_dom::BaseDocument, width: u32, height: u32) {
        self.0.render(|painter| {
            // `doc.viewport()` already carries the HiDPI scale factor; `visual_zoom` must be `1.0`
            // so HiDPI displays are not scaled twice (`scale_factor^2`).
            blitz_paint::paint_scene(painter, doc, 1.0, width, height, 0, 0);
        });
    }
}

struct NativeWindowHandle {
    window: Arc<dyn Window>,
    renderer: ActiveWindowRenderer,
    input_state: WindowInputState,
    last_title: String,
    last_flags: crate::window::WindowFlags,
    last_size: (f32, f32),
    last_position: (f32, f32),
    last_state: String,
    last_focused: bool,
    last_rendered_revision: u64,
    last_rendered_size: (u32, u32),
    last_rendered_color_scheme: ColorScheme,
}

struct NativeApp {
    proxy: WindowShellProxy,
    shell_events: Receiver<WindowShellEvent>,
    windows_by_id: HashMap<String, NativeWindowHandle>,
    os_to_window_id: HashMap<WinitWindowId, String>,
    doc_to_window_id: HashMap<usize, String>,
    start_instant: Instant,
}

impl NativeApp {
    fn new(proxy: WindowShellProxy, shell_events: Receiver<WindowShellEvent>) -> Self {
        Self {
            proxy,
            shell_events,
            windows_by_id: HashMap::new(),
            os_to_window_id: HashMap::new(),
            doc_to_window_id: HashMap::new(),
            start_instant: Instant::now(),
        }
    }

    fn current_timestamp(&self) -> Timestamp {
        Timestamp::from_duration(self.start_instant.elapsed())
    }

    fn drain_shell_events(&mut self) {
        while let Ok(shell_event) = self.shell_events.try_recv() {
            match shell_event {
                WindowShellEvent::RequestRedraw { doc_id } => {
                    if let Some(window_id) = self.doc_to_window_id.get(&doc_id)
                        && let Some(handle) = self.windows_by_id.get(window_id)
                    {
                        handle.window.request_redraw();
                    }
                }
                WindowShellEvent::CloseWindow { window_id } => {
                    if let Some(js_window_id) = self.os_to_window_id.get(&window_id).cloned() {
                        let mut manager = lock_unpoisoned(global_window_manager());
                        manager.push_event(json!({
                            "type": "close_requested",
                            "windowId": js_window_id,
                        }));
                    }
                }
            }
        }
    }

    fn sync_windows(&mut self, event_loop: &dyn ActiveEventLoop) {
        let mut manager = lock_unpoisoned(global_window_manager());
        let open_snapshots = manager.get_windows_snapshot();
        let active_ids: Vec<String> = open_snapshots
            .iter()
            .filter_map(|snapshot| snapshot.get("id").and_then(serde_json::Value::as_str))
            .map(str::to_owned)
            .collect();

        // Destroy native OS windows for any records closed by JS.
        let closed_ids: Vec<String> = self
            .windows_by_id
            .keys()
            .filter(|id| !active_ids.iter().any(|active| active == *id))
            .cloned()
            .collect();
        for closed_id in closed_ids {
            if let Some(handle) = self.windows_by_id.remove(&closed_id) {
                self.os_to_window_id.remove(&handle.window.id());
            }
            self.doc_to_window_id.retain(|_, id| id != &closed_id);
        }

        let current_color_scheme = manager.system_media_state().color_scheme;

        for window_id in &active_ids {
            let Ok(record) = manager.window_mut(window_id) else {
                continue;
            };
            if let Some(handle) = self.windows_by_id.get_mut(window_id) {
                let doc_id = record.document.doc.id();
                if self.doc_to_window_id.get(&doc_id) != Some(window_id) {
                    self.doc_to_window_id.retain(|_, id| id != window_id);
                    let shell_provider = Arc::new(WindowShellProvider::new(
                        Arc::clone(&handle.window),
                        self.proxy.clone(),
                        doc_id,
                    ));
                    record.document.doc.set_shell_provider(shell_provider);
                    sync_document_viewport_if_needed(
                        record,
                        handle.window.surface_size(),
                        handle.window.scale_factor(),
                        current_color_scheme,
                    );
                    self.doc_to_window_id.insert(doc_id, window_id.clone());
                    handle.last_rendered_revision = u64::MAX;
                    handle.window.request_redraw();
                }
                sync_existing_window_handle(handle, record, current_color_scheme);
                continue;
            }
            if let Some(handle) =
                create_native_window_handle(event_loop, record, current_color_scheme)
            {
                let doc_id = record.document.doc.id();
                let shell_provider = Arc::new(WindowShellProvider::new(
                    Arc::clone(&handle.window),
                    self.proxy.clone(),
                    doc_id,
                ));
                record.document.doc.set_shell_provider(shell_provider);
                sync_document_viewport_if_needed(
                    record,
                    handle.window.surface_size(),
                    handle.window.scale_factor(),
                    current_color_scheme,
                );
                self.os_to_window_id
                    .insert(handle.window.id(), window_id.clone());
                self.doc_to_window_id.insert(doc_id, window_id.clone());
                self.windows_by_id.insert(window_id.clone(), handle);
            }
        }
    }

    fn render_window(&mut self, window_id: &str) {
        let now = self.current_timestamp();
        let Some(handle) = self.windows_by_id.get_mut(window_id) else {
            return;
        };
        let physical_size = handle.window.surface_size();
        if physical_size.width == 0 || physical_size.height == 0 {
            return;
        }
        let scale_factor = handle.window.scale_factor();
        handle
            .renderer
            .set_size(physical_size.width, physical_size.height);

        let (revision, color_scheme) = {
            let mut manager = lock_unpoisoned(global_window_manager());
            let system_color_scheme = manager.system_media_state().color_scheme;
            let Ok(record) = manager.window_mut(window_id) else {
                return;
            };
            sync_document_viewport_if_needed(
                record,
                physical_size,
                scale_factor,
                system_color_scheme,
            );
            record.document.resolve_frame(now);
            handle.renderer.paint_document(
                &mut record.document.doc,
                physical_size.width,
                physical_size.height,
            );
            (record.document.revision, system_color_scheme)
        };

        handle.last_rendered_revision = revision;
        handle.last_rendered_size = (physical_size.width, physical_size.height);
        handle.last_rendered_color_scheme = color_scheme;
    }

    fn handle_resized(&mut self, window_id: &str, physical_size: winit::dpi::PhysicalSize<u32>) {
        let scale_factor = self
            .windows_by_id
            .get(window_id)
            .map_or(1.0, |handle| handle.window.scale_factor());
        #[allow(clippy::cast_possible_truncation)]
        let logical_width = (f64::from(physical_size.width) / scale_factor.max(0.5)) as f32;
        #[allow(clippy::cast_possible_truncation)]
        let logical_height = (f64::from(physical_size.height) / scale_factor.max(0.5)) as f32;
        {
            let mut manager = lock_unpoisoned(global_window_manager());
            let system_media = manager.system_media_state();
            let media_events = if let Ok(record) = manager.window_mut(window_id) {
                record.width = logical_width.max(0.0);
                record.height = logical_height.max(0.0);
                record.scale_factor = scale_factor;
                record.document.set_viewport(
                    record.width,
                    record.height,
                    scale_factor,
                    system_media.color_scheme.to_blitz(),
                );
                record.evaluate_media_changes(system_media)
            } else {
                Vec::new()
            };
            manager.push_event(json!({
                "type": "resized",
                "windowId": window_id,
                "width": logical_width,
                "height": logical_height,
            }));
            for event in media_events {
                manager.push_event(event);
            }
        }
        if let Some(handle) = self.windows_by_id.get_mut(window_id) {
            handle
                .renderer
                .set_size(physical_size.width.max(1), physical_size.height.max(1));
            handle.last_size = (logical_width.max(0.0), logical_height.max(0.0));
            handle.window.request_redraw();
        }
    }

    fn dispatch_blitz_event(
        &mut self,
        window_id: &str,
        event: &WindowEvent,
        focused_update: Option<bool>,
    ) {
        let now = self.current_timestamp();
        let (physical_size, scale_factor, ui_event) = {
            let Some(handle) = self.windows_by_id.get_mut(window_id) else {
                return;
            };
            let physical_size = handle.window.surface_size();
            let scale_factor = handle.window.scale_factor();
            let ui_event = handle
                .input_state
                .translate_window_event(event, scale_factor, now);
            (physical_size, scale_factor, ui_event)
        };
        let Some(ui_event) = ui_event else {
            return;
        };

        let mut request_redraw = matches!(
            event,
            WindowEvent::PointerButton { .. }
                | WindowEvent::PointerLeft { .. }
                | WindowEvent::Ime(_)
                | WindowEvent::Focused(_)
        );
        {
            let mut manager = lock_unpoisoned(global_window_manager());
            let system_color_scheme = manager.system_media_state().color_scheme;
            let Ok(record) = manager.window_mut(window_id) else {
                return;
            };
            if let Some(focused) = focused_update {
                record.focused = focused;
            }
            sync_document_viewport_if_needed(
                record,
                physical_size,
                scale_factor,
                system_color_scheme,
            );
            record.document.resolve_now();
            let hover_before = record.document.doc.get_hover_node_id();
            let emitted = record.document.dispatch_ui_event(ui_event);
            if record.document.doc.get_hover_node_id() != hover_before {
                request_redraw = true;
            }
            let encoded: Vec<serde_json::Value> = emitted
                .iter()
                .map(|dom_event| {
                    if dom_event.request_redraw {
                        request_redraw = true;
                    }
                    dom_event_to_json(window_id, &record.document, dom_event)
                })
                .collect();
            if let Some(focused) = focused_update {
                manager.push_event(json!({
                    "type": "focused",
                    "windowId": window_id,
                    "focused": focused,
                }));
            }
            for payload in encoded {
                manager.push_event(payload);
            }
        }
        if request_redraw && let Some(handle) = self.windows_by_id.get(window_id) {
            handle.window.request_redraw();
        }
    }
}

fn sync_document_viewport_if_needed(
    record: &mut crate::window::WindowStateRecord,
    physical_size: winit::dpi::PhysicalSize<u32>,
    scale_factor: f64,
    color_scheme: ColorScheme,
) {
    if physical_size.width == 0 || physical_size.height == 0 {
        return;
    }
    let safe_scale = scale_factor.max(0.5);
    #[allow(clippy::cast_possible_truncation)]
    let logical_width = (f64::from(physical_size.width) / safe_scale) as f32;
    #[allow(clippy::cast_possible_truncation)]
    let logical_height = (f64::from(physical_size.height) / safe_scale) as f32;

    let size_changed =
        (record.width - logical_width).abs() > 0.5 || (record.height - logical_height).abs() > 0.5;
    let scale_changed = (record.scale_factor - safe_scale).abs() > 0.001;
    if size_changed || scale_changed {
        record.width = logical_width;
        record.height = logical_height;
        record.scale_factor = safe_scale;
        record.document.set_viewport(
            logical_width,
            logical_height,
            safe_scale,
            color_scheme.to_blitz(),
        );
    }
}

fn sync_existing_window_handle(
    handle: &mut NativeWindowHandle,
    record: &mut crate::window::WindowStateRecord,
    current_color_scheme: ColorScheme,
) {
    use crate::window::WindowFlags;
    if handle.last_title != record.title {
        handle.window.set_title(&record.title);
        handle.last_title.clone_from(&record.title);
    }
    if handle.last_size != (record.width, record.height) {
        let _ = handle.window.request_surface_size(
            LogicalSize::new(
                f64::from(record.width.max(1.0)),
                f64::from(record.height.max(1.0)),
            )
            .into(),
        );
        handle.last_size = (record.width, record.height);
    }
    if handle.last_position != (record.x, record.y) {
        handle.window.set_outer_position(
            LogicalPosition::new(f64::from(record.x), f64::from(record.y)).into(),
        );
        handle.last_position = (record.x, record.y);
    }
    if handle.last_state != record.state {
        match record.state.as_str() {
            "minimized" => handle.window.set_minimized(true),
            "maximized" => {
                handle.window.set_minimized(false);
                handle.window.set_maximized(true);
            }
            "fullscreen" => handle
                .window
                .set_fullscreen(Some(winit::monitor::Fullscreen::Borderless(None))),
            _ => {
                handle.window.set_fullscreen(None);
                handle.window.set_maximized(false);
                handle.window.set_minimized(false);
            }
        }
        handle.last_state.clone_from(&record.state);
    }
    if !handle.last_focused && record.focused {
        handle.window.focus_window();
    }
    handle.last_focused = record.focused;
    if let Some(critical) = record.pending_attention.take() {
        let attention_type = if critical {
            UserAttentionType::Critical
        } else {
            UserAttentionType::Informational
        };
        handle.window.request_user_attention(Some(attention_type));
    }
    if handle.last_flags != record.flags {
        let visible = record.flags.contains(WindowFlags::VISIBLE);
        if handle.last_flags.contains(WindowFlags::VISIBLE) != visible {
            handle.window.set_visible(visible);
        }
        let resizable = record.flags.contains(WindowFlags::RESIZABLE);
        if handle.last_flags.contains(WindowFlags::RESIZABLE) != resizable {
            handle.window.set_resizable(resizable);
        }
        let decorations = record.flags.contains(WindowFlags::DECORATIONS);
        if handle.last_flags.contains(WindowFlags::DECORATIONS) != decorations {
            handle.window.set_decorations(decorations);
        }
        let always_on_top = record.flags.contains(WindowFlags::ALWAYS_ON_TOP);
        if handle.last_flags.contains(WindowFlags::ALWAYS_ON_TOP) != always_on_top {
            let level = if always_on_top {
                WindowLevel::AlwaysOnTop
            } else {
                WindowLevel::Normal
            };
            handle.window.set_window_level(level);
        }
        handle.last_flags = record.flags;
    }
    let physical_size = handle.window.surface_size();
    if handle.last_rendered_revision != record.document.revision
        || handle.last_rendered_size != (physical_size.width, physical_size.height)
        || handle.last_rendered_color_scheme != current_color_scheme
    {
        handle.window.request_redraw();
    }
}

fn create_native_window_handle(
    event_loop: &dyn ActiveEventLoop,
    record: &crate::window::WindowStateRecord,
    current_color_scheme: ColorScheme,
) -> Option<NativeWindowHandle> {
    use crate::window::WindowFlags;
    let level = if record.flags.contains(WindowFlags::ALWAYS_ON_TOP) {
        WindowLevel::AlwaysOnTop
    } else {
        WindowLevel::Normal
    };
    let attributes = WindowAttributes::default()
        .with_title(&record.title)
        .with_surface_size(LogicalSize::new(
            f64::from(record.width.max(1.0)),
            f64::from(record.height.max(1.0)),
        ))
        .with_resizable(record.flags.contains(WindowFlags::RESIZABLE))
        .with_decorations(record.flags.contains(WindowFlags::DECORATIONS))
        .with_visible(record.flags.contains(WindowFlags::VISIBLE))
        .with_window_level(level);

    let native_window = event_loop.create_window(attributes).ok()?;
    let window_arc: Arc<dyn Window> = Arc::from(native_window);
    let size = window_arc.surface_size();
    let renderer = ActiveWindowRenderer::create(
        Arc::clone(&window_arc),
        size.width.max(1),
        size.height.max(1),
    )?;
    window_arc.request_redraw();

    Some(NativeWindowHandle {
        window: window_arc,
        renderer,
        input_state: WindowInputState::default(),
        last_title: record.title.clone(),
        last_flags: record.flags,
        last_size: (record.width, record.height),
        last_position: (record.x, record.y),
        last_state: record.state.clone(),
        last_focused: record.focused,
        last_rendered_revision: u64::MAX,
        last_rendered_size: (0, 0),
        last_rendered_color_scheme: current_color_scheme,
    })
}

fn publish_active_displays(event_loop: &dyn ActiveEventLoop) {
    let primary_name = event_loop
        .primary_monitor()
        .and_then(|monitor| monitor.name().map(std::borrow::Cow::into_owned));
    let mut monitors: Vec<serde_json::Value> = Vec::new();
    let mut has_primary = false;

    for (monitor_index, monitor) in event_loop.available_monitors().enumerate() {
        let name = monitor.name().map(|value| value.to_string());
        let raw_scale = monitor.scale_factor();
        let scale_factor = if raw_scale.is_finite() && raw_scale > 0.0 {
            raw_scale
        } else {
            1.0
        };
        let position = monitor.position().unwrap_or_default();
        let (width, height, refresh_rate_hertz) =
            monitor
                .current_video_mode()
                .map_or((0_u32, 0_u32, None), |mode| {
                    let size = mode.size();
                    let refresh = mode
                        .refresh_rate_millihertz()
                        .map(|mhz| f64::from(mhz.get()) / 1000.0);
                    (size.width, size.height, refresh)
                });
        let bounds = json!({
            "x": f64::from(position.x) / scale_factor,
            "y": f64::from(position.y) / scale_factor,
            "width": f64::from(width) / scale_factor,
            "height": f64::from(height) / scale_factor,
        });
        let identifier = name
            .as_deref()
            .filter(|text| !text.is_empty())
            .map_or_else(|| format!("monitor-{monitor_index}"), str::to_owned);
        let is_primary = match (primary_name.as_deref(), name.as_deref()) {
            (Some(expected), Some(actual)) => expected == actual,
            _ => monitor_index == 0,
        };
        if is_primary {
            has_primary = true;
        }
        monitors.push(json!({
            "id": identifier,
            "name": name,
            "isPrimary": is_primary,
            "bounds": bounds,
            "workArea": bounds,
            "safeAreaInsets": { "top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0 },
            "scaleFactor": scale_factor,
            "refreshRateHz": refresh_rate_hertz,
        }));
    }

    if !has_primary && let Some(first_monitor) = monitors.first_mut() {
        first_monitor["isPrimary"] = json!(true);
    }

    if !monitors.is_empty() {
        ttunlov_host_runtime::set_active_displays_json(Some(
            serde_json::Value::Array(monitors).to_string(),
        ));
    }
}

impl ApplicationHandler for NativeApp {
    fn can_create_surfaces(&mut self, event_loop: &dyn ActiveEventLoop) {
        event_loop.set_control_flow(ControlFlow::Wait);
        publish_active_displays(event_loop);
        self.sync_windows(event_loop);
    }

    fn proxy_wake_up(&mut self, event_loop: &dyn ActiveEventLoop) {
        self.drain_shell_events();
        self.sync_windows(event_loop);
    }

    fn window_event(
        &mut self,
        _event_loop: &dyn ActiveEventLoop,
        os_window_id: WinitWindowId,
        event: WindowEvent,
    ) {
        let Some(window_id) = self.os_to_window_id.get(&os_window_id).cloned() else {
            return;
        };

        match &event {
            WindowEvent::CloseRequested => {
                let mut manager = lock_unpoisoned(global_window_manager());
                manager.push_event(json!({
                    "type": "close_requested",
                    "windowId": window_id,
                }));
            }
            WindowEvent::SurfaceResized(physical_size) => {
                self.handle_resized(&window_id, *physical_size);
            }
            WindowEvent::Moved(position) => {
                let mut manager = lock_unpoisoned(global_window_manager());
                if let Ok(record) = manager.window_mut(&window_id) {
                    #[allow(clippy::cast_precision_loss)]
                    {
                        record.x = position.x as f32;
                        record.y = position.y as f32;
                    }
                }
                manager.push_event(json!({
                    "type": "moved",
                    "windowId": window_id,
                    "x": position.x,
                    "y": position.y,
                }));
            }
            WindowEvent::ScaleFactorChanged { scale_factor, .. } => {
                {
                    let mut manager = lock_unpoisoned(global_window_manager());
                    let color_scheme = manager.system_media_state().color_scheme;
                    if let Ok(record) = manager.window_mut(&window_id) {
                        record.scale_factor = *scale_factor;
                        record.document.set_viewport(
                            record.width,
                            record.height,
                            *scale_factor,
                            color_scheme.to_blitz(),
                        );
                    }
                    manager.push_event(json!({
                        "type": "scale_factor_changed",
                        "windowId": window_id,
                        "scaleFactor": scale_factor,
                    }));
                }
                if let Some(handle) = self.windows_by_id.get(&window_id) {
                    handle.window.request_redraw();
                }
            }
            WindowEvent::ModifiersChanged(modifiers) => {
                if let Some(handle) = self.windows_by_id.get_mut(&window_id) {
                    handle.input_state.set_modifiers(*modifiers);
                }
            }
            WindowEvent::Focused(focused) => {
                if let Some(handle) = self.windows_by_id.get_mut(&window_id) {
                    handle.last_focused = *focused;
                }
                self.dispatch_blitz_event(&window_id, &event, Some(*focused));
            }
            WindowEvent::RedrawRequested => {
                self.render_window(&window_id);
            }
            _ => {
                self.dispatch_blitz_event(&window_id, &event, None);
            }
        }
    }

    fn about_to_wait(&mut self, event_loop: &dyn ActiveEventLoop) {
        self.drain_shell_events();
        self.sync_windows(event_loop);
    }
}

/// Starts the native `winit` event loop when a display server is available and
/// `TTUNLOV_HEADLESS_UI != "1"`, falling back seamlessly to the headless loop otherwise.
///
/// # Panics
///
/// Panics if `winit` fails to create the native platform event loop.
#[must_use]
pub fn run_native_ui_main_loop() -> i32 {
    if should_use_headless_mode() {
        return ttunlov_host_runtime::run_runtime_for_ui_loop();
    }

    let event_loop = EventLoop::new().expect("failed to create winit event loop");
    let (proxy, shell_events) = WindowShellProxy::new(event_loop.create_proxy());
    *lock_unpoisoned(shell_proxy_slot()) = Some(proxy.clone());

    WINIT_EVENT_LOOP.with(|slot| {
        *slot.borrow_mut() = Some(event_loop);
    });
    NATIVE_APP.with(|slot| {
        *slot.borrow_mut() = Some(NativeApp::new(proxy, shell_events));
    });

    ttunlov_host_runtime::set_ui_loop_hooks(Some(pump_winit_events), Some(wake_winit_loop));
    let exit_code = ttunlov_host_runtime::run_runtime_for_ui_loop();
    ttunlov_host_runtime::set_ui_loop_hooks(None, None);

    NATIVE_APP.with(|slot| {
        drop(slot.borrow_mut().take());
    });
    *lock_unpoisoned(shell_proxy_slot()) = None;
    WINIT_EVENT_LOOP.with(|slot| {
        drop(slot.borrow_mut().take());
    });

    exit_code
}

/// Wakes the active `winit` event loop from any thread via [`WindowShellProxy`].
pub fn wake_winit_loop() {
    let proxy = lock_unpoisoned(shell_proxy_slot()).clone();
    if let Some(shell_proxy) = proxy {
        shell_proxy.wake_up();
    }
}

fn pump_winit_events(timeout: Option<Duration>) -> bool {
    WINIT_EVENT_LOOP.with(|event_loop_slot| {
        let mut event_loop_borrow = event_loop_slot.borrow_mut();
        let Some(event_loop) = event_loop_borrow.as_mut() else {
            return false;
        };
        let Some(pump_ext) = event_loop.pump_events_ext() else {
            return false;
        };
        NATIVE_APP.with(|app_slot| {
            let mut app_borrow = app_slot.borrow_mut();
            let Some(app) = app_borrow.as_mut() else {
                return false;
            };
            let status = pump_ext.pump_app_events(timeout, app);
            !matches!(status, PumpStatus::Exit(_))
        })
    })
}
