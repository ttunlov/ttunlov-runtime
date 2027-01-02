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
    assert!(report.is_live(CapabilityId::Compression));
    assert!(report.is_live(CapabilityId::WebCompression));
    assert!(report.is_live(CapabilityId::WebBlob));
    assert!(report.is_live(CapabilityId::WebUrl));
    assert!(report.is_live(CapabilityId::WebUrlPattern));
    assert!(report.is_live(CapabilityId::CryptoRandom));
    assert!(report.is_live(CapabilityId::CryptoDigest));
    assert!(report.is_live(CapabilityId::CryptoCiphers));
    assert!(report.is_live(CapabilityId::WebCrypto));
    assert!(report.is_live(CapabilityId::JsBuiltins));
    assert!(report.is_live(CapabilityId::JsTemporal));
    assert!(report.is_live(CapabilityId::JsIntl));
    assert!(report.is_live(CapabilityId::WebFilesystem));
    assert!(report.is_live(CapabilityId::WebPickers));
    assert!(report.is_live(CapabilityId::AppPickers));
    assert!(!report.is_live(CapabilityId::AppDialogs));
    assert!(!report.is_live(CapabilityId::AppWindow));
    assert!(report.is_live(CapabilityId::IoKeyvalues));
    assert!(report.is_live(CapabilityId::WebStorage));
    assert!(report.is_live(CapabilityId::RuntimeChannels));
    assert!(report.is_live(CapabilityId::WebChannels));
    assert!(report.is_live(CapabilityId::AsyncLocks));
    assert!(report.is_live(CapabilityId::WebLocks));
    assert!(report.is_live(CapabilityId::WebNavigator));
    assert_eq!(
        report.module_initializers,
        vec![
            "ttunlov_register_web_console",
            "ttunlov_register_web_timers",
            "ttunlov_register_compression",
            "ttunlov_register_web_blob",
            "ttunlov_register_web_url",
            "ttunlov_register_web_urlpattern",
            "ttunlov_register_crypto_random",
            "ttunlov_register_crypto_digest",
            "ttunlov_register_crypto_ciphers",
            "ttunlov_register_js_temporal",
            "ttunlov_register_js_intl",
            "ttunlov_register_io_filesystem",
            "ttunlov_register_io_keyvalues",
            "ttunlov_register_web_cache",
            "ttunlov_register_runtime_channels",
            "ttunlov_register_platform_operating_system",
            "ttunlov_register_async_locks",
            "ttunlov_register_web_navigator",
            "ttunlov_register_web_fetch",
            "ttunlov_register_web_websocket",
            "ttunlov_register_web_webtransport",
            "ttunlov_register_web_webrtc",
            "ttunlov_register_app_pickers",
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
            .contains("const $ttunlov_io_filesystem_bridge = {")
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
            .contains("const $ttunlov_io_embedded_archive = __native.io_embedded_archive;")
    );
    assert!(!boot.code.contains("writeBytes:"));
    assert!(
        !boot
            .code
            .contains("const $ttunlov_io_filesystem_bridge = {")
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
    assert!(boot.code.contains("const $ttunlov_net_unix_bridge = {"));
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

#[test]
fn crypto_capabilities_strip_independently() {
    let random_report = analyze_capabilities(
        "void 0;",
        &[
            "ttunlov:crypto/random".to_owned(),
            "ttunlov:crypto/_internal/channels".to_owned(),
        ],
    );
    assert_eq!(
        random_report.module_initializers,
        vec!["ttunlov_register_crypto_random"]
    );
    assert!(random_report.is_live(CapabilityId::CryptoRandom));
    assert!(!random_report.is_live(CapabilityId::CryptoDigest));
    assert!(!random_report.is_live(CapabilityId::CryptoCiphers));
    assert!(!random_report.is_live(CapabilityId::WebCrypto));

    let digest_report = analyze_capabilities(
        "void 0;",
        &[
            "ttunlov:crypto/digest/sha".to_owned(),
            "ttunlov:crypto/digest/_internal/native".to_owned(),
            "ttunlov:crypto/digest/_internal/hasher".to_owned(),
            "ttunlov:crypto/_internal/channels".to_owned(),
        ],
    );
    assert_eq!(
        digest_report.module_initializers,
        vec!["ttunlov_register_crypto_digest"]
    );
    assert!(digest_report.is_live(CapabilityId::CryptoDigest));
    assert!(!digest_report.is_live(CapabilityId::CryptoRandom));
    assert!(!digest_report.is_live(CapabilityId::CryptoCiphers));
    assert!(!digest_report.is_live(CapabilityId::WebCrypto));

    let fnv_report = analyze_capabilities(
        "void 0;",
        &[
            "ttunlov:crypto/digest/fnv1a".to_owned(),
            "ttunlov:crypto/digest/_internal/hasher".to_owned(),
        ],
    );
    assert!(!fnv_report.is_live(CapabilityId::CryptoDigest));
    assert!(!fnv_report.is_live(CapabilityId::CryptoRandom));
    assert!(!fnv_report.is_live(CapabilityId::CryptoCiphers));

    let ciphers_report = analyze_capabilities(
        "void 0;",
        &["ttunlov:crypto/symmetric-encryption/aes".to_owned()],
    );
    assert_eq!(
        ciphers_report.module_initializers,
        vec![
            "ttunlov_register_crypto_digest",
            "ttunlov_register_crypto_ciphers",
        ]
    );
    assert!(ciphers_report.is_live(CapabilityId::CryptoCiphers));
    assert!(ciphers_report.is_live(CapabilityId::CryptoDigest));
    assert!(!ciphers_report.is_live(CapabilityId::CryptoRandom));
}

#[test]
fn concurrency_threads_capability_strips_processes() {
    let threads_report = analyze_capabilities(
        "void 0;",
        &[
            "ttunlov:concurrency/threads".to_owned(),
            "ttunlov:concurrency/_internal/bridge".to_owned(),
            "ttunlov:concurrency/workers".to_owned(),
            "ttunlov:concurrency/pool".to_owned(),
        ],
    );
    assert!(threads_report.is_live(CapabilityId::ConcurrencyThreads));
    assert!(!threads_report.is_live(CapabilityId::ConcurrencyProcesses));
    assert!(!threads_report.is_live(CapabilityId::WebStorage));
    assert!(!threads_report.is_live(CapabilityId::WebLocks));
    assert!(
        threads_report
            .module_initializers
            .contains(&"ttunlov_register_concurrency_threads".to_owned())
    );
    assert!(
        !threads_report
            .module_initializers
            .contains(&"ttunlov_register_concurrency_processes".to_owned())
    );

    let threads_boot = crate::boot::wrap_boot_bundle_with_offsets("void 0;", &threads_report.live);
    assert!(
        threads_boot
            .code
            .contains("const $ttunlov_concurrency_threads_bridge = {")
    );
    assert!(
        threads_boot
            .code
            .contains("__native.concurrency_threads_call(\"is_worker\", \"{}\")")
    );
    assert!(
        threads_boot
            .code
            .contains("__native.__ttunlov_concurrency_threads_worker_wake = handler;")
    );
    assert!(
        threads_boot
            .code
            .contains("__native.__ttunlov_concurrency_threads_child_wake = handler;")
    );
    assert!(
        !threads_boot
            .code
            .contains("$ttunlov_concurrency_processes_bridge")
    );
}

#[test]
fn concurrency_processes_and_helpers_strip_independently() {
    let processes_report =
        analyze_capabilities("void 0;", &["ttunlov:concurrency/processes".to_owned()]);
    assert!(processes_report.is_live(CapabilityId::ConcurrencyProcesses));
    assert!(!processes_report.is_live(CapabilityId::ConcurrencyThreads));
    assert!(
        processes_report
            .module_initializers
            .contains(&"ttunlov_register_concurrency_processes".to_owned())
    );
    assert!(
        !processes_report
            .module_initializers
            .contains(&"ttunlov_register_concurrency_threads".to_owned())
    );

    let processes_boot =
        crate::boot::wrap_boot_bundle_with_offsets("void 0;", &processes_report.live);
    assert!(
        processes_boot
            .code
            .contains("const $ttunlov_concurrency_processes_bridge = {")
    );
    assert!(
        processes_boot
            .code
            .contains("__native.concurrency_processes_call(\"is_worker\", \"{}\")")
    );
    assert!(
        processes_boot
            .code
            .contains("__native.__ttunlov_concurrency_processes_worker_wake = handler;")
    );
    assert!(
        processes_boot
            .code
            .contains("__native.__ttunlov_concurrency_processes_child_wake = handler;")
    );
    assert!(
        !processes_boot
            .code
            .contains("$ttunlov_concurrency_threads_bridge")
    );

    let helpers_only_report = analyze_capabilities(
        "void 0;",
        &[
            "ttunlov:concurrency/_internal/bridge".to_owned(),
            "ttunlov:concurrency/pool".to_owned(),
            "ttunlov:concurrency/workers".to_owned(),
        ],
    );
    assert!(!helpers_only_report.is_live(CapabilityId::ConcurrencyThreads));
    assert!(!helpers_only_report.is_live(CapabilityId::ConcurrencyProcesses));
    assert_eq!(
        helpers_only_report.module_initializers,
        Vec::<String>::new()
    );
}

#[test]
fn web_pickers_and_app_dialogs_split_pickers_from_prompts_and_window() {
    let pickers_report = analyze_capabilities(
        "const handles = await showOpenFilePicker(); void handles;",
        &[],
    );
    assert!(pickers_report.is_live(CapabilityId::WebPickers));
    assert!(pickers_report.is_live(CapabilityId::AppPickers));
    assert!(pickers_report.is_live(CapabilityId::WebFilesystem));
    assert!(!pickers_report.is_live(CapabilityId::AppDialogs));
    assert!(!pickers_report.is_live(CapabilityId::AppWindow));

    let facade_report = analyze_capabilities(
        "void 0;",
        &[
            "ttunlov:app/dialogs".to_owned(),
            "ttunlov:app/_dialogs/types".to_owned(),
        ],
    );
    assert!(!facade_report.is_live(CapabilityId::AppDialogs));
    assert!(!facade_report.is_live(CapabilityId::AppPickers));

    let prompts_report =
        analyze_capabilities("void 0;", &["ttunlov:app/_dialogs/prompts".to_owned()]);
    assert!(prompts_report.is_live(CapabilityId::AppDialogs));
    assert!(!prompts_report.is_live(CapabilityId::AppPickers));

    let app_pickers_report =
        analyze_capabilities("void 0;", &["ttunlov:app/_dialogs/pickers".to_owned()]);
    assert!(app_pickers_report.is_live(CapabilityId::AppPickers));
    assert!(!app_pickers_report.is_live(CapabilityId::AppDialogs));
}

#[test]
fn aligned_scoped_crates_emit_stdlib_bridges_without_ambient_web_shims() {
    for (specifier, capability, register_symbol, bridge_name, rpc_method) in [
        (
            "ttunlov:async/mutex",
            CapabilityId::AsyncLocks,
            "ttunlov_register_async_locks",
            "$ttunlov_async_locks_bridge",
            "async_locks_call",
        ),
        (
            "ttunlov:async/rwlock",
            CapabilityId::AsyncLocks,
            "ttunlov_register_async_locks",
            "$ttunlov_async_locks_bridge",
            "async_locks_call",
        ),
        (
            "ttunlov:compression/gzip",
            CapabilityId::Compression,
            "ttunlov_register_compression",
            "$ttunlov_compression_bridge",
            "compression_call",
        ),
        (
            "ttunlov:io/keyvalues",
            CapabilityId::IoKeyvalues,
            "ttunlov_register_io_keyvalues",
            "$ttunlov_io_keyvalues_bridge",
            "io_keyvalues_call",
        ),
        (
            "ttunlov:runtime/channels",
            CapabilityId::RuntimeChannels,
            "ttunlov_register_runtime_channels",
            "$ttunlov_runtime_channels_bridge",
            "runtime_channels_call",
        ),
    ] {
        let report = analyze_capabilities("void 0;", &[specifier.to_owned()]);
        assert!(report.is_live(capability));
        assert_eq!(report.module_initializers, vec![register_symbol]);

        let boot = crate::boot::wrap_boot_bundle_with_offsets("void 0;", &report.live);
        assert!(boot.code.contains(&format!("const {bridge_name} = {{")));
        assert!(boot.code.contains(&format!(
            "return __native.{rpc_method}(operation, payloadJson);"
        )));
    }

    let compression_report =
        analyze_capabilities("void 0;", &["ttunlov:compression/gzip".to_owned()]);
    assert!(!compression_report.is_live(CapabilityId::WebCompression));
    let keyvalues_report = analyze_capabilities("void 0;", &["ttunlov:io/keyvalues".to_owned()]);
    assert!(!keyvalues_report.is_live(CapabilityId::WebStorage));
    let channels_report = analyze_capabilities("void 0;", &["ttunlov:runtime/channels".to_owned()]);
    assert!(!channels_report.is_live(CapabilityId::WebChannels));
    let mutex_report = analyze_capabilities("void 0;", &["ttunlov:async/mutex".to_owned()]);
    assert!(!mutex_report.is_live(CapabilityId::WebLocks));
    let rwlock_report = analyze_capabilities("void 0;", &["ttunlov:async/rwlock".to_owned()]);
    assert!(!rwlock_report.is_live(CapabilityId::WebLocks));
}
