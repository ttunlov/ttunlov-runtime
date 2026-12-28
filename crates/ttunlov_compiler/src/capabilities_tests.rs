use super::{CapabilityId, analyze_capabilities};

#[test]
fn empty_program_strips_all_capabilities() {
    let report = analyze_capabilities("const x = 2 + 2; void x;", &[]);
    assert_eq!(report.module_initializers, Vec::<String>::new());
    assert!(!report.is_live(CapabilityId::WebConsole));
    assert!(!report.is_live(CapabilityId::JsBuiltins));
    assert!(!report.conservative_fallback);
}

#[test]
fn console_only_retains_only_web_console() {
    let report = analyze_capabilities("console.log('hi');", &[]);
    assert_eq!(
        report.module_initializers,
        vec!["ttunlov_register_web_console"]
    );
    assert!(report.is_live(CapabilityId::WebConsole));
    assert!(!report.is_live(CapabilityId::JsBuiltins));
    assert!(!report.conservative_fallback);
}

#[test]
fn shadowed_local_console_does_not_retain_web_console() {
    let js = "function run(console) { console.log('local'); } run({ log() {} });";
    let report = analyze_capabilities(js, &[]);
    assert_eq!(report.module_initializers, Vec::<String>::new());
    assert!(!report.is_live(CapabilityId::WebConsole));
    assert!(!report.is_live(CapabilityId::JsBuiltins));
    assert!(!report.conservative_fallback);
}

#[test]
fn static_global_this_access_retains_only_referenced_capability() {
    let report = analyze_capabilities("globalThis.console.log('via globalThis');", &[]);
    assert_eq!(
        report.module_initializers,
        vec!["ttunlov_register_web_console"]
    );
    assert!(report.is_live(CapabilityId::WebConsole));
    assert!(!report.is_live(CapabilityId::JsBuiltins));
    assert!(!report.conservative_fallback);

    let report_bracket = analyze_capabilities("globalThis['console'].log('bracket');", &[]);
    assert_eq!(
        report_bracket.module_initializers,
        vec!["ttunlov_register_web_console"]
    );
    assert!(!report_bracket.conservative_fallback);
}

#[test]
fn dynamic_global_this_indexing_triggers_conservative_fallback() {
    let js = "const k = 'con' + 'sole'; globalThis[k].log('dynamic');";
    let report = analyze_capabilities(js, &[]);
    assert!(report.conservative_fallback);
    assert!(report.is_live(CapabilityId::WebCore));
    assert!(report.is_live(CapabilityId::WebConsole));
    assert!(report.is_live(CapabilityId::WebPerformance));
    assert!(report.is_live(CapabilityId::WebScheduling));
    assert!(report.is_live(CapabilityId::WebTimers));
    assert!(report.is_live(CapabilityId::WebStreams));
    assert!(report.is_live(CapabilityId::WebEncoding));
    assert!(report.is_live(CapabilityId::WebCompression));
    assert!(report.is_live(CapabilityId::WebBlob));
    assert!(report.is_live(CapabilityId::WebUrl));
    assert!(report.is_live(CapabilityId::WebUrlPattern));
    assert!(report.is_live(CapabilityId::WebCrypto));
    assert!(report.is_live(CapabilityId::JsBuiltins));
    assert!(report.is_live(CapabilityId::JsTemporal));
    assert!(report.is_live(CapabilityId::JsIntl));
    assert!(report.is_live(CapabilityId::WebFilesystem));
    assert!(report.is_live(CapabilityId::WebPickers));
    assert!(report.is_live(CapabilityId::WebStorage));
    assert!(report.is_live(CapabilityId::WebChannels));
    assert!(report.is_live(CapabilityId::WebLocks));
    assert!(report.is_live(CapabilityId::WebNavigator));
    assert_eq!(
        report.module_initializers,
        vec![
            "ttunlov_register_web_console",
            "ttunlov_register_web_timers",
            "ttunlov_register_web_compression",
            "ttunlov_register_web_blob",
            "ttunlov_register_web_url",
            "ttunlov_register_web_urlpattern",
            "ttunlov_register_web_crypto",
            "ttunlov_register_js_temporal",
            "ttunlov_register_js_intl",
            "ttunlov_register_io_filesystem",
            "ttunlov_register_web_storage",
            "ttunlov_register_web_cache",
            "ttunlov_register_web_channels",
            "ttunlov_register_platform_operating_system",
            "ttunlov_register_web_locks",
            "ttunlov_register_web_navigator",
            "ttunlov_register_web_fetch",
            "ttunlov_register_web_websocket",
            "ttunlov_register_web_webtransport",
            "ttunlov_register_web_webrtc",
            "ttunlov_register_ui_dialogs",
        ]
    );
}

#[test]
fn first_class_global_this_value_triggers_conservative_fallback() {
    let js = "const g = globalThis; void g;";
    let report = analyze_capabilities(js, &[]);
    assert!(report.conservative_fallback);
    assert!(report.is_live(CapabilityId::WebConsole));
    assert!(report.is_live(CapabilityId::JsBuiltins));
}

#[test]
fn symbol_dispose_and_suppressed_error_retain_js_builtins() {
    let report = analyze_capabilities("const sym = Symbol.dispose; void sym;", &[]);
    assert_eq!(report.module_initializers, Vec::<String>::new());
    assert!(!report.is_live(CapabilityId::WebConsole));
    assert!(report.is_live(CapabilityId::JsBuiltins));
    assert!(!report.conservative_fallback);
}

