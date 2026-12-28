use ttunlov_host_runtime::{
    AppConfig, ModuleRegisterFn, NativeRegistry, dispatch_module_initializers,
};

use super::*;

#[test]
fn routes_levels_to_expected_streams() {
    assert_eq!(ConsoleLevel::Log.stream(), ConsoleStream::Stdout);
    assert_eq!(ConsoleLevel::Info.stream(), ConsoleStream::Stdout);
    assert_eq!(ConsoleLevel::Debug.stream(), ConsoleStream::Stdout);
    assert_eq!(ConsoleLevel::Warn.stream(), ConsoleStream::Stderr);
    assert_eq!(ConsoleLevel::Error.stream(), ConsoleStream::Stderr);
}

#[test]
fn formats_and_writes_single_line() {
    let mut formatted_output = Vec::new();
    write_message(&mut formatted_output, &["count:", "42"]).expect("write succeeds");
    assert_eq!(formatted_output, b"count: 42\n");

    let mut empty_output = Vec::new();
    write_message(&mut empty_output, &[]).expect("empty write succeeds");
    assert_eq!(empty_output, b"\n");
}

#[test]
fn registers_all_console_bindings_via_app_config() {
    let initializers: [Option<ModuleRegisterFn>; 1] = [Some(ttunlov_register_web_console)];
    let application_configuration = AppConfig {
        module_initializers: initializers.as_ptr(),
        module_initializer_count: initializers.len(),
        ..AppConfig::empty()
    };

    let mut registry = NativeRegistry::new();
    // SAFETY: `application_configuration` and `registry` live for the duration of dispatch.
    let dispatched_initializer_count =
        unsafe { dispatch_module_initializers(&application_configuration, registry.as_raw_ptr()) }
            .expect("dispatch succeeds");

    assert_eq!(dispatched_initializer_count, 1);
    assert_eq!(registry.len(), 5);
    assert!(registry.contains("web_console_log"));
    assert!(registry.contains("web_console_info"));
    assert!(registry.contains("web_console_warn"));
    assert!(registry.contains("web_console_error"));
    assert!(registry.contains("web_console_debug"));
}
