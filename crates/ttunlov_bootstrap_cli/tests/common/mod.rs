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
            let stage2 = workspace_root().join("target/stage2/bin/ttunlov");
            if stage2.is_file() {
                return stage2.to_string_lossy().into_owned();
            }
            if let Some(cargo_bin) = option_env!("CARGO_BIN_EXE_ttunlov") {
                return cargo_bin.to_owned();
            }
            panic!(
                "no ttunlov binary found: set TTUNLOV_BINARY_PATH or build target/stage2/bin/ttunlov (e.g. `just build-cli`)"
            );
        })
        .as_str()
}

pub fn host_template_directory() -> Option<PathBuf> {
    let (platform, architecture) = if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        ("linux", "x86-64")
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        ("linux", "arm64")
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        ("macos", "arm64")
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        ("macos", "x86-64")
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        ("windows", "x86-64")
    } else {
        return None;
    };
    let candidate = workspace_root()
        .join("templates")
        .join(platform)
        .join(architecture);
    candidate.is_dir().then_some(candidate)
}

pub fn compile_ttunlov(entry_ts: &Path, output_bin: &Path) -> Output {
    let mut command = Command::new(ttunlov_bin());
    command
        .current_dir(workspace_root())
        .arg("compile")
        .arg(entry_ts)
        .arg("--output")
        .arg(output_bin);
    if let Some(template_directory) = host_template_directory() {
        command.arg("--template-directory").arg(template_directory);
    }
    command.output().expect("spawn ttunlov compile")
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
