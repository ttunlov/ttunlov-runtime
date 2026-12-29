#![allow(dead_code)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static CASE_COUNTER: AtomicU64 = AtomicU64::new(0);

pub fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .expect("workspace root exists")
}

pub fn fresh_case_dir(prefix: &str, label: &str) -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock after epoch")
        .as_nanos();
    let seq = CASE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let case_directory =
        std::env::temp_dir().join(format!("ttunlov_{prefix}_{label}_{stamp}_{seq}"));
    fs::create_dir_all(&case_directory).expect("create integration test temp dir");
    case_directory
}

pub fn ttunlov_bin() -> &'static str {
    static RESOLVED_BINARY: OnceLock<String> = OnceLock::new();
    RESOLVED_BINARY
        .get_or_init(|| {
            if let Ok(path) = std::env::var("TTUNLOV_BINARY_PATH") {
                let candidate = PathBuf::from(&path);
                assert!(
                    candidate.is_file(),
                    "TTUNLOV_BINARY_PATH does not point to an existing binary: {}",
                    candidate.display()
                );
                return path;
            }
            let stage2 = workspace_root().join("target/stage2/ttunlov");
            if stage2.is_file() {
                return stage2.to_string_lossy().into_owned();
            }
            if let Some(cargo_bin) = option_env!("CARGO_BIN_EXE_ttunlov") {
                return cargo_bin.to_owned();
            }
            panic!(
                "no ttunlov binary found: set TTUNLOV_BINARY_PATH or build target/stage2/ttunlov (e.g. `just build-cli`)"
            );
        })
        .as_str()
}

pub fn run_ttunlov(entry_ts: &Path) -> Output {
    run_ttunlov_with_args(entry_ts, &[])
}

pub fn run_ttunlov_with_args(entry_ts: &Path, args: &[&str]) -> Output {
    Command::new(ttunlov_bin())
        .current_dir(workspace_root())
        .arg("run")
        .arg(entry_ts)
        .args(args)
        .output()
        .expect("spawn ttunlov run")
}

pub fn compile_ttunlov(entry_ts: &Path, output_bin: &Path) -> Output {
    Command::new(ttunlov_bin())
        .current_dir(workspace_root())
        .arg("compile")
        .arg(entry_ts)
        .arg("--output")
        .arg(output_bin)
        .output()
        .expect("spawn ttunlov compile")
}

pub fn compile_source(case_dir: &Path, file_name: &str, source: &str) -> PathBuf {
    let entry_path = case_dir.join(file_name);
    fs::write(&entry_path, source).expect("write test source file");
    let output_bin = case_dir.join("app");
    let output = compile_ttunlov(&entry_path, &output_bin);
    assert!(
        output.status.success(),
        "ttunlov compile failed:\nstdout:\n{}\nstderr:\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    output_bin
}

pub fn nm_defined_symbols(output_bin: &Path) -> String {
    assert!(
        output_bin.is_file(),
        "expected unstripped debug ELF at {}",
        output_bin.display()
    );
    let nm_out = Command::new("nm")
        .args(["--defined-only", "--demangle"])
        .arg(output_bin)
        .output()
        .expect("run nm --defined-only --demangle on compiled debug binary");
    assert!(
        nm_out.status.success(),
        "nm failed on {}:\n{}",
        output_bin.display(),
        String::from_utf8_lossy(&nm_out.stderr)
    );
    String::from_utf8_lossy(&nm_out.stdout).into_owned()
}

pub fn read_cached_app_config(project_dir: &Path) -> String {
    let cache_root = project_dir.join(".ttunlov/cache");
    let entries = fs::read_dir(&cache_root).expect("read .ttunlov/cache");
    for entry in entries.flatten() {
        let candidate = entry.path().join("app_config.c");
        if candidate.is_file() {
            return fs::read_to_string(&candidate).expect("read cached app_config.c");
        }
    }
    panic!("no app_config.c found under {}", cache_root.display());
}
