//! Minimal pure-Rust Stage-0 bootstrapper for compiling the self-hosted
//! TypeScript `ttunlov` CLI (`cli/main.ts`) into a Stage-1 native executable.
//!
//! Intentionally omits `clap`, `tsrs` type-checking, formatting, linting,
//! packaging, signing, and API reference generation.
//!
//! Usage:
//!   ttunlov-bootstrap <entry.ts> <output-binary>

use std::env;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};
use std::time::{SystemTime, UNIX_EPOCH};

use ttunlov_compiler::app_config::{AppConfigSpec, HostMainEntry};
use ttunlov_compiler::boot::prepare_aot_artifacts;
use ttunlov_compiler::frontend::bundle_application_in_project;

const DEFAULT_LLVM_VERSION: &str = "19.1.7";

struct TempDirectoryGuard {
    path: PathBuf,
}

impl TempDirectoryGuard {
    fn create() -> Result<Self, String> {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path =
            env::temp_dir().join(format!("ttunlov-bootstrap-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&path).map_err(|error| {
            format!(
                "failed to create staging directory '{}': {error}",
                path.display()
            )
        })?;
        Ok(Self { path })
    }
}

impl Drop for TempDirectoryGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("ttunlov-bootstrap: {message}");
            ExitCode::FAILURE
        }
    }
}

struct BootstrapPaths {
    platform: &'static str,
    arch: &'static str,
    triple: &'static str,
    linker_name: &'static str,
    shermes_binary: PathBuf,
    clang_binary: PathBuf,
    lld_binary: PathBuf,
    clang_builtin_include: PathBuf,
    template_include: PathBuf,
    template_lib: PathBuf,
}

fn resolve_bootstrap_paths() -> Result<BootstrapPaths, String> {
    let (platform, arch, triple, linker_name) = host_target()?;
    let shermes_binary = discover_shermes()?;
    let toolchain_directory = discover_toolchain_directory()?;
    let clang_binary = toolchain_directory.join("bin").join("clang");
    let lld_binary = toolchain_directory.join("bin").join(linker_name);
    let clang_builtin_include = find_clang_builtin_include(&toolchain_directory)?;
    let template_directory = discover_template_directory(platform, arch)?;
    Ok(BootstrapPaths {
        platform,
        arch,
        triple,
        linker_name,
        shermes_binary,
        clang_binary,
        lld_binary,
        clang_builtin_include,
        template_include: template_directory.join("include"),
        template_lib: template_directory.join("lib"),
    })
}

fn run() -> Result<(), String> {
    let args: Vec<OsString> = env::args_os().skip(1).collect();
    if args.len() != 2 {
        return Err("usage: ttunlov-bootstrap <entry.ts> <output-binary>".to_owned());
    }

    let entry_path = fs::canonicalize(Path::new(&args[0])).map_err(|error| {
        format!(
            "failed to resolve entry '{}': {error}",
            Path::new(&args[0]).display()
        )
    })?;
    let output_path = PathBuf::from(&args[1]);
    let project_root = entry_path.parent().unwrap_or_else(|| Path::new("."));
    let paths = resolve_bootstrap_paths()?;
    let staging = TempDirectoryGuard::create()?;

    // Stage 1: Zero-typecheck application bundling (Rolldown + Svelte 5 + workers).
    let bundled =
        bundle_application_in_project(project_root, &entry_path, false, false, Some(&staging.path))
            .map_err(|error| format!("bundling failed: {error}"))?;

    // Stage 2: Static Hermes syntax lowering, capability analysis, __boot wrapping, app_config.c.
    let mut config_spec = AppConfigSpec::headless("dev.ttunlov.cli");
    config_spec.host_main_entry = HostMainEntry::Release;
    let prepared = prepare_aot_artifacts(
        &bundled.code,
        &bundled.workers,
        &bundled.used_modules,
        config_spec,
    );

    let bundle_js = staging.path.join("bundle.js");
    let app_unit_c = staging.path.join("app_unit.c");
    let app_config_c = staging.path.join("app_config.c");
    let app_unit_o = staging.path.join("app_unit.o");
    let app_config_o = staging.path.join("app_config.o");
    fs::write(&bundle_js, &prepared.boot_bundle.code)
        .map_err(|error| format!("failed to write bundle.js: {error}"))?;
    fs::write(&app_config_c, &prepared.app_config_c)
        .map_err(|error| format!("failed to write app_config.c: {error}"))?;

    // Stage 3 & 4: shermes JS -> C, then bundled Clang C -> object files.
    compile_units_with_shermes(
        &paths,
        &bundle_js,
        &app_unit_c,
        &app_config_c,
        &app_unit_o,
        &app_config_o,
    )?;

    // Stage 5: bundled lld -> standalone native binary.
    link_bootstrap_binary(&paths, &output_path, &app_unit_o, &app_config_o)
}

