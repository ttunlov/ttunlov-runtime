//! `URLPattern` capability crate powered by the `urlpattern` crate.
//!
//! Exposes [`CompiledUrlPattern`] as a standalone Rust API plus
//! [`ttunlov_register_web_urlpattern`] as a thin FFI edge adapter.

use std::sync::OnceLock;

use serde::Deserialize;
use serde_json::{Value, json};
use ttunlov_interop::{HandleTable, InteropError, RpcRequest, RpcResult, define_host_channel};
use urlpattern::{
    UrlPattern, UrlPatternComponentResult, UrlPatternInit, UrlPatternMatchInput, UrlPatternOptions,
    UrlPatternResult,
};

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UrlPatternInitPayload {
    #[serde(rename = "baseURL", default)]
    base_url: Option<String>,
    #[serde(default)]
    protocol: Option<String>,
    #[serde(default)]
    username: Option<String>,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    hostname: Option<String>,
    #[serde(default)]
    port: Option<String>,
    #[serde(default)]
    pathname: Option<String>,
    #[serde(default)]
    search: Option<String>,
    #[serde(default)]
    hash: Option<String>,
}

/// Standalone compiled WHATWG `URLPattern` wrapper.
#[derive(Debug)]
pub struct CompiledUrlPattern {
    inner: UrlPattern,
}

impl CompiledUrlPattern {
    /// Compiles a `URLPattern` from a string or init dictionary.
    ///
    /// # Errors
    ///
    /// Returns a descriptive error string if pattern compilation fails.
    pub fn compile(init: UrlPatternInit, options: UrlPatternOptions) -> Result<Self, String> {
        let inner = <UrlPattern>::parse(init, options)
            .map_err(|error| format!("Invalid pattern: {error}"))?;
        Ok(Self { inner })
    }

    /// Tests whether `input` matches this pattern.
    ///
    /// # Errors
    ///
    /// Returns an error string if `input` cannot be parsed.
    pub fn test(&self, input: UrlPatternMatchInput) -> Result<bool, String> {
        self.inner
            .test(input)
            .map_err(|error| format!("Invalid pattern input: {error}"))
    }

    /// Executes this pattern against `input`, returning captured component groups on match.
    ///
    /// # Errors
    ///
    /// Returns an error string if `input` cannot be parsed.
    pub fn exec(&self, input: UrlPatternMatchInput) -> Result<Option<UrlPatternResult>, String> {
        self.inner
            .exec(input)
            .map_err(|error| format!("Invalid pattern input: {error}"))
    }

    fn metadata_json(&self, pattern_handle_id: u64) -> Value {
        json!({
            "id": pattern_handle_id,
            "hasRegExpGroups": self.inner.has_regexp_groups(),
            "protocol": self.inner.protocol(),
            "username": self.inner.username(),
            "password": self.inner.password(),
            "hostname": self.inner.hostname(),
            "port": self.inner.port(),
            "pathname": self.inner.pathname(),
            "search": self.inner.search(),
            "hash": self.inner.hash(),
        })
    }
}

fn dispatch_urlpattern_value(operation: &str, payload: &Value) -> Result<Value, String> {
    match operation {
        "compile" => {
            let base_url = payload.get("baseURL").and_then(Value::as_str);
            let is_case_insensitive = payload
                .get("ignoreCase")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let pattern_init = parse_pattern_init(payload.get("input"), base_url)?;
            let compile_options = UrlPatternOptions {
                ignore_case: is_case_insensitive,
            };
            let compiled_pattern = CompiledUrlPattern::compile(pattern_init, compile_options)?;
            let pattern_handle_id = pattern_store().insert(compiled_pattern);
            pattern_store()
                .with_entry(pattern_handle_id, |entry| {
                    entry.metadata_json(pattern_handle_id)
                })
                .ok_or_else(|| "URLPattern handle not found".to_owned())
        }
        "test" => {
            let pattern_handle_id = payload
                .get("id")
                .and_then(Value::as_u64)
                .ok_or_else(|| "Missing pattern id".to_owned())?;
            let base_url = payload.get("baseURL").and_then(Value::as_str);
            let match_input = parse_match_input(payload.get("input"), base_url)?;
            let is_matched = pattern_store()
                .with_entry(pattern_handle_id, |entry| entry.test(match_input))
                .ok_or_else(|| "URLPattern handle not found".to_owned())??;
            Ok(json!({ "matched": is_matched }))
        }
        "exec" => {
            let pattern_handle_id = payload
                .get("id")
                .and_then(Value::as_u64)
                .ok_or_else(|| "Missing pattern id".to_owned())?;
            let base_url = payload.get("baseURL").and_then(Value::as_str);
            let match_input = parse_match_input(payload.get("input"), base_url)?;
            let execution_match = pattern_store()
                .with_entry(pattern_handle_id, |entry| entry.exec(match_input))
                .ok_or_else(|| "URLPattern handle not found".to_owned())??;
            Ok(json!({ "result": execution_match.as_ref().map(pattern_match_to_json) }))
        }
        "drop" => {
            if let Some(pattern_handle_id) = payload.get("id").and_then(Value::as_u64) {
                let _ = pattern_store().remove(pattern_handle_id);
            }
            Ok(Value::Null)
        }
        unknown_operation => Err(format!("Unknown urlpattern op: {unknown_operation}")),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_web_urlpattern,
    binding_name = c"web_urlpattern_call",
    handler = handle_urlpattern_rpc,
);

fn handle_urlpattern_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    dispatch_urlpattern_value(request.operation, &request.payload).map_err(InteropError::type_error)
}

