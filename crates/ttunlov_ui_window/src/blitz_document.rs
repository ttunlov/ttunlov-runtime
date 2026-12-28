//! Per-window [`blitz_dom::BaseDocument`] wrapper with stable bidirectional JS `nodeId`
//! mapping, zero-script / `blob:`-only sandboxing, `stylo` computed styles, `taffy`
//! layout rectangles, `accesskit` tree serialization, and SVG path length computation.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use blitz_dom::{
    BaseDocument, DocumentConfig, EventDriver, LocalName, NodeData, NodeId, QualName,
    UserAgentStylesheet, local_name, ns, resolved_style_property_names,
};
use blitz_traits::events::UiEvent;
use blitz_traits::shell::{ColorScheme as BlitzColorScheme, Viewport};
use blitz_traits::time::Timestamp;
use kurbo::{BezPath, Shape};
use serde_json::{Value, json};

use crate::events::WindowEventCollector;
use crate::sandbox::{
    self, BlobOnlyNetProvider, SandboxViolation, SharedViolationLog, sanitize_html_snippet,
};

/// DOM `Node.ELEMENT_NODE` constant.
pub const ELEMENT_NODE: u16 = 1;
/// DOM `Node.TEXT_NODE` constant.
pub const TEXT_NODE: u16 = 3;
/// DOM `Node.COMMENT_NODE` constant.
pub const COMMENT_NODE: u16 = 8;
/// DOM `Node.DOCUMENT_NODE` constant.
pub const DOCUMENT_NODE: u16 = 9;
/// DOM `Node.DOCUMENT_FRAGMENT_NODE` constant.
pub const DOCUMENT_FRAGMENT_NODE: u16 = 11;

/// Standard HTML namespace URI.
pub const HTML_NAMESPACE: &str = "http://www.w3.org/1999/xhtml";
/// Standard SVG namespace URI.
pub const SVG_NAMESPACE: &str = "http://www.w3.org/2000/svg";

/// Inline style declaration pair returned by `get_inline_style`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InlineStyleDeclaration {
    pub name: String,
    pub value: String,
    pub priority: String,
}

/// Isolated per-window DOM backed by a real upstream [`blitz_dom::BaseDocument`].
///
/// Main-thread affinity is enforced at the FFI/RPC boundary (`is_worker_context()`).
pub struct BlitzDocument {
    /// Underlying upstream Blitz DOM document.
    pub doc: BaseDocument,
    /// Stable JS node ID for `document`.
    pub document_node_id: u64,
    /// Stable JS node ID for `<html>`.
    pub document_element_id: u64,
    /// Stable JS node ID for `<head>`.
    pub head_node_id: u64,
    /// Stable JS node ID for `<body>`.
    pub body_node_id: u64,
    /// Monotonic revision counter bumped whenever DOM, styles, viewport, or animations mutate.
    pub revision: u64,
    /// Shared diagnostic log capturing sandbox violations from `BlobOnlyNetProvider` and DOM APIs.
    pub violation_log: SharedViolationLog,
    next_js_id: u64,
    js_to_blitz: HashMap<u64, NodeId>,
    blitz_to_js: HashMap<NodeId, u64>,
    /// Tracks detached `DocumentFragment` nodes (whose Blitz backing node is a `<template>` or container).
    fragment_ids: HashMap<u64, Vec<u64>>,
    /// Tracks raw inline style declarations per JS node ID so `get_inline_style` preserves exact entries.
    inline_style_records: HashMap<u64, Vec<InlineStyleDeclaration>>,
    /// Active component-scoped (`UserAgentStylesheet`) sheets registered into `self.doc`.
    registered_ua_sheets: Vec<UserAgentStylesheet>,
}

// SAFETY: `ttunlov:app/window` enforces strict main-thread affinity at every RPC entrypoint
// via `is_worker_context()`, and `global_window_manager()` is only mutated on the main thread.
// `BaseDocument` is `!Send` solely because `HtmlParserProvider` lacks a `Sync` bound.
unsafe impl Send for BlitzDocument {}

