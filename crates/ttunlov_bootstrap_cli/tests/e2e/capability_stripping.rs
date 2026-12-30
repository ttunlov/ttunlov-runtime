//! Consolidated link-time capability stripping and release linkage E2E tests.
//!
//! Replaces the redundant per-milestone `strips_*` tests by compiling one minimal
//! `console.log("minimal")` binary and asserting that every unused capability symbol
//! is dead-code-stripped via `lld --gc-sections`.

use std::fs;
use std::process::Command;

use crate::common;

const FORBIDDEN_MINIMAL_SYMBOLS: &[&str] = &[
    "ttunlov_register_js_builtins",
    "js_temporal",
    "temporal_rs",
    "js_intl",
    "icu_",
    "ttunlov_register_compression",
    "ttunlov_compression",
    "flate2",
    "web_url",
    "web_urlpattern",
    "web_blob",
    "crypto_random",
    "crypto_digest",
    "crypto_ciphers",
    "runtime_process",
    "runtime_lifecycle",
    "web_filesystem",
    "io_filesystem",
    "io_keyvalues",
    "runtime_channels",
    "concurrency_threads",
    "concurrency_processes",
    "async_locks",
    "net_tls",
    "net_tcp",
    "net_udp",
    "net_quic",
    "net_http",
    "web_fetch",
    "web_webrtc",
    "net_webrtc",
    "app_window",
    "app_display",
    "app_theme",
    "app_dialogs",
    "app_pickers",
    "app_tray",
    "web_navigator",
    "web_performance",
    "web_scheduling",
    "web_timers",
    "web_core",
];

struct CompiledCase {
    app_config_c: String,
    debug_symbols: String,
    stdout: String,
}

fn compile_and_inspect(label: &str, source_ts: &str) -> CompiledCase {
    let case_directory = common::fresh_case_dir("strip", label);
    let entry_ts = case_directory.join("main.ts");
    let output_binary = case_directory.join(label);

    fs::write(&entry_ts, source_ts).expect("write main.ts");

    let compile_output = common::compile_ttunlov(&entry_ts, &output_binary);
    assert!(
        compile_output.status.success(),
        "ttunlov compile failed for {label}:\n{}",
        String::from_utf8_lossy(&compile_output.stderr)
    );

    let app_config_c = common::read_cached_app_config(&case_directory);
    let debug_symbols = common::nm_defined_symbols(&output_binary);

    let execution_output = Command::new(&output_binary)
        .output()
        .expect("execute compiled binary");
    assert!(
        execution_output.status.success(),
        "compiled binary {label} exited with {:?}:\n{}",
        execution_output.status.code(),
        String::from_utf8_lossy(&execution_output.stderr)
    );
    let stdout = String::from_utf8_lossy(&execution_output.stdout).into_owned();

    let _ = fs::remove_dir_all(&case_directory);

    CompiledCase {
        app_config_c,
        debug_symbols,
        stdout,
    }
}

#[test]
fn strips_all_unused_capabilities_from_minimal_binary() {
    let result = compile_and_inspect("minimal_console", "console.log(\"minimal\");\n");

    assert!(
        result
            .app_config_c
            .contains(".module_initializer_count = 1"),
        "expected 1 initializer in app_config.c:\n{}",
        result.app_config_c
    );
    assert!(
        result
            .debug_symbols
            .contains("ttunlov_register_web_console"),
        "ttunlov_register_web_console must survive in minimal console binary"
    );

    for forbidden_symbol in FORBIDDEN_MINIMAL_SYMBOLS {
        assert!(
            !result.debug_symbols.contains(forbidden_symbol),
            "expected unused capability symbol `{forbidden_symbol}` to be stripped from minimal binary"
        );
    }

    assert_eq!(result.stdout, "minimal\n");
}

#[test]
fn empty_program_strips_all_native_capabilities() {
    let result = compile_and_inspect("empty_pure", "const x: number = 2 + 2;\nvoid x;\n");

    assert!(
        result
            .app_config_c
            .contains(".module_initializer_count = 0"),
        "expected 0 initializers in app_config.c:\n{}",
        result.app_config_c
    );
    assert!(
        !result
            .debug_symbols
            .contains("ttunlov_register_web_console"),
        "ttunlov_register_web_console must be stripped from empty binary"
    );
    assert!(
        !result.debug_symbols.contains("ttunlov_register_web_timers"),
        "ttunlov_register_web_timers must be stripped from empty binary"
    );
    assert!(
        !result
            .debug_symbols
            .contains("ttunlov_register_js_builtins"),
        "ttunlov_register_js_builtins must be stripped from empty binary"
    );
    assert_eq!(result.stdout, "");
}

