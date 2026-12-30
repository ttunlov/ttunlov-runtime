use std::fs;
use std::path::Path;

use super::{
    BuildTargetMetadata, FrontendError, TypeDiagnostic, bundle_application_in_project,
    check_entry_files_with_diagnostics, parse_templates_manifest, run_tsrs_check_and_emit,
    stage_ambient_declarations,
};
use crate::capabilities::{CapabilityId, CapabilityReport, analyze_capabilities};
use crate::lowering::{lower_loop_lexical_closures, lower_template_literals};
use crate::stdlib::{
    js_es2026_builtins_js, resolve_builtin_module, runtime_ts_sources, web_core_js, web_fetch_js,
    web_streams_js,
};

const INTERNAL_BOOT_HELPERS_DTS: &str = include_str!("../../../stdlib/internal/boot_helpers.d.ts");

struct CheckedBundle {
    entry_js: String,
    capabilities: CapabilityReport,
}

fn check_and_bundle_entry(entry: &Path) -> Result<CheckedBundle, FrontendError> {
    let project_root = entry.parent().unwrap_or_else(|| Path::new("."));
    let stage_root = project_root.join(".ttunlov/cache/frontend_test");
    let diagnostics = check_entry_files_with_diagnostics(
        project_root,
        &[entry.to_path_buf()],
        &stage_root,
        None,
    )?;
    if !diagnostics.is_empty() {
        return Err(FrontendError::TypeCheckFailed {
            diagnostics: diagnostics
                .into_iter()
                .map(|diagnostic| TypeDiagnostic {
                    message: diagnostic.message,
                })
                .collect(),
        });
    }
    let bundled =
        bundle_application_in_project(project_root, entry, false, false, Some(&stage_root))?;
    let entry_js = lower_loop_lexical_closures(&lower_template_literals(&bundled.code));
    let mut combined_for_analysis = entry_js.clone();
    for worker_code in &bundled.workers {
        let lowered_worker = lower_loop_lexical_closures(&lower_template_literals(worker_code));
        combined_for_analysis.push('\n');
        combined_for_analysis.push_str(&lowered_worker);
    }
    let capabilities = analyze_capabilities(&combined_for_analysis, &bundled.used_modules);
    Ok(CheckedBundle {
        entry_js,
        capabilities,
    })
}

#[test]
fn stdlib_typescript_sources_pass_strict_tsrs_check() {
    let base =
        std::env::temp_dir().join(format!("ttunlov_stdlib_strict_ts_{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let src_dir = base.join("src");
    let ambient_dir = src_dir.join("_ttunlov_ambient");
    let emit_dir = base.join("emit");
    fs::create_dir_all(&emit_dir).expect("create emit dir");

    let mut ambient_paths =
        stage_ambient_declarations(&ambient_dir).expect("stage ambient declarations");
    let internal_helpers_path = ambient_dir.join("internal/boot_helpers.d.ts");
    if let Some(parent) = internal_helpers_path.parent() {
        fs::create_dir_all(parent).expect("create internal ambient dir");
    }
    fs::write(&internal_helpers_path, INTERNAL_BOOT_HELPERS_DTS)
        .expect("write internal boot helpers dts");
    ambient_paths.push(internal_helpers_path);

    let mut ts_inputs = Vec::new();
    for asset in runtime_ts_sources() {
        assert!(
            !asset.contents.contains("@ts-nocheck") && !asset.contents.contains("@ts-ignore"),
            "{} must not contain @ts-nocheck or @ts-ignore",
            asset.virtual_path
        );
        let rel = asset
            .virtual_path
            .strip_prefix("stdlib/")
            .expect("stdlib prefix");
        let dest = src_dir.join(rel);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).expect("create parent dir");
        }
        fs::write(&dest, asset.contents).expect("write stdlib ts");
        ts_inputs.push(dest);
    }

    let result = run_tsrs_check_and_emit(&src_dir, &ts_inputs, &ambient_paths, &emit_dir, false);
    let _ = fs::remove_dir_all(&base);
    if let Err(err) = result {
        panic!("stdlib strict tsrs check failed:\n{err}");
    }
}