impl BlitzDocument {
    /// Creates a new isolated [`BlitzDocument`] with `<html><head></head><body></body></html>`.
    #[must_use]
    pub fn new(width: f32, height: f32, scale_factor: f64, color_scheme: BlitzColorScheme) -> Self {
        let violation_log: SharedViolationLog = Arc::new(Mutex::new(Vec::new()));
        let net_provider = Arc::new(BlobOnlyNetProvider::with_violation_log(Arc::clone(
            &violation_log,
        )));
        let config = DocumentConfig {
            viewport: Some(make_viewport(width, height, scale_factor, color_scheme)),
            net_provider: Some(net_provider),
            html_parser_provider: Some(Arc::new(blitz_html::HtmlProvider)),
            ..DocumentConfig::default()
        };
        let mut doc = BaseDocument::new(config);
        let root_blitz_id = doc.root_node().id;

        let (html_blitz, head_blitz, body_blitz) = {
            let mut mutator = doc.mutate();
            let html_id = mutator.create_element(html_qual_name("html"), Vec::new());
            let head_id = mutator.create_element(html_qual_name("head"), Vec::new());
            let body_id = mutator.create_element(html_qual_name("body"), Vec::new());
            mutator.append_children(html_id, &[head_id, body_id]);
            mutator.append_children(root_blitz_id, &[html_id]);
            (html_id, head_id, body_id)
        };

        let mut wrapper = Self {
            doc,
            document_node_id: 0,
            document_element_id: 0,
            head_node_id: 0,
            body_node_id: 0,
            revision: 1,
            violation_log,
            next_js_id: 1,
            js_to_blitz: HashMap::new(),
            blitz_to_js: HashMap::new(),
            fragment_ids: HashMap::new(),
            inline_style_records: HashMap::new(),
            registered_ua_sheets: Vec::new(),
        };

        wrapper.document_node_id = wrapper.register_pair(root_blitz_id);
        wrapper.document_element_id = wrapper.register_pair(html_blitz);
        wrapper.head_node_id = wrapper.register_pair(head_blitz);
        wrapper.body_node_id = wrapper.register_pair(body_blitz);
        wrapper.resolve_now();
        wrapper
    }

    fn register_pair(&mut self, blitz_id: NodeId) -> u64 {
        if let Some(existing) = self.blitz_to_js.get(&blitz_id) {
            return *existing;
        }
        let js_id = self.next_js_id;
        self.next_js_id += 1;
        self.js_to_blitz.insert(js_id, blitz_id);
        self.blitz_to_js.insert(blitz_id, js_id);
        js_id
    }

    fn register_subtree(&mut self, blitz_id: NodeId) -> u64 {
        let js_id = self.register_pair(blitz_id);
        let children: Vec<NodeId> = self
            .doc
            .get_node(blitz_id)
            .map_or_default(|node| node.children.to_vec());
        for child_blitz_id in children {
            let _ = self.register_subtree(child_blitz_id);
        }
        js_id
    }

    fn blitz_id_or_err(&self, js_id: u64, label: &str) -> Result<NodeId, String> {
        self.blitz_id_for_js(js_id)
            .ok_or_else(|| format!("{label} {js_id} not found"))
    }

    fn take_fragment_blitz_children(&mut self, js_id: u64) -> Option<Vec<NodeId>> {
        let moved_children = std::mem::take(self.fragment_ids.get_mut(&js_id)?);
        Some(
            moved_children
                .into_iter()
                .filter_map(|id| self.blitz_id_for_js(id))
                .collect(),
        )
    }

    fn register_ua_stylesheet(&mut self, target: &str, css_text: &str) -> UserAgentStylesheet {
        self.record_violations(sandbox::validate_css_urls(target, css_text));
        let sheet = UserAgentStylesheet::parse(css_text);
        self.doc.add_user_agent_stylesheet(sheet.clone());
        sheet
    }

    fn record_violations(&self, violations: Vec<SandboxViolation>) {
        if !violations.is_empty() {
            ttunlov_host_runtime::lock_unpoisoned(&self.violation_log).extend(violations);
        }
    }

    /// Returns the stable JS `nodeId` mapped to a Blitz [`NodeId`], if tracked.
    #[must_use]
    pub fn js_id_for_blitz(&self, blitz_id: NodeId) -> Option<u64> {
        self.blitz_to_js.get(&blitz_id).copied()
    }

    /// Resolves a Blitz event target [`NodeId`] (which may be an unregistered text node or
    /// anonymous layout node) to the nearest registered ancestor Element's JS `nodeId`.
    #[must_use]
    pub fn resolve_js_event_target(&self, blitz_id: NodeId) -> u64 {
        let mut cursor = Some(blitz_id);
        while let Some(current_id) = cursor {
            let Some(node) = self.doc.get_node(current_id) else {
                break;
            };
            if node.element_data().is_some()
                && let Some(js_id) = self.js_id_for_blitz(current_id)
            {
                return js_id;
            }
            cursor = node.parent;
        }
        self.js_id_for_blitz(blitz_id)
            .unwrap_or(self.document_node_id)
    }

    /// Returns the Blitz [`NodeId`] mapped to a stable JS `nodeId`, if tracked.
    #[must_use]
    pub fn blitz_id_for_js(&self, js_id: u64) -> Option<NodeId> {
        self.js_to_blitz.get(&js_id).copied()
    }

