//! Build script compiling and linking the isolated `rsvelte_bridge` static library.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::SystemTime;

fn latest_modified_time(path: &Path) -> Option<SystemTime> {
    let metadata = fs::metadata(path).ok()?;
    if metadata.is_file() {
        return metadata.modified().ok();
    }
    let mut latest = metadata.modified().ok();
    let entries = fs::read_dir(path).ok()?;
    for entry in entries.flatten() {
        let entry_path = entry.path();
        if entry_path
            .file_name()
            .is_some_and(|name| name == ".git" || name == "target")
        {
            continue;
        }
        if let Some(child_time) = latest_modified_time(&entry_path) {
            latest = Some(latest.map_or(child_time, |current| current.max(child_time)));
        }
    }
    latest
}

fn is_staticlib_up_to_date(staticlib_path: &Path, input_paths: &[&Path]) -> bool {
    let Some(output_modified) = fs::metadata(staticlib_path)
        .ok()
        .and_then(|metadata| metadata.modified().ok())
    else {
        return false;
    };
    input_paths.iter().all(|input_path| {
        latest_modified_time(input_path)
            .is_some_and(|input_modified| input_modified <= output_modified)
    })
}

fn main() {
    let manifest_directory = PathBuf::from(
        env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR should be set by Cargo"),
    );
    let bridge_directory = manifest_directory.join("rsvelte-bridge");
    let bridge_manifest = bridge_directory.join("Cargo.toml");
    let bridge_lockfile = bridge_directory.join("Cargo.lock");
    let bridge_source = bridge_directory.join("src").join("lib.rs");

    let repository_root = manifest_directory
        .parent()
        .and_then(Path::parent)
        .expect("ttunlov_svelte_compiler should live two levels below repository root");
    let vendor_rsvelte_crates = repository_root
        .join("vendor")
        .join("rsvelte")
        .join("crates");

    println!("cargo:rerun-if-changed={}", bridge_manifest.display());
    println!("cargo:rerun-if-changed={}", bridge_lockfile.display());
    println!("cargo:rerun-if-changed={}", bridge_source.display());
    println!("cargo:rerun-if-changed={}", vendor_rsvelte_crates.display());

    let bridge_target_directory = repository_root.join("target").join("rsvelte-bridge");
    let library_directory = bridge_target_directory.join("release");
    let staticlib_path = library_directory.join("librsvelte_bridge.a");

    let inputs: [&Path; 4] = [
        &bridge_manifest,
        &bridge_lockfile,
        &bridge_source,
        &vendor_rsvelte_crates,
    ];
    if !is_staticlib_up_to_date(&staticlib_path, &inputs) {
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
    }

    println!(
        "cargo:rustc-link-search=native={}",
        library_directory.display()
    );
    println!("cargo:rustc-link-lib=static=rsvelte_bridge");
}
