//! Stage 3 `app_config.c` C ABI table generator for dead-stripped native linking.

use std::fmt::Write;
use std::path::{Path, PathBuf};

/// Selects which host runtime `main` entrypoint `app_config.c` calls so `lld --gc-sections`
/// can dead-strip dev-only (`sourcemap`, `hot_reload`) and async (`tokio`) subsystems when unused.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum HostMainEntry {
    /// Full debug/dev entrypoint (`ttunlov_host_main`: `tokio` + `sourcemap` + `hot_reload`).
    #[default]
    Debug,
    /// Release async entrypoint (`ttunlov_host_main_release`: `tokio`, no `sourcemap`/`hot_reload`).
    Release,
    /// Release sync-only entrypoint (`ttunlov_host_main_sync_release`: no `tokio`/`sourcemap`/`hot_reload`).
    SyncRelease,
}

impl HostMainEntry {
    const fn symbol_name(self) -> &'static str {
        match self {
            Self::Debug => "ttunlov_host_main",
            Self::Release => "ttunlov_host_main_release",
            Self::SyncRelease => "ttunlov_host_main_sync_release",
        }
    }
}

/// Specification used to emit `app_config.c` matching `ttunlov_app_config_t`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AppConfigSpec {
    /// Deterministic reverse-DNS `<PROJECT-ID>` string.
    pub project_id: String,
    /// Surviving capability registration symbols (for example `ttunlov_register_web_console`).
    pub module_initializers: Vec<String>,
    /// Optional UI main-loop hook symbol (`None` for headless executables).
    pub ui_main_loop_hook: Option<String>,
    /// Optional embedded `bundle.js.map` bytes (`Some` in debug builds, `None` in `--release`).
    pub embedded_sourcemap: Option<Vec<u8>>,
    /// Optional path to a binary `bundle.js.map` file embedded via C23 `#embed` (avoids 6x hex expansion).
    pub embedded_sourcemap_path: Option<PathBuf>,
    /// Optional embedded 8-byte-aligned VFSAR v1 archive bytes (`--embed-directory`).
    pub embedded_vfs: Option<Vec<u8>>,
    /// Optional path to a VFSAR v1 archive file embedded via C23 `#embed` (avoids 6x hex expansion).
    pub embedded_vfs_path: Option<PathBuf>,
    /// When `true`, omits the statically linked `sh_export_app_unit` symbol so the unit is
    /// loaded dynamically at runtime via `dlopen` (`ttunlov run --hot-reload`).
    pub is_dynamic_unit: bool,
    /// Host runtime entrypoint symbol called from C `main`.
    pub host_main_entry: HostMainEntry,
}

impl AppConfigSpec {
    /// Creates a minimal headless configuration specification for `project_id`.
    #[must_use]
    pub fn headless(project_id: impl Into<String>) -> Self {
        Self {
            project_id: project_id.into(),
            module_initializers: Vec::new(),
            ui_main_loop_hook: None,
            embedded_sourcemap: None,
            embedded_sourcemap_path: None,
            embedded_vfs: None,
            embedded_vfs_path: None,
            is_dynamic_unit: false,
            host_main_entry: HostMainEntry::Debug,
        }
    }
}