    /// Records a [`SandboxViolation`] in this document's violation log.
    pub fn record_violation(&self, violation: SandboxViolation) {
        ttunlov_host_runtime::lock_unpoisoned(&self.violation_log).push(violation);
    }

    /// Returns a snapshot of all recorded [`SandboxViolation`] entries.
    #[must_use]
    pub fn sandbox_violations(&self) -> Vec<SandboxViolation> {
        ttunlov_host_runtime::lock_unpoisoned(&self.violation_log).clone()
    }

    /// Updates the underlying Blitz [`Viewport`] (size, `HiDPI` scale, and `ColorScheme`).
    pub fn set_viewport(
        &mut self,
        logical_width: f32,
        logical_height: f32,
        scale_factor: f64,
        color_scheme: BlitzColorScheme,
    ) {
        self.doc.set_viewport(make_viewport(
            logical_width,
            logical_height,
            scale_factor,
            color_scheme,
        ));
        self.revision += 1;
    }

    /// Registers a component-scoped stylesheet (`.svelte-*`) directly into Blitz's Stylo engine.
    pub fn add_component_stylesheet(&mut self, css_text: &str) {
        let sheet = self.register_ua_stylesheet("component-css", css_text);
        self.registered_ua_sheets.push(sheet);
        self.revision += 1;
    }

    /// Replaces all component-scoped stylesheets in-place (used by live CSS hot-reload).
    pub fn replace_component_stylesheets(&mut self, css_texts: &[String]) {
        for old_sheet in self.registered_ua_sheets.drain(..) {
            self.doc.remove_user_agent_stylesheet(&old_sheet);
        }
        for css_text in css_texts {
            let sheet = self.register_ua_stylesheet("component-css", css_text);
            self.registered_ua_sheets.push(sheet);
        }
        self.revision += 1;
    }

    /// Resolves Stylo styles, Taffy layout, and Parley text shaping at the current frame time.
    pub fn resolve_now(&mut self) {
        self.doc.resolve_at_frame_time();
    }

    /// Resolves styles and layout at an explicit timestamp.
    pub fn resolve_frame(&mut self, timestamp: Timestamp) {
        self.doc.resolve_frame(timestamp);
    }

    /// Dispatches a Blitz [`UiEvent`] through [`EventDriver`] and returns all emitted [`blitz_traits::events::DomEvent`]s.
    pub fn dispatch_ui_event(&mut self, ui_event: UiEvent) -> Vec<blitz_traits::events::DomEvent> {
        let mut emitted = Vec::new();
        {
            let collector = WindowEventCollector::new(&mut emitted);
            EventDriver::new(&mut self.doc, collector).handle_ui_event(ui_event);
        }
        self.revision += 1;
        emitted
    }

    /// Creates a new element node inside Blitz. `<script>` tags are recorded as sandbox violations
    /// and converted to inert comment nodes so they can never execute.
    pub fn create_element(&mut self, tag_name: &str, namespace: Option<&str>) -> u64 {
        let blitz_id = if tag_name.eq_ignore_ascii_case("script") {
            self.record_violation(SandboxViolation::new(
                "script",
                "<script>",
                "Blocked <script> element creation in zero-script UI sandbox",
            ));
            self.doc.mutate().create_comment_node("blocked script")
        } else {
            self.doc
                .mutate()
                .create_element(make_qual_name(tag_name, namespace), Vec::new())
        };
        self.revision += 1;
        self.register_pair(blitz_id)
    }

    /// Creates a text node inside Blitz.
    pub fn create_text_node(&mut self, data: &str) -> u64 {
        let blitz_id = self.doc.mutate().create_text_node(data);
        self.revision += 1;
        self.register_pair(blitz_id)
    }

    /// Creates a comment node inside Blitz.
    pub fn create_comment(&mut self, data: &str) -> u64 {
        let blitz_id = self.doc.mutate().create_comment_node(data);
        self.revision += 1;
        self.register_pair(blitz_id)
    }

    /// Creates a lightweight detached `DocumentFragment` node.
    pub fn create_document_fragment(&mut self) -> u64 {
        let js_id = self.next_js_id;
        self.next_js_id += 1;
        self.fragment_ids.insert(js_id, Vec::new());
        self.revision += 1;
        js_id
    }

