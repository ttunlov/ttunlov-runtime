//! RPC dispatcher for `ttunlov:toolchain/bundling`.

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::json;
use ttunlov_compiler::browser_bundle::{BrowserBundleOptions, bundle_browser_in_project};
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
    input_files: Vec<String>,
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
    is_hot_reload_enabled: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserBundleAssetResponse {
    file_path: String,
    bytes_base64: String,
    content_type: String,
    is_entry: bool,
    is_source_map: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserBundleEntryResponse {
    script_path: String,
    style_paths: Vec<String>,
    preload_paths: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserBundleResponse {
    assets: Vec<BrowserBundleAssetResponse>,
    entries: BTreeMap<String, BrowserBundleEntryResponse>,
    input_files: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrowserBundlePayload {
    project_root: String,
    entries: BTreeMap<String, String>,
    #[serde(default)]
    minify: bool,
    #[serde(default = "default_true")]
    source_map: bool,
    public_path: Option<String>,
}

const fn default_true() -> bool {
    true
}

pub(crate) fn dispatch_bundling_rpc(operation: &str, payload_json: &str) -> String {
    match operation {
        "bundleLibrary" => handle_bundle_library(payload_json),
        "bundleApplication" => handle_bundle_application(payload_json),
        "bundleBrowser" => handle_bundle_browser(payload_json),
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

    let (stage_root, temp_guard) = if let Some(dir) = cache_dir {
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
    } else {
        let guard = TempStageGuard::create("bundle")
            .map_err(|message| error_envelope("IOError", &message))?;
        let root = guard.path.clone();
        (root, Some(guard))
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
        is_hot_reload_enabled: payload.is_hot_reload_enabled.unwrap_or(false),
    };

    match bundle_application_in_project_with_target(
        &canonical_root,
        &entry_path,
        payload.source_map,
        payload.minify,
        Some(&stage_root),
        &build_target,
    ) {
        Ok(output) => json!({
            "ok": ApplicationBundleResponse {
                code: output.code,
                workers: output.workers,
                source_map: output.sourcemap_json,
                used_modules: output.used_modules,
                input_files: output.input_files,
            }
        })
        .to_string(),
        Err(error) => {
            let (code, message) = classify_frontend_error(&error, "BundleError");
            error_envelope(code, &message)
        }
    }
}

fn encode_base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = chunk[0];
        let second = chunk.get(1).copied().unwrap_or(0);
        let third = chunk.get(2).copied().unwrap_or(0);
        encoded.push(ALPHABET[usize::from(first >> 2)] as char);
        encoded.push(ALPHABET[usize::from(((first & 0x03) << 4) | (second >> 4))] as char);
        if chunk.len() > 1 {
            encoded.push(ALPHABET[usize::from(((second & 0x0f) << 2) | (third >> 6))] as char);
        } else {
            encoded.push('=');
        }
        if chunk.len() > 2 {
            encoded.push(ALPHABET[usize::from(third & 0x3f)] as char);
        } else {
            encoded.push('=');
        }
    }
    encoded
}

fn handle_bundle_browser(payload_json: &str) -> String {
    let payload: BrowserBundlePayload = match parse_payload(payload_json) {
        Ok(parsed) => parsed,
        Err(envelope) => return envelope,
    };

    let canonical_root = match canonicalize_project_root(&payload.project_root, "BundleError") {
        Ok(root) => root,
        Err(envelope) => return envelope,
    };

    if payload.entries.is_empty() {
        return type_error_envelope("entries must contain at least one entry point");
    }

    let mut resolved_entries = BTreeMap::new();
    for (name, raw_path) in payload.entries {
        if name.trim().is_empty() || raw_path.trim().is_empty() {
            return type_error_envelope("each browser entry name and path must be non-empty");
        }
        resolved_entries.insert(name, resolve_path(&canonical_root, &raw_path));
    }

    let options = BrowserBundleOptions {
        minify: payload.minify,
        emit_source_map: payload.source_map,
        public_path: payload.public_path,
    };

    match bundle_browser_in_project(&canonical_root, &resolved_entries, &options) {
        Ok(output) => {
            let assets = output
                .assets
                .into_iter()
                .map(|asset| BrowserBundleAssetResponse {
                    file_path: asset.file_path,
                    bytes_base64: encode_base64(&asset.bytes),
                    content_type: asset.content_type,
                    is_entry: asset.is_entry,
                    is_source_map: asset.is_source_map,
                })
                .collect();
            let entries = output
                .entries
                .into_iter()
                .map(|(name, entry)| {
                    (
                        name,
                        BrowserBundleEntryResponse {
                            script_path: entry.script_path,
                            style_paths: entry.style_paths,
                            preload_paths: entry.preload_paths,
                        },
                    )
                })
                .collect();
            json!({
                "ok": BrowserBundleResponse {
                    assets,
                    entries,
                    input_files: output.input_files,
                }
            })
            .to_string()
        }
        Err(error) => {
            let (code, message) = classify_frontend_error(&error, "BundleError");
            error_envelope(code, &message)
        }
    }
}

fn error_envelope(code: &str, message: &str) -> String {
    coded_error_envelope("BundleError", code, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dispatches_bundle_browser_and_encodes_assets() {
        let dir = std::env::temp_dir().join(format!(
            "ttunlov-bridge-browser-bundle-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).expect("create temp project");
        fs::write(
            dir.join("src/main.ts"),
            "export const answer: number = 42;\n",
        )
        .expect("write main.ts");

        let payload = json!({
            "projectRoot": dir.to_string_lossy(),
            "entries": { "main": "src/main.ts" },
            "sourceMap": false,
            "publicPath": "/assets/"
        })
        .to_string();

        let response_json = dispatch_bundling_rpc("bundleBrowser", &payload);
        let parsed: serde_json::Value =
            serde_json::from_str(&response_json).expect("valid JSON response");
        let ok = parsed.get("ok").expect("ok response");
        let script_path = ok["entries"]["main"]["scriptPath"]
            .as_str()
            .expect("scriptPath string");
        assert!(script_path.starts_with("/assets/main-"));
        assert!(
            std::path::Path::new(script_path)
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("js"))
        );
        let assets = ok["assets"].as_array().expect("assets array");
        assert_eq!(assets.len(), 1);
        assert_ne!(
            assets[0]["bytesBase64"].as_str().expect("base64 string"),
            ""
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