fn pattern_store() -> &'static HandleTable<CompiledUrlPattern> {
    static PATTERN_STORE: OnceLock<HandleTable<CompiledUrlPattern>> = OnceLock::new();
    PATTERN_STORE.get_or_init(HandleTable::new)
}

fn parse_optional_base_url(base_url: Option<&str>) -> Result<Option<url::Url>, String> {
    base_url
        .map(|base_text| {
            url::Url::parse(base_text).map_err(|error| format!("Invalid baseURL: {error}"))
        })
        .transpose()
}

fn parse_pattern_init(
    input_json: Option<&Value>,
    base_url: Option<&str>,
) -> Result<UrlPatternInit, String> {
    let parsed_base_url = parse_optional_base_url(base_url)?;
    let Some(raw_init) = input_json else {
        return Ok(UrlPatternInit {
            base_url: parsed_base_url,
            ..UrlPatternInit::default()
        });
    };

    if let Some(pattern_text) = raw_init.as_str() {
        return UrlPatternInit::parse_constructor_string::<regex::Regex>(
            pattern_text,
            parsed_base_url,
        )
        .map_err(|error| format!("Invalid pattern string: {error}"));
    }

    if !raw_init.is_object() {
        return Err("Invalid URLPattern input".to_owned());
    }
    let init_payload: UrlPatternInitPayload = serde_json::from_value(raw_init.clone())
        .map_err(|error| format!("Invalid URLPattern input: {error}"))?;
    let explicit_base_url =
        parse_optional_base_url(init_payload.base_url.as_deref())?.or(parsed_base_url);
    Ok(UrlPatternInit {
        base_url: explicit_base_url,
        protocol: init_payload.protocol,
        username: init_payload.username,
        password: init_payload.password,
        hostname: init_payload.hostname,
        port: init_payload.port,
        pathname: init_payload.pathname,
        search: init_payload.search,
        hash: init_payload.hash,
    })
}

fn parse_match_input(
    input_json: Option<&Value>,
    base_url: Option<&str>,
) -> Result<UrlPatternMatchInput, String> {
    if let Some(input_text) = input_json.and_then(Value::as_str) {
        let parsed_url = match parse_optional_base_url(base_url)? {
            Some(parsed_base_url) => parsed_base_url
                .join(input_text)
                .map_err(|error| format!("Invalid URL input: {error}"))?,
            None => url::Url::parse(input_text)
                .map_err(|error| format!("Invalid URL input: {error}"))?,
        };
        return Ok(UrlPatternMatchInput::Url(parsed_url));
    }

    Ok(UrlPatternMatchInput::Init(parse_pattern_init(
        input_json, base_url,
    )?))
}

fn component_to_json(component: &UrlPatternComponentResult) -> Value {
    let mut captured_groups = serde_json::Map::new();
    for (group_name, captured_text) in &component.groups {
        captured_groups.insert(
            group_name.clone(),
            captured_text
                .as_ref()
                .map_or(Value::Null, |text| Value::String(text.clone())),
        );
    }
    json!({
        "input": component.input,
        "groups": captured_groups,
    })
}

fn pattern_match_to_json(pattern_match: &UrlPatternResult) -> Value {
    json!({
        "protocol": component_to_json(&pattern_match.protocol),
        "username": component_to_json(&pattern_match.username),
        "password": component_to_json(&pattern_match.password),
        "hostname": component_to_json(&pattern_match.hostname),
        "port": component_to_json(&pattern_match.port),
        "pathname": component_to_json(&pattern_match.pathname),
        "search": component_to_json(&pattern_match.search),
        "hash": component_to_json(&pattern_match.hash),
    })
}

#[cfg(test)]
mod tests;