/// Generates the `app_config.c` translation unit defining `ttunlov_app_config`.
#[must_use]
pub fn generate_app_config_c(spec: &AppConfigSpec) -> String {
    let mut configuration_source = String::from("#include \"ttunlov_app_config.h\"\n\n");
    if !spec.is_dynamic_unit {
        configuration_source.push_str("extern struct SHUnit *sh_export_app_unit(void);\n\n");
    }

    for symbol in &spec.module_initializers {
        let _ = writeln!(
            configuration_source,
            "extern void {symbol}(void *native_registry);"
        );
    }
    if let Some(ui_hook) = &spec.ui_main_loop_hook {
        let _ = writeln!(
            configuration_source,
            "extern int {ui_hook}(int argc, char **argv);"
        );
    }
    if !spec.module_initializers.is_empty() || spec.ui_main_loop_hook.is_some() {
        configuration_source.push('\n');
    }

    if spec.module_initializers.is_empty() {
        configuration_source.push_str(
            "static const ttunlov_module_register_fn *const TTUNLOV_MODULE_INITIALIZERS = NULL;\n\n",
        );
    } else {
        configuration_source.push_str(
            "static const ttunlov_module_register_fn TTUNLOV_MODULE_INITIALIZERS[] = {\n",
        );
        for symbol in &spec.module_initializers {
            let _ = writeln!(configuration_source, "  {symbol},");
        }
        configuration_source.push_str("};\n\n");
    }

    let (sourcemap_ptr_expr, sourcemap_len_expr) = emit_c_blob(
        &mut configuration_source,
        "TTUNLOV_EMBEDDED_SOURCEMAP",
        false,
        spec.embedded_sourcemap_path.as_deref(),
        spec.embedded_sourcemap.as_deref(),
    );

    let (vfs_pointer_expression, vfs_length_expression) = emit_c_blob(
        &mut configuration_source,
        "TTUNLOV_EMBEDDED_VFS",
        true,
        spec.embedded_vfs_path.as_deref(),
        spec.embedded_vfs.as_deref(),
    );

    let escaped_project_id = escape_c_string(&spec.project_id);
    let export_unit_expression = if spec.is_dynamic_unit {
        "NULL"
    } else {
        "sh_export_app_unit"
    };
    let ui_hook_expr = spec.ui_main_loop_hook.as_deref().unwrap_or("NULL");
    let count = spec.module_initializers.len();

    let host_main_symbol = spec.host_main_entry.symbol_name();

    let _ = writeln!(
        configuration_source,
        "const ttunlov_app_config_t ttunlov_app_config = {{\n\
           .project_id = \"{escaped_project_id}\",\n\
           .export_unit_fn = {export_unit_expression},\n\
           .module_initializers = TTUNLOV_MODULE_INITIALIZERS,\n\
           .module_initializer_count = {count},\n\
           .ui_main_loop_hook = {ui_hook_expr},\n\
           .embedded_vfs_data = {vfs_pointer_expression},\n\
           .embedded_vfs_len = {vfs_length_expression},\n\
           .embedded_sourcemap_data = {sourcemap_ptr_expr},\n\
           .embedded_sourcemap_len = {sourcemap_len_expr},\n\
         }};\n\n\
         extern int {host_main_symbol}(int argc, char **argv);\n\n\
         int main(int argc, char **argv) {{\n\
           return {host_main_symbol}(argc, argv);\n\
         }}"
    );

    configuration_source
}

fn emit_c_blob(
    out: &mut String,
    symbol_name: &'static str,
    align_eight: bool,
    file_path: Option<&Path>,
    inline_bytes: Option<&[u8]>,
) -> (&'static str, String) {
    if let Some(path) = file_path {
        let escaped_path = escape_c_string(&path.to_string_lossy());
        out.push_str("#pragma clang diagnostic push\n");
        out.push_str("#pragma clang diagnostic ignored \"-Wc23-extensions\"\n");
        if align_eight {
            out.push_str("_Alignas(8) ");
        }
        let _ = writeln!(
            out,
            "static const uint8_t {symbol_name}[] = {{\n#embed \"{escaped_path}\"\n}};"
        );
        out.push_str("#pragma clang diagnostic pop\n\n");
        return (symbol_name, format!("sizeof({symbol_name})"));
    }

    let Some(bytes) = inline_bytes.filter(|data| !data.is_empty()) else {
        return ("NULL", "0".to_owned());
    };
    if align_eight {
        out.push_str("_Alignas(8) ");
    }
    let _ = writeln!(out, "static const uint8_t {symbol_name}[] = {{");
    for chunk in bytes.chunks(16) {
        out.push_str("  ");
        for &byte in chunk {
            let _ = write!(out, "0x{byte:02x}, ");
        }
        out.push('\n');
    }
    out.push_str("};\n\n");
    (symbol_name, bytes.len().to_string())
}

fn escape_c_string(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            other => escaped.push(other),
        }
    }
    escaped
}
