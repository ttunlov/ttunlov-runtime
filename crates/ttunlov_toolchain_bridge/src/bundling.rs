//! RPC dispatcher for `ttunlov:toolchain/bundling`.

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::json;
use ttunlov_compiler::frontend::{
    BuildTargetMetadata, bundle_application_in_project_with_target,
    compile_library_bundle_in_project,
};

use crate::{
    TempStageGuard, canonicalize_project_root, classify_frontend_error, coded_error_envelope,
    parse_payload, resolve_path, type_error_envelope, unknown_operation,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LibraryBundleResponse {
    code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_map: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    declarations: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ApplicationBundleResponse {
    code: String,
    workers: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_map: Option<String>,
    used_modules: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryBundlePayload {
    project_root: String,
    cache_directory: Option<String>,
    entry_path: String,
    #[serde(default)]
    declarations: bool,
    #[serde(default = "default_true")]
    source_map: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApplicationBundlePayload {
    project_root: String,
    cache_directory: Option<String>,
    entry_path: String,
    #[serde(default)]
    minify: bool,
    #[serde(default = "default_true")]
    source_map: bool,
    target_triple: Option<String>,
    target_architecture: Option<String>,
    target_operating_system: Option<String>,
    is_release: Option<bool>,
}

const fn default_true() -> bool {
    true
}

pub(crate) fn dispatch_bundling_rpc(operation: &str, payload_json: &str) -> String {
    match operation {
        "bundleLibrary" => handle_bundle_library(payload_json),
        "bundleApplication" => handle_bundle_application(payload_json),
        other => unknown_operation("toolchain_bundling", other),
    }
}

fn prepare_bundle_paths(
    project_root_raw: &str,
    entry_path_raw: &str,
    cache_directory_raw: Option<&str>,
) -> Result<(PathBuf, PathBuf, PathBuf, Option<TempStageGuard>), String> {
    let canonical_root = canonicalize_project_root(project_root_raw, "BundleError")?;
    if entry_path_raw.trim().is_empty() {
        return Err(type_error_envelope("entryPath must be a non-empty path"));
    }
    let entry_path = resolve_path(&canonical_root, entry_path_raw);

    let cache_dir = cache_directory_raw
        .filter(|value| !value.trim().is_empty())
        .map(|raw| resolve_path(&canonical_root, raw));

    let (stage_root, temp_guard) = match cache_dir {
        Some(dir) => {
            fs::create_dir_all(&dir).map_err(|error| {
                error_envelope(
                    "IOError",
                    &format!(
                        "Failed to create cacheDirectory '{}': {error}",
                        dir.display()
                    ),
                )
            })?;
            (dir, None)
        }
        None => {
            let guard = TempStageGuard::create("bundle")
                .map_err(|message| error_envelope("IOError", &message))?;
            let root = guard.path.clone();
            (root, Some(guard))
        }
    };

    Ok((canonical_root, entry_path, stage_root, temp_guard))
}

fn handle_bundle_library(payload_json: &str) -> String {
    let payload: LibraryBundlePayload = match parse_payload(payload_json) {
        Ok(parsed) => parsed,
        Err(envelope) => return envelope,
    };

    let (canonical_root, entry_path, stage_root, _temp_guard) = match prepare_bundle_paths(
        &payload.project_root,
        &payload.entry_path,
        payload.cache_directory.as_deref(),
    ) {
        Ok(paths) => paths,
        Err(envelope) => return envelope,
    };

    match compile_library_bundle_in_project(
        &canonical_root,
        &entry_path,
        payload.declarations,
        payload.source_map,
        Some(&stage_root),
    ) {
        Ok(output) => json!({
            "ok": LibraryBundleResponse {
                code: output.code,
                source_map: output.sourcemap_json,
                declarations: output.declarations_dts,
            }
        })
        .to_string(),
        Err(error) => {
            let (code, message) = classify_frontend_error(&error, "BundleError");
            error_envelope(code, &message)
        }
    }
}

fn handle_bundle_application(payload_json: &str) -> String {
    let payload: ApplicationBundlePayload = match parse_payload(payload_json) {
        Ok(parsed) => parsed,
        Err(envelope) => return envelope,
    };

    let (canonical_root, entry_path, stage_root, _temp_guard) = match prepare_bundle_paths(
        &payload.project_root,
        &payload.entry_path,
        payload.cache_directory.as_deref(),
    ) {
        Ok(paths) => paths,
        Err(envelope) => return envelope,
    };

    let default_target = BuildTargetMetadata::default();
    let build_target = BuildTargetMetadata {
        target_triple: payload
            .target_triple
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(default_target.target_triple),
        target_architecture: payload
            .target_architecture
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(default_target.target_architecture),
        target_operating_system: payload
            .target_operating_system
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(default_target.target_operating_system),
        is_release: payload.is_release.unwrap_or(payload.minify),
    };

    match bundle_application_in_project_with_target(
        &canonical_root,
        &entry_path,
        payload.source_map,
        payload.minify,
        Some(&stage_root),
        build_target,
    ) {
        Ok(output) => json!({
            "ok": ApplicationBundleResponse {
                code: output.code,
                workers: output.workers,
                source_map: output.sourcemap_json,
                used_modules: output.used_modules,
            }
        })
        .to_string(),
        Err(error) => {
            let (code, message) = classify_frontend_error(&error, "BundleError");
            error_envelope(code, &message)
        }
    }
}

fn error_envelope(code: &str, message: &str) -> String {
    coded_error_envelope("BundleError", code, message)
}