    /// Appends `child_id` (or all children of a `DocumentFragment`) to `parent_id`.
    ///
    /// # Errors
    ///
    /// Returns an error message if either node ID is unknown.
    pub fn append_child(&mut self, parent_id: u64, child_id: u64) -> Result<(), String> {
        if let Some(fragment_children) = self.fragment_ids.get_mut(&parent_id) {
            fragment_children.push(child_id);
        } else {
            let parent_blitz = self.blitz_id_or_err(parent_id, "Parent node")?;
            if let Some(blitz_children) = self.take_fragment_blitz_children(child_id) {
                if !blitz_children.is_empty() {
                    self.doc
                        .mutate()
                        .append_children(parent_blitz, &blitz_children);
                }
            } else {
                let child_blitz = self.blitz_id_or_err(child_id, "Child node")?;
                self.doc
                    .mutate()
                    .append_children(parent_blitz, &[child_blitz]);
            }
        }
        self.revision += 1;
        Ok(())
    }

    /// Inserts `child_id` before `reference_id` inside `parent_id` (or appends when `reference_id` is `None`).
    ///
    /// # Errors
    ///
    /// Returns an error message if any required node ID is unknown.
    pub fn insert_before(
        &mut self,
        parent_id: u64,
        child_id: u64,
        reference_id: Option<u64>,
    ) -> Result<(), String> {
        let Some(ref_js_id) = reference_id else {
            return self.append_child(parent_id, child_id);
        };
        if let Some(fragment_children) = self.fragment_ids.get_mut(&parent_id) {
            let pos = fragment_children
                .iter()
                .position(|id| *id == ref_js_id)
                .unwrap_or(fragment_children.len());
            fragment_children.insert(pos, child_id);
        } else {
            let ref_blitz = self.blitz_id_or_err(ref_js_id, "Reference node")?;
            if let Some(blitz_children) = self.take_fragment_blitz_children(child_id) {
                if !blitz_children.is_empty() {
                    self.doc
                        .mutate()
                        .insert_nodes_before(ref_blitz, &blitz_children);
                }
            } else {
                let child_blitz = self.blitz_id_or_err(child_id, "Child node")?;
                self.doc
                    .mutate()
                    .insert_nodes_before(ref_blitz, &[child_blitz]);
            }
        }
        self.revision += 1;
        Ok(())
    }

    /// Removes `child_id` from `parent_id`.
    ///
    /// # Errors
    ///
    /// Returns an error message if `child_id` is unknown.
    pub fn remove_child(&mut self, parent_id: u64, child_id: u64) -> Result<(), String> {
        if let Some(fragment_children) = self.fragment_ids.get_mut(&parent_id) {
            fragment_children.retain(|id| *id != child_id);
        } else {
            let child_blitz = self.blitz_id_or_err(child_id, "Child node")?;
            self.doc.mutate().remove_node(child_blitz);
        }
        self.revision += 1;
        Ok(())
    }

    /// Replaces `old_child_id` with `new_child_id` inside `parent_id`.
    ///
    /// # Errors
    ///
    /// Returns an error message if required nodes are unknown.
    pub fn replace_child(
        &mut self,
        parent_id: u64,
        new_child_id: u64,
        old_child_id: u64,
    ) -> Result<(), String> {
        if let Some(fragment_children) = self.fragment_ids.get_mut(&parent_id) {
            if let Some(slot) = fragment_children.iter_mut().find(|id| **id == old_child_id) {
                *slot = new_child_id;
            }
        } else {
            let old_blitz = self.blitz_id_or_err(old_child_id, "Old child node")?;
            let new_blitz = self.blitz_id_or_err(new_child_id, "New child node")?;
            self.doc.mutate().replace_node_with(old_blitz, &[new_blitz]);
        }
        self.revision += 1;
        Ok(())
    }

    /// Clones `node_id` (optionally deep-cloning its subtree).
    ///
    /// # Errors
    ///
    /// Returns an error message if `node_id` is unknown.
    pub fn clone_node(&mut self, node_id: u64, subtree: bool) -> Result<u64, String> {
        if let Some(fragment_children) = self.fragment_ids.get(&node_id).cloned() {
            let new_frag_id = self.create_document_fragment();
            if subtree {
                for child_id in fragment_children {
                    let cloned_child = self.clone_node(child_id, true)?;
                    let _ = self.append_child(new_frag_id, cloned_child);
                }
            }
            return Ok(new_frag_id);
        }
        let blitz_id = self.blitz_id_or_err(node_id, "Node")?;
        let cloned_blitz = self.doc.mutate().deep_clone_node(blitz_id);
        if !subtree {
            let children: Vec<NodeId> = self
                .doc
                .get_node(cloned_blitz)
                .map_or_default(|node| node.children.to_vec());
            for child in children {
                self.doc.mutate().remove_node(child);
            }
        }
        self.revision += 1;
        Ok(self.register_subtree(cloned_blitz))
    }

