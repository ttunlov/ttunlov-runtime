//! RPC dispatcher for `ttunlov:toolchain/typechecking`.

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::json;
use ttunlov_compiler::frontend::{check_and_lint_entry_files, check_entry_files_with_diagnostics};

use crate::linting::enabled_type_aware_rules_for_path;
use crate::{
    TempStageGuard, canonicalize_project_root, classify_frontend_error, coded_error_envelope,
    parse_payload, resolve_path, unknown_operation,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckPayload {
    project_root: String,
    entry_paths: Vec<String>,
    build_info_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TypeCheckDiagnosticDto {
    #[serde(skip_serializing_if = "Option::is_none")]
    file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    column: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<String>,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TypeAwareLintDiagnosticDto {
    file_path: String,
    line: usize,
    column: usize,
    rule_code: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    help: Option<String>,
}

pub(crate) fn dispatch_typechecking_rpc(operation: &str, payload_json: &str) -> String {
    match operation {
        "check" => handle_check(payload_json),
        "check_and_lint" => handle_check_and_lint(payload_json),
        _ => unknown_operation("toolchain_typechecking", operation),
    }
}

fn handle_check(payload_json: &str) -> String {
    let payload: CheckPayload = match parse_payload(payload_json) {
        Ok(parsed) => parsed,
        Err(envelope) => return envelope,
    };

    let canonical_root = match canonicalize_project_root(&payload.project_root, "TypeCheckError") {
        Ok(path) => path,
        Err(envelope) => return envelope,
    };

    let entry_paths: Vec<PathBuf> = payload
        .entry_paths
        .iter()
        .map(|entry| resolve_path(&canonical_root, entry))
        .collect();

    let build_info_path: Option<PathBuf> = payload
        .build_info_path
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(|raw| resolve_path(&canonical_root, raw));

    if let Some(build_info) = build_info_path.as_deref()
        && let Some(parent) = build_info.parent()
        && !parent.as_os_str().is_empty()
        && let Err(error) = fs::create_dir_all(parent)
    {
        return error_envelope(
            "IOError",
            &format!(
                "Failed to create buildInfoPath parent directory '{}': {error}",
                parent.display()
            ),
        );
    }

    let (stage_root, _temp_stage_guard) = if let Some(build_info) = build_info_path.as_deref() {
        let persistent_stage_root = build_info
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .map_or_else(
                || {
                    canonical_root
                        .join(".ttunlov")
                        .join("cache")
                        .join("typecheck")
                },
                |parent| parent.join("typecheck"),
            );
        if let Err(error) = fs::create_dir_all(&persistent_stage_root) {
            return error_envelope(
                "IOError",
                &format!(
                    "Failed to create typecheck staging directory '{}': {error}",
                    persistent_stage_root.display()
                ),
            );
        }
        (persistent_stage_root, None)
    } else {
        match TempStageGuard::create("typecheck") {
            Ok(guard) => (guard.path.clone(), Some(guard)),
            Err(message) => return error_envelope("IOError", &message),
        }
    };

    match check_entry_files_with_diagnostics(
        &canonical_root,
        &entry_paths,
        &stage_root,
        build_info_path.as_deref(),
    ) {
        Ok(diagnostics) => {
            let items: Vec<TypeCheckDiagnosticDto> = diagnostics
                .into_iter()
                .map(|diagnostic| TypeCheckDiagnosticDto {
                    file_path: diagnostic.file_path,
                    line: diagnostic.line,
                    column: diagnostic.column,
                    code: diagnostic.code,
                    message: diagnostic.message,
                })
                .collect();
            json!({ "ok": { "diagnostics": items } }).to_string()
        }
        Err(error) => {
            let (code, message) = classify_frontend_error(&error, "TypeCheckError");
            error_envelope(code, &message)
        }
    }
}

fn handle_check_and_lint(payload_json: &str) -> String {
    let payload: CheckPayload = match parse_payload(payload_json) {
        Ok(parsed) => parsed,
        Err(envelope) => return envelope,
    };

    let canonical_root = match canonicalize_project_root(&payload.project_root, "TypeCheckError") {
        Ok(path) => path,
        Err(envelope) => return envelope,
    };

    let entry_paths: Vec<PathBuf> = payload
        .entry_paths
        .iter()
        .map(|entry| resolve_path(&canonical_root, entry))
        .collect();

    let stage_guard = match TempStageGuard::create("typecheck-lint") {
        Ok(guard) => guard,
        Err(message) => return error_envelope("IOError", &message),
    };

    // Validate the shared linter config store eagerly so rule resolution never fails mid-pass.
    if let Err(message) = enabled_type_aware_rules_for_path("input.ts") {
        return error_envelope("TypeCheckError", &message);
    }

    match check_and_lint_entry_files(
        &canonical_root,
        &entry_paths,
        &stage_guard.path,
        &|file_path| enabled_type_aware_rules_for_path(file_path).unwrap_or_default(),
    ) {
        Ok(result) => {
            let type_diagnostics: Vec<TypeCheckDiagnosticDto> = result
                .type_diagnostics
                .into_iter()
                .map(|diagnostic| TypeCheckDiagnosticDto {
                    file_path: diagnostic.file_path,
                    line: diagnostic.line,
                    column: diagnostic.column,
                    code: diagnostic.code,
                    message: diagnostic.message,
                })
                .collect();
            let lint_diagnostics: Vec<TypeAwareLintDiagnosticDto> = result
                .lint_diagnostics
                .into_iter()
                .map(|diagnostic| TypeAwareLintDiagnosticDto {
                    file_path: diagnostic.file_path,
                    line: diagnostic.line,
                    column: diagnostic.column,
                    rule_code: diagnostic.rule_code,
                    message: diagnostic.message,
                    help: diagnostic.help,
                })
                .collect();
            json!({
                "ok": {
                    "typeDiagnostics": type_diagnostics,
                    "lintDiagnostics": lint_diagnostics,
                }
            })
            .to_string()
        }
        Err(error) => {
            let (code, message) = classify_frontend_error(&error, "TypeCheckError");
            error_envelope(code, &message)
        }
    }
}

fn error_envelope(code: &str, message: &str) -> String {
    coded_error_envelope("TypeCheckError", code, message)
}
