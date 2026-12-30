//! Multi-window state manager, wake event queue, and dual desktop (`winit`) / headless
//! 60 Hz event loop coordination backed by per-window [`BlitzDocument`] instances.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use blitz_traits::shell::ColorScheme as BlitzColorScheme;
use serde_json::{Value, json};

use crate::blitz_document::BlitzDocument;

/// Native window wake binding invoked via `JsWakeNotifier`.
pub const UI_WINDOW_WAKE_BINDING: &str = "__dispatch_app_window_event";

/// System color scheme reported by the OS or `ttunlov_app_theme`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum ColorScheme {
    /// Light appearance.
    #[default]
    Light,
    /// Dark appearance.
    Dark,
}

impl ColorScheme {
    /// Converts this scheme into Blitz's [`BlitzColorScheme`].
    #[must_use]
    pub const fn to_blitz(self) -> BlitzColorScheme {
        match self {
            Self::Light => BlitzColorScheme::Light,
            Self::Dark => BlitzColorScheme::Dark,
        }
    }

    /// Returns the CSS media query value (`"light"` or `"dark"`).
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

/// Global system media preferences updated by OS integrations (`ttunlov_app_theme`).
#[derive(Clone, Copy, Debug, Default)]
pub struct SystemMediaState {
    pub color_scheme: ColorScheme,
    pub prefers_reduced_motion: bool,
}

/// Active `matchMedia()` subscription owned by a single window.
#[derive(Clone, Debug)]
pub struct MediaQuerySubscription {
    pub query_id: u64,
    pub media: String,
    pub last_matches: bool,
}

/// Bitflag set for boolean chrome/presentation properties of a window.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct WindowFlags(u8);

impl WindowFlags {
    pub const VISIBLE: u8 = 1 << 0;
    pub const RESIZABLE: u8 = 1 << 1;
    pub const DECORATIONS: u8 = 1 << 2;
    pub const ALWAYS_ON_TOP: u8 = 1 << 3;

    /// Parses boolean chrome flags from a `create_window` JSON options object.
    #[must_use]
    pub fn from_options(options: &Value) -> Self {
        let mut flags = Self(0);
        flags.set(
            Self::VISIBLE,
            options
                .get("visible")
                .and_then(Value::as_bool)
                .unwrap_or(true),
        );
        flags.set(
            Self::RESIZABLE,
            options
                .get("resizable")
                .and_then(Value::as_bool)
                .unwrap_or(true),
        );
        flags.set(
            Self::DECORATIONS,
            options
                .get("decorations")
                .and_then(Value::as_bool)
                .unwrap_or(true),
        );
        flags.set(
            Self::ALWAYS_ON_TOP,
            options
                .get("alwaysOnTop")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        );
        flags
    }

    #[must_use]
    pub const fn contains(self, flag: u8) -> bool {
        (self.0 & flag) != 0
    }

    pub const fn set(&mut self, flag: u8, enabled: bool) {
        if enabled {
            self.0 |= flag;
        } else {
            self.0 &= !flag;
        }
    }
}

/// State owned by a single isolated native or headless `Window`.
pub struct WindowStateRecord {
    pub id: String,
    pub title: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub scale_factor: f64,
    pub focused: bool,
    pub flags: WindowFlags,
    pub state: String,
    pub document: BlitzDocument,
    pub media_queries: HashMap<u64, MediaQuerySubscription>,
    pub next_media_query_id: u64,
    pub pending_attention: Option<bool>,
}

impl WindowStateRecord {
    /// Evaluates a CSS media query against this window's Blitz `stylo` device and system
    /// reduced-motion state.
    pub fn evaluate_media_query(&mut self, query: &str, system: SystemMediaState) -> bool {
        let lower = query.to_ascii_lowercase();
        if lower.contains("prefers-reduced-motion") {
            let wants_reduce = lower.contains("reduce") && !lower.contains("no-preference");
            if lower.contains("no-preference") {
                return !system.prefers_reduced_motion;
            }
            if wants_reduce {
                return system.prefers_reduced_motion;
            }
        }
        blitz_dom::parse_media_query(query).matches(&mut self.document.doc)
    }

