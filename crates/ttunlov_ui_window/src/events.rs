//! Translation between `winit` window events, Blitz [`UiEvent`]s, and the unified JSON
//! `"dom_event"` envelope delivered to the Static Hermes JavaScript runtime.

use blitz_dom::{Document, EventHandler, NodeId};
use blitz_traits::events::{
    BlitzImeEvent, BlitzKeyEvent, BlitzPointerEvent, BlitzPointerId, BlitzWheelDelta,
    BlitzWheelEvent, BlitzWheelPhase, BlitzWheelSource, DomEvent, DomEventData, EventState,
    KeyState, MouseEventButton, MouseEventButtons, Point, PointerCoords, PointerDetails, UiEvent,
    UiEventData,
};
use blitz_traits::time::Timestamp;
use keyboard_types::{Code, Key, Location, Modifiers, NamedKey};
use serde_json::{Map, Value, json};
use winit::dpi::PhysicalPosition;
use winit::event::{
    ButtonSource, ElementState, Ime, MouseButton, MouseScrollDelta, ScrollSource, TouchPhase,
    WindowEvent,
};
use winit::keyboard::{Key as WinitKey, PhysicalKey};

use crate::blitz_document::BlitzDocument;

/// Collects every [`DomEvent`] emitted during a `blitz_dom::EventDriver::handle_ui_event` pass.
pub struct WindowEventCollector<'a> {
    emitted: &'a mut Vec<DomEvent>,
}

impl<'a> WindowEventCollector<'a> {
    /// Creates a collector that appends emitted events to `emitted`.
    #[must_use]
    pub fn new(emitted: &'a mut Vec<DomEvent>) -> Self {
        Self { emitted }
    }
}

impl EventHandler for WindowEventCollector<'_> {
    fn handle_event(
        &mut self,
        _chain: &[NodeId],
        event: &mut DomEvent,
        _doc: &mut dyn Document,
        _event_state: &mut EventState,
    ) {
        self.emitted.push(event.clone());
    }
}

/// Persistent pointer/modifier state maintained per native `winit` window.
#[derive(Default)]
pub struct WindowInputState {
    modifiers: Modifiers,
    buttons: MouseEventButtons,
    pub cursor_logical_x: f32,
    pub cursor_logical_y: f32,
    pub screen_x: f32,
    pub screen_y: f32,
}

impl WindowInputState {
    /// Updates tracked modifier flags from a `winit::event::Modifiers` update.
    pub fn set_modifiers(&mut self, modifiers: winit::event::Modifiers) {
        let state = modifiers.state();
        let mut blitz_modifiers = Modifiers::empty();
        if state.shift_key() {
            blitz_modifiers |= Modifiers::SHIFT;
        }
        if state.control_key() {
            blitz_modifiers |= Modifiers::CONTROL;
        }
        if state.alt_key() {
            blitz_modifiers |= Modifiers::ALT;
        }
        if state.meta_key() {
            blitz_modifiers |= Modifiers::META;
        }
        self.modifiers = blitz_modifiers;
    }

    fn mouse_pointer_event(
        &self,
        coords: PointerCoords,
        button: MouseEventButton,
    ) -> BlitzPointerEvent {
        BlitzPointerEvent {
            id: BlitzPointerId::MOUSE,
            is_primary: true,
            coords,
            button,
            buttons: self.buttons,
            mods: self.modifiers,
            details: PointerDetails::default(),
            element: Point::default(),
            active_pointers: std::sync::Arc::default(),
        }
    }

    /// Builds a [`PointerCoords`] snapshot at the current logical cursor position.
    #[must_use]
    pub fn pointer_coords(&self) -> PointerCoords {
        PointerCoords {
            page_x: self.cursor_logical_x,
            page_y: self.cursor_logical_y,
            screen_x: self.screen_x,
            screen_y: self.screen_y,
            client_x: self.cursor_logical_x,
            client_y: self.cursor_logical_y,
        }
    }

    fn update_cursor_position(&mut self, position: PhysicalPosition<f64>, safe_scale: f64) {
        #[allow(clippy::cast_possible_truncation)]
        let logical_x = (position.x / safe_scale) as f32;
        #[allow(clippy::cast_possible_truncation)]
        let logical_y = (position.y / safe_scale) as f32;
        self.cursor_logical_x = logical_x;
        self.cursor_logical_y = logical_y;
    }