#[test]
fn shadowed_local_console_strips_all_native_capabilities() {
    let source = "\
function run(console: { log(v: string): void }): void {
  console.log(\"ok\");
}
run({ log() {} });
";
    let result = compile_and_inspect("shadowed_local", source);

    assert!(
        result
            .app_config_c
            .contains(".module_initializer_count = 0"),
        "shadowed local console must not retain initializers:\n{}",
        result.app_config_c
    );
    assert!(
        !result
            .debug_symbols
            .contains("ttunlov_register_web_console"),
        "ttunlov_register_web_console must be stripped when console is shadowed"
    );
    assert!(
        !result
            .debug_symbols
            .contains("ttunlov_register_js_builtins"),
        "ttunlov_register_js_builtins must be stripped when unused"
    );
    assert_eq!(result.stdout, "");
}

#[test]
fn dynamic_global_this_triggers_conservative_fallback() {
    let dynamic_index_source = "\
const key = [\"con\", \"sole\"].join(\"\");
const host = (globalThis as Record<string, unknown>)[key] as { log(msg: string): void };
host.log(\"dynamic-global-ok\");
";
    let indexed = compile_and_inspect("dynamic_index", dynamic_index_source);
    let fallback_count =
        ttunlov_compiler::capabilities::analyze_capabilities("globalThis[k];", &[])
            .module_initializers
            .len();
    let expected_count = format!(".module_initializer_count = {fallback_count}");
    assert!(
        indexed.app_config_c.contains(&expected_count),
        "dynamic globalThis[key] must retain all Web/JS capabilities:\n{}",
        indexed.app_config_c
    );
    assert!(
        indexed
            .debug_symbols
            .contains("ttunlov_register_web_console"),
        "ttunlov_register_web_console must survive conservative fallback"
    );
    assert!(
        indexed
            .debug_symbols
            .contains("ttunlov_register_web_timers"),
        "ttunlov_register_web_timers must survive conservative fallback"
    );
    assert_eq!(indexed.stdout, "dynamic-global-ok\n");

    let first_class_source = "\
function useGlobal(g: Record<string, unknown>): void {
  const host = g[\"console\"] as { log(msg: string): void };
  host.log(\"first-class-global-ok\");
}
useGlobal(globalThis as unknown as Record<string, unknown>);
";
    let first_class = compile_and_inspect("first_class_global", first_class_source);
    assert!(
        first_class.app_config_c.contains(&expected_count),
        "first-class globalThis value must retain all Web/JS capabilities:\n{}",
        first_class.app_config_c
    );
    assert!(
        first_class
            .debug_symbols
            .contains("ttunlov_register_web_console"),
        "ttunlov_register_web_console must survive first-class globalThis fallback"
    );
    assert!(
        first_class
            .debug_symbols
            .contains("ttunlov_register_web_timers"),
        "ttunlov_register_web_timers must survive first-class globalThis fallback"
    );
    assert_eq!(first_class.stdout, "first-class-global-ok\n");
}

#[test]
fn release_binary_strips_debug_symbols_and_has_minimal_shared_library_linkage() {
    let case_directory = common::fresh_case_dir("strip", "release_linkage");
    let entry_ts = case_directory.join("main.ts");
    let output_binary = case_directory.join("release_minimal");
    fs::write(&entry_ts, "console.log(\"release-minimal\");\n").expect("write main.ts");

    let mut compile_command = Command::new(crate::common::ttunlov_bin());
    compile_command
        .current_dir(common::workspace_root())
        .arg("compile")
        .arg(&entry_ts)
        .arg("--release")
        .arg("--output")
        .arg(&output_binary);
    if let Some(template_directory) = common::host_template_directory() {
        compile_command
            .arg("--template-directory")
            .arg(template_directory);
    }
    let compile_output = compile_command
        .output()
        .expect("spawn ttunlov compile --release");
    assert!(
        compile_output.status.success(),
        "ttunlov compile --release failed:\n{}",
        String::from_utf8_lossy(&compile_output.stderr)
    );

    let execution_output = Command::new(&output_binary)
        .output()
        .expect("execute release binary");
    assert!(execution_output.status.success());
    assert_eq!(
        String::from_utf8_lossy(&execution_output.stdout),
        "release-minimal\n"
    );

    let nm_output = Command::new("nm")
        .args(["--defined-only", "--demangle"])
        .arg(&output_binary)
        .output()
        .expect("run nm on release binary");
    let nm_stdout = String::from_utf8_lossy(&nm_output.stdout);
    assert!(
        nm_stdout.trim().is_empty(),
        "expected release binary to have zero defined symbols after stripping, got:\n{nm_stdout}"
    );

    let ldd_output = Command::new("ldd")
        .arg(&output_binary)
        .output()
        .expect("run ldd on release binary");
    assert!(
        ldd_output.status.success(),
        "ldd failed on {}:\n{}",
        output_binary.display(),
        String::from_utf8_lossy(&ldd_output.stderr)
    );
    let ldd_text = String::from_utf8_lossy(&ldd_output.stdout);
    for forbidden_library in ["libgtk", "libglib", "libwebkit", "libappindicator"] {
        assert!(
            !ldd_text.contains(forbidden_library),
            "expected zero {forbidden_library} linkage in release binary, got:\n{ldd_text}"
        );
    }

    let _ = fs::remove_dir_all(&case_directory);
}