    /// Sets an attribute on an element node after enforcing sandbox checks.
    ///
    /// Returns `Ok(Some(violation))` if the attribute was blocked by the sandbox.
    ///
    /// # Errors
    ///
    /// Returns an error message if `node_id` is unknown.
    pub fn set_attribute(
        &mut self,
        node_id: u64,
        name: &str,
        value: &str,
    ) -> Result<Option<SandboxViolation>, String> {
        let blitz_id = self.blitz_id_or_err(node_id, "Node")?;
        let tag_name = self
            .doc
            .get_node(blitz_id)
            .and_then(|node| node.element_data())
            .map_or_else(String::new, |el| el.name.local.to_string());

        if let Err(violation) = sandbox::validate_attribute(&tag_name, name, value) {
            self.record_violation(violation.clone());
            return Ok(Some(violation));
        }

        if name.eq_ignore_ascii_case("style") {
            self.record_violations(sandbox::validate_css_urls("style", value));
        }

        let attr_name = QualName::new(None, ns!(), LocalName::from(name.to_ascii_lowercase()));
        self.doc.mutate().set_attribute(blitz_id, attr_name, value);
        self.revision += 1;
        Ok(None)
    }

    /// Reads an attribute value from an element node.
    #[must_use]
    pub fn get_attribute(&self, node_id: u64, name: &str) -> Option<String> {
        let blitz_id = self.blitz_id_for_js(node_id)?;
        let node = self.doc.get_node(blitz_id)?;
        node.attr(LocalName::from(name.to_ascii_lowercase()))
            .map(str::to_owned)
    }

    /// Removes an attribute from an element node.
    ///
    /// # Errors
    ///
    /// Returns an error message if `node_id` is unknown.
    pub fn remove_attribute(&mut self, node_id: u64, name: &str) -> Result<(), String> {
        let blitz_id = self.blitz_id_or_err(node_id, "Node")?;
        let attr_name = QualName::new(None, ns!(), LocalName::from(name.to_ascii_lowercase()));
        self.doc.mutate().clear_attribute(blitz_id, attr_name);
        self.revision += 1;
        Ok(())
    }

    /// Sets the text content of a text, comment, or element node.
    ///
    /// # Errors
    ///
    /// Returns an error message if `node_id` is unknown.
    pub fn set_text_content(&mut self, node_id: u64, text: &str) -> Result<(), String> {
        let blitz_id = self.blitz_id_or_err(node_id, "Node")?;
        let is_element = self
            .doc
            .get_node(blitz_id)
            .is_some_and(|node| node.element_data().is_some());
        if is_element {
            let mut mutator = self.doc.mutate();
            mutator.remove_and_drop_all_children(blitz_id);
            if !text.is_empty() {
                let text_id = mutator.create_text_node(text);
                mutator.append_children(blitz_id, &[text_id]);
            }
        } else {
            self.doc.mutate().set_node_text(blitz_id, text);
        }
        self.revision += 1;
        Ok(())
    }

    /// Reads the concatenated text content of a node and its descendants.
    #[must_use]
    pub fn get_text_content(&self, node_id: u64) -> String {
        let Some(blitz_id) = self.blitz_id_for_js(node_id) else {
            return String::new();
        };
        let mut buffer = String::new();
        self.collect_text_recursive(blitz_id, &mut buffer);
        buffer
    }

    fn collect_text_recursive(&self, blitz_id: NodeId, output: &mut String) {
        let Some(node) = self.doc.get_node(blitz_id) else {
            return;
        };
        match &node.data {
            NodeData::Text(text) => output.push_str(&text.content),
            NodeData::Comment { .. } => {}
            _ => {
                for child_id in &node.children {
                    self.collect_text_recursive(*child_id, output);
                }
            }
        }
    }

    /// Replaces the children of `node_id` by parsing `raw_html` after HTML sanitization.
    ///
    /// Returns `(child_js_ids, blocked_count)`.
    ///
    /// # Errors
    ///
    /// Returns an error message if `node_id` is unknown.
    pub fn set_inner_html(
        &mut self,
        node_id: u64,
        raw_html: &str,
    ) -> Result<(Vec<u64>, usize), String> {
        let blitz_id = self.blitz_id_or_err(node_id, "Node")?;
        let (sanitized_html, violations) = sanitize_html_snippet(raw_html);
        let blocked_count = violations.len();
        self.record_violations(violations);
        self.doc.mutate().set_inner_html(blitz_id, &sanitized_html);
        let child_blitz_ids: Vec<NodeId> = self
            .doc
            .get_node(blitz_id)
            .map_or_default(|node| node.children.to_vec());
        let child_js_ids = child_blitz_ids
            .into_iter()
            .map(|child_id| self.register_subtree(child_id))
            .collect();
        self.revision += 1;
        Ok((child_js_ids, blocked_count))
    }