    /// Translates a `winit` [`WindowEvent`] into a Blitz [`UiEvent`], when applicable.
    pub fn translate_window_event(
        &mut self,
        event: &WindowEvent,
        scale_factor: f64,
        timestamp: Timestamp,
    ) -> Option<UiEvent> {
        let safe_scale = scale_factor.max(0.5);
        let data = match event {
            WindowEvent::PointerMoved { position, .. } => {
                self.update_cursor_position(*position, safe_scale);
                UiEventData::PointerMove(
                    self.mouse_pointer_event(self.pointer_coords(), MouseEventButton::default()),
                )
            }
            WindowEvent::PointerLeft { .. } => UiEventData::PointerLeave(
                self.mouse_pointer_event(self.pointer_coords(), MouseEventButton::default()),
            ),
            WindowEvent::PointerButton {
                state,
                button,
                position,
                ..
            } => self.translate_pointer_button(*state, button, *position, safe_scale)?,
            WindowEvent::MouseWheel {
                delta,
                phase,
                source,
                ..
            } => self.translate_mouse_wheel(*delta, *phase, *source, safe_scale),
            WindowEvent::KeyboardInput {
                event: key_event, ..
            } => {
                let blitz_key = translate_key_event(key_event, self.modifiers);
                match key_event.state {
                    ElementState::Pressed => UiEventData::KeyDown(blitz_key),
                    ElementState::Released => UiEventData::KeyUp(blitz_key),
                }
            }
            WindowEvent::Ime(ime_event) => translate_ime_event(ime_event),
            WindowEvent::Focused(true) => UiEventData::WindowFocus,
            WindowEvent::Focused(false) => UiEventData::WindowBlur,
            _ => return None,
        };
        Some(UiEvent::new(data, timestamp))
    }

    fn translate_pointer_button(
        &mut self,
        state: ElementState,
        button: &ButtonSource,
        position: PhysicalPosition<f64>,
        safe_scale: f64,
    ) -> Option<UiEventData> {
        self.update_cursor_position(position, safe_scale);
        let blitz_button = match button {
            ButtonSource::Mouse(mouse_button) => map_mouse_button(*mouse_button),
            _ => MouseEventButton::Main,
        };
        let key_state = match state {
            ElementState::Pressed => KeyState::Pressed,
            ElementState::Released => KeyState::Released,
        };
        match key_state {
            KeyState::Pressed => self.buttons |= blitz_button.into(),
            KeyState::Released => self.buttons ^= blitz_button.into(),
        }
        let pointer_event = self.mouse_pointer_event(self.pointer_coords(), blitz_button);
        Some(match key_state {
            KeyState::Pressed => UiEventData::PointerDown(pointer_event),
            KeyState::Released => UiEventData::PointerUp(pointer_event),
        })
    }

    fn translate_mouse_wheel(
        &self,
        delta: MouseScrollDelta,
        phase: TouchPhase,
        source: ScrollSource,
        safe_scale: f64,
    ) -> UiEventData {
        let wheel_delta = map_wheel_delta(delta, safe_scale);
        let wheel_phase = match phase {
            TouchPhase::Started => BlitzWheelPhase::Started,
            TouchPhase::Moved => BlitzWheelPhase::Moved,
            TouchPhase::Ended => BlitzWheelPhase::Ended,
            TouchPhase::Cancelled => BlitzWheelPhase::Cancelled,
        };
        let wheel_source = match source {
            ScrollSource::Wheel => BlitzWheelSource::Wheel,
            ScrollSource::Finger => BlitzWheelSource::Finger,
            ScrollSource::Momentum => BlitzWheelSource::Momentum,
            _ => BlitzWheelSource::Unknown,
        };
        UiEventData::Wheel(BlitzWheelEvent {
            delta: wheel_delta,
            phase: wheel_phase,
            source: wheel_source,
            coords: self.pointer_coords(),
            buttons: self.buttons,
            mods: self.modifiers,
            element: Point::default(),
        })
    }
}

fn translate_ime_event(ime_event: &Ime) -> UiEventData {
    match ime_event {
        Ime::Enabled => UiEventData::Ime(BlitzImeEvent::Enabled),
        Ime::Preedit(text, cursor) => {
            UiEventData::Ime(BlitzImeEvent::Preedit(text.clone(), *cursor))
        }
        Ime::Commit(text) => UiEventData::Ime(BlitzImeEvent::Commit(text.clone())),
        Ime::Disabled => UiEventData::Ime(BlitzImeEvent::Disabled),
        Ime::DeleteSurrounding {
            before_bytes,
            after_bytes,
        } => UiEventData::Ime(BlitzImeEvent::DeleteSurrounding {
            before_bytes: *before_bytes,
            after_bytes: *after_bytes,
        }),
    }
}

