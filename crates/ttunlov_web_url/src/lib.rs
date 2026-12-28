//! `URL` capability crate powered by the `url` crate.
//!
//! Exposes standalone Rust type [`ParsedUrl`] plus [`ttunlov_register_web_url`] as a thin FFI
//! edge adapter (`URLSearchParams` parsing and serialization live in `stdlib/web/url.ts`).
//!
//! # Examples
//!
//! ```
//! use ttunlov_web_url::ParsedUrl;
//!
//! # fn main() -> Result<(), String> {
//! let parsed_url = ParsedUrl::parse("/v1/items?a=1", Some("https://api.example.com"))?;
//! assert_eq!(parsed_url.origin(), "https://api.example.com");
//! assert_eq!(parsed_url.pathname(), "/v1/items");
//! assert_eq!(parsed_url.search(), "?a=1");
//! # Ok(())
//! # }
//! ```

use serde_json::{Value, json};
use ttunlov_interop::{InteropError, RpcRequest, RpcResult, define_host_channel};
use url::Url;

/// Standalone parsed WHATWG URL wrapper around [`url::Url`].
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ParsedUrl {
    inner: Url,
}

impl ParsedUrl {
    /// Parses `input` optionally resolved against `base`.
    ///
    /// # Errors
    ///
    /// Returns a descriptive error string when `input` or `base` is not a valid URL.
    pub fn parse(input: &str, base: Option<&str>) -> Result<Self, String> {
        let inner = match base {
            Some(base_text) => {
                let base_url =
                    Url::parse(base_text).map_err(|error| format!("Invalid base URL: {error}"))?;
                base_url
                    .join(input)
                    .map_err(|error| format!("Invalid URL: {error}"))?
            }
            None => Url::parse(input).map_err(|error| format!("Invalid URL: {error}"))?,
        };
        Ok(Self { inner })
    }

    /// Returns `true` if `input` (optionally resolved against `base`) is a valid URL.
    #[must_use]
    pub fn can_parse(input: &str, base: Option<&str>) -> bool {
        Self::parse(input, base).is_ok()
    }

    /// Returns the full serialized URL string.
    #[must_use]
    pub fn href(&self) -> &str {
        self.inner.as_str()
    }

    /// Returns the serialized origin string (`"null"` for opaque origins).
    #[must_use]
    pub fn origin(&self) -> String {
        self.inner.origin().ascii_serialization()
    }

    /// Returns the scheme with trailing `:` (for example `"https:"`).
    #[must_use]
    pub fn protocol(&self) -> String {
        format!("{}:", self.inner.scheme())
    }

    /// Returns the percent-encoded username.
    #[must_use]
    pub fn username(&self) -> &str {
        self.inner.username()
    }

    /// Returns the percent-encoded password.
    #[must_use]
    pub fn password(&self) -> &str {
        self.inner.password().unwrap_or("")
    }

    /// Returns the host and optional `:port`.
    #[must_use]
    pub fn host(&self) -> String {
        match (self.inner.host_str(), self.inner.port()) {
            (Some(host_text), Some(port_number)) => format!("{host_text}:{port_number}"),
            (Some(host_text), None) => host_text.to_owned(),
            (None, _) => String::new(),
        }
    }

    /// Returns the hostname without port.
    #[must_use]
    pub fn hostname(&self) -> &str {
        self.inner.host_str().unwrap_or("")
    }

    /// Returns the explicit port string (empty when omitted or default).
    #[must_use]
    pub fn port(&self) -> String {
        self.inner
            .port()
            .map_or_else(String::new, |port_number| port_number.to_string())
    }

    /// Returns the pathname component.
    #[must_use]
    pub fn pathname(&self) -> &str {
        self.inner.path()
    }

    /// Returns the query string including leading `?`, or `""` when empty.
    #[must_use]
    pub fn search(&self) -> String {
        self.inner
            .query()
            .filter(|query_text| !query_text.is_empty())
            .map_or_else(String::new, |query_text| format!("?{query_text}"))
    }

    /// Returns the fragment including leading `#`, or `""` when empty.
    #[must_use]
    pub fn hash(&self) -> String {
        self.inner
            .fragment()
            .filter(|fragment_text| !fragment_text.is_empty())
            .map_or_else(String::new, |fragment_text| format!("#{fragment_text}"))
    }