#[test]
fn scoped_serialize_modules_retain_only_their_respective_capabilities() {
    for (specifier, expected_id, expected_register) in [
        (
            "ttunlov:text/highlight",
            CapabilityId::TextHighlight,
            "ttunlov_register_text_highlight",
        ),
        (
            "ttunlov:platform/environment",
            CapabilityId::PlatformEnvironment,
            "ttunlov_register_platform_environment",
        ),
        (
            "ttunlov:platform/operating-system",
            CapabilityId::PlatformOperatingSystem,
            "ttunlov_register_platform_operating_system",
        ),
        (
            "ttunlov:platform/path",
            CapabilityId::PlatformPath,
            "ttunlov_register_platform_path",
        ),
        (
            "ttunlov:runtime/process",
            CapabilityId::RuntimeProcess,
            "ttunlov_register_runtime_process",
        ),
    ] {
        let report = analyze_capabilities(
            "const parsed = parse(''); void parsed;",
            &[specifier.to_owned()],
        );
        assert_eq!(report.module_initializers, vec![expected_register]);
        assert!(report.is_live(expected_id));
        assert!(!report.conservative_fallback);
    }
}

#[test]
fn io_filesystem_is_standalone_and_emits_unified_bridge() {
    let report = analyze_capabilities(
        "const content = await readText('notes.txt'); void content;",
        &["ttunlov:io/filesystem".to_owned()],
    );
    assert!(report.is_live(CapabilityId::IoFilesystem));
    assert!(!report.is_live(CapabilityId::WebFilesystem));
    assert!(!report.is_live(CapabilityId::IoEmbedded));
    assert!(!report.conservative_fallback);
    assert_eq!(
        report.module_initializers,
        vec!["ttunlov_register_io_filesystem"]
    );

    let boot = crate::boot::wrap_boot_bundle_with_offsets("void 0;", &report.live);
    assert!(
        boot.code
            .contains("const __ttunlov_io_filesystem_bridge = {")
    );
    assert!(
        boot.code
            .contains("return __native.io_filesystem_call(operation, payloadJson);")
    );
    assert!(boot.code.contains(
        "return __native.io_filesystem_binary_call(operation, payloadJson, inputBytes);"
    ));
    assert!(!boot.code.contains("io_filesystem_read_bytes"));
    assert!(!boot.code.contains("io_filesystem_write_bytes"));
    assert!(
        boot.code
            .contains("registerObserverWake: function (observerId, handler)")
    );
    assert!(
        boot.code
            .contains("unregisterObserverWake: function (observerId)")
    );
    assert!(!boot.code.contains("wrapDirectoryHandle"));
    assert!(!boot.code.contains("web_filesystem_call"));
}

#[test]
fn io_embedded_is_standalone_and_emits_read_only_bridge() {
    let report = analyze_capabilities(
        "const content = await readText('asset.txt'); void content;",
        &["ttunlov:io/embedded".to_owned()],
    );
    assert!(report.is_live(CapabilityId::IoEmbedded));
    assert!(!report.is_live(CapabilityId::WebFilesystem));
    assert!(!report.is_live(CapabilityId::IoFilesystem));
    assert!(!report.conservative_fallback);

    let boot = crate::boot::wrap_boot_bundle_with_offsets("void 0;", &report.live);
    assert!(
        boot.code
            .contains("const __ttunlov_io_embedded_archive = __native.io_embedded_archive;")
    );
    assert!(!boot.code.contains("writeBytes:"));
    assert!(
        !boot
            .code
            .contains("const __ttunlov_io_filesystem_bridge = {")
    );
}

#[test]
fn navigator_storage_retains_io_and_web_filesystem() {
    let report = analyze_capabilities(
        "const root = await navigator.storage.getDirectory(); void root;",
        &[],
    );
    assert!(report.is_live(CapabilityId::IoFilesystem));
    assert!(report.is_live(CapabilityId::WebFilesystem));
    assert!(!report.is_live(CapabilityId::IoEmbedded));
    assert!(!report.conservative_fallback);
}

#[test]
fn web_filesystem_shim_is_bundled_without_esm_imports_or_exports() {
    let shim = crate::stdlib::web_filesystem_js();
    assert!(shim.contains("function installFilesystem("));
    assert!(!shim.contains("\nimport "));
    assert!(!shim.starts_with("import "));
    assert!(!shim.contains("\nexport {"));
    assert!(!shim.starts_with("export {"));
}

#[test]
fn net_unix_activates_capability_and_emits_bridge() {
    let report = analyze_capabilities(
        "const server = await serve({ path: '/tmp/example.sock', onConnection() {} }); void server;",
        &["ttunlov:net/unix".to_owned()],
    );
    assert!(report.is_live(CapabilityId::NetUnix));
    assert!(report.is_live(CapabilityId::WebStreams));
    assert!(report.is_live(CapabilityId::WebEncoding));
    assert!(!report.is_live(CapabilityId::NetTcp));
    assert!(!report.conservative_fallback);
    assert_eq!(
        report.module_initializers,
        vec!["ttunlov_register_net_unix"]
    );

    let boot = crate::boot::wrap_boot_bundle_with_offsets("void 0;", &report.live);
    assert!(boot.code.contains("const __ttunlov_net_unix_bridge = {"));
    assert!(
        boot.code
            .contains("return __native.net_unix_call(operation, payloadJson);")
    );
    assert!(
        boot.code
            .contains("return __native.net_unix_binary_call(operation, payloadJson, inputBytes);")
    );
    assert!(boot.code.contains("__dispatch_net_unix_event"));
}