#[test]
fn text_ansi_strip_only_tree_shakes_shell_and_environment_capabilities() {
    let base = std::env::temp_dir().join(format!(
        "ttunlov_text_ansi_strip_only_{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).expect("create temp test dir");
    let entry = base.join("mod.ts");
    fs::write(
        &entry,
        "import { hasANSI, strip } from \"ttunlov:text/ansi\";\n\
         const sample = \"\\x1b[4:3mhello\\x1b[24m\";\n\
         console.log(hasANSI(sample), strip(sample));\n",
    )
    .expect("write strip-only entry");

    let output = check_and_bundle_entry(&entry).expect("compile strip-only entry");
    let _ = fs::remove_dir_all(&base);

    assert!(
        !output.capabilities.is_live(CapabilityId::IoShell),
        "strip/hasANSI-only usage should not activate IoShell"
    );
    assert!(
        !output
            .capabilities
            .is_live(CapabilityId::PlatformEnvironment),
        "strip/hasANSI-only usage should not activate PlatformEnvironment"
    );
}

#[test]
fn text_ansi_red_only_tree_shakes_create_styler_and_hyperlink() {
    let base =
        std::env::temp_dir().join(format!("ttunlov_text_ansi_red_only_{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).expect("create temp test dir");
    let entry = base.join("mod.ts");
    fs::write(
        &entry,
        "import { red } from \"ttunlov:text/ansi\";\n\
         console.log(red(\"error\"));\n",
    )
    .expect("write red-only entry");

    let output = check_and_bundle_entry(&entry).expect("compile red-only entry");
    let _ = fs::remove_dir_all(&base);

    assert!(
        output.capabilities.is_live(CapabilityId::IoShell),
        "default red() styler should activate IoShell for TTY detection"
    );
    assert!(
        output
            .capabilities
            .is_live(CapabilityId::PlatformEnvironment),
        "default red() styler should activate PlatformEnvironment for NO_COLOR detection"
    );
    assert!(
        !output.entry_js.contains("applyHyperlink"),
        "red-only bundle should tree-shake applyHyperlink"
    );
    assert!(
        !output.entry_js.contains("createStyler"),
        "red-only bundle should tree-shake createStyler"
    );
}

#[test]
fn relative_boot_shim_splits_bundle_inline_without_public_specifier() {
    for private_specifier in [
        "ttunlov:web/_core/events",
        "ttunlov:web/_streams/types",
        "ttunlov:js/_es2026/shared",
        "ttunlov:web/_fetch/headers",
    ] {
        assert!(
            resolve_builtin_module(private_specifier).is_none(),
            "private boot-shim helper {private_specifier} must not be importable via ttunlov:* specifiers"
        );
    }
    for (name, js, installer) in [
        ("web_core_js", web_core_js(), "function installWebCore"),
        (
            "web_streams_js",
            web_streams_js(),
            "function installStreams",
        ),
        (
            "js_es2026_builtins_js",
            js_es2026_builtins_js(),
            "function installES2026Builtins",
        ),
        ("web_fetch_js", web_fetch_js(), "function installFetch"),
    ] {
        assert!(
            js.contains(installer),
            "{name} should inline its entrypoint installer ({installer})"
        );
        assert!(
            !js.contains("from \"./"),
            "bundled {name} must not contain unresolved relative imports"
        );
    }
}

#[test]
fn templates_manifest_parses_valid_json_and_renders_build_overrides() {
    let manifest_json = r#"{
        "repositoryURL": "https://github.com/example/ttunlov-fork",
        "templates": [
            {
                "platform": "linux",
                "architecture": "x86-64",
                "triple": "x86_64-unknown-linux-gnu",
                "archive": "ttunlov-template-linux-x86-64.tar.zst",
                "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
            }
        ]
    }"#;
    let manifest = parse_templates_manifest(manifest_json, Path::new("templates.json"))
        .expect("valid templates.json must parse");
    assert_eq!(
        manifest.repository_url,
        "https://github.com/example/ttunlov-fork"
    );
    assert_eq!(manifest.templates.len(), 1);
    assert_eq!(manifest.templates[0].triple, "x86_64-unknown-linux-gnu");

    let overrides = BuildTargetMetadata::default().render_platform_build_overrides(&manifest);
    assert!(
        overrides.contains(
            "const $ttunlov_repository_url = \"https://github.com/example/ttunlov-fork\";"
        ),
        "overrides must emit $ttunlov_repository_url: {overrides}"
    );
    assert!(
        overrides.contains("\"archive\":\"ttunlov-template-linux-x86-64.tar.zst\""),
        "overrides must emit serialized $ttunlov_templates entries: {overrides}"
    );
}

#[test]
fn templates_manifest_rejects_empty_repository_url_and_malformed_json() {
    let empty_url_error = parse_templates_manifest(
        r#"{"repositoryURL": "   ", "templates": []}"#,
        Path::new("empty.json"),
    )
    .expect_err("empty repositoryURL must be rejected");
    assert!(empty_url_error.to_string().contains("repositoryURL"));

    let malformed_error = parse_templates_manifest("{not json", Path::new("broken.json"))
        .expect_err("malformed JSON must be rejected");
    assert!(malformed_error.to_string().contains("broken.json"));
}
