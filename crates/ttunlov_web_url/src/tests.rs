use serde_json::{Value, json};
use ttunlov_host_runtime::NativeRegistry;

use super::{ParsedUrl, dispatch_url_value, ttunlov_register_web_url};

#[test]
fn registers_url_rpc_binding() {
    let mut native_registry = NativeRegistry::new();
    // SAFETY: `native_registry` is valid.
    unsafe { ttunlov_register_web_url(native_registry.as_raw_ptr()) };
    assert!(native_registry.contains("web_url_call"));
}

#[test]
fn parses_mutates_and_serializes_urls_and_queries() {
    let mut parsed_url =
        ParsedUrl::parse("/v1/items?page=1#top", Some("https://api.example.com:8443"))
            .expect("parse");
    assert_eq!(parsed_url.origin(), "https://api.example.com:8443");
    assert_eq!(parsed_url.port(), "8443");
    assert_eq!(parsed_url.pathname(), "/v1/items");
    assert_eq!(parsed_url.search(), "?page=1");
    assert_eq!(parsed_url.hash(), "#top");

    parsed_url
        .set_component("search", "a=1&b=hello+world")
        .expect("set");
    assert_eq!(parsed_url.search(), "?a=1&b=hello+world");
    assert!(ParsedUrl::can_parse("https://example.com", None));
    assert!(!ParsedUrl::can_parse(":::bad:::", None));
}

#[test]
fn resolves_relative_url_and_mutates_components_via_rpc() {
    let parsed_response: Value = dispatch_url_value(
        "parse",
        &json!({
            "input": "../v2/users?role=admin",
            "base": "https://api.example.com/v1/items",
        }),
    )
    .expect("parse");
    assert_eq!(
        parsed_response["href"],
        "https://api.example.com/v2/users?role=admin"
    );
    assert_eq!(parsed_response["pathname"], "/v2/users");
    assert_eq!(parsed_response["search"], "?role=admin");

    let mutated_response: Value = dispatch_url_value(
        "set",
        &json!({
            "href": "https://example.com/path",
            "field": "port",
            "value": "8080",
        }),
    )
    .expect("set port");
    assert_eq!(mutated_response["port"], "8080");
    assert_eq!(mutated_response["host"], "example.com:8080");
}

#[test]
fn rejects_invalid_url_and_unknown_component() {
    assert!(ParsedUrl::parse("not a url", None).is_err());
    assert!(ParsedUrl::parse("/relative", Some("bad-base")).is_err());

    let mut parsed_url = ParsedUrl::parse("https://example.com", None).expect("parse");
    assert!(parsed_url.set_component("nonexistent", "value").is_err());
    assert!(dispatch_url_value("unknown_op", &json!({})).is_err());
}