fn compile_units_with_shermes(
    paths: &BootstrapPaths,
    bundle_js: &Path,
    app_unit_c: &Path,
    app_config_c: &Path,
    app_unit_o: &Path,
    app_config_o: &Path,
) -> Result<(), String> {
    run_tool(
        &paths.shermes_binary,
        &[
            OsString::from("-O"),
            OsString::from("-lean"),
            OsString::from("-emit-c"),
            OsString::from("-exported-unit=app_unit"),
            OsString::from("-o"),
            app_unit_c.as_os_str().to_os_string(),
            bundle_js.as_os_str().to_os_string(),
        ],
        "shermes",
    )?;

    for (source_c, object_o) in [(app_unit_c, app_unit_o), (app_config_c, app_config_o)] {
        run_tool(
            &paths.clang_binary,
            &[
                OsString::from(format!("--target={}", paths.triple)),
                OsString::from("-nostdinc"),
                OsString::from("-isystem"),
                paths.clang_builtin_include.as_os_str().to_os_string(),
                OsString::from("-I"),
                paths.template_include.as_os_str().to_os_string(),
                OsString::from("-ffunction-sections"),
                OsString::from("-fdata-sections"),
                OsString::from("-DNDEBUG"),
                OsString::from("-Oz"),
                OsString::from("-fno-asynchronous-unwind-tables"),
                OsString::from("-fno-unwind-tables"),
                OsString::from("-fvisibility=hidden"),
                OsString::from("-fno-ident"),
                OsString::from("-c"),
                source_c.as_os_str().to_os_string(),
                OsString::from("-o"),
                object_o.as_os_str().to_os_string(),
            ],
            "clang",
        )?;
    }
    Ok(())
}

fn link_bootstrap_binary(
    paths: &BootstrapPaths,
    output_path: &Path,
    app_unit_o: &Path,
    app_config_o: &Path,
) -> Result<(), String> {
    if let Some(parent) = output_path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent).map_err(|error| {
            format!(
                "failed to create output directory '{}': {error}",
                parent.display()
            )
        })?;
    }

    let mut link_args: Vec<OsString> = Vec::new();
    if paths.platform == "linux" {
        let dynamic_linker = if paths.arch == "arm64" {
            "/lib/ld-linux-aarch64.so.1"
        } else {
            "/lib64/ld-linux-x86-64.so.2"
        };
        link_args.push(OsString::from(format!("--dynamic-linker={dynamic_linker}")));
        link_args.push(OsString::from("--eh-frame-hdr"));
        link_args.push(OsString::from("--gc-sections"));
        link_args.push(OsString::from("--icf=all"));
        link_args.push(OsString::from("--exclude-libs=ALL"));
        link_args.push(OsString::from("-O2"));
        link_args.push(OsString::from("--build-id=none"));
        link_args.push(OsString::from("-z"));
        link_args.push(OsString::from("noseparate-code"));
        link_args.push(OsString::from("--strip-all"));
    } else if paths.platform == "macos" {
        link_args.push(OsString::from("-dead_strip"));
        link_args.push(OsString::from("-S"));
    } else {
        link_args.push(OsString::from("--gc-sections"));
        link_args.push(OsString::from("--strip-all"));
    }

    link_args.push(OsString::from("-o"));
    link_args.push(output_path.as_os_str().to_os_string());

    if paths.platform == "linux" {
        link_args.push(paths.template_lib.join("crt1.o").into_os_string());
        link_args.push(paths.template_lib.join("crti.o").into_os_string());
    }

    link_args.push(app_unit_o.as_os_str().to_os_string());
    link_args.push(app_config_o.as_os_str().to_os_string());

    let use_archive_group = paths.platform != "macos";
    if use_archive_group {
        link_args.push(OsString::from("--start-group"));
    }
    for archive in [
        "libhost_runtime.a",
        "libtoolchain_bridge.a",
        "libhermes_bridge.a",
        "libhermes_lean.a",
        "libc++.a",
        "libc++abi.a",
        "libunwind.a",
        "libclang_rt.builtins.a",
    ] {
        let candidate = paths.template_lib.join(archive);
        if candidate.is_file() {
            link_args.push(candidate.into_os_string());
        }
    }
    if use_archive_group {
        link_args.push(OsString::from("--end-group"));
    }

    link_args.push(OsString::from("-L"));
    link_args.push(paths.template_lib.as_os_str().to_os_string());

    if paths.platform == "linux" {
        link_args.push(OsString::from("--as-needed"));
        for lib in ["-lc", "-lm", "-ldl", "-lpthread"] {
            link_args.push(OsString::from(lib));
        }
        if paths.template_lib.join("librt.so").is_file() {
            link_args.push(OsString::from("-lrt"));
        }
        link_args.push(paths.template_lib.join("crtn.o").into_os_string());
    }

    run_tool(&paths.lld_binary, &link_args, paths.linker_name)?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(output_path, fs::Permissions::from_mode(0o755));
    }

    Ok(())
}

