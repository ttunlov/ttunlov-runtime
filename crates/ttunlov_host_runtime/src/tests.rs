use std::ffi::{CString, c_char, c_void};
use std::ptr;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;

static INIT_CALLS: AtomicUsize = AtomicUsize::new(0);
static HOST_CALLS: AtomicUsize = AtomicUsize::new(0);

#[cfg(feature = "event-loop")]
unsafe extern "C" fn dummy_export_unit() -> *mut ShUnit {
    ptr::null_mut()
}

unsafe extern "C" fn sample_host_callback(
    _callback_context: *mut c_void,
    argument_pointers: *const *const c_char,
    argument_lengths: *const usize,
    argument_count: usize,
) {
    // SAFETY: Test harness passes valid pointers and lengths for `argument_count` entries.
    let decoded_arguments =
        unsafe { decode_c_string_args(argument_pointers, argument_lengths, argument_count) };
    assert_eq!(decoded_arguments.len(), 1);
    assert_eq!(decoded_arguments[0], "hello");
    HOST_CALLS.fetch_add(1, Ordering::SeqCst);
}

unsafe extern "C" fn sample_initializer(native_registry: *mut c_void) {
    INIT_CALLS.fetch_add(1, Ordering::SeqCst);
    let binding_name = c"sample_fn";
    // SAFETY: `native_registry` points to a valid `NativeRegistry` and `binding_name` is static CStr.
    let did_register = unsafe {
        ttunlov_registry_register_strings(
            native_registry,
            binding_name.as_ptr(),
            Some(sample_host_callback),
            ptr::null_mut(),
        )
    };
    assert!(did_register);
}

#[test]
fn dispatches_module_initializers_in_order() {
    let project_id = CString::new("com.example.hello").expect("valid project id");
    let initializers: [Option<ModuleRegisterFn>; 2] = [Some(sample_initializer), None];

    let application_configuration = AppConfig {
        project_id: project_id.as_ptr(),
        export_unit_fn: None,
        module_initializers: initializers.as_ptr(),
        module_initializer_count: initializers.len(),
        ui_main_loop_hook: None,
        embedded_vfs_data: ptr::null(),
        embedded_vfs_len: 0,
        embedded_sourcemap_data: ptr::null(),
        embedded_sourcemap_len: 0,
    };

    let init_before = INIT_CALLS.load(Ordering::SeqCst);
    let host_before = HOST_CALLS.load(Ordering::SeqCst);
    let mut registry = NativeRegistry::new();
    // SAFETY: `application_configuration` and `registry` live for the duration of the call.
    let invoked =
        unsafe { dispatch_module_initializers(&application_configuration, registry.as_raw_ptr()) }
            .expect("dispatch succeeds");

    assert_eq!(invoked, 1);
    assert!(INIT_CALLS.load(Ordering::SeqCst) > init_before);
    assert!(registry.contains("sample_fn"));
    // SAFETY: `sample_host_fn` requires no external state.
    unsafe { registry.call_strings("sample_fn", &["hello"]) }.expect("host call succeeds");
    assert!(HOST_CALLS.load(Ordering::SeqCst) > host_before);
    // SAFETY: `project_id` is a valid nul-terminated CString.
    assert_eq!(
        unsafe { application_configuration.project_id_str() }.expect("valid utf-8"),
        "com.example.hello"
    );
}

#[cfg(feature = "event-loop")]
#[test]
fn runs_full_bridge_lifecycle_with_stub_bridge() {
    let initializers: [Option<ModuleRegisterFn>; 1] = [Some(sample_initializer)];
    let application_configuration = AppConfig {
        export_unit_fn: Some(dummy_export_unit),
        module_initializers: initializers.as_ptr(),
        module_initializer_count: initializers.len(),
        ..AppConfig::empty()
    };

    // SAFETY: `application_configuration` contains valid test callbacks.
    unsafe { run_with_bridge(&application_configuration) }.expect("lifecycle succeeds");
}

#[test]
fn rejects_null_initializer_table_with_nonzero_count() {
    let application_configuration = AppConfig {
        module_initializer_count: 2,
        ..AppConfig::empty()
    };
    let mut registry = NativeRegistry::new();
    // SAFETY: Testing error path for malformed table.
    let error =
        unsafe { dispatch_module_initializers(&application_configuration, registry.as_raw_ptr()) }
            .expect_err("must reject null table");

    assert_eq!(
        error,
        RuntimeError::NullInitializerTable { declared_count: 2 }
    );
}

#[test]
fn fork_args_round_trip_arbitrary_utf8_and_control_characters() {
    let original = vec![
        String::new(),
        "plain".to_owned(),
        "with:colons:123".to_owned(),
        "quotes \"and\" \\backslashes\\".to_owned(),
        "line1\nline2\r\n\ttab\x07bell".to_owned(),
        "unicode 🚀 日本語 naïve".to_owned(),
    ];

    let encoded = encode_fork_args(&original);
    let decoded = decode_fork_args(&encoded);
    assert_eq!(decoded, original);

    assert_eq!(decode_fork_args(""), Vec::<String>::new());
    assert_eq!(decode_fork_args("malformed"), Vec::<String>::new());
    assert_eq!(decode_fork_args("10:short"), Vec::<String>::new());
    assert_eq!(decode_fork_args("2:ok99:truncated"), vec!["ok".to_owned()]);
}
