//! RPC dispatcher for `ttunlov:toolchain/compiling`.

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::json;
use ttunlov_compiler::app_config::{AppConfigSpec, HostMainEntry, generate_app_config_c};
use ttunlov_compiler::boot::wrap_multi_entry_boot_bundle_with_offsets;
use ttunlov_compiler::capabilities::{CapabilityId, analyze_capabilities};
use ttunlov_compiler::lowering::{lower_loop_lexical_closures, lower_template_literals};
use ttunlov_compiler::sourcemap_chain::adjust_sourcemap_for_boot;

use crate::{coded_error_envelope, parse_payload, type_error_envelope, unknown_operation};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CompileResponse {
    code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_map: Option<String>,
    app_config_c: String,
    capabilities: Vec<String>,
    needs_toolchain_bridge: bool,
    #[serde(rename = "isGUIApplication")]
    is_gui_application: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompilePayload {
    #[serde(rename = "projectID")]
    project_id: String,
    #[serde(default)]
    release: bool,
    #[serde(default)]
    dynamic_unit: bool,
    embedded_archive_path: Option<String>,
    embedded_sourcemap_path: Option<String>,
    code: String,
    #[serde(default)]
    workers: Vec<String>,
    #[serde(default)]
    used_modules: Vec<String>,
    source_map: Option<String>,
}

pub(crate) fn dispatch_compiling_rpc(operation: &str, payload_json: &str) -> String {
    if operation != "compile" {
        return unknown_operation("toolchain_compiling", operation);
    }
    handle_compile(payload_json)
}

fn handle_compile(payload_json: &str) -> String {
    let payload: CompilePayload = match parse_payload(payload_json) {
        Ok(parsed) => parsed,
        Err(envelope) => return envelope,
    };

    if payload.project_id.trim().is_empty() {
        return type_error_envelope("projectID must be a non-empty string");
    }

    let lowered_entry = lower_loop_lexical_closures(&lower_template_literals(&payload.code));
    let mut lowered_workers = Vec::with_capacity(payload.workers.len());
    let mut combined_for_analysis = lowered_entry.clone();
    for worker_code in &payload.workers {
        let lowered_worker = lower_loop_lexical_closures(&lower_template_literals(worker_code));
        combined_for_analysis.push('\n');
        combined_for_analysis.push_str(&lowered_worker);
        lowered_workers.push(lowered_worker);
    }

    let capabilities = analyze_capabilities(&combined_for_analysis, &payload.used_modules);
    let wrapped = wrap_multi_entry_boot_bundle_with_offsets(
        &lowered_entry,
        &lowered_workers,
        &capabilities.live,
    );

    let shifted_source_map: Option<String> = match payload.source_map.as_deref() {
        Some(raw_map) => match adjust_sourcemap_for_boot(
            raw_map,
            wrapped.entry_line_offset,
            wrapped.entry_col_offset,
        ) {
            Ok(bytes) => match String::from_utf8(bytes) {
                Ok(text) => Some(text),
                Err(error) => {
                    return error_envelope(
                        "SourceMapError",
                        &format!("Shifted source map is not valid UTF-8: {error}"),
                    );
                }
            },
            Err(message) => return error_envelope("SourceMapError", &message),
        },
        None => None,
    };

    let embedded_vfs_path =
        match resolve_embedded_vfs_path(payload.embedded_archive_path.as_deref()) {
            Ok(path) => path,
            Err(envelope) => return envelope,
        };

    let is_gui_application = capabilities.is_live(CapabilityId::AppWindow);
    let needs_toolchain_bridge = capabilities
        .module_initializers
        .iter()
        .any(|symbol| symbol.starts_with("ttunlov_register_toolchain_"));

    let mut config_spec = AppConfigSpec::headless(payload.project_id);
    config_spec
        .module_initializers
        .clone_from(&capabilities.module_initializers);
    if is_gui_application {
        config_spec.ui_main_loop_hook = Some("ttunlov_app_window_main_loop".to_owned());
    }
    config_spec.is_dynamic_unit = payload.dynamic_unit;
    config_spec.embedded_vfs_path = embedded_vfs_path;

    if !payload.release {
        if let Err(envelope) = attach_debug_sourcemap(
            &mut config_spec,
            shifted_source_map.as_deref(),
            payload.embedded_sourcemap_path.as_deref(),
        ) {
            return envelope;
        }
        config_spec.host_main_entry = HostMainEntry::Debug;
    } else if lowered_workers.is_empty() && capabilities.is_sync_only_release() {
        config_spec.host_main_entry = HostMainEntry::SyncRelease;
    } else {
        config_spec.host_main_entry = HostMainEntry::Release;
    }

    let app_config_c = generate_app_config_c(&config_spec);

    json!({
        "ok": CompileResponse {
            code: wrapped.code,
            source_map: shifted_source_map,
            app_config_c,
            capabilities: capabilities.module_initializers,
            needs_toolchain_bridge,
            is_gui_application,
        }
    })
    .to_string()
}

fn resolve_embedded_vfs_path(archive_path: Option<&str>) -> Result<Option<PathBuf>, String> {
    let Some(archive_path) = archive_path.filter(|value| !value.trim().is_empty()) else {
        return Ok(None);
    };
    let path = PathBuf::from(archive_path);
    match fs::metadata(&path) {
        Ok(metadata) if metadata.len() > 0 => Ok(Some(path)),
        Ok(_) => Ok(None),
        Err(error) => Err(error_envelope(
            "IOError",
            &format!("Failed to read embeddedArchivePath '{archive_path}': {error}"),
        )),
    }
}

fn attach_debug_sourcemap(
    config_spec: &mut AppConfigSpec,
    shifted_source_map: Option<&str>,
    embedded_sourcemap_path: Option<&str>,
) -> Result<(), String> {
    let Some(sourcemap_text) = shifted_source_map.filter(|text| !text.is_empty()) else {
        return Ok(());
    };
    if let Some(sourcemap_path) = embedded_sourcemap_path.filter(|value| !value.trim().is_empty()) {
        let path = PathBuf::from(sourcemap_path);
        fs::write(&path, sourcemap_text.as_bytes()).map_err(|error| {
            error_envelope(
                "IOError",
                &format!("Failed to write embeddedSourcemapPath '{sourcemap_path}': {error}"),
            )
        })?;
        config_spec.embedded_sourcemap_path = Some(path);
    } else {
        config_spec.embedded_sourcemap = Some(sourcemap_text.as_bytes().to_vec());
    }
    Ok(())
}

fn error_envelope(code: &str, message: &str) -> String {
    coded_error_envelope("CompileError", code, message)
}
