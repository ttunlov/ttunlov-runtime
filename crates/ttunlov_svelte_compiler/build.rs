//! Build script compiling and linking the isolated `rsvelte_bridge` static library.

use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    let manifest_directory = PathBuf::from(
        env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR should be set by Cargo"),
    );
    let bridge_directory = manifest_directory.join("rsvelte-bridge");
    let bridge_manifest = bridge_directory.join("Cargo.toml");
    let bridge_source = bridge_directory.join("src").join("lib.rs");

    println!("cargo:rerun-if-changed={}", bridge_manifest.display());
    println!("cargo:rerun-if-changed={}", bridge_source.display());

    let repository_root = manifest_directory
        .parent()
        .and_then(Path::parent)
        .expect("ttunlov_svelte_compiler should live two levels below repository root");
    let bridge_target_directory = repository_root.join("target").join("rsvelte-bridge");

    let cargo_executable = env::var("CARGO").unwrap_or_else(|_| "cargo".to_owned());
    let status = Command::new(cargo_executable)
        .arg("build")
        .arg("--release")
        .arg("--manifest-path")
        .arg(&bridge_manifest)
        .arg("--target-dir")
        .arg(&bridge_target_directory)
        .env_remove("CARGO_ENCODED_RUSTFLAGS")
        .env_remove("RUSTFLAGS")
        .env_remove("CARGO_BUILD_RUSTFLAGS")
        .env_remove("CARGO_TARGET_DIR")
        .env_remove("RUSTC_WORKSPACE_WRAPPER")
        .env_remove("RUSTC_WRAPPER")
        .env_remove("CLIPPY_ARGS")
        .status()
        .expect("failed to launch cargo to build rsvelte-bridge");

    assert!(
        status.success(),
        "building rsvelte-bridge staticlib failed with status {status}"
    );

    let library_directory = bridge_target_directory.join("release");
    println!(
        "cargo:rustc-link-search=native={}",
        library_directory.display()
    );
    println!("cargo:rustc-link-lib=static=rsvelte_bridge");
}