    /// Serializes this window's metadata snapshot for RPC responses.
    #[must_use]
    pub fn snapshot_json(&self) -> Value {
        json!({
            "id": self.id,
            "title": self.title,
            "x": self.x,
            "y": self.y,
            "width": self.width,
            "height": self.height,
            "scaleFactor": self.scale_factor,
            "focused": self.focused,
            "visible": self.flags.contains(WindowFlags::VISIBLE),
            "resizable": self.flags.contains(WindowFlags::RESIZABLE),
            "decorations": self.flags.contains(WindowFlags::DECORATIONS),
            "alwaysOnTop": self.flags.contains(WindowFlags::ALWAYS_ON_TOP),
            "state": self.state,
            "documentNodeId": self.document.document_node_id,
            "documentElementNodeId": self.document.document_element_id,
            "headNodeId": self.document.head_node_id,
            "bodyNodeId": self.document.body_node_id,
        })
    }

    /// Re-evaluates all live `matchMedia` subscriptions and returns change event payloads.
    pub fn evaluate_media_changes(&mut self, system: SystemMediaState) -> Vec<Value> {
        let queries: Vec<(u64, String, bool)> = self
            .media_queries
            .values()
            .map(|sub| (sub.query_id, sub.media.clone(), sub.last_matches))
            .collect();
        let mut events = Vec::new();
        for (query_id, media, last_matches) in queries {
            let now_matches = self.evaluate_media_query(&media, system);
            if now_matches != last_matches {
                if let Some(sub) = self.media_queries.get_mut(&query_id) {
                    sub.last_matches = now_matches;
                }
                events.push(json!({
                    "type": "media_query_change",
                    "windowId": self.id,
                    "queryId": query_id,
                    "media": media,
                    "matches": now_matches,
                }));
            }
        }
        events
    }
}

/// Process-global window manager shared across RPC dispatch and the GUI/headless event loop.
pub struct WindowManager {
    next_window_id: u64,
    windows: HashMap<String, WindowStateRecord>,
    window_order: Vec<String>,
    reusable_window_ids: VecDeque<String>,
    pending_events: VecDeque<Value>,
    component_css_texts: Vec<String>,
    system_media: SystemMediaState,
    headless_mode: bool,
}

impl Default for WindowManager {
    fn default() -> Self {
        Self::new()
    }
}

impl WindowManager {
    /// Creates a new empty [`WindowManager`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            next_window_id: 1,
            windows: HashMap::new(),
            window_order: Vec::new(),
            reusable_window_ids: VecDeque::new(),
            pending_events: VecDeque::new(),
            component_css_texts: Vec::new(),
            system_media: SystemMediaState::default(),
            headless_mode: should_use_headless_mode(),
        }
    }

    /// Resets DOM/event/CSS state for an in-process hot reload while keeping existing OS
    /// windows queued for reuse by the next `open_window()` call.
    pub fn prepare_for_hot_reload(&mut self) {
        self.pending_events.clear();
        self.component_css_texts.clear();
        self.reusable_window_ids.clear();
        let color_scheme = self.system_media.color_scheme.to_blitz();
        for window_id in &self.window_order {
            if let Some(record) = self.windows.get_mut(window_id) {
                record.document = BlitzDocument::new(
                    record.width,
                    record.height,
                    record.scale_factor,
                    color_scheme,
                );
                record.media_queries.clear();
                record.next_media_query_id = 1;
                record.pending_attention = None;
                self.reusable_window_ids.push_back(window_id.clone());
            }
        }
        wake_event_loop();
    }

    /// Replaces component-scoped CSS stylesheets across all open windows in-place.
    pub fn replace_component_css(&mut self, css_texts: &[String]) {
        self.component_css_texts = css_texts.to_vec();
        for window in self.windows.values_mut() {
            window.document.replace_component_stylesheets(css_texts);
        }
        wake_event_loop();
    }

    /// Opens a new isolated window backed by a fresh `blitz_dom::BaseDocument`, or reuses a
    /// persistent OS window queued by [`Self::prepare_for_hot_reload`].
    pub fn open_window(&mut self, options: &Value) -> Value {
        let title = options
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("ttunlov")
            .to_owned();
        let width = crate::f64_to_f32(
            options
                .get("width")
                .and_then(Value::as_f64)
                .unwrap_or(800.0),
        );
        let height = crate::f64_to_f32(
            options
                .get("height")
                .and_then(Value::as_f64)
                .unwrap_or(600.0),
        );
        let x = crate::f64_to_f32(options.get("x").and_then(Value::as_f64).unwrap_or(0.0));
        let y = crate::f64_to_f32(options.get("y").and_then(Value::as_f64).unwrap_or(0.0));
        let flags = WindowFlags::from_options(options);
        let visible = flags.contains(WindowFlags::VISIBLE);
        let state = options
            .get("state")
            .and_then(Value::as_str)
            .unwrap_or("normal")
            .to_owned();

        if let Some(reused_id) = self.reusable_window_ids.pop_front()
            && let Some(snapshot) =
                self.reuse_window_record(&reused_id, title.clone(), flags, state.clone())
        {
            return snapshot;
        }

        let id_number = self.next_window_id;
        self.next_window_id += 1;
        let window_id = format!("win-{id_number}");

        // Mark previously focused windows as unfocused.
        for existing in self.windows.values_mut() {
            existing.focused = false;
        }

        let document = self.create_document(width, height, 1.0);

        let record = WindowStateRecord {
            id: window_id.clone(),
            title,
            x,
            y,
            width,
            height,
            scale_factor: 1.0,
            focused: visible,
            flags,
            state,
            document,
            media_queries: HashMap::new(),
            next_media_query_id: 1,
            pending_attention: None,
        };
        let snapshot = record.snapshot_json();
        self.windows.insert(window_id.clone(), record);
        self.window_order.push(window_id);
        snapshot
    }

    fn create_document(&self, width: f32, height: f32, scale_factor: f64) -> BlitzDocument {
        let mut document = BlitzDocument::new(
            width,
            height,
            scale_factor,
            self.system_media.color_scheme.to_blitz(),
        );
        for css_text in &self.component_css_texts {
            document.add_component_stylesheet(css_text);
        }
        document
    }

    fn reuse_window_record(
        &mut self,
        reused_id: &str,
        title: String,
        flags: WindowFlags,
        state: String,
    ) -> Option<Value> {
        let (width, height, scale_factor) = {
            let record = self.windows.get(reused_id)?;
            (record.width, record.height, record.scale_factor)
        };
        let document = self.create_document(width, height, scale_factor);
        let record = self.windows.get_mut(reused_id)?;
        record.title = title;
        record.flags = flags;
        record.state = state;
        record.document = document;
        record.media_queries.clear();
        record.next_media_query_id = 1;
        record.pending_attention = None;
        let snapshot = record.snapshot_json();
        wake_event_loop();
        Some(snapshot)
    }

    /// Unconditionally closes a window (bypassing `onCloseRequested` vetoes).
    pub fn close_window(&mut self, window_id: &str) -> bool {
        if self.windows.remove(window_id).is_none() {
            return false;
        }
        self.window_order.retain(|id| id != window_id);
        self.push_event(json!({
            "type": "closed",
            "windowId": window_id,
        }));
        true
    }

    /// Requests user-initiated close, queuing `"close_requested"` for JS veto evaluation.
    ///
    /// # Errors
    ///
    /// Returns an error message if `window_id` does not exist.
    pub fn request_close(&mut self, window_id: &str) -> Result<(), String> {
        if !self.windows.contains_key(window_id) {
            return Err(format!("Window '{window_id}' not found"));
        }
        self.push_event(json!({
            "type": "close_requested",
            "windowId": window_id,
        }));
        Ok(())
    }

    /// Returns a snapshot array of all currently open windows.
    #[must_use]
    pub fn get_windows_snapshot(&self) -> Vec<Value> {
        self.window_order
            .iter()
            .filter_map(|id| self.windows.get(id).map(WindowStateRecord::snapshot_json))
            .collect()
    }

    /// Returns a mutable reference to the window with `window_id`.
    ///
    /// # Errors
    ///
    /// Returns an error message if `window_id` does not exist.
    pub fn window_mut(&mut self, window_id: &str) -> Result<&mut WindowStateRecord, String> {
        self.windows
            .get_mut(window_id)
            .ok_or_else(|| format!("Window '{window_id}' not found"))
    }

    /// Returns a shared reference to the window with `window_id`.
    ///
    /// # Errors
    ///
    /// Returns an error message if `window_id` does not exist.
    pub fn window(&self, window_id: &str) -> Result<&WindowStateRecord, String> {
        self.windows
            .get(window_id)
            .ok_or_else(|| format!("Window '{window_id}' not found"))
    }

    /// Updates global system media preferences, pushes `ColorScheme` straight into every open
    /// window's Blitz `BaseDocument::set_viewport`, and emits `"media_query_change"` events.
    pub fn update_system_media_state(
        &mut self,
        color_scheme: ColorScheme,
        prefers_reduced_motion: bool,
    ) {
        self.system_media = SystemMediaState {
            color_scheme,
            prefers_reduced_motion,
        };
        let mut events = Vec::new();
        for window in self.windows.values_mut() {
            window.document.set_viewport(
                window.width,
                window.height,
                window.scale_factor,
                color_scheme.to_blitz(),
            );
            events.extend(window.evaluate_media_changes(self.system_media));
        }
        for event in events {
            self.push_event(event);
        }
    }

    /// Registers a component scoped stylesheet (`.svelte-*`) shared across windows.
    pub fn register_component_css(&mut self, css_text: &str) -> usize {
        self.component_css_texts.push(css_text.to_owned());
        for window in self.windows.values_mut() {
            window.document.add_component_stylesheet(css_text);
        }
        1
    }

    /// Returns the current global [`SystemMediaState`].
    #[must_use]
    pub const fn system_media_state(&self) -> SystemMediaState {
        self.system_media
    }

    /// Resizes a window, updates its Blitz viewport, and emits `resized` + media query change events.
    ///
    /// # Errors
    ///
    /// Returns an error message if `window_id` does not exist.
    pub fn resize_window(
        &mut self,
        window_id: &str,
        width: f32,
        height: f32,
    ) -> Result<Value, String> {
        let system = self.system_media;
        let media_events = {
            let window = self.window_mut(window_id)?;
            window.width = width.max(0.0);
            window.height = height.max(0.0);
            window.document.set_viewport(
                window.width,
                window.height,
                window.scale_factor,
                system.color_scheme.to_blitz(),
            );
            window.evaluate_media_changes(system)
        };
        self.push_event(json!({
            "type": "resized",
            "windowId": window_id,
            "width": width,
            "height": height,
        }));
        for event in media_events {
            self.push_event(event);
        }
        Ok(json!({ "width": width, "height": height }))
    }

    /// Focuses `window_id` and updates focus state across sibling windows.
    ///
    /// # Errors
    ///
    /// Returns an error message if `window_id` does not exist.
    pub fn focus_window(&mut self, window_id: &str) -> Result<(), String> {
        if !self.windows.contains_key(window_id) {
            return Err(format!("Window '{window_id}' not found"));
        }
        let mut focus_events = Vec::new();
        for (id, window) in &mut self.windows {
            let should_focus = id == window_id;
            if window.focused != should_focus {
                window.focused = should_focus;
                focus_events.push(json!({
                    "type": "focused",
                    "windowId": id,
                    "focused": should_focus,
                }));
            }
        }
        for event in focus_events {
            self.push_event(event);
        }
        Ok(())
    }

    /// Returns the `accesskit` JSON tree snapshot for `window_id`.
    ///
    /// # Errors
    ///
    /// Returns an error message if `window_id` does not exist.
    pub fn accesskit_snapshot(&self, window_id: &str) -> Result<Value, String> {
        let window = self.window(window_id)?;
        Ok(window.document.accesskit_tree_json(&window.title))
    }

    /// Returns computed `DOMRect` for `node_id` in `window_id` via Blitz's `taffy` layout.
    ///
    /// # Errors
    ///
    /// Returns an error message if `window_id` does not exist.
    pub fn bounding_client_rect(&mut self, window_id: &str, node_id: u64) -> Result<Value, String> {
        let window = self.window_mut(window_id)?;
        Ok(window.document.bounding_client_rect(node_id))
    }

    /// Returns whether this manager is operating in headless mode.
    #[must_use]
    pub const fn is_headless(&self) -> bool {
        self.headless_mode
    }

    /// Queues a wake event and notifies the JS runtime via [`ttunlov_host_runtime::current_js_wake_notifier`].
    pub fn push_event(&mut self, event: Value) {
        self.pending_events.push_back(event);
        let sequence = EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        if let Some(notifier) = ttunlov_host_runtime::current_js_wake_notifier() {
            notifier(UI_WINDOW_WAKE_BINDING, sequence);
        }
        wake_event_loop();
    }

    /// Drains all queued wake events.
    pub fn drain_events(&mut self) -> Vec<Value> {
        self.pending_events.drain(..).collect()
    }
}

static EVENT_SEQUENCE: AtomicU64 = AtomicU64::new(1);

/// Returns the process-global [`WindowManager`].
pub fn global_window_manager() -> &'static Mutex<WindowManager> {
    static MANAGER: OnceLock<Mutex<WindowManager>> = OnceLock::new();
    MANAGER.get_or_init(|| {
        ttunlov_host_runtime::set_window_exists_hook(Some(crate::is_window_alive));
        Mutex::new(WindowManager::new())
    })
}

/// Wakes the active `winit` event loop.
pub fn wake_event_loop() {
    crate::native_loop::wake_winit_loop();
}

/// Returns `true` when running without a Wayland/X11 display or when `TTUNLOV_RUNTIME_HEADLESS=1`.
#[must_use]
pub fn should_use_headless_mode() -> bool {
    !ttunlov_host_runtime::has_display_server()
}
