use serde_json::json;
use ttunlov_interop::RpcRequest;

use crate::dispatch_text_highlight_rpc;

#[test]
fn one_shot_render_html_ansi_tokens_and_theme_css() {
    let html_inline = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "render_html",
        payload: json!({ "code": "const x: number = 42;\n", "language": "ts" }),
        bytes: &[],
    })
    .expect("inline html");
    assert!(
        html_inline["html"]
            .as_str()
            .is_some_and(|html| html.contains("<span") && html.contains("42"))
    );

    let html_classed = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "render_html",
        payload: json!({
            "code": "const x: number = 42;\n",
            "language": "ts",
            "classPrefix": "hl-"
        }),
        bytes: &[],
    })
    .expect("classed html");
    assert!(
        html_classed["html"]
            .as_str()
            .is_some_and(|html| html.contains("hl-"))
    );

    let ansi = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "render_ansi",
        payload: json!({ "code": "fn main() {}\n", "language": "rust" }),
        bytes: &[],
    })
    .expect("ansi");
    assert!(
        ansi["ansi"]
            .as_str()
            .is_some_and(|text| text.contains("\x1b[") && text.ends_with("\x1b[0m"))
    );

    let tokens = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "tokenize",
        payload: json!({ "code": "let a = 1;\n", "language": "ts" }),
        bytes: &[],
    })
    .expect("tokenize");
    assert_eq!(tokens["lines"].as_array().map(Vec::len), Some(1));

    let css = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "theme_css",
        payload: json!({ "theme": "OneHalfDark", "classPrefix": "hl-" }),
        bytes: &[],
    })
    .expect("theme css");
    assert!(
        css["css"]
            .as_str()
            .is_some_and(|text| text.contains(".hl-"))
    );
}

#[test]
fn stateful_highlighter_lifecycle_and_errors() {
    let created = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "create",
        payload: json!({ "defaultTheme": "InspiredGitHub", "classPrefix": "code-" }),
        bytes: &[],
    })
    .expect("create highlighter");
    let handle_id = created["handleId"].as_u64().expect("handleId");

    let html = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "render_html",
        payload: json!({ "handleId": handle_id, "code": "const a = 1;\n", "language": "ts" }),
        bytes: &[],
    })
    .expect("render with handle");
    assert!(
        html["html"]
            .as_str()
            .is_some_and(|text| text.contains("code-"))
    );

    let languages = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "list_languages",
        payload: json!({ "handleId": handle_id }),
        bytes: &[],
    })
    .expect("list languages");
    assert!(
        languages["languages"]
            .as_array()
            .is_some_and(|list| list.len() > 20)
    );

    let themes = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "list_themes",
        payload: json!({ "handleId": handle_id }),
        bytes: &[],
    })
    .expect("list themes");
    assert!(
        themes["themes"]
            .as_array()
            .is_some_and(|list| !list.is_empty())
    );

    dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "dispose",
        payload: json!({ "handleId": handle_id }),
        bytes: &[],
    })
    .expect("dispose");

    let disposed_error = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "render_html",
        payload: json!({ "handleId": handle_id, "code": "x", "language": "ts" }),
        bytes: &[],
    })
    .expect_err("disposed handle must fail");
    assert_eq!(disposed_error.name, "HighlightError");

    let bad_lang = dispatch_text_highlight_rpc(&mut RpcRequest {
        operation: "render_html",
        payload: json!({ "code": "x", "language": "not-a-real-language-xyz" }),
        bytes: &[],
    })
    .expect_err("unknown language must fail");
    assert_eq!(bad_lang.name, "HighlightError");
}