    /// Mutates a single URL component field.
    ///
    /// # Errors
    ///
    /// Returns an error string when `component_name` is unknown or `component_text` is rejected
    /// by [`url::Url`].
    pub fn set_component(
        &mut self,
        component_name: &str,
        component_text: &str,
    ) -> Result<(), String> {
        match component_name {
            "href" => {
                self.inner =
                    Url::parse(component_text).map_err(|error| format!("Invalid URL: {error}"))?;
            }
            "protocol" => {
                let scheme_without_colon = component_text.trim_end_matches(':');
                let _ = self.inner.set_scheme(scheme_without_colon);
            }
            "username" => {
                let _ = self.inner.set_username(component_text);
            }
            "password" => {
                let has_password = !component_text.is_empty();
                let _ = self
                    .inner
                    .set_password(has_password.then_some(component_text));
            }
            "host" => {
                self.set_host_and_optional_port(component_text);
            }
            "hostname" => {
                let _ = self.inner.set_host(Some(component_text));
            }
            "port" => {
                self.set_port_text(component_text);
            }
            "pathname" => self.inner.set_path(component_text),
            "search" => {
                let query_without_prefix =
                    component_text.strip_prefix('?').unwrap_or(component_text);
                let has_query = !query_without_prefix.is_empty();
                self.inner
                    .set_query(has_query.then_some(query_without_prefix));
            }
            "hash" => {
                let fragment_without_prefix =
                    component_text.strip_prefix('#').unwrap_or(component_text);
                let has_fragment = !fragment_without_prefix.is_empty();
                self.inner
                    .set_fragment(has_fragment.then_some(fragment_without_prefix));
            }
            unknown_component => {
                return Err(format!("Unknown URL component `{unknown_component}`"));
            }
        }
        Ok(())
    }

    fn set_host_and_optional_port(&mut self, host_text: &str) {
        if let Some((hostname_part, port_part)) = host_text.rsplit_once(':')
            && !hostname_part.contains(']')
            && let Ok(port_number) = port_part.parse::<u16>()
        {
            let _ = self.inner.set_host(Some(hostname_part));
            let _ = self.inner.set_port(Some(port_number));
            return;
        }
        let _ = self.inner.set_host(Some(host_text));
    }

    fn set_port_text(&mut self, port_text: &str) {
        if port_text.is_empty() {
            let _ = self.inner.set_port(None);
            return;
        }
        if let Ok(port_number) = port_text.parse::<u16>() {
            let _ = self.inner.set_port(Some(port_number));
        }
    }

    fn to_json_value(&self) -> Value {
        json!({
            "href": self.href(),
            "origin": self.origin(),
            "protocol": self.protocol(),
            "username": self.username(),
            "password": self.password(),
            "host": self.host(),
            "hostname": self.hostname(),
            "port": self.port(),
            "pathname": self.pathname(),
            "search": self.search(),
            "hash": self.hash(),
        })
    }
}

fn dispatch_url_value(operation: &str, payload: &Value) -> Result<Value, String> {
    match operation {
        "parse" => {
            let input_text = payload
                .get("input")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing input".to_owned())?;
            let base_text = payload.get("base").and_then(Value::as_str);
            Ok(ParsedUrl::parse(input_text, base_text)?.to_json_value())
        }
        "can_parse" => {
            let input_text = payload
                .get("input")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let base_text = payload.get("base").and_then(Value::as_str);
            Ok(json!({ "ok": ParsedUrl::can_parse(input_text, base_text) }))
        }
        "set" => {
            let href_text = payload
                .get("href")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing href".to_owned())?;
            let component_name = payload
                .get("field")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing field".to_owned())?;
            let component_text = payload
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let mut parsed_url = ParsedUrl::parse(href_text, None)?;
            parsed_url.set_component(component_name, component_text)?;
            Ok(parsed_url.to_json_value())
        }
        unknown_operation => Err(format!("Unknown url op: {unknown_operation}")),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_web_url,
    binding_name = c"web_url_call",
    handler = handle_url_rpc,
);

fn handle_url_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    dispatch_url_value(request.operation, &request.payload).map_err(InteropError::type_error)
}

#[cfg(test)]
mod tests;
