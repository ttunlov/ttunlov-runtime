use super::*;

#[test]
fn blocks_inline_handlers_and_script_urls() {
    assert!(is_inline_event_handler("onclick"));
    assert!(is_inline_event_handler("onLoad"));
    assert!(!is_inline_event_handler("on"));
    assert!(!is_inline_event_handler("class"));

    assert!(validate_attribute("button", "onclick", "alert(1)").is_err());
    assert!(validate_attribute("a", "href", "javascript:void(0)").is_err());
    assert!(validate_attribute("a", "href", "https://example.com").is_ok());
}

#[test]
fn allows_only_registered_blob_urls() {
    let entry = BlobEntry::from_static(b"<svg></svg>", "image/svg+xml");
    let url = object_url_registry().create_object_url(entry);

    let resolved = resolve_blob_resource("img.src", &url).expect("blob URL resolves");
    assert_eq!(resolved.url, url);
    assert_eq!(resolved.entry.mime_type(), "image/svg+xml");

    for forbidden in [
        "https://example.com/pixel.png",
        "http://example.com/a.css",
        "file:///etc/passwd",
        "data:image/png;base64,AAAA",
        "embedded://assets/logo.png",
    ] {
        assert!(
            validate_blob_url(forbidden).is_err(),
            "expected forbidden URL to be blocked: {forbidden}"
        );
        assert!(
            validate_attribute("img", "src", forbidden).is_err(),
            "expected img src to be blocked: {forbidden}"
        );
    }

    let _ = object_url_registry().revoke_object_url(&url);
    assert!(resolve_blob_resource("img.src", &url).is_err());
}

#[test]
fn extracts_and_validates_css_urls() {
    let valid_blob = "blob:ttunlov/00000000-0000-4000-8000-000000000001";
    let css =
        format!("background-image: url(\"{valid_blob}\"), url('https://evil.example/track.png')");
    let urls = extract_css_urls(&css);
    assert_eq!(urls.len(), 2);
    assert_eq!(urls[0], valid_blob);
    assert_eq!(urls[1], "https://evil.example/track.png");

    let violations = validate_css_urls("background-image", &css);
    assert_eq!(violations.len(), 1);
    assert_eq!(violations[0].kind, "css-url");
}