    /// Returns a best-effort HTML serialization of `node_id`'s children.
    #[must_use]
    pub fn get_inner_html(&self, node_id: u64) -> String {
        let Some(node) = self
            .blitz_id_for_js(node_id)
            .and_then(|blitz_id| self.doc.get_node(blitz_id))
        else {
            return String::new();
        };
        let mut output = String::new();
        for child_id in &node.children {
            self.serialize_node_html(*child_id, &mut output);
        }
        output
    }

    fn serialize_node_html(&self, blitz_id: NodeId, output: &mut String) {
        let Some(node) = self.doc.get_node(blitz_id) else {
            return;
        };
        match &node.data {
            NodeData::Text(text) => output.push_str(&text.content),
            NodeData::Comment { contents } => {
                output.push_str("<!--");
                output.push_str(contents);
                output.push_str("-->");
            }
            NodeData::Element(element) => {
                let tag = element.name.local.to_string();
                output.push('<');
                output.push_str(&tag);
                for attr in element.attrs.iter() {
                    output.push(' ');
                    output.push_str(&attr.name.local);
                    output.push_str("=\"");
                    output.push_str(&attr.value);
                    output.push('"');
                }
                output.push('>');
                for child_id in &node.children {
                    self.serialize_node_html(*child_id, output);
                }
                output.push_str("</");
                output.push_str(&tag);
                output.push('>');
            }
            _ => {
                for child_id in &node.children {
                    self.serialize_node_html(*child_id, output);
                }
            }
        }
    }

    /// Sets an inline CSS style property on `node_id` via Blitz's `DocumentMutator`.
    ///
    /// # Errors
    ///
    /// Returns an error message if `node_id` is unknown.
    pub fn set_inline_style(
        &mut self,
        node_id: u64,
        property: &str,
        value: &str,
        priority: &str,
    ) -> Result<(), String> {
        let blitz_id = self.blitz_id_or_err(node_id, "Node")?;
        self.record_violations(sandbox::validate_css_urls(property, value));
        let normalized_name = normalize_style_property_name(property);
        let full_value = if priority.eq_ignore_ascii_case("important") {
            format!("{value} !important")
        } else {
            value.to_owned()
        };
        self.doc
            .mutate()
            .set_style_property(blitz_id, &normalized_name, &full_value);

        let records = self.inline_style_records.entry(node_id).or_default();
        if let Some(existing) = records.iter_mut().find(|decl| decl.name == normalized_name) {
            value.clone_into(&mut existing.value);
            priority.clone_into(&mut existing.priority);
        } else {
            records.push(InlineStyleDeclaration {
                name: normalized_name,
                value: value.to_owned(),
                priority: priority.to_owned(),
            });
        }
        self.revision += 1;
        Ok(())
    }

    /// Removes an inline CSS style property from `node_id`.
    ///
    /// # Errors
    ///
    /// Returns an error message if `node_id` is unknown.
    pub fn remove_inline_style(
        &mut self,
        node_id: u64,
        property: &str,
    ) -> Result<Option<String>, String> {
        let blitz_id = self.blitz_id_or_err(node_id, "Node")?;
        let normalized_name = normalize_style_property_name(property);
        self.doc
            .mutate()
            .remove_style_property(blitz_id, &normalized_name);
        let previous = self
            .inline_style_records
            .get_mut(&node_id)
            .and_then(|list| {
                let pos = list.iter().position(|decl| decl.name == normalized_name)?;
                Some(list.remove(pos).value)
            });
        self.revision += 1;
        Ok(previous)
    }

    /// Returns recorded inline style declarations for `node_id`.
    #[must_use]
    pub fn inline_styles(&self, node_id: u64) -> Vec<InlineStyleDeclaration> {
        self.inline_style_records
            .get(&node_id)
            .cloned()
            .unwrap_or_default()
    }

    /// Queries the first matching descendant of `root_id` using Stylo's selector engine.
    #[must_use]
    pub fn query_selector(&self, root_id: u64, selector: &str) -> Option<u64> {
        let scope = self.blitz_id_for_js(root_id)?;
        let matched = self.doc.query_selector_in(scope, selector).ok()??;
        self.js_id_for_blitz(matched)
    }

