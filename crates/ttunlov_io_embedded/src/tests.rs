use std::path::Path;

use ttunlov_host_runtime::registry::NativeRegistry;

use crate::{SidecarArchive, sidecar_archive_path_for_executable, ttunlov_register_io_embedded};

#[test]
fn registers_io_embedded_archive_and_rpc_bindings() {
    let mut registry = NativeRegistry::new();
    // SAFETY: `registry.as_raw_ptr()` is valid for the duration of this test.
    unsafe { ttunlov_register_io_embedded(registry.as_raw_ptr()) };
    assert!(registry.contains("io_embedded_archive"));
    assert!(registry.contains("io_embedded_call"));
    assert!(registry.contains("io_embedded_binary_call"));
}

#[test]
fn derives_sidecar_archive_paths_stripping_executable_extensions() {
    assert_eq!(
        sidecar_archive_path_for_executable(Path::new("/tmp/my-app")),
        Path::new("/tmp/my-app.vfsar")
    );
    assert_eq!(
        sidecar_archive_path_for_executable(Path::new("/tmp/my-app.exe")),
        Path::new("/tmp/my-app.vfsar")
    );
    assert_eq!(
        sidecar_archive_path_for_executable(Path::new("/tmp/my-app.EXE")),
        Path::new("/tmp/my-app.vfsar")
    );
    assert_eq!(
        sidecar_archive_path_for_executable(Path::new("/tmp/my-app.bin")),
        Path::new("/tmp/my-app.vfsar")
    );
    assert_eq!(
        sidecar_archive_path_for_executable(Path::new("/tmp/my-app.elf")),
        Path::new("/tmp/my-app.vfsar")
    );
    assert_eq!(
        sidecar_archive_path_for_executable(Path::new("/tmp/my-app.out")),
        Path::new("/tmp/my-app.vfsar")
    );
    assert_eq!(
        sidecar_archive_path_for_executable(Path::new("/tmp/com.example.myapp")),
        Path::new("/tmp/com.example.myapp.vfsar")
    );
    assert_eq!(
        sidecar_archive_path_for_executable(Path::new("/tmp/com.example.myapp.exe")),
        Path::new("/tmp/com.example.myapp.vfsar")
    );
}

#[test]
fn sidecar_archive_reads_positioned_byte_ranges() {
    let temp_path = std::env::temp_dir().join(format!(
        "ttunlov-io-embedded-sidecar-{}.vfsar",
        std::process::id()
    ));
    std::fs::write(&temp_path, b"0123456789abcdef").expect("write sidecar fixture");

    let archive = SidecarArchive::open(&temp_path).expect("open sidecar");
    assert_eq!(archive.byte_length, 16);
    assert_eq!(archive.read_at(0, 4).expect("read head"), b"0123");
    assert_eq!(archive.read_at(4, 6).expect("read middle"), b"456789");
    assert_eq!(archive.read_at(14, 8).expect("read clamped tail"), b"ef");
    assert_eq!(archive.read_at(16, 4).expect("read past eof"), b"");
    assert_eq!(archive.read_at(2, 0).expect("read zero length"), b"");

    let _ = std::fs::remove_file(&temp_path);
}
