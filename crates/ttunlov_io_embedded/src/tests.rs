use ttunlov_host_runtime::registry::NativeRegistry;

use crate::ttunlov_register_io_embedded;

#[test]
fn registers_io_embedded_archive_binding() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry.as_raw_ptr()` is valid for the duration of this test.
    unsafe { ttunlov_register_io_embedded(registry.as_raw_ptr()) };
    assert!(registry.contains("io_embedded_archive"));
}