fn run_tool(binary: &Path, args: &[OsString], label: &str) -> Result<(), String> {
    let output = Command::new(binary)
        .args(args)
        .output()
        .map_err(|error| format!("failed to launch {label} ('{}'): {error}", binary.display()))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        return Err(format!(
            "{label} exited with status {}:\n{stdout}{stderr}",
            output.status
        ));
    }
    Ok(())
}

fn host_target() -> Result<(&'static str, &'static str, &'static str, &'static str), String> {
    if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        Ok(("linux", "x86-64", "x86_64-unknown-linux-gnu", "ld.lld"))
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        Ok(("linux", "arm64", "aarch64-unknown-linux-gnu", "ld.lld"))
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Ok(("macos", "arm64", "aarch64-apple-macos12.0", "ld64.lld"))
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        Ok(("macos", "x86-64", "x86_64-apple-macos12.0", "ld64.lld"))
    } else {
        Err("unsupported host target for Stage-0 bootstrap".to_owned())
    }
}

fn discover_shermes() -> Result<PathBuf, String> {
    if let Ok(override_path) = env::var("TTUNLOV_SHERMES") {
        let path = PathBuf::from(override_path);
        if path.is_file() {
            return Ok(path);
        }
    }
    let workspace_candidate = PathBuf::from("native/hermes-bridge/dist/bin/shermes");
    if workspace_candidate.is_file() {
        return Ok(workspace_candidate);
    }
    Err(format!(
        "could not locate shermes binary (set TTUNLOV_SHERMES or build {})",
        workspace_candidate.display()
    ))
}

fn discover_toolchain_directory() -> Result<PathBuf, String> {
    if let Ok(override_dir) = env::var("TTUNLOV_TOOLCHAIN_DIRECTORY") {
        let path = PathBuf::from(override_dir);
        if path.is_dir() {
            return Ok(path);
        }
    }
    if let Ok(ttunlov_home) = env::var("TTUNLOV_HOME") {
        let candidate = PathBuf::from(ttunlov_home)
            .join("toolchain")
            .join(DEFAULT_LLVM_VERSION);
        if candidate.is_dir() {
            return Ok(candidate);
        }
    }
    if let Ok(home) = env::var("HOME") {
        let candidate = PathBuf::from(home)
            .join(".ttunlov")
            .join("toolchain")
            .join(DEFAULT_LLVM_VERSION);
        if candidate.is_dir() {
            return Ok(candidate);
        }
    }
    Err(
        "could not locate bundled LLVM toolchain directory (set TTUNLOV_TOOLCHAIN_DIRECTORY)"
            .to_owned(),
    )
}

fn find_clang_builtin_include(toolchain_directory: &Path) -> Result<PathBuf, String> {
    let clang_lib_dir = toolchain_directory.join("lib").join("clang");
    let entries = fs::read_dir(&clang_lib_dir)
        .map_err(|error| format!("failed to read '{}': {error}", clang_lib_dir.display()))?;
    for entry in entries.flatten() {
        let include = entry.path().join("include");
        if include.is_dir() {
            return Ok(include);
        }
    }
    Err(format!(
        "could not find Clang builtin headers under '{}'",
        clang_lib_dir.display()
    ))
}

fn discover_template_directory(platform: &str, arch: &str) -> Result<PathBuf, String> {
    if let Ok(override_dir) = env::var("TTUNLOV_TEMPLATE_DIRECTORY") {
        let path = PathBuf::from(override_dir);
        if path.is_dir() {
            return Ok(path);
        }
    }
    let workspace_candidate = PathBuf::from("templates").join(platform).join(arch);
    if workspace_candidate.is_dir() {
        return Ok(workspace_candidate);
    }
    Err(format!(
        "could not locate export template '{}' (run `just assemble-template` or set TTUNLOV_TEMPLATE_DIRECTORY)",
        workspace_candidate.display()
    ))
}