    /// Queries all matching descendants of `root_id` using Stylo's selector engine.
    #[must_use]
    pub fn query_selector_all(&self, root_id: u64, selector: &str) -> Vec<u64> {
        let Some(scope) = self.blitz_id_for_js(root_id) else {
            return Vec::new();
        };
        self.doc
            .query_selector_all_in(scope, selector)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|blitz_id| self.js_id_for_blitz(blitz_id))
            .collect()
    }

    /// Looks up an element by its `id` attribute using Blitz's indexed ID map.
    #[must_use]
    pub fn get_element_by_id(&self, id: &str) -> Option<u64> {
        self.js_id_for_blitz(self.doc.get_element_by_id(id)?)
    }

    /// Checks whether `node_id` matches `selector` using Stylo's selector engine.
    #[must_use]
    pub fn matches_selector(&self, node_id: u64, selector: &str) -> bool {
        self.blitz_id_for_js(node_id).is_some_and(|blitz_id| {
            self.doc
                .matches_selector(blitz_id, selector)
                .unwrap_or(false)
        })
    }

    /// Finds the closest ancestor (including `node_id`) matching `selector`.
    #[must_use]
    pub fn closest(&self, node_id: u64, selector: &str) -> Option<u64> {
        let blitz_id = self.blitz_id_for_js(node_id)?;
        let matched = self.doc.closest(blitz_id, selector).ok()??;
        self.js_id_for_blitz(matched)
    }

    /// Describes a node (and optionally its children) as a JSON descriptor for JS hydration.
    #[must_use]
    pub fn describe_node(&self, node_id: u64, include_children: bool) -> Option<Value> {
        if let Some(fragment_children) = self.fragment_ids.get(&node_id) {
            let mut obj = json!({ "nodeId": node_id, "nodeType": DOCUMENT_FRAGMENT_NODE });
            if include_children {
                obj["children"] = Value::Array(
                    fragment_children
                        .iter()
                        .filter_map(|child_id| self.describe_node(*child_id, true))
                        .collect(),
                );
            }
            return Some(obj);
        }
        let node = self.doc.get_node(self.blitz_id_for_js(node_id)?)?;
        let mut obj = match &node.data {
            NodeData::Document(_) => json!({ "nodeId": node_id, "nodeType": DOCUMENT_NODE }),
            NodeData::Text(text) => {
                json!({ "nodeId": node_id, "nodeType": TEXT_NODE, "textContent": text.content })
            }
            NodeData::Comment { contents } => {
                json!({ "nodeId": node_id, "nodeType": COMMENT_NODE, "textContent": contents })
            }
            NodeData::Element(element) => {
                let tag_name = element.name.local.to_string();
                let attrs: serde_json::Map<String, Value> = element
                    .attrs
                    .iter()
                    .map(|attr| (attr.name.local.to_string(), json!(attr.value)))
                    .collect();
                let namespace = if element.name.ns == ns!(svg) {
                    SVG_NAMESPACE
                } else {
                    HTML_NAMESPACE
                };
                json!({
                    "nodeId": node_id,
                    "nodeType": ELEMENT_NODE,
                    "tagName": tag_name.to_ascii_uppercase(),
                    "localName": tag_name,
                    "namespaceURI": namespace,
                    "attributes": Value::Object(attrs),
                })
            }
            NodeData::AnonymousBlock(_) => {
                json!({ "nodeId": node_id, "nodeType": ELEMENT_NODE, "tagName": "DIV" })
            }
        };

        if include_children {
            obj["children"] = Value::Array(
                node.children
                    .iter()
                    .filter_map(|child_blitz| {
                        self.describe_node(self.js_id_for_blitz(*child_blitz)?, true)
                    })
                    .collect(),
            );
        }
        Some(obj)
    }

    /// Computes resolved CSS styles directly from Blitz's `stylo` engine.
    #[must_use]
    pub fn computed_style(&mut self, node_id: u64) -> BTreeMap<String, String> {
        self.resolve_now();
        let Some(blitz_id) = self.blitz_id_for_js(node_id) else {
            return BTreeMap::new();
        };
        resolved_style_property_names()
            .iter()
            .filter_map(|name| {
                let value = self.doc.resolved_style_value(blitz_id, name);
                (!value.is_empty()).then(|| ((*name).to_owned(), value))
            })
            .collect()
    }

    /// Returns the `getBoundingClientRect()` rectangle directly from Blitz's `taffy` layout.
    #[must_use]
    pub fn bounding_client_rect(&mut self, node_id: u64) -> Value {
        self.resolve_now();
        let Some(rect) = self
            .blitz_id_for_js(node_id)
            .and_then(|blitz_id| self.doc.get_client_bounding_rect(blitz_id))
        else {
            return json!({
                "x": 0.0, "y": 0.0, "width": 0.0, "height": 0.0,
                "top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0,
            });
        };
        json!({
            "x": rect.x,
            "y": rect.y,
            "width": rect.width,
            "height": rect.height,
            "top": rect.y,
            "right": rect.x + rect.width,
            "bottom": rect.y + rect.height,
            "left": rect.x,
        })
    }

    /// Builds a real `accesskit::TreeUpdate` from `BaseDocument::build_accessibility_tree()` and
    /// serializes it as JSON for RPC inspection.
    #[must_use]
    pub fn accesskit_tree_json(&self, title: &str) -> Value {
        let update = self.doc.build_accessibility_tree();
        let nodes_json: Vec<Value> = update
            .nodes
            .iter()
            .map(|(accesskit_id, node)| {
                json!({
                    "id": accesskit_id.0,
                    "role": format!("{:?}", node.role()),
                    "label": node.label().unwrap_or(""),
                })
            })
            .collect();
        json!({
            "title": title,
            "nodeCount": nodes_json.len(),
            "focusId": update.focus.0,
            "nodes": nodes_json,
        })
    }

    /// Computes total geometric length for SVG geometry elements (`<path>`, `<line>`, `<rect>`,
    /// `<circle>`, `<ellipse>`, `<polyline>`, `<polygon>`).
    #[must_use]
    pub fn svg_total_length(&self, node_id: u64) -> Option<f64> {
        let node = self.doc.get_node(self.blitz_id_for_js(node_id)?)?;
        let tag = node
            .element_data()?
            .name
            .local
            .to_string()
            .to_ascii_lowercase();
        let attr_f64 = |name: &str| {
            node.attr(LocalName::from(name))
                .and_then(|raw| raw.trim().parse::<f64>().ok())
                .unwrap_or(0.0)
        };

        let length = match tag.as_str() {
            "line" => (attr_f64("x2") - attr_f64("x1")).hypot(attr_f64("y2") - attr_f64("y1")),
            "rect" => 2.0 * (attr_f64("width").max(0.0) + attr_f64("height").max(0.0)),
            "circle" => 2.0 * std::f64::consts::PI * attr_f64("r").max(0.0),
            "ellipse" => {
                let (rx, ry) = (attr_f64("rx").max(0.0), attr_f64("ry").max(0.0));
                let h = ((rx - ry) * (rx - ry)) / ((rx + ry) * (rx + ry)).max(f64::EPSILON);
                std::f64::consts::PI
                    * (rx + ry)
                    * (1.0 + (3.0 * h) / (10.0 + (4.0 - 3.0 * h).sqrt()))
            }
            "polyline" => {
                parse_points_length(node.attr(local_name!("points")).unwrap_or(""), false)
            }
            "polygon" => parse_points_length(node.attr(local_name!("points")).unwrap_or(""), true),
            "path" => BezPath::from_svg(node.attr(local_name!("d")).unwrap_or(""))
                .map_or(0.0, |path| path.perimeter(0.01)),
            _ => return None,
        };
        Some(length)
    }
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn make_viewport(
    logical_width: f32,
    logical_height: f32,
    scale_factor: f64,
    color_scheme: BlitzColorScheme,
) -> Viewport {
    let safe_scale = scale_factor.max(0.5);
    let physical_width = (f64::from(logical_width.max(1.0)) * safe_scale).round() as u32;
    let physical_height = (f64::from(logical_height.max(1.0)) * safe_scale).round() as u32;
    Viewport::new(
        physical_width,
        physical_height,
        safe_scale as f32,
        color_scheme,
    )
}