/// Converts a Blitz [`DomEvent`] into the unified JSON `"dom_event"` envelope expected by
/// `stdlib/app/window.ts`.
#[must_use]
pub fn dom_event_to_json(window_id: &str, document: &BlitzDocument, event: &DomEvent) -> Value {
    let target_node_id = document.resolve_js_event_target(event.target);
    let mut detail = Map::new();
    encode_dom_event_detail(&event.data, document, &mut detail);

    json!({
        "type": "dom_event",
        "windowId": window_id,
        "eventType": event.name(),
        "nodeId": target_node_id,
        "bubbles": event.bubbles,
        "cancelable": event.cancelable,
        "detail": Value::Object(detail),
    })
}

fn insert_entries(detail: &mut Map<String, Value>, entries: &[(&str, Value)]) {
    for (key, value) in entries {
        detail.insert((*key).to_owned(), value.clone());
    }
}

fn encode_modifiers(mods: Modifiers, detail: &mut Map<String, Value>) {
    insert_entries(
        detail,
        &[
            ("ctrlKey", json!(mods.contains(Modifiers::CONTROL))),
            ("shiftKey", json!(mods.contains(Modifiers::SHIFT))),
            ("altKey", json!(mods.contains(Modifiers::ALT))),
            ("metaKey", json!(mods.contains(Modifiers::META))),
        ],
    );
}

fn encode_pointer_detail(pointer: &BlitzPointerEvent, detail: &mut Map<String, Value>) {
    insert_entries(
        detail,
        &[
            ("clientX", json!(pointer.coords.client_x)),
            ("clientY", json!(pointer.coords.client_y)),
            ("pageX", json!(pointer.coords.page_x)),
            ("pageY", json!(pointer.coords.page_y)),
            ("screenX", json!(pointer.coords.screen_x)),
            ("screenY", json!(pointer.coords.screen_y)),
            ("button", json!(pointer.button as u8)),
            ("buttons", json!(pointer.buttons.bits())),
            ("isPrimary", json!(pointer.is_primary)),
            (
                "pointerType",
                json!(if pointer.is_mouse() { "mouse" } else { "touch" }),
            ),
            ("pointerId", json!(pointer.id.as_i32())),
        ],
    );
    encode_modifiers(pointer.mods, detail);
}

fn encode_wheel_detail(wheel: &BlitzWheelEvent, detail: &mut Map<String, Value>) {
    let (delta_x, delta_y, delta_z, delta_mode) = match wheel.delta {
        BlitzWheelDelta::Lines(dx, dy) => (dx, dy, 0.0_f64, 1_u8),
        BlitzWheelDelta::Pixels(dx, dy) => (dx, dy, 0.0_f64, 0_u8),
    };
    insert_entries(
        detail,
        &[
            ("deltaX", json!(delta_x)),
            ("deltaY", json!(delta_y)),
            ("deltaZ", json!(delta_z)),
            ("deltaMode", json!(delta_mode)),
            ("clientX", json!(wheel.coords.client_x)),
            ("clientY", json!(wheel.coords.client_y)),
            ("buttons", json!(wheel.buttons.bits())),
        ],
    );
    encode_modifiers(wheel.mods, detail);
}

fn encode_key_detail(key_event: &BlitzKeyEvent, detail: &mut Map<String, Value>) {
    insert_entries(
        detail,
        &[
            ("key", json!(key_event.key.to_string())),
            ("code", json!(format!("{:?}", key_event.code))),
            ("location", json!(location_to_u8(key_event.location))),
            ("repeat", json!(key_event.is_auto_repeating)),
            ("isComposing", json!(key_event.is_composing)),
        ],
    );
    encode_modifiers(key_event.modifiers, detail);
}

fn encode_dom_event_detail(
    data: &DomEventData,
    _document: &BlitzDocument,
    detail: &mut Map<String, Value>,
) {
    match data {
        DomEventData::PointerMove(pointer)
        | DomEventData::PointerDown(pointer)
        | DomEventData::PointerUp(pointer)
        | DomEventData::PointerCancel(pointer)
        | DomEventData::GotPointerCapture(pointer)
        | DomEventData::LostPointerCapture(pointer)
        | DomEventData::PointerEnter(pointer)
        | DomEventData::PointerLeave(pointer)
        | DomEventData::PointerOver(pointer)
        | DomEventData::PointerOut(pointer)
        | DomEventData::MouseMove(pointer)
        | DomEventData::MouseDown(pointer)
        | DomEventData::MouseUp(pointer)
        | DomEventData::MouseEnter(pointer)
        | DomEventData::MouseLeave(pointer)
        | DomEventData::MouseOver(pointer)
        | DomEventData::MouseOut(pointer)
        | DomEventData::TouchStart(pointer)
        | DomEventData::TouchMove(pointer)
        | DomEventData::TouchEnd(pointer)
        | DomEventData::TouchCancel(pointer)
        | DomEventData::Click(pointer)
        | DomEventData::AuxClick(pointer)
        | DomEventData::ContextMenu(pointer)
        | DomEventData::DoubleClick(pointer) => {
            encode_pointer_detail(pointer, detail);
        }
        DomEventData::Wheel(wheel) => encode_wheel_detail(wheel, detail),
        DomEventData::KeyDown(key_event)
        | DomEventData::KeyUp(key_event)
        | DomEventData::KeyPress(key_event) => {
            encode_key_detail(key_event, detail);
        }
        DomEventData::BeforeInput(input) => {
            detail.insert("data".to_owned(), json!(input.data.as_deref()));
            detail.insert("inputType".to_owned(), json!(input.input_type.as_str()));
            detail.insert("isComposing".to_owned(), json!(input.is_composing));
        }
        DomEventData::Input(input) | DomEventData::Change(input) => {
            detail.insert("value".to_owned(), json!(input.value));
        }
        DomEventData::CompositionStart(composition)
        | DomEventData::CompositionUpdate(composition)
        | DomEventData::CompositionEnd(composition) => {
            detail.insert("data".to_owned(), json!(composition.data.as_str()));
        }
        DomEventData::AnimationStart(animation)
        | DomEventData::AnimationIteration(animation)
        | DomEventData::AnimationEnd(animation)
        | DomEventData::AnimationCancel(animation) => {
            detail.insert("animationName".to_owned(), json!(animation.animation_name));
            detail.insert("elapsedTime".to_owned(), json!(animation.elapsed_time));
        }
        DomEventData::TransitionRun(transition)
        | DomEventData::TransitionStart(transition)
        | DomEventData::TransitionEnd(transition)
        | DomEventData::TransitionCancel(transition) => {
            detail.insert("propertyName".to_owned(), json!(transition.property_name));
            detail.insert("elapsedTime".to_owned(), json!(transition.elapsed_time));
        }
        DomEventData::Scroll(scroll) | DomEventData::ScrollEnd(scroll) => {
            detail.insert("scrollLeft".to_owned(), json!(scroll.scroll_left));
            detail.insert("scrollTop".to_owned(), json!(scroll.scroll_top));
        }
        DomEventData::Resize(resize) => {
            detail.insert("width".to_owned(), json!(resize.border_box_width));
            detail.insert("height".to_owned(), json!(resize.border_box_height));
        }
        DomEventData::WindowResize(resize) => {
            detail.insert("width".to_owned(), json!(resize.width));
            detail.insert("height".to_owned(), json!(resize.height));
        }
        _ => {}
    }
}

fn map_mouse_button(button: MouseButton) -> MouseEventButton {
    match button {
        MouseButton::Middle => MouseEventButton::Auxiliary,
        MouseButton::Right => MouseEventButton::Secondary,
        MouseButton::Back => MouseEventButton::Fourth,
        MouseButton::Forward => MouseEventButton::Fifth,
        _ => MouseEventButton::Main,
    }
}

fn map_wheel_delta(delta: MouseScrollDelta, safe_scale: f64) -> BlitzWheelDelta {
    match delta {
        MouseScrollDelta::LineDelta(dx, dy) => BlitzWheelDelta::Lines(f64::from(dx), f64::from(dy)),
        MouseScrollDelta::PixelDelta(PhysicalPosition { x, y }) => {
            BlitzWheelDelta::Pixels(x / safe_scale, y / safe_scale)
        }
        _ => BlitzWheelDelta::Pixels(0.0, 0.0),
    }
}

fn location_to_u8(location: Location) -> u8 {
    match location {
        Location::Standard => 0,
        Location::Left => 1,
        Location::Right => 2,
        Location::Numpad => 3,
    }
}

fn translate_key_event(key_event: &winit::event::KeyEvent, modifiers: Modifiers) -> BlitzKeyEvent {
    let key = match &key_event.logical_key {
        WinitKey::Character(text) => Key::Character(text.to_string()),
        WinitKey::Named(named) => Key::Named(*named),
        WinitKey::Dead(_) => Key::Named(NamedKey::Dead),
        WinitKey::Unidentified(_) => Key::Named(NamedKey::Unidentified),
    };
    let code = match key_event.physical_key {
        PhysicalKey::Code(key_code) => key_code,
        PhysicalKey::Unidentified(_) => Code::Unidentified,
    };
    let state = match key_event.state {
        ElementState::Pressed => KeyState::Pressed,
        ElementState::Released => KeyState::Released,
    };

    BlitzKeyEvent {
        key,
        code,
        modifiers,
        location: key_event.location,
        is_auto_repeating: key_event.repeat,
        is_composing: false,
        state,
        text: key_event.text.clone(),
    }
}