fn normalize_style_property_name(property: &str) -> String {
    if property.starts_with("--") {
        property.to_owned()
    } else {
        property.to_ascii_lowercase()
    }
}

fn html_qual_name(tag: &str) -> QualName {
    QualName::new(None, ns!(html), LocalName::from(tag.to_ascii_lowercase()))
}

fn make_qual_name(tag: &str, namespace: Option<&str>) -> QualName {
    if namespace == Some(SVG_NAMESPACE) {
        QualName::new(None, ns!(svg), LocalName::from(tag))
    } else {
        html_qual_name(tag)
    }
}

fn parse_points_length(points_raw: &str, closed: bool) -> f64 {
    let numbers: Vec<f64> = points_raw
        .split(|ch: char| ch.is_ascii_whitespace() || ch == ',')
        .filter_map(|part| part.parse::<f64>().ok())
        .collect();
    if numbers.len() < 4 {
        return 0.0;
    }
    let point_count = numbers.len() / 2;
    let mut total = (1..point_count).fold(0.0, |sum, index| {
        sum + (numbers[index * 2] - numbers[(index - 1) * 2])
            .hypot(numbers[index * 2 + 1] - numbers[(index - 1) * 2 + 1])
    });
    if closed && point_count >= 2 {
        total += (numbers[0] - numbers[(point_count - 1) * 2])
            .hypot(numbers[1] - numbers[(point_count - 1) * 2 + 1]);
    }
    total
}
